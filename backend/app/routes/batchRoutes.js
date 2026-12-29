/**
 * AegisCBT — Modular Batch Catalog, Governance & Enrollment Router
 * Extracted from server.js into a focused ~740-line module covering:
 *   - Public / Admin batch catalog listing (GET /api/batches)
 *   - Super-Admin batch creation, policy/price updates, deletion & email invites
 *   - Batch banner Cloudinary upload
 *   - Join-code and direct student batch enrollment with paid-batch bypass defense
 */

import express from 'express';
import { createModularRouterLimiter } from '../../../middleware/rateLimiters.js';
import crypto from 'crypto';
import {
  ALLOWED_CURRENCIES,
  canEnrollViaJoinCode,
  evaluateEnrollMutationGuard,
  filterBatchesForViewer
} from '../../../services/paymentService.js';
import {
  escapeHtml,
  timingSafeStringEqual,
  sanitizeHttpUrl,
  validateSafeImageDataUrl,
  validateJoinCodeExact,
  stripSqlLikeWildcards,
  isAdminRole
} from '../../../services/securityUtils.js';
import { decryptData } from '../../../services/cryptoService.js';
import { invalidateAccessPolicyCache } from '../../../services/accessPolicyService.js';
import { checkDualRateLimit } from '../../../services/rateLimiterService.js';
import { auditLogQueue } from '../../../services/auditLogQueue.js';
import { pushSecurityEvent } from '../../../services/securityEventQueue.js';
import { extractRealClientIp } from '../../../middleware/blockManager.js';

export async function persistBatchEnrollment(supabaseAdmin, enrollment, { allowTerminalReactivation = false } = {}) {
  const updateExisting = async () => {
    let query = supabaseAdmin
      .from('student_batch_enrollments')
      .update({
        status: 'active',
        access_source: enrollment.access_source,
        expires_at: enrollment.expires_at
      })
      .eq('student_id', enrollment.student_id)
      .eq('batch_id', enrollment.batch_id);

    if (!allowTerminalReactivation) {
      query = query.not('status', 'in', '(suspended,revoked,banned)');
    }

    return query.select().maybeSingle();
  };

  const { data: updated, error: updateError } = await updateExisting();

  if (updateError) throw updateError;
  if (updated) return { enrollment: updated, blocked: false };

  const { data: inserted, error: insertError } = await supabaseAdmin
    .from('student_batch_enrollments')
    .insert([enrollment])
    .select()
    .maybeSingle();

  if (!insertError) return { enrollment: inserted, blocked: false };
  if (insertError.code !== '23505') throw insertError;

  const { data: existing, error: lookupError } = await supabaseAdmin
    .from('student_batch_enrollments')
    .select('*')
    .eq('student_id', enrollment.student_id)
    .eq('batch_id', enrollment.batch_id)
    .maybeSingle();

  if (lookupError) throw lookupError;
  const status = String(existing?.status || '').trim().toLowerCase();
  if (['suspended', 'revoked', 'banned'].includes(status)) {
    if (!allowTerminalReactivation) return { enrollment: existing, blocked: true };
    const { data: reactivated, error: reactivateError } = await updateExisting();
    if (reactivateError) throw reactivateError;
    if (reactivated) return { enrollment: reactivated, blocked: false };
    throw insertError;
  }
  if (status === 'active') return { enrollment: existing, blocked: false };
  throw insertError;
}

export function createBatchRoutes(deps) {
  const {
    supabaseAdmin,
    verifyAdminJWT,
    requireSuperAdmin,
    requireStepUp2FA,
    requireAuditReason,
    verifyUserJWT,
    resolveSessionToken,
    sendEmail,
    cloudinary,
    canonicalFrontendOrigin,
    canonicalOrgName,
    paymentSecurityTelemetry,
    paymentFlow,
    invalidateExamAccessCaches
  } = deps;

  const router = express.Router();
  router.use(createModularRouterLimiter('batch_router'));
  const stepUp2FaMiddleware = typeof requireStepUp2FA === 'function'
    ? requireStepUp2FA
    : (_req, res) => res.status(503).json({ error: 'Step-up 2FA middleware not configured.' });
  const auditReasonMiddleware = typeof requireAuditReason === 'function'
    ? requireAuditReason
    : (_req, res) => res.status(503).json({ error: 'Audit reason middleware not configured.' });
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function getClientIp(req) {
    return (req?.realIp || extractRealClientIp(req) || '127.0.0.1').trim();
  }

  // 1. GET /api/batches — Get all batches (Admin / Public catalog)
  router.get('/batches', async (req, res) => {
    try {
      let isAdmin = false;
      try {
        const authHeader = req.headers.authorization || req.headers.Authorization || '';
        let token = authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1]?.trim() : '';
        if (!token) token = req.cookies?.adminToken || req.cookies?.hrta_session_token;
        if (token) {
          const resolved = await resolveSessionToken(token);
          if (resolved && isAdminRole(resolved.role)) {
            isAdmin = true;
          }
        }
      } catch (_) {}

      const { className } = req.query;
      const maxLimit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 250);
      const basePublicFields = 'id, title, description, class_name, thumbnail_url, badge_text, is_free, price_paise, currency, tax_percent, access_policy, access_duration_days, start_date, end_date, status, created_at, updated_at';
      const publicFields = `${basePublicFields}, visibility`;
      const adminFields = `${publicFields}, join_code`;
      const runBatchCatalogQuery = async (withVisibilityCol) => {
        const sel = isAdmin
          ? (withVisibilityCol ? adminFields : `${basePublicFields}, join_code`)
          : (withVisibilityCol ? publicFields : basePublicFields);
        let q = supabaseAdmin
          .from('batches')
          .select(sel)
          .order('created_at', { ascending: false })
          .limit(maxLimit);
        if (className) q = q.eq('class_name', String(className).trim());
        if (!isAdmin) {
          q = q.eq('status', 'active');
          if (withVisibilityCol) q = q.neq('visibility', 'private');
        } else if (req.query.status) {
          q = q.eq('status', String(req.query.status).trim());
        }
        return q;
      };

      let { data, error } = await runBatchCatalogQuery(true);
      if (error && /visibility/i.test(String(error.message || ''))) {
        ({ data, error } = await runBatchCatalogQuery(false));
      }
      if (error) throw error;

      const visibleBatches = filterBatchesForViewer(data || [], { isAdmin });
      return res.status(200).json({ success: true, batches: visibleBatches });
    } catch (err) {
      console.error('[GET /api/batches] Error:', err.message);
      return res.status(500).json({ error: 'Failed to fetch batches.' });
    }
  });

  // 2. POST /api/batches — Create new Batch (Superadmin only)
  router.post('/batches', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    try {
      const {
        title,
        description,
        class_name,
        thumbnail_url,
        badge_text,
        is_free,
        join_code,
        price_paise,
        currency,
        tax_percent,
        access_policy,
        access_duration_days,
        visibility,
        batch_type,
        start_date,
        end_date,
        status
      } = req.body;
      if (!title || !class_name) {
        return res.status(400).json({ error: 'Title and class_name are required' });
      }

      const rawPrice = price_paise !== undefined && price_paise !== null && price_paise !== '' ? Number(price_paise) : 0;
      if (!Number.isFinite(rawPrice) || rawPrice < 0) {
        return res.status(400).json({ error: 'Invalid price_paise value.' });
      }
      const cleanPricePaise = Math.max(0, Math.round(rawPrice));
      if (!Number.isSafeInteger(cleanPricePaise) || cleanPricePaise < 0) {
        return res.status(400).json({ error: 'Invalid price_paise value.' });
      }
      const rawTax = tax_percent !== undefined && tax_percent !== null && tax_percent !== '' ? Number(tax_percent) : 0;
      if (!Number.isFinite(rawTax) || rawTax < 0) {
        return res.status(400).json({ error: 'Invalid tax_percent value.' });
      }
      const cleanTaxPercent = Math.min(50, Math.max(0, rawTax));
      const cleanCurrency = ALLOWED_CURRENCIES.includes(String(currency || 'INR').toUpperCase())
        ? String(currency || 'INR').toUpperCase()
        : 'INR';
      const allowedPolicies = new Set(['free', 'passcode', 'paid', 'invite_only']);
      let resolvedPolicy = String(access_policy || (cleanPricePaise > 0 ? 'paid' : (is_free ? 'free' : 'passcode'))).trim().toLowerCase();
      if (!allowedPolicies.has(resolvedPolicy)) resolvedPolicy = cleanPricePaise > 0 ? 'paid' : 'passcode';
      if (cleanPricePaise > 0) resolvedPolicy = 'paid';
      const resolvedIsFree = cleanPricePaise === 0 && resolvedPolicy === 'free';
      const resolvedVisibility = String(visibility || 'public').trim().toLowerCase() === 'private' ? 'private' : 'public';
      let cleanDurationDays = null;
      if (access_duration_days !== undefined && access_duration_days !== null && access_duration_days !== '') {
        const rawDuration = Number(access_duration_days);
        if (!Number.isFinite(rawDuration) || rawDuration <= 0) {
          return res.status(400).json({ error: 'access_duration_days must be a positive number.' });
        }
        cleanDurationDays = Math.max(1, Math.round(rawDuration));
      }
      const allowedStatuses = new Set(['active', 'inactive', 'archived', 'draft']);
      const cleanStatus = status ? String(status).trim().toLowerCase() : 'active';
      if (!allowedStatuses.has(cleanStatus)) {
        return res.status(400).json({ error: 'Invalid batch status (must be active, inactive, archived, or draft).' });
      }

      const generatedJoinCode = resolvedPolicy === 'paid'
        ? null
        : `BATCH-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const bannerVal = sanitizeHttpUrl(thumbnail_url || process.env.DEFAULT_BATCH_BANNER_URL || '', '');
      const newBatch = {
        title,
        description: description || '',
        class_name,
        thumbnail_url: bannerVal,
        banner_url: bannerVal,
        badge_text: badge_text || 'NEW',
        is_free: resolvedIsFree,
        price_paise: cleanPricePaise,
        currency: cleanCurrency,
        tax_percent: cleanTaxPercent,
        access_policy: resolvedPolicy,
        access_duration_days: cleanDurationDays,
        visibility: resolvedVisibility,
        batch_type: batch_type ? String(batch_type).trim().slice(0, 64) : 'cohort',
        join_code: join_code ? String(join_code).toUpperCase().trim() : generatedJoinCode,
        start_date: start_date || new Date().toISOString(),
        end_date: end_date || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
        status: cleanStatus
      };

      let { data, error } = await supabaseAdmin.from('batches').insert([newBatch]).select().single();
      if (error && /visibility/i.test(String(error.message || ''))) {
        const { visibility: _omitVis, ...fallbackBatch } = newBatch;
        ({ data, error } = await supabaseAdmin.from('batches').insert([fallbackBatch]).select().single());
      }
      if (error) throw error;

      return res.status(201).json({ success: true, batch: data });
    } catch (err) {
      console.error('[Create Batch Error]:', err.message);
      return res.status(500).json({ error: 'Failed to create batch' });
    }
  });

  // 3. PUT /api/batches/:id — Update Batch (Superadmin + StepUp 2FA + Audit Reason & Whitelist Mass Assignment Defense)
  router.put('/batches/:id', verifyAdminJWT, requireSuperAdmin, stepUp2FaMiddleware, auditReasonMiddleware, async (req, res) => {
    try {
      const { id } = req.params;
      if (!UUID_RE.test(String(id || ''))) {
        return res.status(400).json({ error: 'Invalid batch ID format.' });
      }
      const allowedFields = [
        'title', 'description', 'class_name', 'thumbnail_url',
        'badge_text', 'is_free', 'join_code', 'price_paise', 'currency',
        'tax_percent', 'access_policy', 'access_duration_days', 'visibility', 'batch_type', 'start_date', 'end_date', 'status'
      ];
      const updateData = {};
      for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
          updateData[field] = req.body[field];
        }
      }

      if (updateData.price_paise !== undefined) {
        const rawPrice = updateData.price_paise === '' || updateData.price_paise === null ? 0 : Number(updateData.price_paise);
        if (!Number.isFinite(rawPrice) || rawPrice < 0 || !Number.isSafeInteger(Math.round(rawPrice))) {
          return res.status(400).json({ error: 'Invalid price_paise value.' });
        }
        updateData.price_paise = Math.max(0, Math.round(rawPrice));
        if (updateData.price_paise > 0) {
          updateData.access_policy = 'paid';
          updateData.is_free = false;
        }
      }
      if (updateData.tax_percent !== undefined) {
        const rawTax = updateData.tax_percent === '' || updateData.tax_percent === null ? 0 : Number(updateData.tax_percent);
        if (!Number.isFinite(rawTax) || rawTax < 0) {
          return res.status(400).json({ error: 'Invalid tax_percent value.' });
        }
        updateData.tax_percent = Math.min(50, Math.max(0, rawTax));
      }
      if (updateData.currency !== undefined) {
        const cur = String(updateData.currency || 'INR').toUpperCase();
        updateData.currency = ALLOWED_CURRENCIES.includes(cur) ? cur : 'INR';
      }
      if (updateData.visibility !== undefined) {
        updateData.visibility = String(updateData.visibility || 'public').trim().toLowerCase() === 'private' ? 'private' : 'public';
      }
      if (updateData.status !== undefined) {
        const cleanStat = String(updateData.status || '').trim().toLowerCase();
        if (!['active', 'inactive', 'archived', 'draft'].includes(cleanStat)) {
          return res.status(400).json({ error: 'Invalid batch status (must be active, inactive, archived, or draft).' });
        }
        updateData.status = cleanStat;
      }
      if (updateData.access_policy !== undefined) {
        const pol = String(updateData.access_policy).trim().toLowerCase();
        if (['free', 'passcode', 'paid', 'invite_only'].includes(pol)) {
          updateData.access_policy = pol;
          if (pol === 'paid') updateData.is_free = false;
          if (pol === 'free' && (updateData.price_paise === undefined || updateData.price_paise === 0)) {
            updateData.price_paise = 0;
            updateData.is_free = true;
          }
        } else {
          delete updateData.access_policy;
        }
      }
      if (updateData.access_duration_days !== undefined) {
        if (updateData.access_duration_days === null || updateData.access_duration_days === '') {
          updateData.access_duration_days = null;
        } else {
          const rawDuration = Number(updateData.access_duration_days);
          if (!Number.isFinite(rawDuration) || rawDuration <= 0) {
            return res.status(400).json({ error: 'access_duration_days must be a positive number.' });
          }
          updateData.access_duration_days = Math.max(1, Math.round(rawDuration));
        }
      }
      if (updateData.join_code !== undefined && updateData.join_code !== null) {
        updateData.join_code = String(updateData.join_code).toUpperCase().trim() || null;
      }
      if (updateData.thumbnail_url !== undefined) {
        updateData.thumbnail_url = sanitizeHttpUrl(updateData.thumbnail_url || '', '');
      }

      let { data, error } = await supabaseAdmin.from('batches').update(updateData).eq('id', id).select().maybeSingle();
      if (error && /visibility/i.test(String(error.message || ''))) {
        const { visibility: _omitVis, ...fallbackUpdate } = updateData;
        ({ data, error } = await supabaseAdmin.from('batches').update(fallbackUpdate).eq('id', id).select().maybeSingle());
      }
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Batch not found.' });
      invalidateExamAccessCaches?.(null, id);

      auditLogQueue.enqueue({
        eventType: 'BATCH_POLICY_OR_PRICE_UPDATED',
        description: `Admin updated batch ${data?.title || id} (policy=${data?.access_policy}, price_paise=${data?.price_paise ?? 0}, visibility=${data?.visibility || 'public'})`,
        userId: req.user?.id || null,
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'] || 'Unknown'
      }, supabaseAdmin);

      return res.status(200).json({ success: true, batch: data });
    } catch (err) {
      console.error('[Update Batch Error]:', err.message);
      return res.status(500).json({ error: 'Failed to update batch' });
    }
  });

  // 4. DELETE /api/batches/:id — Delete Batch (Superadmin + StepUp 2FA + Audit Reason)
  router.delete('/batches/:id', verifyAdminJWT, requireSuperAdmin, stepUp2FaMiddleware, auditReasonMiddleware, async (req, res) => {
    try {
      const { id } = req.params;
      if (!UUID_RE.test(String(id || ''))) {
        return res.status(400).json({ error: 'Invalid batch ID format.' });
      }
      const { error } = await supabaseAdmin.from('batches').delete().eq('id', id);
      if (error) throw error;
      invalidateExamAccessCaches?.(null, id);
      return res.status(200).json({ success: true, message: 'Batch deleted' });
    } catch (err) {
      console.error('[Delete Batch Error]:', err.message);
      return res.status(500).json({ error: 'Failed to delete batch' });
    }
  });

  // 4b. POST /api/batches/:id/send-email-invite — Broadcast Batch Email Invite
  router.post('/batches/:id/send-email-invite', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      if (!UUID_RE.test(String(id || ''))) {
        return res.status(400).json({ error: 'Invalid batch ID format.' });
      }
      const { recipient_emails, custom_message } = req.body || {};

      const { data: batch, error: bErr } = await supabaseAdmin.from('batches').select('*').eq('id', id).single();
      if (bErr || !batch) return res.status(404).json({ error: 'Batch not found' });

      let rawEmails = [];
      if (Array.isArray(recipient_emails) && recipient_emails.length > 0) {
        if (recipient_emails.length > 1000) {
          return res.status(400).json({ error: 'Maximum 1000 recipients allowed per broadcast batch.' });
        }
        rawEmails = recipient_emails;
      } else {
        const { data: students } = await supabaseAdmin.from('students').select('id, email').not('email', 'is', null).limit(5000);
        if (students) {
          rawEmails = students.map((s) => ({ id: s.id, email: s.email })).filter((r) => Boolean(r.email));
        }
      }

      const emailSet = new Set();
      for (const item of rawEmails) {
        let resolved = typeof item === 'object' ? String(item.email || '').trim() : String(item || '').trim();
        const sid = typeof item === 'object' ? item.id : null;
        if (resolved && resolved.includes(':')) {
          try {
            resolved = decryptData(resolved, 'student', sid ? { aad: `students:email:${String(sid)}` } : {});
          } catch (_) {}
        }
        resolved = String(resolved || '').replace(/[\r\n]/g, '').trim().toLowerCase();
        if (
          resolved &&
          resolved.length <= 254 &&
          /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(resolved) &&
          !/^v\d+:/.test(resolved)
        ) {
          emailSet.add(resolved);
        }
      }
      const targetEmails = Array.from(emailSet);

      if (targetEmails.length === 0) {
        return res.status(400).json({ error: 'No deliverable student email addresses found' });
      }

      const safeBannerUrl = sanitizeHttpUrl(batch.thumbnail_url || process.env.DEFAULT_BATCH_BANNER_URL || '', '');
      const safeJoinCode = String(batch.join_code || '').trim();
      const directJoinLink = sanitizeHttpUrl(
        `${canonicalFrontendOrigin}/student/dashboard?join=${encodeURIComponent(safeJoinCode)}`,
        `${canonicalFrontendOrigin}/student/dashboard`
      );

      const safeTitle = escapeHtml(batch.title || 'HRTA Study Batch');
      const safeBadge = escapeHtml(batch.badge_text || 'NEW BATCH');
      const safeClassName = escapeHtml(batch.class_name || 'All Classes');
      const safeDescription = escapeHtml(
        batch.description || 'You have been officially invited by Superadmin to join this exclusive study batch on the HRTA Portal. Access all batch-gated exams, study materials, announcements, and live performance metrics.'
      );
      const safeCustomMessage = custom_message ? escapeHtml(String(custom_message).slice(0, 1000)) : '';
      const safeJoinCodeHtml = escapeHtml(safeJoinCode);
      const cleanSubjectTitle = String(batch.title || 'HRTA Study Batch').replace(/[\r\n]+/g, ' ').slice(0, 120);
      const cleanSubjectCode = safeJoinCode.replace(/[\r\n]+/g, '');

      const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Official Batch Access Invitation</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #030712; font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f3f4f6;">
      <table border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 640px; margin: 24px auto; background-color: #0b0f19; border-radius: 24px; overflow: hidden; border: 1px solid #1f2937; box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.8);">
        <tr>
          <td style="padding: 24px 32px; background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 100%); border-bottom: 1px solid #1e293b;">
            <table width="100%">
              <tr>
                <td>
                  <span style="font-size: 20px; font-weight: 900; color: #38bdf8; letter-spacing: 1.5px; text-transform: uppercase;">HRTA PORTAL</span>
                  <span style="display: block; font-size: 11px; color: #94a3b8; font-weight: 600; margin-top: 2px;">${escapeHtml(String(canonicalOrgName || '').toUpperCase())}</span>
                </td>
                <td align="right">
                  <span style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); font-size: 10px; font-weight: 800; padding: 6px 14px; border-radius: 20px; text-transform: uppercase; letter-spacing: 1px;">
                    Official Batch Access
                  </span>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        ${safeBannerUrl ? `
        <tr>
          <td style="padding: 0; background-color: #020617; text-align: center;">
            <img src="${escapeHtml(safeBannerUrl)}" alt="${safeTitle}" style="width: 100%; max-height: 320px; object-fit: contain; display: block; border-bottom: 1px solid #1e293b;" />
          </td>
        </tr>` : ''}
        <tr>
          <td style="padding: 36px 32px;">
            <div style="margin-bottom: 16px;">
              <span style="background-color: #f59e0b; color: #0f172a; font-size: 11px; font-weight: 900; padding: 4px 12px; border-radius: 6px; text-transform: uppercase; margin-right: 8px; display: inline-block;">
                ${safeBadge}
              </span>
              <span style="background-color: #1e293b; color: #cbd5e1; font-size: 11px; font-weight: 700; padding: 4px 12px; border-radius: 6px; display: inline-block; border: 1px solid #334155;">
                ${safeClassName}
              </span>
            </div>
            <h1 style="margin: 0 0 12px 0; font-size: 24px; font-weight: 800; color: #ffffff; line-height: 1.3;">${safeTitle}</h1>
            <p style="margin: 0 0 24px 0; font-size: 14px; color: #94a3b8; line-height: 1.6;">${safeDescription}</p>
            ${safeCustomMessage ? `
            <div style="margin-bottom: 24px; padding: 16px; background-color: rgba(56, 189, 248, 0.08); border-left: 4px solid #38bdf8; border-radius: 0 12px 12px 0;">
              <span style="font-size: 10px; font-weight: 800; color: #38bdf8; text-transform: uppercase; display: block; margin-bottom: 4px;">Message from Superadmin:</span>
              <span style="font-size: 13px; color: #e2e8f0; font-style: italic;">"${safeCustomMessage}"</span>
            </div>` : ''}
            <div style="margin: 28px 0; padding: 24px; background: linear-gradient(180deg, #0f172a 0%, #020617 100%); border: 2px dashed #38bdf8; border-radius: 16px; text-align: center;">
              <span style="font-size: 11px; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 1.5px; display: block; margin-bottom: 8px;">
                Your Exclusive Student Join Code
              </span>
              <span style="font-family: 'Courier New', Courier, monospace; font-size: 28px; font-weight: 900; color: #38bdf8; letter-spacing: 4px; display: inline-block; background-color: #020617; padding: 10px 24px; border-radius: 10px; border: 1px solid #1e293b;">
                ${safeJoinCodeHtml}
              </span>
              <span style="display: block; font-size: 11px; color: #64748b; margin-top: 12px;">
                Copy this code and enter it on your Student Dashboard to enroll instantly.
              </span>
            </div>
            <div style="text-align: center; margin-top: 32px;">
              <a href="${escapeHtml(directJoinLink)}" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 16px 36px; background: linear-gradient(135deg, #0284c7 0%, #2563eb 100%); color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 800; border-radius: 12px; text-transform: uppercase; letter-spacing: 1px; box-shadow: 0 10px 25px -5px rgba(37, 99, 235, 0.5);">
                Join Batch on HRTA Portal
              </a>
            </div>
          </td>
        </tr>
        <tr>
          <td style="padding: 24px 32px; background-color: #030712; border-top: 1px solid #1e293b; text-align: center;">
            <p style="margin: 0 0 8px 0; font-size: 11px; color: #64748b;">
              ${escapeHtml(canonicalOrgName)} • Confidential Examination & Learning Platform
            </p>
            <p style="margin: 0; font-size: 10px; color: #475569;">
              © ${new Date().getFullYear()} HRTA Portal. All rights reserved. Do not share your join credentials.
            </p>
          </td>
        </tr>
      </table>
    </body>
    </html>
    `;

      let sentCount = 0;
      const CHUNK_SIZE = 8;
      for (let i = 0; i < targetEmails.length; i += CHUNK_SIZE) {
        const chunk = targetEmails.slice(i, i + CHUNK_SIZE);
        const settled = await Promise.allSettled(
          chunk.map((email) =>
            sendEmail({
              to: email,
              subject: `You're Invited to Join: ${cleanSubjectTitle} [Join Code: ${cleanSubjectCode}]`,
              html: htmlContent,
              text: `You're invited to join ${cleanSubjectTitle}. Your Join Code is: ${cleanSubjectCode}. Visit ${directJoinLink} to join now.`,
              fromName: 'HRTA Superadmin'
            })
          )
        );
        for (const result of settled) {
          if (result.status === 'fulfilled') {
            sentCount++;
          } else {
            console.warn('[Batch Invite] Delivery failure:', result.reason?.message || 'Unknown error');
          }
        }
      }

      return res.status(200).json({
        success: true,
        message: `Batch invite email successfully sent to ${sentCount} recipient(s).`,
        totalRecipients: targetEmails.length,
        sentCount
      });
    } catch (err) {
      console.error('[Batch Invite Error]:', err.message);
      return res.status(500).json({ error: 'Failed to send batch invitation emails' });
    }
  });

  // 4c. POST /api/upload-batch-banner — Upload Batch Banner Image to Cloudinary
  router.post('/upload-batch-banner', verifyAdminJWT, async (req, res) => {
    try {
      const { image } = req.body || {};
      const validatedImage = validateSafeImageDataUrl(image, { minBytes: 128, maxBytes: 8 * 1024 * 1024 });
      if (!validatedImage.valid) {
        return res.status(400).json({ error: validatedImage.error });
      }

      const secureToken = crypto.randomBytes(32).toString('hex');
      const publicId = `batch_banner_sec_${secureToken}`;

      const uploadResult = await cloudinary.uploader.upload(validatedImage.dataUri, {
        folder: 'hrta_batch_banners',
        public_id: publicId,
        overwrite: true,
        resource_type: 'image',
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp']
      });

      return res.status(200).json({
        success: true,
        url: uploadResult.secure_url,
        public_id: uploadResult.public_id,
        secureToken
      });
    } catch (err) {
      console.error('Cloudinary banner upload error:', err.message);
      return res.status(500).json({ error: 'Failed to upload batch banner to Cloudinary' });
    }
  });

  // 5. POST /api/batches/by-code/enroll — Enroll Student using Join Code directly
  router.post('/batches/by-code/enroll', verifyUserJWT, async (req, res) => {
    try {
      const sId = req.user?.id;
      if (!sId || sId === 'anonymous_student') {
        return res.status(401).json({ success: false, error: 'Unauthorized: Valid student authentication session required.' });
      }

      const clientIp = getClientIp(req);
      const enrollRate = await checkDualRateLimit({
        ip: clientIp,
        targetId: String(sId),
        ipPrefix: 'batch_code_enroll:ip',
        targetPrefix: 'batch_code_enroll:student',
        ipMax: 15,
        targetMax: 8,
        windowSeconds: 300,
        supabaseAdmin
      });
      if (!enrollRate.allowed) {
        res.setHeader('Retry-After', enrollRate.retryAfter);
        return res.status(429).json({ success: false, error: 'Too many batch passcode attempts. Please wait a few minutes and try again.' });
      }

      const { join_code } = req.body || {};
      const codeCheck = validateJoinCodeExact(join_code);
      if (!codeCheck.valid) {
        return res.status(400).json({ success: false, error: codeCheck.error });
      }

      const { data: batchesFound, error: bErr } = await supabaseAdmin
        .from('batches')
        .select('id, title, join_code, is_free, price_paise, access_policy, access_duration_days, status')
        .ilike('join_code', stripSqlLikeWildcards(codeCheck.code))
        .limit(2);

      const matchedBatch = (batchesFound || []).find(
        (b) => b.join_code && timingSafeStringEqual(String(b.join_code).trim().toUpperCase(), codeCheck.code)
      );

      if (bErr || !matchedBatch) {
        return res.status(404).json({ success: false, error: 'Invalid Batch Passcode. Access denied.' });
      }

      const bData = matchedBatch;
      const isAdmin = isAdminRole(req.role);

      const studentRecord = isAdmin ? null : await paymentFlow.resolveStudentRecordForCheckout(sId, req.user?.email);
      const effectiveStudentId = studentRecord?.id || sId;
      const aliasIds = Array.from(new Set([effectiveStudentId, sId].filter(Boolean)));
      const existingEnrRes = await supabaseAdmin
        .from('student_batch_enrollments')
        .select('id, status, access_source, expires_at')
        .in('student_id', aliasIds)
        .eq('batch_id', bData.id)
        .limit(10);
      const enrList = Array.isArray(existingEnrRes?.data) ? existingEnrRes.data : [];
      const priorEnrollment =
        enrList.find((e) => ['suspended', 'revoked', 'banned'].includes(String(e.status || '').toLowerCase())) ||
        enrList[0] ||
        null;

      const guard = evaluateEnrollMutationGuard({
        batch: bData,
        existingEnrollment: priorEnrollment,
        student: studentRecord,
        isAdmin
      });
      if (!guard.allowed) {
        if (guard.code === 'ENROLLMENT_SUSPENDED') {
          pushSecurityEvent({
            severity: 'medium',
            alert_type: 'SUSPENDED_ENROLLMENT_REJOIN_BLOCKED',
            attack_category: 'ACCESS_CONTROL',
            description: `Blocked suspended student ${sId} from self-reactivating batch ${bData.id} via join code`,
            ip_address: clientIp,
            endpoint: '/api/batches/by-code/enroll',
            metadata: { studentId: sId, batchId: bData.id },
            _soarHandled: true
          });
        }
        return res.status(guard.status || 403).json({ success: false, code: guard.code, error: guard.error });
      }

      const joinEligibility = canEnrollViaJoinCode(bData);
      if (!joinEligibility.allowed) {
        if (joinEligibility.code === 'PAID_BATCH_PASSCODE_BLOCKED') {
          paymentSecurityTelemetry.passcodeBypassBlocked += 1;
          pushSecurityEvent({
            severity: 'medium',
            alert_type: 'PAID_BATCH_PASSCODE_BYPASS_ATTEMPT',
            attack_category: 'PAYMENT_BYPASS',
            description: `Blocked join_code enrollment attempt against paid batch ${bData.id} (${bData.title})`,
            ip_address: clientIp,
            endpoint: '/api/batches/by-code/enroll',
            metadata: { studentId: sId, batchId: bData.id },
            _soarHandled: true
          });
          return res.status(402).json({
            success: false,
            code: 'PAYMENT_REQUIRED',
            error: joinEligibility.reason
          });
        }
        return res.status(403).json({ success: false, error: joinEligibility.reason });
      }

      const expiresAt = bData.access_duration_days
        ? new Date(Date.now() + Number(bData.access_duration_days) * 24 * 60 * 60 * 1000).toISOString()
        : null;

      const saved = await persistBatchEnrollment(supabaseAdmin, {
        student_id: effectiveStudentId,
        batch_id: bData.id,
        status: 'active',
        access_source: 'passcode',
        expires_at: expiresAt
      }, { allowTerminalReactivation: isAdmin });
      if (saved.blocked) {
        return res.status(403).json({
          success: false,
          code: 'ENROLLMENT_SUSPENDED',
          error: 'Your enrollment in this batch was suspended or revoked. Contact an administrator.'
        });
      }

      invalidateAccessPolicyCache(effectiveStudentId);
      if (sId !== effectiveStudentId) invalidateAccessPolicyCache(sId);
      invalidateExamAccessCaches?.(null, bData.id);
      return res.status(200).json({ success: true, enrollment: saved.enrollment, batchTitle: bData.title, batchId: bData.id });
    } catch (err) {
      console.error('[Batch Enroll] Error:', err.message);
      return res.status(500).json({ success: false, error: 'Enrollment failed.' });
    }
  });

  // 5b. POST /api/batches/:id/enroll — Enroll Student in Batch with Strict Passcode & Payment Policy Enforcement
  router.post('/batches/:id/enroll', verifyUserJWT, async (req, res) => {
    try {
      const sId = req.user?.id;
      if (!sId || sId === 'anonymous_student') {
        return res.status(401).json({ success: false, error: 'Unauthorized: Valid student authentication session required.' });
      }

      const clientIp = getClientIp(req);
      const enrollRate = await checkDualRateLimit({
        ip: clientIp,
        targetId: String(sId),
        ipPrefix: 'batch_enroll:ip',
        targetPrefix: 'batch_enroll:student',
        ipMax: 20,
        targetMax: 10,
        windowSeconds: 300,
        supabaseAdmin
      });
      if (!enrollRate.allowed) {
        res.setHeader('Retry-After', enrollRate.retryAfter);
        return res.status(429).json({ success: false, error: 'Too many batch enrollment attempts. Please wait a few minutes and try again.' });
      }

      const { id: batch_id } = req.params;
      if (!UUID_RE.test(String(batch_id || ''))) {
        return res.status(400).json({ success: false, error: 'Invalid batch ID format.' });
      }
      const { join_code } = req.body || {};

      const { data: bData, error: bErr } = await supabaseAdmin
        .from('batches')
        .select('id, title, join_code, is_free, price_paise, access_policy, access_duration_days, status')
        .eq('id', batch_id)
        .maybeSingle();

      if (bErr || !bData) {
        return res.status(404).json({ success: false, error: 'Batch not found.' });
      }

      const isAdmin = isAdminRole(req.role);
      const studentRecord = isAdmin ? null : await paymentFlow.resolveStudentRecordForCheckout(sId, req.user?.email);
      const effectiveStudentId = studentRecord?.id || sId;
      const aliasIds = Array.from(new Set([effectiveStudentId, sId].filter(Boolean)));
      const existingEnrRes = await supabaseAdmin
        .from('student_batch_enrollments')
        .select('id, status, access_source, expires_at')
        .in('student_id', aliasIds)
        .eq('batch_id', bData.id)
        .limit(10);
      const enrList = Array.isArray(existingEnrRes?.data) ? existingEnrRes.data : [];
      const priorEnrollment =
        enrList.find((e) => ['suspended', 'revoked', 'banned'].includes(String(e.status || '').toLowerCase())) ||
        enrList[0] ||
        null;

      const guard = evaluateEnrollMutationGuard({
        batch: bData,
        existingEnrollment: priorEnrollment,
        student: studentRecord,
        isAdmin
      });
      if (!guard.allowed) {
        if (guard.code === 'ENROLLMENT_SUSPENDED') {
          pushSecurityEvent({
            severity: 'medium',
            alert_type: 'SUSPENDED_ENROLLMENT_REJOIN_BLOCKED',
            attack_category: 'ACCESS_CONTROL',
            description: `Blocked suspended student ${sId} from self-reactivating batch ${bData.id}`,
            ip_address: clientIp,
            endpoint: `/api/batches/${batch_id}/enroll`,
            metadata: { studentId: sId, batchId: bData.id },
            _soarHandled: true
          });
        }
        return res.status(guard.status || 403).json({ success: false, code: guard.code, error: guard.error });
      }

      if (!isAdmin) {
        const joinEligibility = canEnrollViaJoinCode(bData);
        if (!joinEligibility.allowed) {
          if (joinEligibility.code === 'PAID_BATCH_PASSCODE_BLOCKED') {
            paymentSecurityTelemetry.passcodeBypassBlocked += 1;
            pushSecurityEvent({
              severity: 'medium',
              alert_type: 'PAID_BATCH_PASSCODE_BYPASS_ATTEMPT',
              attack_category: 'PAYMENT_BYPASS',
              description: `Blocked direct /enroll bypass attempt against paid batch ${bData.id}`,
              ip_address: clientIp,
              endpoint: `/api/batches/${batch_id}/enroll`,
              metadata: { studentId: sId, batchId: bData.id },
              _soarHandled: true
            });
            return res.status(402).json({
              success: false,
              code: 'PAYMENT_REQUIRED',
              error: joinEligibility.reason
            });
          }
          return res.status(403).json({ success: false, error: joinEligibility.reason });
        }

        if (bData.join_code) {
          const codeCheck = validateJoinCodeExact(join_code);
          if (!codeCheck.valid || !timingSafeStringEqual(codeCheck.code, String(bData.join_code).toUpperCase().trim())) {
            return res.status(403).json({ success: false, error: 'Invalid or missing batch passcode. Access denied.' });
          }
        } else if (!(bData.is_free && String(bData.access_policy || 'passcode').toLowerCase() === 'free')) {
          return res.status(403).json({ success: false, error: 'Enrollment for this batch requires administrator approval or a valid passcode.' });
        }
      }

      const accessSource = isAdmin ? 'admin' : (bData.join_code ? 'passcode' : 'free');
      const expiresAt = bData.access_duration_days
        ? new Date(Date.now() + Number(bData.access_duration_days) * 24 * 60 * 60 * 1000).toISOString()
        : null;

      const saved = await persistBatchEnrollment(supabaseAdmin, {
        student_id: effectiveStudentId,
        batch_id: bData.id,
        status: 'active',
        access_source: accessSource,
        expires_at: expiresAt
      }, { allowTerminalReactivation: isAdmin });
      if (saved.blocked) {
        return res.status(403).json({
          success: false,
          code: 'ENROLLMENT_SUSPENDED',
          error: 'Your enrollment in this batch was suspended or revoked. Contact an administrator.'
        });
      }

      invalidateAccessPolicyCache(effectiveStudentId);
      if (sId !== effectiveStudentId) invalidateAccessPolicyCache(sId);
      invalidateExamAccessCaches?.(null, bData.id);
      return res.status(200).json({ success: true, enrollment: saved.enrollment, batchTitle: bData.title, batchId: bData.id });
    } catch (err) {
      console.error('[Batch Enroll ID] Error:', err.message);
      return res.status(500).json({ success: false, error: 'Enrollment failed.' });
    }
  });

  return router;
}

export default createBatchRoutes;
