/**
 * AegisCBT — Modular Admin Export, Branding, Webhooks & Bulk Import Router
 * Extracted from server.js for clean open-source contributor maintainability.
 */

import express from 'express';
import { createModularRouterLimiter } from '../../../middleware/rateLimiters.js';
import { getPublicBrandingConfig } from '../../../services/brandingService.js';
import { outboundWebhookManager, ALLOWED_WEBHOOK_EVENTS } from '../../../services/outboundWebhookService.js';
import { parseAndValidateStudentsCsv, parseAndValidateQuestionsCsv } from '../../../services/bulkImportService.js';
import { buildInstitutionalBackupBundle, serializeRowsToCsv } from '../../../services/backupExportService.js';
import { parseAndValidateDob } from '../../../services/securityUtils.js';

export function createAdminExportWebhookImportRoutes(deps) {
  const {
    supabaseAdmin,
    isSupabaseConfigured,
    verifyAdminJWT,
    requireSuperAdmin,
    requireStepUp2FA,
    requireAuditReason,
    heavyRequestLimiter,
    extractRealClientIp,
    pushSecurityEvent,
    auditLogQueue,
    encryptStudent,
    computeEmailBlindHash,
    provisionOrLinkStudentAuthUser,
    seedStudentEmailBlindIndex,
    invalidateExamReadCaches,
    uuidRegex
  } = deps;

  const router = express.Router();
  router.use(createModularRouterLimiter('admin_export_router'));
  const stepUp2FaMiddleware = typeof requireStepUp2FA === 'function'
    ? requireStepUp2FA
    : (_req, res) => res.status(503).json({ error: 'Step-up 2FA middleware not configured.' });
  const auditReasonMiddleware = typeof requireAuditReason === 'function'
    ? requireAuditReason
    : (_req, res) => res.status(503).json({ error: 'Audit reason middleware not configured.' });

  const requireStepUpForPiiSnapshot = (req, res, next) => {
    if (String(req.query.includePii || 'false').toLowerCase() === 'true') {
      return stepUp2FaMiddleware(req, res, () => auditReasonMiddleware(req, res, next));
    }
    return next();
  };

  // INSTITUTIONAL DATA EXPORT & BACKUP SNAPSHOT ROUTES
  router.get('/admin/export/snapshot', verifyAdminJWT, requireSuperAdmin, requireStepUpForPiiSnapshot, heavyRequestLimiter, async (req, res) => {
    if (!isSupabaseConfigured) {
      return res.status(503).json({ error: 'Database is not configured.' });
    }
    try {
      const includePii = String(req.query.includePii || 'false').toLowerCase() === 'true';
      const [examsRes, questionsRes, studentsRes, resultsRes, eventsRes, auditRes] = await Promise.all([
        supabaseAdmin.from('exams').select('*').limit(5000),
        supabaseAdmin.from('questions').select('*').limit(25000),
        supabaseAdmin.from('students').select('id, application_id, roll_no, status, full_name, email, created_at').limit(25000),
        supabaseAdmin.from('exam_results').select('*').limit(50000),
        supabaseAdmin.from('proctoring_events').select('*').limit(50000),
        supabaseAdmin.from('signed_audit_logs').select('*').order('created_at', { ascending: true }).limit(25000)
      ]);

      const bundle = buildInstitutionalBackupBundle({
        orgName: process.env.ORG_NAME || 'AegisCBT',
        exportedBy: req.user?.email || req.user?.id || 'super_admin',
        includePii,
        tables: {
          exams: examsRes.data || [],
          questions: questionsRes.data || [],
          students: studentsRes.data || [],
          exam_results: resultsRes.data || [],
          proctoring_events: eventsRes.data || [],
          signed_audit_logs: auditRes.data || []
        }
      });

      auditLogQueue.enqueue({
        eventType: 'ADMIN_BACKUP_SNAPSHOT_EXPORT',
        description: `Institutional snapshot exported (includePii=${includePii}, tables=${Object.keys(bundle.tables).length}, manifest=${bundle.manifest.manifestSha256.slice(0, 16)})`,
        userId: req.user?.id || null,
        ip: String(req.realIp || req.ip || 'Unknown'),
        userAgent: req.headers['user-agent'] || 'Unknown'
      }, supabaseAdmin).catch(() => {});

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="aegiscbt-backup-${new Date().toISOString().slice(0, 10)}.json"`);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(bundle);
    } catch (err) {
      console.error('[Backup Snapshot Export Error]:', err.message);
      return res.status(500).json({ error: 'Failed to export institutional backup snapshot.' });
    }
  });

  router.get('/admin/export/results-csv/:examId', verifyAdminJWT, requireSuperAdmin, stepUp2FaMiddleware, auditReasonMiddleware, heavyRequestLimiter, async (req, res) => {
    if (!isSupabaseConfigured) {
      return res.status(503).json({ error: 'Database is not configured.' });
    }
    try {
      const examId = String(req.params.examId || '').trim();
      if (!examId || !uuidRegex.test(examId)) {
        return res.status(400).json({ error: 'Valid examId UUID is required.' });
      }

      const { data: results, error } = await supabaseAdmin
        .from('exam_results')
        .select('id, student_id, exam_id, status, total_score, total_marks, percentage, correct_count, wrong_count, unattempted_count, started_at, submitted_at, marks_adjustments')
        .eq('exam_id', examId)
        .order('submitted_at', { ascending: false })
        .limit(25000);

      if (error) throw error;

      const rows = (results || []).map((r) => ({
        result_id: r.id,
        student_id: r.student_id,
        exam_id: r.exam_id,
        status: r.status,
        total_score: r.total_score,
        total_marks: r.total_marks,
        percentage: r.percentage,
        correct_count: r.correct_count,
        wrong_count: r.wrong_count,
        unattempted_count: r.unattempted_count,
        review_risk_score: r.marks_adjustments?.ai_risk_score ?? 0,
        last_signal: r.marks_adjustments?.last_violation ?? '',
        started_at: r.started_at,
        submitted_at: r.submitted_at
      }));

      const csv = serializeRowsToCsv(rows, [
        'result_id', 'student_id', 'exam_id', 'status', 'total_score', 'total_marks',
        'percentage', 'correct_count', 'wrong_count', 'unattempted_count',
        'review_risk_score', 'last_signal', 'started_at', 'submitted_at'
      ]);

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="exam-results-${examId.replace(/[^a-zA-Z0-9_-]/g, '')}.csv"`);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).send(csv);
    } catch (err) {
      console.error('[Results CSV Export Error]:', err.message);
      return res.status(500).json({ error: 'Failed to export exam results CSV.' });
    }
  });

  // WHITE-LABEL INSTITUTIONAL BRANDING (PUBLIC, SANITIZED)
  router.get('/public/branding', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({
      success: true,
      branding: getPublicBrandingConfig()
    });
  });

  // SSRF-PROTECTED PERSISTENT OUTBOUND WEBHOOKS
  router.get('/admin/webhooks', verifyAdminJWT, requireSuperAdmin, (_req, res) => {
    return res.status(200).json({
      success: true,
      endpoints: outboundWebhookManager.listEndpoints(),
      stats: outboundWebhookManager.getStats(),
      allowedEvents: ALLOWED_WEBHOOK_EVENTS
    });
  });

  router.post('/admin/webhooks', verifyAdminJWT, requireSuperAdmin, stepUp2FaMiddleware, auditReasonMiddleware, async (req, res) => {
    try {
      const { name, url, events, secret } = req.body || {};
      const result = await outboundWebhookManager.registerEndpointPersistent({
        name,
        url,
        events,
        secret,
        createdBy: req.user?.email || req.user?.id || 'super_admin'
      });
      const clientIp = String(req.realIp || extractRealClientIp(req) || 'Unknown');

      if (!result.ok) {
        pushSecurityEvent({
          ip: clientIp,
          alert_type: 'WEBHOOK_REGISTRATION_REJECTED',
          attack_category: 'SSRF_DEFENSE',
          severity: 'medium',
          threat_score: 45,
          description: `Rejected webhook registration (${result.error})`,
          endpoint: '/api/admin/webhooks',
          method: 'POST',
          user_agent: req.headers['user-agent'] || 'Unknown',
          metadata: { actor: req.user?.email || req.user?.id || 'super_admin' },
          _soarHandled: true
        });
        return res.status(400).json({ error: result.error });
      }

      auditLogQueue.enqueue({
        eventType: 'WEBHOOK_ENDPOINT_REGISTERED',
        description: `Registered webhook "${result.endpoint.name}" (${result.endpoint.url}) for [${result.endpoint.events.join(', ')}]`,
        userId: req.user?.id || null,
        ip: clientIp,
        userAgent: req.headers['user-agent'] || 'Unknown'
      }, supabaseAdmin).catch(() => {});

      return res.status(201).json({
        success: true,
        endpoint: result.endpoint,
        signingSecret: result.signingSecret
      });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to register webhook endpoint.' });
    }
  });

  router.delete('/admin/webhooks/:id', verifyAdminJWT, requireSuperAdmin, stepUp2FaMiddleware, auditReasonMiddleware, async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid webhook endpoint ID format.' });
    }
    const removed = await outboundWebhookManager.removeEndpointPersistent(id);
    if (!removed) return res.status(404).json({ error: 'Webhook endpoint not found.' });

    auditLogQueue.enqueue({
      eventType: 'WEBHOOK_ENDPOINT_REMOVED',
      description: `Removed webhook endpoint ${id}`,
      userId: req.user?.id || null,
      ip: String(req.realIp || extractRealClientIp(req) || 'Unknown'),
      userAgent: req.headers['user-agent'] || 'Unknown'
    }, supabaseAdmin).catch(() => {});

    return res.status(200).json({ success: true, removedId: id });
  });

  router.post('/admin/webhooks/:id/test', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(id)) {
        return res.status(400).json({ error: 'Invalid webhook endpoint ID format.' });
      }
      const target = outboundWebhookManager.endpoints.get(id);
      if (!target) return res.status(404).json({ error: 'Webhook endpoint not found.' });

      const delivery = await outboundWebhookManager.deliverToEndpoint(target, 'webhook.test', {
        triggeredBy: req.user?.email || req.user?.id || 'super_admin',
        message: 'AegisCBT signed webhook verification ping'
      });
      return res.status(delivery.ok ? 200 : 502).json({
        success: delivery.ok,
        delivery
      });
    } catch (err) {
      return res.status(500).json({ error: 'Webhook test delivery failed.' });
    }
  });

  // SECURE BULK CSV IMPORTER
  router.post('/admin/import/preview', verifyAdminJWT, (req, res) => {
    try {
      const type = String(req.body?.type || '').trim().toLowerCase();
      const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
      if (!csvText.trim()) {
        return res.status(400).json({ error: 'csvText is required.' });
      }
      if (type !== 'students' && type !== 'questions') {
        return res.status(400).json({ error: 'type must be "students" or "questions".' });
      }

      const parsed = type === 'students'
        ? parseAndValidateStudentsCsv(csvText)
        : parseAndValidateQuestionsCsv(csvText);

      return res.status(200).json({
        success: true,
        type,
        ok: parsed.ok,
        error: parsed.error || null,
        totalRows: parsed.totalRows || 0,
        validCount: parsed.validCount || 0,
        errorCount: parsed.errorCount || 0,
        previewRows: (parsed.validRows || []).slice(0, 25),
        errors: (parsed.errors || []).slice(0, 50)
      });
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'Failed to parse CSV payload.' });
    }
  });

  router.post('/admin/import/commit', verifyAdminJWT, heavyRequestLimiter, async (req, res) => {
    if (!isSupabaseConfigured) {
      return res.status(503).json({ error: 'Database is not configured.' });
    }
    try {
      const type = String(req.body?.type || '').trim().toLowerCase();
      const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
      const examId = String(req.body?.examId || '').trim();
      if (!csvText.trim()) return res.status(400).json({ error: 'csvText is required.' });
      if (type !== 'students' && type !== 'questions') {
        return res.status(400).json({ error: 'type must be "students" or "questions".' });
      }
      if (type === 'questions' && (!examId || !uuidRegex.test(examId))) {
        return res.status(400).json({ error: 'Valid examId UUID is required when importing questions.' });
      }

      const parsed = type === 'students'
        ? parseAndValidateStudentsCsv(csvText)
        : parseAndValidateQuestionsCsv(csvText);

      if (!parsed.ok || parsed.validRows.length === 0) {
        return res.status(400).json({
          error: parsed.error || `CSV contains ${parsed.errorCount || 0} invalid rows; fix errors before committing.`,
          errors: (parsed.errors || []).slice(0, 50)
        });
      }

      let insertedCount = 0;
      if (type === 'students') {
        const payload = [];
        for (const row of parsed.validRows) {
          const cleanEmail = row.email ? String(row.email).trim().toLowerCase() : '';
          let cleanDob = row.dob || null;
          if (cleanDob) {
            const parsedDob = parseAndValidateDob(cleanDob);
            cleanDob = parsedDob.valid ? parsedDob.iso : null;
          }
          const { data: existingByAppId } = await supabaseAdmin
            .from('students')
            .select('id')
            .eq('application_id', row.application_id)
            .maybeSingle();

          let authUserId = existingByAppId?.id || null;
          if (!authUserId && cleanEmail) {
            const authProv = await provisionOrLinkStudentAuthUser({
              email: cleanEmail,
              applicationId: row.application_id
            });
            if (authProv.ok && authProv.authUserId) {
              authUserId = authProv.authUserId;
            }
          }

          const record = {
            ...(authUserId ? { id: authUserId } : {}),
            full_name: row.full_name,
            application_id: row.application_id,
            roll_no: row.application_id,
            email: cleanEmail,
            ...(cleanEmail && typeof computeEmailBlindHash === 'function' ? { email_blind_hash: computeEmailBlindHash(cleanEmail) } : {}),
            date_of_birth: cleanDob,
            phone: row.phone ? String(row.phone).trim() : '',
            status: 'active'
          };
          payload.push({ cleanEmail, encrypted: encryptStudent(record) });
        }

        const { data: inserted, error: insertErr } = await supabaseAdmin
          .from('students')
          .upsert(payload.map((p) => p.encrypted), { onConflict: 'application_id' })
          .select('id, application_id');
        if (insertErr) throw insertErr;
        const insertedList = Array.isArray(inserted) ? inserted : [];
        insertedCount = insertedList.length || payload.length;
        const idByAppId = new Map(insertedList.map((r) => [r.application_id, r.id]));
        for (const item of payload) {
          const sid = idByAppId.get(item.encrypted.application_id) || item.encrypted.id;
          if (item.cleanEmail && sid) seedStudentEmailBlindIndex(item.cleanEmail, sid);
        }
      } else {
        const { data: examExists } = await supabaseAdmin
          .from('exams')
          .select('id')
          .eq('id', examId)
          .maybeSingle();
        if (!examExists) {
          return res.status(404).json({ error: 'Target exam not found.' });
        }
        const payload = parsed.validRows.map((row) => ({
          exam_id: examId,
          question_text: row.question_text,
          question_type: row.question_type,
          options: row.options,
          correct_answer: row.correct_answer,
          positive_marks: row.positive_marks,
          negative_marks: row.negative_marks,
          topic: row.topic,
          order_index: row.order_index
        }));
        const { data: inserted, error: insertErr } = await supabaseAdmin
          .from('questions')
          .insert(payload)
          .select('id');
        if (insertErr) throw insertErr;
        insertedCount = Array.isArray(inserted) ? inserted.length : payload.length;
        if (typeof invalidateExamReadCaches === 'function') {
          await invalidateExamReadCaches(examId).catch(() => {});
        }
      }

      const clientIp = String(req.realIp || extractRealClientIp(req) || 'Unknown');
      auditLogQueue.enqueue({
        eventType: 'BULK_CSV_IMPORT_COMMITTED',
        description: `Imported ${insertedCount} ${type} rows${examId ? ` into exam ${examId}` : ''}`,
        userId: req.user?.id || null,
        ip: clientIp,
        userAgent: req.headers['user-agent'] || 'Unknown'
      }, supabaseAdmin).catch(() => {});

      outboundWebhookManager.emit('bulk.imported', {
        type,
        examId: examId || null,
        insertedCount,
        actor: req.user?.email || req.user?.id || 'admin'
      }).catch(() => {});

      return res.status(200).json({
        success: true,
        type,
        examId: examId || null,
        insertedCount
      });
    } catch (err) {
      console.error('[Bulk CSV Import Commit Error]:', err.message);
      return res.status(500).json({ error: 'Bulk CSV import failed.' });
    }
  });

  return router;
}
