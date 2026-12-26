/**
 * HRTA Portal — Transactional Notification Outbox Service
 * Decouples database transactions from external email dispatch (Resend/SMTP).
 */

import { escapeHtml } from './securityUtils.js';
import {
  acquireDistributedLease,
  acquireFencedLeaseStatus,
  createLeaseHeartbeat,
  createLeaseOwnerToken,
  isBackgroundWorkersEnabled,
  releaseDistributedLease
} from './distributedStore.js';

const FALLBACK_PORT = process.env.DEFAULT_APP_PORT || process.env.PORT || '3000';
const DEFAULT_PORTAL_URL = (process.env.PRIMARY_DOMAIN || process.env.FRONTEND_URL || `http://localhost:${FALLBACK_PORT}`).replace(/\/+$/, '');
const DEFAULT_DOMAIN_LABEL = DEFAULT_PORTAL_URL.replace(/^https?:\/\//i, '');
const DEFAULT_ORG_NAME = process.env.ORG_NAME || process.env.INSTITUTE_NAME || 'HRTA AEGIS';
const DEFAULT_SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || process.env.INSTITUTE_SUPPORT_EMAIL || `support@${DEFAULT_DOMAIN_LABEL.split(':')[0]}`;
const DEFAULT_SECURITY_EMAIL = process.env.SECURITY_EMAIL || `security@${DEFAULT_DOMAIN_LABEL.split(':')[0]}`;

function sanitizePortalUrl(rawUrl) {
  const candidate = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (/^https?:\/\//i.test(candidate)) {
    return escapeHtml(candidate);
  }
  return escapeHtml(DEFAULT_PORTAL_URL);
}

const TEMPLATES = {
  STUDENT_APPLICATION_OTP: ({ otp }) => ({
    subject: `${DEFAULT_ORG_NAME} — Student Application Verification Code`,
    html: `
      <div style="background: #0f172a; padding: 40px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f8fafc;">
        <div style="max-width: 520px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5);">
          <div style="background: linear-gradient(135deg, #0284c7, #0369a1); padding: 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 2px; color: #ffffff; text-transform: uppercase;">${escapeHtml(DEFAULT_ORG_NAME)}</h1>
            <p style="margin: 4px 0 0 0; font-size: 11px; font-weight: 600; color: #bae6fd; letter-spacing: 1px; text-transform: uppercase;">Excellence in Assessment</p>
          </div>
          <div style="padding: 32px 24px;">
            <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Hello,</p>
            <p style="font-size: 14px; color: #94a3b8; line-height: 1.6;">Thank you for initiating your application for Student Access. Use the One-Time Password (OTP) below to verify your email address:</p>
            <div style="text-align: center; margin: 28px 0;">
              <div style="display: inline-block; background: #0b1324; border: 1px solid #0284c7; padding: 16px 36px; border-radius: 8px;">
                <span style="font-family: 'Courier New', monospace; font-size: 34px; font-weight: 900; letter-spacing: 8px; color: #38bdf8;">${escapeHtml(otp)}</span>
              </div>
            </div>
            <p style="font-size: 12px; color: #f87171; text-align: center; font-weight: bold; margin-bottom: 0;">⏳ This verification code is valid for <strong>2 minutes</strong>. Do not share this code with anyone.</p>
          </div>
          <div style="background: #0b1324; padding: 14px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #475569;">
            © ${escapeHtml(DEFAULT_ORG_NAME)} • ${escapeHtml(DEFAULT_PORTAL_URL)}
          </div>
        </div>
      </div>
    `
  }),

  STUDENT_APPLICATION_RECEIVED: ({ fullName, applicationRef, targetExam }) => ({
    subject: `Application Received: ${String(applicationRef || '').replace(/[\r\n]/g, '')} — ${DEFAULT_ORG_NAME}`,
    html: `
      <div style="background: #0f172a; padding: 40px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f8fafc;">
        <div style="max-width: 520px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5);">
          <div style="background: linear-gradient(135deg, #0284c7, #0369a1); padding: 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 2px; color: #ffffff; text-transform: uppercase;">${escapeHtml(DEFAULT_ORG_NAME)}</h1>
            <p style="margin: 4px 0 0 0; font-size: 11px; font-weight: 600; color: #bae6fd; letter-spacing: 1px; text-transform: uppercase;">Application Under Review</p>
          </div>
          <div style="padding: 32px 24px;">
            <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Dear <strong>${escapeHtml(fullName || 'Applicant')}</strong>,</p>
            <p style="font-size: 14px; color: #94a3b8; line-height: 1.6;">Your application for Student Access has been successfully submitted and verified. It is currently placed in queue for administrative review.</p>
            <div style="background: #0b1324; border: 1px solid #1e3a8a; border-radius: 8px; padding: 16px; margin: 24px 0;">
              <div style="font-size: 11px; text-transform: uppercase; color: #60a5fa; font-weight: bold; letter-spacing: 1px;">Application Reference Number</div>
              <div style="font-size: 20px; font-weight: 800; font-family: monospace; color: #f8fafc; margin-top: 4px;">${escapeHtml(applicationRef)}</div>
              ${targetExam ? `<div style="font-size: 12px; color: #94a3b8; margin-top: 8px;">Target Exam: <strong style="color: #cbd5e1;">${escapeHtml(targetExam)}</strong></div>` : ''}
            </div>
            <p style="font-size: 13px; color: #94a3b8; line-height: 1.6;">You will receive an official notification as soon as your application is evaluated. Please save your Application Reference Number for reference.</p>
          </div>
          <div style="background: #0b1324; padding: 14px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #475569;">
            © ${escapeHtml(DEFAULT_ORG_NAME)} • ${escapeHtml(DEFAULT_SUPPORT_EMAIL)}
          </div>
        </div>
      </div>
    `
  }),

  STUDENT_APPLICATION_APPROVED: ({ fullName, applicationId, portalUrl = DEFAULT_PORTAL_URL }) => {
    const safePortalUrl = sanitizePortalUrl(portalUrl);
    const safeAppId = escapeHtml(applicationId);
    return {
      subject: `Welcome — Access Approved (ID: ${String(applicationId || '').replace(/[\r\n]/g, '')})`,
      html: `
      <div style="background: #0f172a; padding: 40px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f8fafc;">
        <div style="max-width: 540px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5);">
          <div style="background: linear-gradient(135deg, #059669, #047857); padding: 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 2px; color: #ffffff; text-transform: uppercase;">${escapeHtml(DEFAULT_ORG_NAME)}</h1>
            <p style="margin: 4px 0 0 0; font-size: 11px; font-weight: 600; color: #a7f3d0; letter-spacing: 1px; text-transform: uppercase;">Access Approved</p>
          </div>
          <div style="padding: 32px 24px;">
            <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Congratulations <strong>${escapeHtml(fullName || 'Candidate')}</strong>,</p>
            <p style="font-size: 14px; color: #94a3b8; line-height: 1.6;">Your application for Student Access has been <strong>approved</strong> by the administration. Your candidate profile has been activated.</p>
            
            <div style="background: rgba(6, 78, 59, 0.35); border: 1px solid #059669; border-radius: 8px; padding: 20px; margin: 24px 0; text-align: center;">
              <div style="font-size: 11px; text-transform: uppercase; color: #34d399; font-weight: bold; letter-spacing: 1px;">Your Official Application ID</div>
              <div style="font-size: 26px; font-weight: 900; font-family: monospace; color: #ffffff; margin-top: 6px; letter-spacing: 2px;">${safeAppId}</div>
            </div>

            <h3 style="font-size: 13px; font-weight: bold; text-transform: uppercase; color: #e2e8f0; letter-spacing: 0.5px; margin-bottom: 8px;">How to Log In:</h3>
            <ol style="font-size: 13px; color: #94a3b8; line-height: 1.7; padding-left: 20px; margin-top: 0;">
              <li>Navigate to <a href="${safePortalUrl}" style="color: #38bdf8; text-decoration: none;">${safePortalUrl}</a> and click <strong>Student Login</strong>.</li>
              <li>Enter your <strong>Application ID</strong> (<code style="color: #67e8f9;">${safeAppId}</code>) and your registered <strong>Date of Birth</strong>.</li>
              <li>Complete identity verification via the secure <strong>Email OTP</strong> sent to this address.</li>
            </ol>

            <div style="background: #0f172a; border-radius: 6px; padding: 12px; border-left: 3px solid #f59e0b; margin-top: 20px;">
              <p style="font-size: 11px; color: #cbd5e1; margin: 0;">🔒 <em>Security Notice: We will never ask for your passwords or OTPs. Keep your login credentials confidential.</em></p>
            </div>
          </div>
          <div style="background: #0b1324; padding: 14px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #475569;">
            © ${escapeHtml(DEFAULT_ORG_NAME)} • ${escapeHtml(DEFAULT_PORTAL_URL)}
          </div>
        </div>
      </div>
    `
    };
  },

  STUDENT_APPLICATION_REJECTED: ({ fullName, reason }) => ({
    subject: `${DEFAULT_ORG_NAME} — Student Application Status Update`,
    html: `
      <div style="background: #0f172a; padding: 40px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f8fafc;">
        <div style="max-width: 520px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5);">
          <div style="background: linear-gradient(135deg, #475569, #334155); padding: 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 2px; color: #ffffff; text-transform: uppercase;">${escapeHtml(DEFAULT_ORG_NAME)}</h1>
            <p style="margin: 4px 0 0 0; font-size: 11px; font-weight: 600; color: #cbd5e1; letter-spacing: 1px; text-transform: uppercase;">Application Status Notice</p>
          </div>
          <div style="padding: 32px 24px;">
            <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Dear <strong>${escapeHtml(fullName || 'Applicant')}</strong>,</p>
            <p style="font-size: 14px; color: #94a3b8; line-height: 1.6;">Thank you for your interest in ${escapeHtml(DEFAULT_ORG_NAME)}. Following administrative review, we regret to inform you that your application for student access could not be approved at this time.</p>
            
            <div style="background: #450a0a; border: 1px solid #991b1b; border-radius: 8px; padding: 16px; margin: 20px 0;">
              <div style="font-size: 11px; text-transform: uppercase; color: #fca5a5; font-weight: bold;">Review Reason</div>
              <div style="font-size: 13px; color: #fee2e2; margin-top: 4px; line-height: 1.5;">${escapeHtml(reason || 'Eligibility criteria not met.')}</div>
            </div>

            <p style="font-size: 13px; color: #94a3b8; line-height: 1.6;">If you believe this decision was made in error or if your circumstances have changed, you may contact our support desk at <a href="mailto:${escapeHtml(DEFAULT_SUPPORT_EMAIL)}" style="color: #38bdf8; text-decoration: none;">${escapeHtml(DEFAULT_SUPPORT_EMAIL)}</a>.</p>
          </div>
          <div style="background: #0b1324; padding: 14px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #475569;">
            © ${escapeHtml(DEFAULT_ORG_NAME)} • ${escapeHtml(DEFAULT_SUPPORT_EMAIL)}
          </div>
        </div>
      </div>
    `
  }),

  STUDENT_LOGIN_OTP: ({ otp, expiresInMinutes = 5 }) => ({
    subject: `${DEFAULT_ORG_NAME} — Student Login Verification Code`,
    html: `
      <div style="background: #0f172a; padding: 40px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f8fafc;">
        <div style="max-width: 520px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5);">
          <div style="background: linear-gradient(135deg, #0284c7, #0369a1); padding: 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 2px; color: #ffffff; text-transform: uppercase;">${escapeHtml(DEFAULT_ORG_NAME)}</h1>
            <p style="margin: 4px 0 0 0; font-size: 11px; font-weight: 600; color: #bae6fd; letter-spacing: 1px; text-transform: uppercase;">Authentication Service</p>
          </div>
          <div style="padding: 32px 24px;">
            <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Hello Candidate,</p>
            <p style="font-size: 14px; color: #94a3b8; line-height: 1.6;">Your One-Time Password (OTP) for secure login access to the Student Portal is:</p>
            <div style="text-align: center; margin: 28px 0;">
              <div style="display: inline-block; background: #0b1324; border: 1px solid #0284c7; padding: 16px 36px; border-radius: 8px;">
                <span style="font-family: 'Courier New', monospace; font-size: 34px; font-weight: 900; letter-spacing: 8px; color: #38bdf8;">${escapeHtml(otp)}</span>
              </div>
            </div>
            <p style="font-size: 12px; color: #64748b; text-align: center; margin-bottom: 0;">Valid for <strong>${escapeHtml(expiresInMinutes)} minutes</strong>. If you did not request this login code, please contact <a href="mailto:${escapeHtml(DEFAULT_SUPPORT_EMAIL)}" style="color: #38bdf8; text-decoration: none;">${escapeHtml(DEFAULT_SUPPORT_EMAIL)}</a> immediately.</p>
          </div>
          <div style="background: #0b1324; padding: 14px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #475569;">
            © ${escapeHtml(DEFAULT_ORG_NAME)} • ${escapeHtml(DEFAULT_PORTAL_URL)}
          </div>
        </div>
      </div>
    `
  }),

  EXAM_ASSIGNED: ({ studentName, examTitle, examDate, durationMinutes }) => ({
    subject: `New Examination Assigned: ${String(examTitle || '').replace(/[\r\n]/g, '')} — ${DEFAULT_ORG_NAME}`,
    html: `
      <div style="background: #0f172a; padding: 40px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f8fafc;">
        <div style="max-width: 520px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5);">
          <div style="background: linear-gradient(135deg, #0284c7, #0369a1); padding: 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 2px; color: #ffffff; text-transform: uppercase;">${escapeHtml(DEFAULT_ORG_NAME)}</h1>
            <p style="margin: 4px 0 0 0; font-size: 11px; font-weight: 600; color: #bae6fd; letter-spacing: 1px; text-transform: uppercase;">Examination Notice</p>
          </div>
          <div style="padding: 32px 24px;">
            <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Dear <strong>${escapeHtml(studentName || 'Candidate')}</strong>,</p>
            <p style="font-size: 14px; color: #94a3b8; line-height: 1.6;">A new examination has been scheduled and assigned to your candidate portal:</p>
            <div style="background: #0b1324; border: 1px solid #0284c7; border-radius: 8px; padding: 18px; margin: 20px 0;">
              <div style="font-size: 16px; font-weight: bold; color: #38bdf8;">${escapeHtml(examTitle)}</div>
              ${examDate ? `<div style="font-size: 13px; color: #94a3b8; margin-top: 6px;">Schedule: <strong style="color: #f8fafc;">${escapeHtml(examDate)}</strong></div>` : ''}
              ${durationMinutes ? `<div style="font-size: 13px; color: #94a3b8; margin-top: 4px;">Duration: <strong style="color: #f8fafc;">${escapeHtml(durationMinutes)} Minutes</strong></div>` : ''}
            </div>
            <p style="font-size: 13px; color: #94a3b8; line-height: 1.6;">Please log into your dashboard before the scheduled start time to complete system and camera checks.</p>
          </div>
          <div style="background: #0b1324; padding: 14px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #475569;">
            © ${escapeHtml(DEFAULT_ORG_NAME)} • ${escapeHtml(DEFAULT_PORTAL_URL)}
          </div>
        </div>
      </div>
    `
  }),

  EXAM_REMINDER: ({ studentName, examTitle, startTime }) => ({
    subject: `Reminder: Upcoming Exam — ${String(examTitle || '').replace(/[\r\n]/g, '')} — ${DEFAULT_ORG_NAME}`,
    html: `
      <div style="background: #0f172a; padding: 40px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f8fafc;">
        <div style="max-width: 520px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden;">
          <div style="background: linear-gradient(135deg, #d97706, #b45309); padding: 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 2px; color: #ffffff; text-transform: uppercase;">${escapeHtml(DEFAULT_ORG_NAME)}</h1>
            <p style="margin: 4px 0 0 0; font-size: 11px; font-weight: 600; color: #fde68a; letter-spacing: 1px; text-transform: uppercase;">Upcoming Exam Alert</p>
          </div>
          <div style="padding: 32px 24px;">
            <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Dear <strong>${escapeHtml(studentName || 'Candidate')}</strong>,</p>
            <p style="font-size: 14px; color: #94a3b8; line-height: 1.6;">This is an automated reminder that your scheduled test <strong>${escapeHtml(examTitle)}</strong> commences shortly${startTime ? ` at <strong>${escapeHtml(startTime)}</strong>` : ''}.</p>
            <p style="font-size: 13px; color: #94a3b8; line-height: 1.6;">Please ensure a stable internet connection and access to a functioning camera for AI proctoring.</p>
          </div>
          <div style="background: #0b1324; padding: 14px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #475569;">
            © ${escapeHtml(DEFAULT_ORG_NAME)} • ${escapeHtml(DEFAULT_PORTAL_URL)}
          </div>
        </div>
      </div>
    `
  }),

  RESULT_AVAILABLE: ({ studentName, examTitle, score, percentage, verificationUrl }) => {
    const safeUrl = verificationUrl ? sanitizePortalUrl(verificationUrl) : '';
    return {
      subject: `Scorecard Published: ${String(examTitle || '').replace(/[\r\n]/g, '')} — ${DEFAULT_ORG_NAME}`,
      html: `
      <div style="background: #0f172a; padding: 40px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f8fafc;">
        <div style="max-width: 520px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden;">
          <div style="background: linear-gradient(135deg, #059669, #047857); padding: 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 2px; color: #ffffff; text-transform: uppercase;">${escapeHtml(DEFAULT_ORG_NAME)}</h1>
            <p style="margin: 4px 0 0 0; font-size: 11px; font-weight: 600; color: #a7f3d0; letter-spacing: 1px; text-transform: uppercase;">Assessment Result</p>
          </div>
          <div style="padding: 32px 24px;">
            <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Dear <strong>${escapeHtml(studentName || 'Candidate')}</strong>,</p>
            <p style="font-size: 14px; color: #94a3b8; line-height: 1.6;">The official scorecard for your examination <strong>${escapeHtml(examTitle)}</strong> is now verified and available on your student dashboard.</p>
            ${score !== undefined && score !== null ? `
            <div style="background: #0b1324; border: 1px solid #059669; border-radius: 8px; padding: 18px; margin: 20px 0; text-align: center;">
              <div style="font-size: 12px; text-transform: uppercase; color: #34d399; font-weight: bold;">Verified Score</div>
              <div style="font-size: 28px; font-weight: 900; color: #ffffff; margin-top: 4px;">${escapeHtml(score)} ${percentage !== undefined && percentage !== null ? `(${escapeHtml(percentage)}%)` : ''}</div>
            </div>` : ''}
            ${safeUrl ? `
            <div style="text-align: center; margin: 22px 0;">
              <a href="${safeUrl}" style="display: inline-block; background: #059669; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 13px; padding: 12px 24px; border-radius: 8px;">Verify Official Scorecard</a>
            </div>` : ''}
            <p style="font-size: 13px; color: #94a3b8; line-height: 1.6;">Log in to your account at <a href="${escapeHtml(DEFAULT_PORTAL_URL)}" style="color: #38bdf8; text-decoration: none;">${escapeHtml(DEFAULT_DOMAIN_LABEL)}</a> to view your full topic-wise analytics and download your verified scorecard.</p>
          </div>
          <div style="background: #0b1324; padding: 14px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #475569;">
            © ${escapeHtml(DEFAULT_ORG_NAME)} • ${escapeHtml(DEFAULT_PORTAL_URL)}
          </div>
        </div>
      </div>
    `
    };
  },

  SECURITY_NOTIFICATION: ({ title, description, time }) => ({
    subject: `Security Alert: ${String(title || 'Account Notice').replace(/[\r\n]/g, '')} — ${DEFAULT_ORG_NAME}`,
    html: `
      <div style="background: #0f172a; padding: 40px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f8fafc;">
        <div style="max-width: 520px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden;">
          <div style="background: linear-gradient(135deg, #dc2626, #991b1b); padding: 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 2px; color: #ffffff; text-transform: uppercase;">${escapeHtml(DEFAULT_ORG_NAME)}</h1>
            <p style="margin: 4px 0 0 0; font-size: 11px; font-weight: 600; color: #fecaca; letter-spacing: 1px; text-transform: uppercase;">Security Notice</p>
          </div>
          <div style="padding: 32px 24px;">
            <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Security Alert,</p>
            <p style="font-size: 14px; color: #fca5a5; line-height: 1.6;">${escapeHtml(description || 'A critical security action was recorded on your account.')}</p>
            ${time ? `<p style="font-size: 12px; color: #94a3b8;">Timestamp: <strong>${escapeHtml(time)}</strong></p>` : ''}
            <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin-top: 20px;">If this activity was not initiated by you, please reach out to Security immediately at <a href="mailto:${escapeHtml(DEFAULT_SECURITY_EMAIL)}" style="color: #38bdf8; text-decoration: none;">${escapeHtml(DEFAULT_SECURITY_EMAIL)}</a>.</p>
          </div>
          <div style="background: #0b1324; padding: 14px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #475569;">
            © ${escapeHtml(DEFAULT_ORG_NAME)} • ${escapeHtml(DEFAULT_SECURITY_EMAIL)}
          </div>
        </div>
      </div>
    `
  })
};

let workerRunning = false;
let workerTimer = null;
let registeredSendEmailFn = null;

/**
 * Enqueue a notification into the durable outbox table
 */
export async function enqueueNotification({ supabaseAdmin, recipientEmail, templateType, payload, sendEmailFn = null }) {
  if (!recipientEmail || !templateType) {
    throw new Error('Recipient email and template type are required to enqueue notification.');
  }

  const cleanEmail = recipientEmail.trim().toLowerCase();

  const { data, error } = await supabaseAdmin
    .from('notification_outbox')
    .insert({
      recipient_email: cleanEmail,
      template_type: templateType,
      payload: payload || {},
      status: 'PENDING',
      attempts: 0,
      next_retry_at: new Date().toISOString()
    })
    .select('id')
    .single();

  if (error) {
    console.error('[Outbox] Failed to enqueue notification:', error.message);
    throw error;
  }

  // Trigger worker asynchronously ONLY when a real email sender is registered/provided
  const activeSender = typeof sendEmailFn === 'function' ? sendEmailFn : registeredSendEmailFn;
  if (typeof activeSender === 'function') {
    setImmediate(() => {
      processOutboxBatch(supabaseAdmin, activeSender).catch(err => {
        console.warn('[Outbox] Immediate process trigger warning:', err.message);
      });
    });
  }

  return data?.id;
}

const OUTBOX_BATCH_LIMIT = 50;
const OUTBOX_CONCURRENCY = 10;

async function processOutboxItem({ item, now, supabaseAdmin, activeSendEmailFn, heartbeat = null }) {
  let claimedAttempts = 0;
  try {
    if (heartbeat?.lost) {
      return;
    }
    const itemMaxAttempts = Number.isFinite(Number(item.max_attempts)) && Number(item.max_attempts) > 0
      ? Number(item.max_attempts)
      : 5;
    if ((item.attempts || 0) >= itemMaxAttempts) {
      // Permanently mark as terminal FAILED with null next_retry_at so it is never re-queried
      await supabaseAdmin
        .from('notification_outbox')
        .update({ status: 'FAILED', next_retry_at: null })
        .eq('id', item.id)
        .eq('attempts', item.attempts || 0);
      return;
    }

    // Atomic row claim with 5-minute visibility lease and incremented attempt counter
    claimedAttempts = (item.attempts || 0) + 1;
    const processingLeaseUntil = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const { data: claimedRows, error: claimErr } = await supabaseAdmin
      .from('notification_outbox')
      .update({
        status: 'PROCESSING',
        attempts: claimedAttempts,
        next_retry_at: processingLeaseUntil
      })
      .eq('id', item.id)
      .in('status', ['PENDING', 'FAILED', 'PROCESSING'])
      .lte('next_retry_at', now)
      .select('id');

    if (claimErr || !claimedRows || claimedRows.length === 0) {
      return; // Already claimed by another worker/replica
    }

    if (heartbeat?.lost) {
      return;
    }

    const templateBuilder = TEMPLATES[item.template_type];
    if (!templateBuilder) {
      throw new Error(`Unknown outbox template type: ${item.template_type}`);
    }

    const emailContent = templateBuilder(item.payload || {});

    await activeSendEmailFn({
      to: item.recipient_email,
      subject: emailContent.subject,
      html: emailContent.html,
      fromName: 'HRTA',
      type: 'student',
      isOtp: item.template_type === 'STUDENT_APPLICATION_OTP' || item.template_type === 'STUDENT_LOGIN_OTP'
    });

    // Fenced status commit: ensure claim was not stolen by another worker during slow SMTP dispatch
    await supabaseAdmin
      .from('notification_outbox')
      .update({
        status: 'SENT',
        processed_at: new Date().toISOString(),
        last_error: null
      })
      .eq('id', item.id)
      .eq('status', 'PROCESSING')
      .eq('attempts', claimedAttempts);
  } catch (err) {
    console.warn(`[Outbox] Dispatch error for item ${item.id}:`, err.message);
    const nextAttempts = Math.max(claimedAttempts || 0, (item.attempts || 0) + 1);
    const maxAttempts = Number.isFinite(Number(item.max_attempts)) && Number(item.max_attempts) > 0
      ? Number(item.max_attempts)
      : 5;
    const isExhausted = nextAttempts >= maxAttempts;
    const backoffMinutes = Math.min(60, Math.pow(2, nextAttempts));
    const nextRetry = isExhausted ? null : new Date(Date.now() + backoffMinutes * 60 * 1000).toISOString();
    const nextStatus = isExhausted ? 'FAILED' : 'PENDING';

    await supabaseAdmin
      .from('notification_outbox')
      .update({
        status: nextStatus,
        attempts: nextAttempts,
        last_error: err.message,
        next_retry_at: nextRetry
      })
      .eq('id', item.id)
      .eq('status', 'PROCESSING')
      .eq('attempts', claimedAttempts || (item.attempts || 0));
  }
}

/**
 * Process a batch of pending outbox notifications safely with atomic row claiming
 * and bounded concurrent chunk dispatch.
 */
export async function processOutboxBatch(supabaseAdmin, sendEmailFn, { skipLease = false, drainCyclesRemaining = 5 } = {}) {
  const activeSendEmailFn = typeof sendEmailFn === 'function' ? sendEmailFn : registeredSendEmailFn;
  if (workerRunning || !supabaseAdmin || typeof activeSendEmailFn !== 'function') return;

  // Under horizontal scaling, acquire an owner-fenced distributed lease and renew via heartbeat
  let leaseOwner = null;
  let leaseFenceToken = null;
  let heartbeat = null;
  if (!skipLease) {
    leaseOwner = createLeaseOwnerToken('notif_outbox');
    const lease = await acquireFencedLeaseStatus('notification_outbox_worker', 60, leaseOwner);
    if (!lease.acquired) return;
    leaseFenceToken = lease.fenceToken;
    heartbeat = createLeaseHeartbeat({
      leaseName: 'notification_outbox_worker',
      ownerId: leaseOwner,
      fenceToken: leaseFenceToken,
      ttlSeconds: 60
    });
  }

  workerRunning = true;

  let hasMoreBacklog = false;
  try {
    const now = new Date().toISOString();

    // Pull up to 50 pending or stale-PROCESSING (visibility lease expired) notifications
    const { data: items, error } = await supabaseAdmin
      .from('notification_outbox')
      .select('id, recipient_email, template_type, payload, status, attempts, max_attempts, next_retry_at')
      .in('status', ['PENDING', 'PROCESSING'])
      .lte('next_retry_at', now)
      .lt('attempts', 10)
      .order('created_at', { ascending: true })
      .limit(OUTBOX_BATCH_LIMIT);

    if (error || !items || items.length === 0) {
      return;
    }

    hasMoreBacklog = items.length >= OUTBOX_BATCH_LIMIT;
    for (let i = 0; i < items.length; i += OUTBOX_CONCURRENCY) {
      if (heartbeat?.lost) {
        hasMoreBacklog = false;
        break;
      }
      const chunk = items.slice(i, i + OUTBOX_CONCURRENCY);
      await Promise.allSettled(
        chunk.map((item) => processOutboxItem({ item, now, supabaseAdmin, activeSendEmailFn, heartbeat }))
      );
    }
  } catch (outerErr) {
    console.error('[Outbox] Batch processing exception:', outerErr.message);
  } finally {
    heartbeat?.stop();
    if (leaseOwner) {
      await releaseDistributedLease('notification_outbox_worker', leaseOwner, {
        expectedFenceToken: leaseFenceToken
      }).catch(() => {});
    }
    workerRunning = false;
    if (hasMoreBacklog && drainCyclesRemaining > 0 && isBackgroundWorkersEnabled()) {
      const continuationTimer = setTimeout(() => {
        processOutboxBatch(supabaseAdmin, activeSendEmailFn, {
          skipLease: false,
          drainCyclesRemaining: drainCyclesRemaining - 1
        }).catch(() => {});
      }, 100);
      if (typeof continuationTimer.unref === 'function') continuationTimer.unref();
    }
  }
}

/**
 * Start background polling loop for outbox processing
 * Registers sendEmailFn on all pods (for immediate enqueue dispatch), while only running
 * the periodic polling loop when background workers are enabled.
 */
export function startOutboxWorker(supabaseAdmin, sendEmailFn, intervalMs = 10000) {
  if (typeof sendEmailFn === 'function') {
    registeredSendEmailFn = sendEmailFn;
  }
  if (!isBackgroundWorkersEnabled()) {
    return;
  }
  if (workerTimer) clearInterval(workerTimer);
  const jitterMs = Math.floor(Math.random() * 2500);
  workerTimer = setInterval(() => {
    processOutboxBatch(supabaseAdmin, registeredSendEmailFn).catch(() => {});
  }, intervalMs + jitterMs);

  if (workerTimer && typeof workerTimer.unref === 'function') {
    workerTimer.unref();
  }
}

export function stopOutboxWorker() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}
