import crypto from 'crypto';

export const CONSENT_NOTICE_VERSION = String(process.env.CONSENT_NOTICE_VERSION || '2026.05-dpdp-v1').trim();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CONSENT_PURPOSES = Object.freeze([
  {
    key: 'exam_delivery',
    required: true,
    title: 'Examination Delivery & Answer Persistence',
    description: 'Stores server-verified attempt timers, encrypted exam drafts, and submitted responses for grading and scorecard verification.'
  },
  {
    key: 'live_proctoring_stream',
    required: true,
    title: 'Live-Only WebRTC Invigilation Stream',
    description: 'Streams live webcam and microphone feeds via LiveKit to authorized human invigilators during your exam window. No continuous cloud video recording is performed.'
  },
  {
    key: 'identity_face_snapshot',
    required: true,
    title: 'Pre-Exam Identity Face Snapshot',
    description: 'Captures a live pre-exam photograph for human invigilator verification (authenticated private delivery; automatically purged after the retention window, no facial-template encoding is stored).'
  },
  {
    key: 'integrity_audit_logging',
    required: true,
    title: 'Integrity Telemetry & Immutable Audit Logging',
    description: 'Records replay-protected session events and tamper-evident audit hashes to protect examination fairness and resolve candidate appeals.'
  }
]);

export const REQUIRED_CONSENT_PURPOSE_KEYS = Object.freeze(
  CONSENT_PURPOSES.filter((p) => p.required).map((p) => p.key)
);

function getRetentionDays() {
  const parsed = Number(process.env.PROCTORING_EVIDENCE_RETENTION_DAYS);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 3650) {
    return Math.floor(parsed);
  }
  return 30;
}

export function buildConsentNotice({
  noticeVersion = CONSENT_NOTICE_VERSION,
  retentionDays = getRetentionDays(),
  grievanceEmail = process.env.DATA_GRIEVANCE_CONTACT || process.env.SUPPORT_EMAIL || 'privacy-grievance@institution.example',
  organizationName = process.env.INSTITUTION_NAME || 'Conducting Institution (via AegisCBT)'
} = {}) {
  const cleanDays = Math.max(1, Number(retentionDays) || 30);
  const streamingDisclosure =
    'Proctoring camera/audio feeds are streamed live to assigned invigilators without continuous video egress recording. ' +
    `Captured identity snapshots and proctoring events are retained for up to ${cleanDays} day(s) by default unless held for an active review appeal or withdrawn sooner.`;

  const canonicalNoticeObject = {
    noticeVersion: String(noticeVersion),
    retentionDays: cleanDays,
    streamingDisclosure,
    grievanceEmail: String(grievanceEmail),
    withdrawalInstruction:
      'You may withdraw consent at any time from your Candidate Profile Privacy Controls or via the Grievance Officer. Withdrawing consent immediately halts active live proctoring/snapshot processing and triggers deletion of stored non-essential proctoring snapshots.',
    purposes: CONSENT_PURPOSES.map((p) => ({
      key: p.key,
      required: p.required,
      title: p.title,
      description: p.description
    }))
  };

  const noticeSha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalNoticeObject))
    .digest('hex');

  return {
    ...canonicalNoticeObject,
    organizationName: String(organizationName),
    noticeSha256
  };
}

export function parseDobToIsoDate(rawDob) {
  const str = String(rawDob || '').trim();
  if (!str) return null;
  let y, m, d;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  const dmyMatch = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(str);
  if (isoMatch) {
    y = Number(isoMatch[1]);
    m = Number(isoMatch[2]);
    d = Number(isoMatch[3]);
  } else if (dmyMatch) {
    d = Number(dmyMatch[1]);
    m = Number(dmyMatch[2]);
    y = Number(dmyMatch[3]);
  } else {
    return null;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt;
}

export function computeAgeYears(rawDob, referenceDate = new Date()) {
  const birth = parseDobToIsoDate(rawDob);
  if (!birth) return null;
  const ref = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  let age = ref.getUTCFullYear() - birth.getUTCFullYear();
  const monthDiff = ref.getUTCMonth() - birth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && ref.getUTCDate() < birth.getUTCDate())) {
    age -= 1;
  }
  return age;
}

export function isCandidateMinorFromDob(rawDob, referenceDate = new Date()) {
  const age = computeAgeYears(rawDob, referenceDate);
  if (age === null) return false;
  return age < 18;
}

const DEV_CONSENT_IP_HASH_KEY = crypto.randomBytes(32);

export function hashIpForConsent(ip = '') {
  const cleanIp = String(ip || '').replace(/^::ffff:/, '').trim();
  if (!cleanIp) return null;
  const envKey = String(process.env.AUDIT_SECRET || process.env.APP_HMAC_SECRET || process.env.JWT_SECRET || '').trim();
  if (!envKey && process.env.NODE_ENV === 'production') {
    throw new Error('AUDIT_SECRET, APP_HMAC_SECRET, or JWT_SECRET is required to hash consent IP addresses in production.');
  }
  const key = envKey || DEV_CONSENT_IP_HASH_KEY;
  return crypto.createHmac('sha256', key).update(cleanIp).digest('hex');
}

export function validateConsentGrantPayload({
  noticeVersion,
  purposes,
  isMinor = false,
  studentDob = null,
  guardianAttestation = null
} = {}) {
  const activeNotice = buildConsentNotice();
  const requestedVersion = String(noticeVersion || '').trim();
  if (!requestedVersion || requestedVersion !== activeNotice.noticeVersion) {
    return {
      valid: false,
      code: 'CONSENT_NOTICE_VERSION_MISMATCH',
      error: `Notice version must match active notice (${activeNotice.noticeVersion}).`
    };
  }

  if (!purposes || typeof purposes !== 'object' || Array.isArray(purposes)) {
    return {
      valid: false,
      code: 'CONSENT_PURPOSES_REQUIRED',
      error: 'Itemized affirmative purpose selections are required.'
    };
  }

  const normalizedPurposes = {};
  for (const purpose of CONSENT_PURPOSES) {
    const val = purposes[purpose.key];
    if (purpose.required && val !== true) {
      return {
        valid: false,
        code: 'CONSENT_PURPOSE_INCOMPLETE',
        error: `Explicit affirmative consent is required for "${purpose.title}".`
      };
    }
    normalizedPurposes[purpose.key] = val === true;
  }

  const dobMinor = isCandidateMinorFromDob(studentDob);
  const effectiveIsMinor = Boolean(isMinor) || dobMinor;
  let normalizedGuardian = null;

  if (effectiveIsMinor) {
    if (!guardianAttestation || typeof guardianAttestation !== 'object' || Array.isArray(guardianAttestation)) {
      return {
        valid: false,
        code: 'GUARDIAN_ATTESTATION_REQUIRED',
        error: 'Verifiable parent/guardian or institutional attestation is required for candidates under 18 years of age.'
      };
    }
    const guardianName = String(guardianAttestation.guardianName || '').trim().slice(0, 120);
    const guardianContact = String(guardianAttestation.guardianContact || '').trim().slice(0, 160);
    const verificationMethod = String(guardianAttestation.verificationMethod || '').trim().slice(0, 64);
    const referenceToken = String(guardianAttestation.referenceToken || '').trim().slice(0, 120);
    const confirmed = guardianAttestation.confirmed === true;

    const allowedMethods = new Set([
      'parent_email',
      'parent_phone',
      'institutional_guardian_attestation',
      'signed_declaration'
    ]);
    const validContact = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(guardianContact) || /^\+?[0-9\s\-()]{7,20}$/.test(guardianContact);

    // TODO(minor-guardian-otp): verify referenceToken against issued guardian OTP challenge store when enabled
    const trivialDummyTokens = new Set(['0000', '1234', 'test', 'none', 'null', 'na', 'n/a', 'undefined']);
    const isTrivialToken = trivialDummyTokens.has(referenceToken.toLowerCase()) || /^(.)\1+$/.test(referenceToken);
    if (
      guardianName.length < 2 ||
      !validContact ||
      !allowedMethods.has(verificationMethod) ||
      referenceToken.length < 6 ||
      isTrivialToken ||
      !/^[A-Za-z0-9._:-]{6,120}$/.test(referenceToken) ||
      !confirmed
    ) {
      return {
        valid: false,
        code: 'GUARDIAN_ATTESTATION_INVALID',
        error: 'Guardian attestation must include valid guardian name, contact (email or phone), allowed verification method, non-trivial reference token (>=6 chars), and explicit confirmation.'
      };
    }

    normalizedGuardian = {
      guardianName,
      guardianContact,
      verificationMethod,
      referenceToken,
      confirmed: true,
      attestedAt: new Date().toISOString()
    };
  }

  return {
    valid: true,
    notice: activeNotice,
    purposes: normalizedPurposes,
    isMinor: effectiveIsMinor,
    guardianAttestation: normalizedGuardian
  };
}

export async function getLatestCandidateConsent({
  db,
  studentId,
  examId = null,
  noticeVersion = CONSENT_NOTICE_VERSION
} = {}) {
  const cleanStudentId = String(studentId || '').trim();
  const cleanExamId = examId && UUID_RE.test(String(examId).trim()) ? String(examId).trim() : null;
  if (!cleanStudentId) {
    return { hasConsent: false, status: 'NONE', code: 'STUDENT_ID_REQUIRED', record: null };
  }
  if (!db || db.isStub) {
    return { hasConsent: false, status: 'UNAVAILABLE', code: 'CONSENT_DB_UNAVAILABLE', record: null };
  }

  const { data, error } = await db
    .from('candidate_consents')
    .select('id, student_id, exam_id, notice_version, notice_sha256, purposes, consent_action, is_minor, recorded_at')
    .eq('student_id', cleanStudentId)
    .eq('notice_version', String(noticeVersion))
    .order('recorded_at', { ascending: false })
    .limit(200);

  if (error) {
    return { hasConsent: false, status: 'ERROR', code: 'CONSENT_VERIFICATION_UNAVAILABLE', error: error.message, record: null };
  }

  const rows = Array.isArray(data) ? data : [];
  const relevant = rows.find((row) => row.exam_id === null || (cleanExamId && row.exam_id === cleanExamId)) || null;
  if (!relevant) {
    return { hasConsent: false, status: 'NONE', code: 'CONSENT_REQUIRED', record: null };
  }
  if (relevant.consent_action === 'GRANTED') {
    const purposes = relevant.purposes && typeof relevant.purposes === 'object' ? relevant.purposes : {};
    const allRequiredGranted = REQUIRED_CONSENT_PURPOSE_KEYS.every((k) => purposes[k] === true);
    if (!allRequiredGranted) {
      return { hasConsent: false, status: 'INCOMPLETE', code: 'CONSENT_REQUIRED', record: relevant };
    }
    return { hasConsent: true, status: 'GRANTED', code: 'CONSENT_GRANTED', record: relevant };
  }
  return { hasConsent: false, status: 'WITHDRAWN', code: 'CONSENT_WITHDRAWN', record: relevant };
}

export async function hasValidActiveConsent({
  db,
  studentId,
  examId = null,
  noticeVersion = CONSENT_NOTICE_VERSION
} = {}) {
  const res = await getLatestCandidateConsent({ db, studentId, examId, noticeVersion });
  return {
    allowed: Boolean(res.hasConsent),
    status: res.status,
    code: res.hasConsent ? 'CONSENT_GRANTED' : (res.code === 'CONSENT_VERIFICATION_UNAVAILABLE' ? 'CONSENT_VERIFICATION_UNAVAILABLE' : 'CONSENT_REQUIRED'),
    record: res.record,
    error: res.error || null
  };
}

export async function recordCandidateConsent({
  db,
  studentId,
  examId = null,
  noticeVersion,
  purposes,
  isMinor = false,
  studentDob = null,
  guardianAttestation = null,
  ip = '',
  userAgent = ''
} = {}) {
  const cleanStudentId = String(studentId || '').trim();
  const cleanExamId = examId && UUID_RE.test(String(examId).trim()) ? String(examId).trim() : null;
  if (!cleanStudentId) {
    return { ok: false, statusCode: 401, code: 'STUDENT_ID_REQUIRED', error: 'Authenticated candidate identity is required.' };
  }
  if (!db || db.isStub) {
    return { ok: false, statusCode: 503, code: 'CONSENT_DB_UNAVAILABLE', error: 'Consent storage is unavailable.' };
  }

  const validation = validateConsentGrantPayload({
    noticeVersion,
    purposes,
    isMinor,
    studentDob,
    guardianAttestation
  });
  if (!validation.valid) {
    return { ok: false, statusCode: 400, code: validation.code, error: validation.error };
  }

  const row = {
    student_id: cleanStudentId,
    exam_id: cleanExamId,
    notice_version: validation.notice.noticeVersion,
    notice_sha256: validation.notice.noticeSha256,
    purposes: validation.purposes,
    consent_action: 'GRANTED',
    is_minor: validation.isMinor,
    guardian_attestation: validation.guardianAttestation,
    ip_hash: hashIpForConsent(ip),
    user_agent: String(userAgent || '').slice(0, 255) || null
  };

  const { data, error } = await db
    .from('candidate_consents')
    .insert([row])
    .select('id, student_id, exam_id, notice_version, notice_sha256, consent_action, is_minor, recorded_at')
    .single();

  if (error) {
    return { ok: false, statusCode: 500, code: 'CONSENT_RECORD_FAILED', error: 'Failed to record privacy consent.' };
  }

  return { ok: true, statusCode: 201, record: data, notice: validation.notice };
}

export async function withdrawCandidateConsent({
  db,
  studentId,
  examId = null,
  reason = '',
  studentDob = null,
  purgeMediaFn = null,
  cloudinaryClient = null,
  ip = '',
  userAgent = '',
  logger = console
} = {}) {
  const cleanStudentId = String(studentId || '').trim();
  const cleanExamId = examId && UUID_RE.test(String(examId).trim()) ? String(examId).trim() : null;
  if (!cleanStudentId) {
    return { ok: false, statusCode: 401, code: 'STUDENT_ID_REQUIRED', error: 'Authenticated candidate identity is required.' };
  }
  if (!db || db.isStub) {
    return { ok: false, statusCode: 503, code: 'CONSENT_DB_UNAVAILABLE', error: 'Consent storage is unavailable.' };
  }

  const notice = buildConsentNotice();
  const withdrawnPurposes = Object.fromEntries(
    CONSENT_PURPOSES.map((p) => [p.key, false])
  );
  if (reason) {
    withdrawnPurposes._withdrawalReason = String(reason).trim().slice(0, 200);
  }

  const row = {
    student_id: cleanStudentId,
    exam_id: cleanExamId,
    notice_version: notice.noticeVersion,
    notice_sha256: notice.noticeSha256,
    purposes: withdrawnPurposes,
    consent_action: 'WITHDRAWN',
    is_minor: isCandidateMinorFromDob(studentDob),
    guardian_attestation: null,
    ip_hash: hashIpForConsent(ip),
    user_agent: String(userAgent || '').slice(0, 255) || null
  };

  const { data, error } = await db
    .from('candidate_consents')
    .insert([row])
    .select('id, student_id, exam_id, notice_version, notice_sha256, consent_action, is_minor, recorded_at')
    .single();

  if (error) {
    return { ok: false, statusCode: 500, code: 'CONSENT_WITHDRAW_FAILED', error: 'Failed to record consent withdrawal.' };
  }

  let cleanupSummary = null;
  if (typeof purgeMediaFn === 'function') {
    try {
      cleanupSummary = await purgeMediaFn({
        studentId: cleanStudentId,
        examId: cleanExamId,
        db,
        cloudinaryClient,
        logger
      });
    } catch (cleanupErr) {
      logger.warn?.('[Consent Withdraw] Media cleanup warning:', cleanupErr?.message || cleanupErr);
      cleanupSummary = { ok: false, error: cleanupErr?.message || 'cleanup_warning' };
    }
  }

  return {
    ok: true,
    statusCode: 200,
    record: data,
    cleanupSummary
  };
}
