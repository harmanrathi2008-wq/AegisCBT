/**
 * AegisCBT — XSS-Safe QR-Verified Printable Admit Card, Scorecard & Fee Receipt Generator
 * =======================================================================================
 * Prints clean A4 institutional Admit Cards, Verified Scorecards, and Payment Fee Receipts
 * using an isolated hidden iframe (`contentWindow.print()`), never `window.open()`.
 * All dynamic strings are strictly HTML-escaped before interpolation.
 */

import QRCode from 'qrcode';

export function escapeHtmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMinorCurrency(paise = 0, currency = 'INR') {
  const num = (Number(paise) || 0) / 100;
  const code = String(currency || 'INR').toUpperCase();
  try {
    return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(num);
  } catch (_) {
    const sym = code === 'INR' ? '₹' : `${code} `;
    return `${sym}${num.toFixed(2)}`;
  }
}

function buildPrintHtml({
  title,
  subtitle,
  instituteName,
  footerText,
  qrDataUrl,
  verificationCode,
  notesHeading = 'Institutional Verification Notes',
  rows = [],
  instructions = []
}) {
  const rowsHtml = rows
    .map(
      ([label, val]) => `
      <tr>
        <td class="label">${escapeHtmlText(label)}</td>
        <td class="value">${escapeHtmlText(val)}</td>
      </tr>`
    )
    .join('');

  const notesHtml = instructions.length > 0
    ? `<div class="notes">
        <h3>${escapeHtmlText(notesHeading)}</h3>
        <ul>${instructions.map((item) => `<li>${escapeHtmlText(item)}</li>`).join('')}</ul>
      </div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtmlText(title)}</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    body { margin: 0; padding: 24px; color: #0f172a; background: #ffffff; }
    .sheet { max-width: 720px; margin: 0 auto; border: 2px solid #0f172a; border-radius: 12px; padding: 24px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 20px; gap: 16px; }
    .org { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: #0f766e; font-weight: 700; }
    h1 { margin: 4px 0 2px; font-size: 22px; color: #0f172a; }
    .sub { font-size: 13px; color: #475569; margin: 0; }
    .qr-box { text-align: center; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px; min-width: 118px; }
    .qr-box img { width: 96px; height: 96px; display: block; margin: 0 auto; }
    .qr-cap { font-size: 10px; color: #475569; margin-top: 4px; font-family: ui-monospace, monospace; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
    td { padding: 10px 12px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
    td.label { width: 38%; font-weight: 600; color: #334155; background: #f8fafc; }
    td.value { color: #0f172a; font-family: ui-monospace, SFMono-Regular, monospace; }
    .notes { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; margin-bottom: 16px; }
    .notes h3 { margin: 0 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: #334155; }
    .notes ul { margin: 0; padding-left: 18px; font-size: 12px; color: #475569; line-height: 1.5; }
    .footer { display: flex; justify-content: space-between; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 12px; }
    @media print { body { padding: 0; } .sheet { border-width: 1px; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="org">${escapeHtmlText(instituteName)}</div>
        <h1>${escapeHtmlText(title)}</h1>
        <p class="sub">${escapeHtmlText(subtitle)}</p>
      </div>
      ${qrDataUrl ? `<div class="qr-box"><img src="${qrDataUrl}" alt="Verification QR" /><div class="qr-cap">${escapeHtmlText(verificationCode || 'VERIFIED')}</div></div>` : ''}
    </div>
    <table>${rowsHtml}</table>
    ${notesHtml}
    <div class="footer">
      <span>${escapeHtmlText(footerText)}</span>
      <span>Generated: ${escapeHtmlText(new Date().toISOString())}</span>
    </div>
  </div>
</body>
</html>`;
}

function printHtmlViaHiddenIframe(html) {
  if (typeof document === 'undefined') return false;
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return false;
  }
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => iframe.remove(), 1500);
    }
  }, 150);
  return true;
}

export async function printAdmitCard({
  branding = {},
  student = null,
  exam = null,
  candidateName,
  applicationId,
  examTitle,
  examDate,
  durationMinutes,
  seatOrBatch = 'General Hall',
  verifyUrl,
  verificationUrl
}) {
  const resolvedName = candidateName || student?.full_name || student?.name || 'Candidate';
  const resolvedAppId = applicationId || student?.application_id || student?.roll_no || 'N/A';
  const resolvedExamTitle = examTitle || exam?.title || 'Scheduled Examination';
  const resolvedExamDate = examDate || exam?.scheduled_at || 'Scheduled Window';
  const resolvedDuration = durationMinutes ?? exam?.duration_minutes ?? 180;
  const targetVerifyUrl =
    verifyUrl ||
    verificationUrl ||
    (typeof window !== 'undefined' ? `${window.location.origin}/verify-scorecard` : '');

  const qrDataUrl = targetVerifyUrl
    ? await QRCode.toDataURL(targetVerifyUrl, { width: 160, margin: 1 }).catch(() => '')
    : '';

  const html = buildPrintHtml({
    title: 'Official Examination Admit Card',
    subtitle: resolvedExamTitle,
    instituteName: branding.instituteName || 'AegisCBT Institutional Portal',
    footerText: branding.footerText || 'Verify authenticity by scanning the QR code.',
    qrDataUrl,
    verificationCode: resolvedAppId,
    notesHeading: 'Examination Guidelines',
    rows: [
      ['Candidate Full Name', resolvedName],
      ['Application / Roll ID', resolvedAppId],
      ['Examination', resolvedExamTitle],
      ['Schedule Window', resolvedExamDate],
      ['Authorized Duration', `${resolvedDuration} minutes`],
      ['Assigned Batch / Hall', seatOrBatch]
    ],
    instructions: [
      'Arrive at least 15 minutes before the server-authoritative exam window opens.',
      'Your question order and MCQ options are deterministically seeded for your Application ID.',
      'If network connectivity drops, answers queue locally and automatically reconcile upon reconnection.',
      'No automated disqualification occurs from browser signals alone; all integrity flags undergo human review.'
    ]
  });

  return printHtmlViaHiddenIframe(html);
}

export async function printVerifiedScorecard({
  branding = {},
  candidateName = 'Candidate',
  applicationId = 'N/A',
  examTitle = 'Examination Scorecard',
  score = '0',
  maxScore = '100',
  percentage = '0%',
  submittedAt = '',
  submissionHash = '',
  verifyUrl = ''
}) {
  const targetVerifyUrl = verifyUrl || (typeof window !== 'undefined' ? `${window.location.origin}/verify-scorecard` : '');
  const qrDataUrl = targetVerifyUrl
    ? await QRCode.toDataURL(targetVerifyUrl, { width: 160, margin: 1 }).catch(() => '')
    : '';

  const html = buildPrintHtml({
    title: 'Verified Institutional Scorecard',
    subtitle: examTitle,
    instituteName: branding.instituteName || 'AegisCBT Institutional Portal',
    footerText: branding.footerText || 'Cryptographically verifiable via institutional portal.',
    qrDataUrl,
    verificationCode: submissionHash ? submissionHash.slice(0, 12) : applicationId,
    notesHeading: 'Verification Notes',
    rows: [
      ['Candidate Full Name', candidateName],
      ['Application / Roll ID', applicationId],
      ['Examination', examTitle],
      ['Authoritative Score', `${score} / ${maxScore} (${percentage})`],
      ['Submission Timestamp', submittedAt || new Date().toISOString()],
      ['SHA-256 Integrity Digest', submissionHash || 'Recorded server-side']
    ],
    instructions: [
      'Scores are computed strictly server-side from the authoritative question bank answer key.',
      'Scan the verification QR code to confirm this scorecard matches the server record.'
    ]
  });

  return printHtmlViaHiddenIframe(html);
}

export async function printPaymentReceipt({
  branding = {},
  order = {},
  verifyUrl = ''
}) {
  const receiptNo = String(order.receipt_no || order.receiptNo || 'UNASSIGNED').trim();
  const currency = String(order.currency || 'INR').toUpperCase();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const targetVerifyUrl = verifyUrl || (origin && receiptNo !== 'UNASSIGNED'
    ? `${origin}/verify-scorecard?receiptNo=${encodeURIComponent(receiptNo)}`
    : origin);

  const qrDataUrl = targetVerifyUrl
    ? await QRCode.toDataURL(targetVerifyUrl, { width: 160, margin: 1 }).catch(() => '')
    : '';

  const studentName = order.student_snapshot?.name || 'Authorized Student';
  const applicationId = order.student_snapshot?.applicationId || order.student_id || 'N/A';
  const batchTitle = order.batch_snapshot?.title || 'Authorized Cohort Batch';
  const batchClass = order.batch_snapshot?.className ? ` (${order.batch_snapshot.className})` : '';
  const gatewayName = String(order.gateway || 'gateway').replace(/_/g, ' ').toUpperCase();
  const statusLabel = String(order.status || 'pending').toUpperCase();

  const html = buildPrintHtml({
    title: 'Official Batch Fee Receipt',
    subtitle: `Receipt No: ${receiptNo}`,
    instituteName: branding.instituteName || 'AegisCBT Institutional Portal',
    footerText: branding.footerText || 'Server-verified fee receipt. Scan QR to confirm live order status.',
    qrDataUrl,
    verificationCode: receiptNo,
    notesHeading: 'Billing & Audit Attestation',
    rows: [
      ['Receipt Number', receiptNo],
      ['Payment Status', statusLabel],
      ['Student Name', studentName],
      ['Application / Student ID', applicationId],
      ['Enrolled Batch', `${batchTitle}${batchClass}`],
      ['Payment Channel', `${gatewayName}${order.gateway_payment_id ? ` • Ref ${order.gateway_payment_id}` : ''}`],
      ['Base Batch Fee', formatMinorCurrency(order.subtotal_paise ?? order.total_paise ?? 0, currency)],
      ['Voucher / Waiver Discount', `-${formatMinorCurrency(order.discount_paise ?? 0, currency)}`],
      ['Tax / GST', formatMinorCurrency(order.tax_paise ?? 0, currency)],
      ['Total Amount Paid', formatMinorCurrency(order.total_paise ?? 0, currency)],
      ['Verification Method', String(order.verification_method || 'server_api').toUpperCase()],
      ['Verified Timestamp', order.verified_at || order.created_at || new Date().toISOString()]
    ],
    instructions: [
      'Pricing, taxes, and voucher discounts were calculated and locked exclusively on the institution server.',
      'This receipt is valid only when its live status verifies as VERIFIED on the public receipt verifier endpoint.',
      'Refunds or gateway chargebacks automatically revoke batch enrollment status on the ledger.'
    ]
  });

  return printHtmlViaHiddenIframe(html);
}

export default {
  escapeHtmlText,
  formatMinorCurrency,
  printAdmitCard,
  printVerifiedScorecard,
  printPaymentReceipt
};
