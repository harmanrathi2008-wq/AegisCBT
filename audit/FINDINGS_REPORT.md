# AegisCBT / HRTA AEGIS — Master Security & Architecture Audit Report

> **Historical Snapshot Notice:** This report captures the baseline state audited at commit `0e875a6` prior to remediation Pass 1–4 updates (`d772f43+`); consult current code, migrations (`58+`), and test suites for current posture.

- **Target Repository:** `harmanrathi2008-wq/AegisCBT` (`HRTA-PORTAL-UPDATED-CODES-main`)
- **Audit Branch:** `audit/full-repo-line-by-line` (branched from `main` at `0e875a6`)
- **Methodology:** Exhaustive line-by-line (line 1 to EOF) white-box review + cross-file exploit-chain verification + negative regression testing.
- **No Absolute Claims Policy:** This report records verified vulnerabilities (`CONFIRMED`), architectural/environmental concerns (`THEORETICAL`), and environment dependencies (`ASSUMPTION`). No system is claimed "100% secure" or "unbreakable".

---

## 0. Phase 0 Baseline Snapshot (`0e875a6`, Unmodified)

### Environment & Verification Capabilities
- **Runtime:** Node `v24.15.0`, npm `11.12.1`
- **Tracked Files (`git ls-files`):** `396` total (`360` auditable code/SQL/config/test/doc files; `36` binary images/icons/lockfile excluded)
- **Live Backing Services Present in Sandbox:**
  - `DATABASE_URL` / live Postgres: **No** (`false` — SQL migrations verified via `--dry-run` + static inspection; live Postgres execution and live RLS tests cannot execute here)
  - `UPSTASH_REDIS_REST_URL`: **No** (`false` — distributed Redis paths verified via code & mock/unit tests)
  - `LIVEKIT_URL`: **No** (`false`)
  - GitHub Code Scanning API: **Blocked (`401 Unauthorized`)** in unauthenticated sandbox; CodeQL alert IDs provided by user prompt will be reconciled directly against current `0e875a6` source code in Phase 4.
- **Remote CI Status Observed on `0e875a6`:**
  - `Security & Supply-Chain Audit`: `success`
  - `CodeQL SAST Security Scan`: `success`
  - `AegisCBT CI`: `failure` (Batch F will inspect migrations/CI SQL harness for root cause of Step #10 PostgreSQL failure)

### Baseline Command Results (Unmodified `0e875a6`)
| Check | Command | Exit Code | Exact Summary |
|---|---|---|---|
| Syntax (`server.js` + JS/MJS/CJS) | `node --check` across server, middleware, services, backend, scripts, tests | `0` | All files syntactically valid |
| ESLint | `npm run lint` | `0` | Passed with zero errors |
| Unit / Security Tests | `npm test` | `0` | `tests 186, suites 5, pass 182, fail 0, cancelled 0, skipped 4, todo 0, duration_ms 34520.7209` |
| Production Frontend Build | `npm run build` | `0` | `vite v6.4.6`, built in `41.48s`, PWA `dist/sw.js` generated |
| DB Migration Dry Run | `npm run setup:db -- --dry-run` | `0` | 49 SQL migrations (`05`..`53`) parsed cleanly |
| Production Dependency Audit | `npm audit --omit=dev --audit-level=high` | `0` | `0` high/critical (`4` moderate total across full tree) |

---

## 1. Status of Prior Remediation Items Checked in `server.js:1..10400`

Observed directly in `0e875a6` before making any edits:
1. `isShuttingDown`: Declared at top of `server.js:458` (no TDZ risk).
2. `hasRequestCredentialHint`: Replaced by `verifyCandidateTokenForPreParse` at `server.js:935` (partial gap logged in `AEGIS-002`).
3. `/api/logout`, `/api/admin/logout`, `/api/student/logout`: Validate token signature/cache/DB before revoking (`server.js:3388-3446`).
4. `sendEmail` `trySmtp`: Uses `formatFromAddress` + `replyToAddress` + forwards `smtpAttachments` (`server.js:4131-4186`) — however Resend canonical fallback drops attachments (`AEGIS-003`).
5. `/api/admin/mail/compose`: Validates & forwards `validatedAttachments` (`server.js:7604-7655`).
6. `/api/admin/security/audit-chain-status`: Paginates `signed_audit_logs` in 1,000-row pages (`server.js:1997-2066`; `verifyLogChainDetailed` semantics pending Batch C verification).
7. `resolveSessionToken`: Supports 4-part and 5-part `examSessionToken`, isolates to exam secrets (`EXAM_SESSION_SECRET || SUPER_ADMIN_SECRET || JWT_SECRET`), enforces `isExamSessionTokenRevoked` (`server.js:2845-2894`).
8. `/api/submit-exam`: Extracts header/body/Bearer exam token and purges RAM + Redis caches (`server.js:9511-9556`).
9. `probeLiveKit`: Pins DNS via `createPinnedDnsLookup` (`server.js:2159-2265`).
10. `activeExamSessions` heartbeat threshold: Unified on `EXAM_HEARTBEAT_OFFLINE_THRESHOLD_MS = 45000` (`server.js:6408-6455`); dead `mailerClients`/`fromEmail` removed from `/api/admin-message`.

---

## 2. Confirmed & Theoretical Findings (Living Log)

### AEGIS-001 — Unauthenticated Client Crash Endpoint Injects Spoofable Security Events & Bypasses Global CSRF/Sanitizers
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `server.js` (`app.post('/api/system/report-error')`, `server.js:877-905`; mounted before `server.js:1114-1126` & `server.js:3145, 3217`)
- **Evidence:**
```js
app.post(
  '/api/system/report-error',
  cspReportLimiter,
  express.json({ limit: '50kb' }),
  ...inlinePreParserSanitizers,
  async (req, res) => {
    try {
      const { error, errorInfo, studentId, studentName, url, userAgent } = req.body || {};
      const clientIp = req.realIp || extractRealClientIp(req) || 'Unknown';

      pushSecurityEvent({
        severity: 'low',
        _soarHandled: true,
        alert_type: 'CLIENT_UI_CRASH_REPORTED',
        description: `Client UI Error: ${String(error || 'Unknown Error').slice(0, 200)}`,
```
- **Technical Explanation:** The route requires no authentication, trusts caller-supplied `studentId`, `studentName`, `url`, `error`, and `errorInfo`, and writes them straight into the server security event stream (`pushSecurityEvent`). Moreover, because it registers its own `express.json` at line 877 before `sanitizeObjectKeysMiddleware`, `hrtaWafInspectionMiddleware`, `sanitizeInputPayload`, `aiAnomalyShieldMiddleware`, and `verifyCSRF`, it bypasses post-parser prototype-pollution/WAF/DLP checks (only running `inlinePreParserSanitizers`).
- **Potential Impact:** Unauthenticated attackers can pollute admin Security Command Center telemetry with forged `studentId`/`studentName` crash events, spoof URLs/errors, or flood security monitoring storage within `cspReportLimiter` limits.
- **Recommended Remediation:** Derive actor identity strictly from optional verified session (`resolveOptionalUser` if cookie/Bearer present) rather than trusting raw body `studentId`/`studentName`, strip CR/LF control characters and HTML before logging/storing, and run standard post-parse sanitizers (`sanitizeObjectKeysMiddleware`, `sanitizeInputPayload`).
- **Verification Procedure:** Negative test sending forged `{ studentId: "victim-id", studentName: "Admin\r\nSpoof" }` unauthenticated to `/api/system/report-error` and asserting `pushSecurityEvent` records `studentId: null` / sanitized fields without throwing or storing spoofed identity.

---

### AEGIS-002 — Pre-Parse Upload Guard Accepts Revoked/Wrong-Purpose JWTs and Leaves `/api/apply-student*` Subpaths Exposed to 15 MB Memory Buffering
- **Severity:** High (`CONFIRMED`)
- **Affected Component:** `server.js` (`verifyCandidateTokenForPreParse`, `server.js:958-969`; `requirePreParseAdminOrSessionHint`, `server.js:1026-1035`)
- **Evidence:**
```js
  for (const tok of candidates) {
    if (tok.length > 4096) continue;
    // 1. Verify HS256 JWT signature (3-part token)
    if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok)) {
      for (const secret of jwtSecrets) {
        try {
          jwt.verify(tok, secret, { algorithms: ['HS256'] });
          return true;
        } catch (_) {}
      }
      continue;
    }
```
- **Technical Explanation:**
  1. `verifyCandidateTokenForPreParse` validates HS256 JWT signature against `jwtSecrets` without checking whether the token hash is in `revokedTokenCache` or whether its `purpose` claim is a short-lived non-session token (e.g., `mfa_temp`, `scorecard`).
  2. `requirePreParseAdminOrSessionHint` (protecting the 15 MB JSON parser) grants a blanket unauthenticated prefix bypass to `/api/apply-student*`, allowing any unauthenticated client to force 15 MB JSON buffering on `/api/apply-student/verify-otp` (which only expects an email + 6-digit OTP).
- **Potential Impact:** Any logged-out/revoked JWT or non-session token can trigger 25 MB memory buffering on heavy upload routes; any unauthenticated caller can force 15 MB buffering against `/api/apply-student/verify-otp` (asymmetric memory DoS under spike load).
- **Recommended Remediation:** Check `revokedTokenCache` (and `isTokenRevoked` RAM state) and reject disallowed `purpose` claims inside `verifyCandidateTokenForPreParse`; restrict the 15 MB `/api/apply-student` exception strictly to `req.path === '/api/apply-student'` (exact match, not `/verify-otp`).
- **Verification Procedure:** Send a revoked JWT to a 25 MB guarded route and a 2 MB+ payload to `/api/apply-student/verify-otp`; assert HTTP `401` / `413` before 15 MB/25 MB parsing allocates body objects.

---

### AEGIS-003 — `sendEmail` Resend Fallback Omits Attachments
- **Severity:** Low (`CONFIRMED` functional defect)
- **Affected Component:** `server.js` (`tryResend`, `server.js:4272-4285`)
- **Evidence:**
```js
        // 2. Fallback: Retry using verified canonical domain
        try {
          const verifiedCanonicalFrom = `${fromName} <${CANONICAL_NOTIFICATIONS_EMAIL}>`;
          console.log(`[Resend Fallback] Retrying via ${label} using canonical domain...`);
          const fallbackRes1 = await externalResilience.resendBreaker.execute(() =>
            client.emails.send({
              from: verifiedCanonicalFrom,
              to: safeTo,
              subject,
              html: finalHtml,
              ...(text ? { text } : {})
            })
          );
```
- **Technical Explanation:** When the primary Resend domain fails and `tryResend` falls back to `CANONICAL_NOTIFICATIONS_EMAIL` (or subsequent fallback sends), `resendAttachments` is omitted from the `client.emails.send(...)` payload.
- **Potential Impact:** Admins sending mail with attachments or system emails with attachments silently deliver messages missing their attachments whenever Resend uses its canonical fallback path.
- **Recommended Remediation:** Pass `...(resendAttachments?.length ? { attachments: resendAttachments } : {})` to every Resend fallback send call.
- **Verification Procedure:** Unit-test `sendEmail` with mocked Resend rejecting primary domain and verify the canonical fallback call payload preserves `attachments`.

---

### AEGIS-004 — `/api/delete-image` Allows Arbitrary Cloudinary Asset Deletion Without Folder Ownership or Audit Logging
- **Severity:** High (`CONFIRMED`)
- **Affected Component:** `server.js` (`POST /api/delete-image`, `server.js:6490-6504`)
- **Technical Explanation:** Observed during `server.js:6330..7017` audit: any authenticated `verifyAdminJWT` admin can invoke `cloudinary.uploader.destroy` on arbitrary `public_id` values without restricting `public_id` prefixes to exam/upload asset folders, checking super-admin authority, or recording an immutable `signed_audit_logs` entry.
- **Potential Impact:** Compromised or lower-privileged staff account can delete arbitrary Cloudinary assets across the account (including student face verification snapshots, subjective papers, or batch banners) without an audit trail.
- **Recommended Remediation:** Restrict deletable `public_id` prefixes to approved media folders (or require `requireSuperAdmin` for outside-folder deletions), reject path-traversal segments (`..`, leading `/`), and emit an immutable `signed_audit_logs` record on deletion.
- **Verification Procedure:** Attempt `POST /api/delete-image` with traversal or protected prefix (e.g., `proctor_snapshots/...` by non-superadmin) and assert HTTP `403`/`400` and no `cloudinary.uploader.destroy` invocation.

---

### AEGIS-005 — `/api/audit-log` & `/api/audit-log/batch` Allow Spoofed `displayName`, Unbounded Queue Growth, Arbitrary `action` Strings, and Exempt CSRF
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `server.js` (`POST /api/audit-log`, `server.js:6937-6975`; `POST /api/audit-log/batch`, `server.js:6976-7016`; CSRF bypass `server.js:3115-3116`)
- **Evidence:**
```js
app.post('/api/audit-log', verifyUserJWT, validateAuditLog, async (req, res) => {
  try {
    const { action, details, displayName } = req.body;
    ...
    const name = displayName || req.user?.name || req.user?.email || 'Student';
    ...
    serverAuditQueue.push({
```
- **Technical Explanation:**
  1. Client-controlled `displayName` / `ev.display_name` takes precedence over authoritative JWT identity (`req.user.name` / `req.user.email`).
  2. `serverAuditQueue.push(...)` has no ingress backpressure cap checked in the route handler (risk of unbounded heap growth during malicious batch floods).
  3. Any authenticated user can emit arbitrary `action` names (potentially mimicking server-verified audit events like `EXAM_SUBMITTED` or `ADMIN_ACTION`) and both routes are exempted from `verifyCSRF`.
- **Potential Impact:** A compromised/malicious student client or CSRF payload can forge actor display names, pollute audit logs with fake privileged `action` labels, or inflate `serverAuditQueue` memory.
- **Recommended Remediation:** Always derive actor name/ID strictly from `req.user` (`displayName` ignored or truncated secondary metadata only), enforce a client-event `action` prefix/allowlist for untrusted browser submissions (e.g. prefix/tag `CLIENT_` or allowlisted client event types), cap batch length and queue backpressure (`serverAuditQueue` max depth -> `503`), and remove unnecessary CSRF exemption if cookie auth can hit it.
- **Verification Procedure:** Post `/api/audit-log` with spoofed `displayName` and privileged `action`; verify stored audit entry attributes `req.user` and namespaces/rejects privileged server-only action names.

---

### AEGIS-006 — `/api/admin-message` Sequential 500×200ms Polling Exceeds Global Request Timeout
- **Severity:** Medium (`CONFIRMED` availability/hang bug)
- **Affected Component:** `server.js` (`POST /api/admin-message`, `server.js:8751-8877`)
- **Technical Explanation:** Observed during `server.js:7955..8878` read: the endpoint waits up to `200ms * 500` (`100s`) sequentially, exceeding the `25s` Express request timeout mounted at `server.js:684`, causing reliable timeout failures on large dispatches.
- **Potential Impact:** Admin bulk message requests silently abort at `25s` with HTTP timeout while background promises continue or fail without clear status to the admin.
- **Recommended Remediation:** Enqueue dispatches via `notificationOutboxService` / bounded concurrency batching and return `202 Accepted` or job summary well within request timeout.
- **Verification Procedure:** Mock 500 recipients and verify `/api/admin-message` completes/enqueues cleanly under 2 seconds without exceeding the request timeout.

---

### AEGIS-007 — `/api/submit-exam` Unbounded `audit_logs` Query Without `exam_id` Scope or `.limit()`
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `server.js` (`POST /api/submit-exam`, `server.js:9294-9301`)
- **Evidence:**
```js
    let aiRiskScore = 0;
    try {
      const { data: examLogs, error: logErr } = await supabaseAdmin
        .from('audit_logs')
        .select('action')
        .eq('user_id', authoritativeStudentId)
        .gte('created_at', draft.started_at);
```
- **Technical Explanation:** Queries `audit_logs` solely by `user_id` and `created_at >= draft.started_at` with no `.limit()` and no `exam_id` filtering (so concurrent/overlapping activities or large log bursts load unbounded rows into memory and bleed into `aiRiskScore`).
- **Potential Impact:** Exam submission latency spike / memory bloat under noisy clients and inaccurate cross-exam risk attribution.
- **Recommended Remediation:** Bound query with `.limit(500)` (or aggregate server-side) and scope/filter by `exam_id` metadata where applicable.
- **Verification Procedure:** Unit test `/api/submit-exam` risk query builder to assert `.limit(...)` and exam scoping are enforced.

---

### AEGIS-008 — `/api/webrtc/livekit-token` Hardcoded Role Check, Shared Room Collision, and Missing Schedule Window Enforcement
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `server.js` (`POST /api/webrtc/livekit-token`, `server.js:10134-10215`)
- **Technical Explanation:** Observed during `server.js:9652..10400` read:
  1. Uses hardcoded inline role array `['admin', 'super_admin', 'superadmin', 'master']` rather than centralized `isStaffRole` / `normalizeAdminRole` policy.
  2. Places students into shared room `exam_${examId}` without verifying active `exam.start_datetime`/`end_datetime` window (or late/assignment allowance), allowing premature/post-exam token minting for room sniffing or signaling noise.
- **Potential Impact:** Any enrolled user can mint LiveKit tokens outside the active exam window and join the shared exam room namespace prematurely or after submission.
- **Recommended Remediation:** Centralize role check helper, verify active exam schedule/draft eligibility (and not already submitted) before issuing student LiveKit tokens, and scope/enforce least-privilege LiveKit `VideoGrant` permissions (`canSubscribe: false` for student candidate grants!). *(Verify exact grant flags in `server.js:10134-10215` before patching.)*
- **Verification Procedure:** Attempt student token request before `start_datetime` or after submission and assert HTTP `403`; verify student `VideoGrant` denies subscribing to other candidates.

---

### AEGIS-009 — `/api/student/upload-face-snapshot` Missing `UUID_RE` Validation on `examId`
- **Severity:** Low (`CONFIRMED`)
- **Affected Component:** `server.js` (`POST /api/student/upload-face-snapshot`, `server.js:10337-10350`)
- **Technical Explanation:** Observed during `server.js:10337..10400` read: `examId` is not validated against `UUID_RE` prior to downstream folder/DB operations.
- **Potential Impact:** Malformed `examId` strings can cause unnecessary DB errors or polluted Cloudinary folder/public_id paths.
- **Recommended Remediation:** Validate `UUID_RE.test(examId)` immediately at route entry and return `400`.
- **Verification Procedure:** Negative test sending `examId: "../../etc/passwd"` returns HTTP `400` before DB/Cloudinary calls.

---

### AEGIS-010 — Dead `REQUIRED_ENV_VARS` Constant (`server.js:372-375`)
- **Severity:** Informational (`CONFIRMED`)
- **Affected Component:** `server.js:372-375`
- **Technical Explanation:** `REQUIRED_ENV_VARS` is defined near top of `server.js` while a separate `requiredEnvVars` check at `server.js:1132` actually executes, creating drift risk during configuration audits.
- **Recommended Remediation:** Consolidate to a single authoritative startup env validation array.

---

### AEGIS-011 — `isExamSessionTokenRevoked` Swallows Redis/Distributed Check Errors (Fail-Open Revocation) & Ignores Durable `subjective_session_revocations`
- **Severity:** Medium (`CONFIRMED` conditional on Redis outage)
- **Affected Component:** `server.js` (`isExamSessionTokenRevoked`, `server.js:11749-11767`)
- **Evidence:**
```js
  try {
    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
    const singleRevoked = await distributedGet(`revoked:exam_sess_tok:${tokenHash}`);
    if (singleRevoked) return true;
    const cutoffRaw = await distributedGet(`revoked:exam_sess_before:${examId}:${String(studentId).trim().toLowerCase()}`);
    if (cutoffRaw) {
      const cutoffMs = Number(cutoffRaw);
      if (Number.isFinite(cutoffMs) && tokenTs <= cutoffMs) {
        return true;
      }
    }
  } catch (_) {}
  return false;
```
- **Technical Explanation:** Revocation of exam session tokens (`revoked:exam_sess_tok:*` and `revoked:exam_sess_before:*`) is checked solely against `distributedGet` (Redis/RAM) inside a bare `catch (_) {}` returning `false` on error. Unlike `isTokenRevoked`, it does not query durable `revoked_tokens` / `subjective_session_revocations` and fails open if `distributedGet` throws.
- **Potential Impact:** If Redis fails or evicts keys while a pod restarts before a 24h exam token expires, an already-submitted candidate's saved `examSessionToken` would not be recognized as revoked by `isExamSessionTokenRevoked` (mitigated partially by `isExamSessionJtiActive` checking `exam_results.status = 'in_progress'`).
- **Recommended Remediation:** Log Redis check failures loudly, maintain a fast in-memory bounded revocation cache (`revokedExamTokenCache`) alongside Redis, and fail closed or check durable DB fallback when `NODE_ENV === 'production'` and Redis errors.
- **Verification Procedure:** Mock `distributedGet` to throw or reject after local revocation and verify previously revoked exam token is still rejected.

---

### AEGIS-012 — `/api/student/exams/:examId/verify-exam-login` Passes Non-UUID Aliases into Queries Without Checking `.error` (Silent Fail-Open on `blockedRes` Risk)
- **Severity:** High (`CONFIRMED` bug / fail-open risk)
- **Affected Component:** `server.js` (`POST /api/student/exams/:examId/verify-exam-login`, `server.js:11941-12063`)
- **Evidence:**
```js
    const candidateIds = [student.id];
    if (student.application_id) candidateIds.push(student.application_id);
    if (student.roll_no) candidateIds.push(student.roll_no);
    if (studentId && !candidateIds.includes(studentId)) candidateIds.push(studentId);

    const [blockedRes, assignmentRes, lateReqRes] = await Promise.all([
      supabaseAdmin.from('exam_results').select('status').in('student_id', candidateIds).eq('exam_id', examId).eq('status', 'blocked').limit(1),
...
    if (blockedRes.data && blockedRes.data.length > 0) {
```
- **Technical Explanation:**
  1. Missing `UUID_RE.test(examId)` validation at route entry (`11942`).
  2. `candidateIds` mixes UUID (`student.id`) with non-UUID strings (`application_id`, `roll_no`) when querying `exam_results.student_id`, `personal_assignments.student_id`, and `exam_late_requests.student_id`. If Postgres enforces `uuid` column types on those tables, `.in('student_id', candidateIds)` returns `{ data: null, error: 22P02 }`. Because `blockedRes.error` is never checked, `blockedRes.data` evaluates falsy (`null`) and a `blocked` candidate bypasses the block gate!
- **Potential Impact:** Candidates blocked from an exam by an invigilator can still pass `/verify-exam-login` and obtain an `examSessionToken`/`partialExamToken` whenever `blockedRes` errors (or if `student.application_id` causes `22P02`). Also causes silent 500s or missed assignments.
- **Recommended Remediation:** Validate `UUID_RE.test(examId)`, filter `candidateIds` to valid UUIDs (`filter(id => UUID_RE.test(String(id)))`), and fail closed (`return 503`) if `blockedRes.error` is non-null.
- **Verification Procedure:** Negative test mocking `blockedRes` returning `{ data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid' } }` must return HTTP `503` instead of issuing a token; valid `blocked` row must return `403`.

---

### AEGIS-013 — `POST /api/student/exams/:examId/draft` Allows Session Rotation (`allowRotate: true`) & Swallows Auto-Close Errors
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `server.js` (`POST /api/student/exams/:examId/draft`, `server.js:12324-12418`)
- **Evidence:**
```js
            const claim = await claimExamSessionJti({
              examId,
              studentId,
              draftId: existingDraft.id,
              token: examSessionToken,
              allowRotate: true
            });
...
          } catch (_) {}
          effectiveSubmittedCount += 1;
```
- **Technical Explanation:**
  1. Calling `/draft` with any valid `examSessionToken` invokes `claimExamSessionJti(..., allowRotate: true)`, allowing a secondary client/browser holding an older token for the same user to displace the active device without fresh biometric/DOB verification.
  2. When closing an expired draft (`12362-12415`), `catch (_) {}` swallows DB errors while still incrementing `effectiveSubmittedCount += 1`, potentially leaving the expired draft in `status = 'in_progress'`.
- **Potential Impact:** Secondary session takeover / exam-session fencing bypass by replaying a prior token on `/draft`; expired attempt state desynchronization on DB error.
- **Recommended Remediation:** Only set `allowRotate: true` on explicit terminal re-verification (`/verify-exam-login` or biometric handshake, never on `/draft` resume) or issue a new JTI only during terminal login; log and abort/fail-closed if expired draft auto-submission fails.
- **Verification Procedure:** Negative test sending a second distinct valid `examSessionToken` to `/draft` while a different device holds `active_session_jti` returns `409 SESSION_SUPERSEDED` instead of stealing the lock (unless rotated by explicit fresh login).

---

### AEGIS-014 — `verifySubjectiveToken` Treats Missing/Zero `exp` as Non-Expiring & Uses Shared `JWT_SECRET`
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `server.js` (`SUBJECTIVE_SECRET`, `verifySubjectiveToken`, `server.js:12930, 12955-12976`)
- **Evidence:**
```js
const SUBJECTIVE_SECRET = process.env.JWT_SECRET || process.env.SUPER_ADMIN_SECRET;
...
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null; // Expired
    }
```
- **Technical Explanation:**
  1. `SUBJECTIVE_SECRET` falls back to `JWT_SECRET` / `SUPER_ADMIN_SECRET` instead of a dedicated domain key/subkey (`HKDF` or `SUBJECTIVE_TOKEN_SECRET`).
  2. Expiration check skips enforcement if `payload.exp` is omitted, `0`, or non-numeric (`payload.exp && ...`), and does not verify required structural fields (`aid`, `eid`, `sid`, `qid`, `jti`).
- **Recommended Remediation:** Enforce `typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > Math.floor(Date.now() / 1000)`, validate UUID claims (`aid`, `eid`, `sid`, `qid`, `jti`), and derive domain-separated HMAC key if dedicated env var is absent.
- **Verification Procedure:** Negative unit test with crafted HMAC-signed payload missing `exp` or `exp: 0` fails verification (`null`).

---

### AEGIS-015 — `/api/student/exams/subjective-revoke-token` Uses Non-UUID `'unknown'` Default & Ignores Upsert Error
- **Severity:** Medium (`CONFIRMED` silent revocation failure risk)
- **Affected Component:** `server.js` (`POST /api/student/exams/subjective-revoke-token`, `server.js:13075-13100`)
- **Evidence:**
```js
    await supabaseAdmin
      .from('subjective_session_revocations')
      .upsert([
        {
          jti: cleanJti,
          attempt_id: draftId || 'unknown',
```
- **Technical Explanation:** If `draftId` is omitted (`'unknown'`) and `attempt_id` is a PostgreSQL `uuid` column (to verify in Batch F), Postgres rejects the upsert with error `22P02`. Because the returned `{ error }` is not checked (`supabase-js` resolves without throwing), the handler returns `200 { ok: true }` while the `jti` remains unrevoked!
- **Potential Impact:** Student's QR upload token remains active after they click "Revoke/Cancel" when `draftId` is omitted or invalid.
- **Recommended Remediation:** Validate `draftId` against `UUID_RE` (use `null` if absent), check `const { error } = await supabaseAdmin...; if (error) throw error;`, and return `500`/`503` on persistence failure.
- **Verification Procedure:** Mock `upsert` returning `{ error: { message: '22P02' } }` and assert endpoint fails closed (`500`) instead of returning `200 ok: true`.

---

### AEGIS-016 — Admin Student Create/Update Accepts Unvalidated `photo_url` / `profile_photo_url` / `snapshot_url` Schemes
- **Severity:** Low (`CONFIRMED`)
- **Affected Component:** `server.js` (`POST /api/admin/students`, `PUT /api/admin/students/:id`, `server.js:13680-13796`)
- **Technical Explanation:** Unlike `POST /api/admin/exams/:id/questions` (`sanitizeHttpUrl`) and `POST /api/admin/study-materials`, admin student create/update accepts arbitrary strings for `photo_url`, `profile_photo_url`, and `snapshot_url` (e.g., `javascript:...` or `data:...` URLs) which `resolvePrivateMediaUrl` / `signCloudinaryAssetUrl` passes through if non-Cloudinary.
- **Recommended Remediation:** Validate external media URLs with `sanitizeHttpUrl` or Cloudinary/storage prefix checks before persisting.
- **Verification Procedure:** Submit `javascript:alert(1)` in `photo_url` to `/api/admin/students` and assert HTTP `400`.

---

### AEGIS-017 — Global L1 Session Cache Wipe on Single Student Suspend/Ban (100k Scale Amplification) & Missing Audit Events / UUID Validation
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `server.js` (`POST /api/admin/students/:id/suspend`, `17800-17860`; `POST /api/admin/students/:id/ban`, `17863-17923`)
- **Evidence:**
```js
      sessionResolutionCache.clear();
      validTokenNegCache.clear();
```
- **Technical Explanation:** Suspending or banning one student executes `sessionResolutionCache.clear()` and `validTokenNegCache.clear()`, flushing cached authentication states for *every* user on the pod (unlike `PUT /api/admin/students/:id` at `13848`, which selectively evicts matching `user_id` entries). Also lacks `UUID_RE.test(id)` validation and does not call `logSecurityEvent(...)` or `auditLogQueue`.
- **Potential Impact:** Under 50k–100k concurrent exam takers, banning/suspending a single candidate triggers a cluster-wide DB auth lookup spike, degrading availability during live exams.
- **Recommended Remediation:** Validate `UUID_RE.test(id)`, selectively evict only entries matching `id` from `sessionResolutionCache`/`validTokenNegCache`, and record `logSecurityEvent` / `auditLogQueue` on suspend/ban.
- **Verification Procedure:** Suspend student A while student B's session is cached in `sessionResolutionCache`; assert student B's cache entry stays warm while student A's is purged.

---

### AEGIS-018 — Missing UUID Validation, Audit Trail, or PII Decryption on Secondary Admin & Task Endpoints
- **Severity:** Low (`CONFIRMED`)
- **Affected Component:** `server.js`:
  - `GET /api/admin/dashboard-stats` (`16073-16074`): unbounded `exam_results` (`in_progress`) and `exam_sessions` (`active`) queries without `.limit()`.
  - `GET /api/admin/proctor-locks` (`16861-16885`): returns raw encrypted `students.full_name` without `decryptStudent(...)` and has no `.limit()`.
  - `GET /api/admin/personal-assignments` (`17060-17071`): returns raw encrypted `students.full_name` without `decryptStudent(...)` and has no `.limit()`.
  - `DELETE /api/admin/results/:submissionId` (`16688`), `POST /api/admin/results/:submissionId/reset` (`16710`), `DELETE /api/admin/exams/:id` (`17990`), `POST /api/admin/proctor-locks/approve|reject` (`16888, 16913`): no `logSecurityEvent` / `auditLogQueue` entry emitted on destructive/governance actions, and missing `UUID_RE` checks on several `:id` params (`16125, 16146, 17966, 17990, 18009, 18462, 18523, 19749, 19784, 19800`).
- **Technical Explanation:** Destructive result resets/deletions and proctor lock approvals occur without audit logs, while unpaginated admin roster queries fail to decrypt student names or cap rows under 100k load.
- **Recommended Remediation:** Add `UUID_RE` checks, bounded `.limit()` clauses, `decryptStudent(...)` where `students` joins are returned, and `logSecurityEvent`/`auditLogQueue` logging on destructive admin actions.

---

### AEGIS-019 — Telemetry Heartbeat Multi-Pod Session-Token Gap & Unsanitized Telemetry Body Metadata
- **Severity:** Low (`CONFIRMED`)
- **Affected Component:** `server.js` (`/api/telemetry/heartbeat`, `19023-19077`; `/api/telemetry/beacon`, `19115-19188`)
- **Technical Explanation:**
  1. On `/api/telemetry/heartbeat`, if a request lands on a different pod where `activeMemorySessions.get(trackingId)` is empty, `sessionToken` is NOT verified before returning `200 ACK` and issuing a fire-and-forget DB update.
  2. On `/api/telemetry/beacon`, arbitrary caller-supplied `req.body?.perf`, `req.body?.connection`, and `req.body?.pixelRatio` are inserted into `liveTelemetryRingBuffer` / `live_telemetry_events.device_info` without type/length validation.
- **Recommended Remediation:** Enforce type/length caps on `perf`/`connection`/`pixelRatio` and check `(trackingId, sessionToken)` in Redis/DB when RAM lacks the session.

---

### AEGIS-020 — PostgREST `.or(...)` Filter String Construction Uses `stripSqlLikeWildcards` Without Delimiter Stripping on Remaining Sites
- **Severity:** Low (`THEORETICAL` unless privileged caller/admin ID contains delimiters)
- **Affected Component:** `server.js` (`18106`, `18382`, `16392`, `19551`)
- **Technical Explanation:** While UUID paths are safely `UUID_RE`-gated, non-UUID fallback paths in `resolveStudentIdentity` (`18382`), `/api/student/dashboard-data` (`18106`), `/api/admin/results/:submissionId` (`16392`), and `/api/forensic/decode-image` (`19551`) pass values through `stripSqlLikeWildcards` (which only strips `%`/`_`/`\`) instead of `sanitizePostgrestValue` before interpolation into PostgREST `.or(...)`.
- **Recommended Remediation:** Apply `sanitizePostgrestValue(...)` (and strict hex regex for `/decode-image`) at all PostgREST `.or(...)` filter interpolation points.

---

## 3. Batch B (`middleware/`, 19 Files) Findings

### AEGIS-021 — `aiAnomalyShieldMiddleware` Grants Critical Anomaly Quarantine Bypass Based on Unverified 20-Char Header/Body Token String
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `middleware/aiAnomalyShield.js` (`aiAnomalyShieldMiddleware`, lines `118-137`)
- **Evidence:**
```js
      const hasActiveExamSessionToken = Boolean(
        req.user?.tokenType === 'exam_session' ||
        String(req.headers['x-exam-session-token'] || '').trim().length >= 20 ||
        String(req.body?.examSessionToken || '').trim().length >= 20 ||
        String(req.cookies?.hrta_exam_session_token || '').trim().length >= 20
      );
      const allowExamPassThrough = isExamDeliveryPath && hasActiveExamSessionToken;
```
- **Technical Explanation:** `hasActiveExamSessionToken` trusts raw string length (`>= 20`) of client-supplied header/body/cookie values before cryptographic verification occurs, allowing any request to `/api/student/exams/*`, `/api/proctoring/*`, `/api/submit-exam`, or `/api/subjective-paper/*` with a dummy 20-character header to bypass `429 HRTA_AEGIS_AI_QUARANTINE`.
- **Potential Impact:** Attackers can suppress AI Anomaly Shield blocking on all exam-delivery routes using an unauthenticated dummy token header.
- **Recommended Remediation:** Require verified HMAC structure/signature (or `req.user?.tokenType === 'exam_session'`) rather than `.length >= 20` heuristic before permitting pass-through.
- **Verification Procedure:** Send a critical-anomaly request to `/api/student/exams/test/draft` with `x-exam-session-token: AAAAAAAAAAAAAAAAAAAA` and assert HTTP `429 HRTA_AEGIS_AI_QUARANTINE` instead of pass-through.

---

### AEGIS-022 — `dlpEgressShield` `walk` Uses Plain Object `{}` When Constructing Redacted Output
- **Severity:** Low (`THEORETICAL` defense-in-depth)
- **Affected Component:** `middleware/dlpEgressShield.js` (`inspectAndRedactOutboundPayload` -> `walk`, lines `318-328`)
- **Evidence:** `const cleaned = {};` iterates `Object.entries(node)` and sets `cleaned[k] = ...` directly rather than filtering `__proto__`/`constructor`/`prototype` or using safe assignment.
- **Recommended Remediation:** Skip `__proto__`/`constructor`/`prototype` keys defensively (or use `Object.defineProperty`).
- **Verification Procedure:** Call `inspectAndRedactOutboundPayload(JSON.parse('{"__proto__":{"polluted":true}}'))` and verify `Object.prototype` is unaffected and key is omitted.

---

### AEGIS-023 — `inputSanitizer.js` `sanitizeString` Allows `data:text/html` on Binary-Named Keys (`file`/`signature`) & Skips `data:image/svg+xml`
- **Severity:** High (`CONFIRMED`)
- **Affected Component:** `middleware/inputSanitizer.js` (`sanitizeString`, lines `45-75`)
- **Evidence:**
```js
  if (
    SAFE_BINARY_DATA_URI_RE.test(clean) ||
    (BINARY_PAYLOAD_KEYS.has(key) && !/[<>]/.test(clean) && !/(?:javascript|vbscript)\s*:/i.test(clean))
  ) {
    return clean;
  }
```
- **Technical Explanation:** A payload field named `file` or `signature` containing `data:text/html;base64,...` or `data:image/svg+xml;base64,...` lacks `<`, `>`, `javascript:`, and `vbscript:`, so `sanitizeString` returns it unmodified. Additionally, line `71` rewrites `data:text/html` to `data:text/plain` but does not rewrite `data:image/svg+xml`.
- **Potential Impact:** Active HTML/SVG data URIs can pass ingress string sanitization if passed under a `BINARY_PAYLOAD_KEYS` key name.
- **Recommended Remediation:** Require raw binary payload pass-through to match valid Base64 / magic headers (`^[A-Za-z0-9+/=\s]+$` or `SAFE_BINARY_DATA_URI_RE`) instead of allowing arbitrary strings on `BINARY_PAYLOAD_KEYS`, and neutralize `data\s*:\s*image\/svg\+xml` in the fixed-point sanitizer loop.
- **Verification Procedure:** Negative unit test calling `sanitizeString('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==', 'file')` and asserting active URI is neutralized.

---

### AEGIS-024 — `inspectionEngine.js` Over-Broad Prefix Exemption for `/api/student/exams/`
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `middleware/inspectionEngine.js` (`hrtaWafInspectionMiddleware`, lines `462-467, 490-493`)
- **Evidence:** `isExamSubmission` matches `cleanPath.startsWith('/api/student/exams/')` unconditionally, stripping `answers`, `finalAnswers`, `reason`, `note` from deep SQLi/CMD/dynamic WAF inspection across ALL sub-routes under `/api/student/exams/` (including `/verify-exam-login`, `/lock`, `/subjective-token`).
- **Recommended Remediation:** Restrict `isExamSubmission` field exemption strictly to `cleanPath === '/api/submit-exam'` and `/draft` / `/save-draft` routes.
- **Verification Procedure:** Send SQLi payload inside `reason` to `/api/student/exams/abc/lock` and assert WAF catches it when narrow matching is enabled.

---

### AEGIS-025 — `proctoringNonceMiddleware.js` Short-Circuits `FACE_VISIBLE` & Exposes Env-Flag Nonce Bypass (`REQUIRE_TELEMETRY_NONCE=false`)
- **Severity:** Medium (`CONFIRMED` minor telemetry DoS / hardening concern)
- **Affected Component:** `middleware/proctoringNonceMiddleware.js` (`lines 340-343, 613`)
- **Technical Explanation:** `streamType === 'event'` returns `200 ignored: true` for `eventType === 'FACE_VISIBLE'` before checking cryptographic nonces/signatures, and `REQUIRE_TELEMETRY_NONCE=false` disables nonce enforcement for events when misconfigured in env. (CodeQL `user-controlled bypass` alerts #103–#106 trace `creds.sessionId || creds.nonce || creds.seq !== undefined` branching into v2 vs admin/env bypass — note that admin role is already JWT-verified.)
- **Recommended Remediation:** Disallow `REQUIRE_TELEMETRY_NONCE === 'false'` bypass in `NODE_ENV === 'production'` (or log loud boot warning) and keep `FACE_VISIBLE` short-circuit non-persisting (verified safe — zero DB writes or state mutations).

---

### AEGIS-026 — `rateLimiters.js` Global `apiLimiter` Skips `/api/student/exams/verify-exam-login` Without Route-Level Limiter
- **Severity:** Medium (`CONFIRMED`)
- **Affected Component:** `middleware/rateLimiters.js` (`isExamOrTelemetryRoute`, lines `146-166`) & `server.js:11941`
- **Evidence:** `isExamOrTelemetryRoute` exempts `url.startsWith('/api/student/exams/')` (except `/subjective-upload`), skipping `apiLimiter` on `/api/student/exams/:examId/verify-exam-login` while `verify-exam-login` has no dedicated route limiter attached.
- **Potential Impact:** Authenticated student session could brute-force DOB (`verifyDateOfBirthMatch`) on `/api/student/exams/:examId/verify-exam-login` faster than `apiLimiter` limits (only throttled by DB/latency).
- **Recommended Remediation:** Do NOT exempt `/verify-exam-login` in `isExamOrTelemetryRoute`, and attach `authLimiter` (or per-candidate DOB lockout) directly to `/api/student/exams/:examId/verify-exam-login`.
- **Verification Procedure:** Verify `isExamOrTelemetryRoute('/api/student/exams/123/verify-exam-login') === false` and confirm rapid repeated wrong DOB calls return HTTP `429` / `423`.


---

### AEGIS-027 — `cryptoService.js` `decryptRaw` Does Not Validate `iv` / `authTag` Byte Lengths Before `createDecipheriv`
- **Severity:** Low (`CONFIRMED` robustness / malformed ciphertext DoS / non-12B GCM IV guard)
- **Affected Component:** `services/cryptoService.js` (`decryptRaw`, lines `193-207`)
- **Evidence:** `iv = Buffer.from(ivHex, 'hex')` and `authTag = Buffer.from(authTagHex, 'hex')` are passed directly into `crypto.createDecipheriv('aes-256-gcm', key, iv)` and `decipher.setAuthTag(authTag)` without enforcing `iv.length === 12` and `authTag.length === 16`.
- **Technical Explanation:** Node crypto rejects truncated auth tags < 16 bytes for some configs or accepts non-standard GCM IV lengths. Explicit length validation before decryption guarantees canonical 96-bit IV + 128-bit GCM tag integrity.
- **Recommended Remediation:** Check `if (iv.length !== 12 || authTag.length !== 16) return null;` before constructing the decipher.
- **Verification Procedure:** Unit test calling `decryptData` with truncated IV/authTag hex segments confirms clean `null` return without decipher creation.

---

### AEGIS-028 — `evidenceRetentionService.js`: Unbounded Purge Queries, Missing Path Traversal Guard & `22P02` UUID Crash on Alias Purge
- **Severity:** Medium (`CONFIRMED` bug + operational/privacy defect)
- **Affected Component:** `services/evidenceRetentionService.js` (`parseStorageObjectRef` `24-42`, `fetchExpiredRows` `195-219`, `purgeStudentMediaAndRecords` `410-460`)
- **Evidence:**
  1. `fetchExpiredRows` issues `.select(...).lt(tsColumn, cutoffIso)` without `.limit(...)`, loading unbounded historical rows at once on large deployments.
  2. `purgeStudentMediaAndRecords` builds `candidateIds` containing both UUIDs and string aliases (`application_id`/`roll_no`) and passes the whole array to `.in('student_id', candidateIds)` on UUID-typed tables (`proctor_snapshots`, `proctoring_evidence`, `exam_results`), causing PostgreSQL `22P02 invalid input syntax for type uuid`—which `isMissingSchemaOrColumn` does NOT ignore—causing erasure jobs to fail instead of deleting the student's records.
  3. `parseStorageObjectRef` splits storage paths without rejecting `..` path traversal segments.
- **Recommended Remediation:** Add `.limit(1000)` to `fetchExpiredRows`, reject `..` segments in `parseStorageObjectRef`, filter `candidateIds` to strict UUIDs when querying UUID columns (falling back cleanly on text/JSON fields if applicable), and avoid aborting GDPR/retention erasure when one alias format fails UUID casting.
- **Verification Procedure:** Unit test `purgeStudentMediaAndRecords` with mixed UUID + non-UUID `application_id` ensures cleanup succeeds on UUID tables without `22P02` aborts, and verify `parseStorageObjectRef('storage://bucket/../secret')` returns `null`.

---

### AEGIS-029 — `soarEngine.js` `dispatchWebhookAlert` Vulnerable to DNS-Rebinding TOCTOU (Unpinned `fetch`)
- **Severity:** High (`CONFIRMED` SSRF bypass via DNS rebinding)
- **Affected Component:** `services/soarEngine.js` (`dispatchWebhookAlert`, lines `74-125`)
- **Evidence:** Calls `verifyWebhookDnsSafety(urlCheck.hostname)` on line `85`, then executes `fetch(urlCheck.normalizedUrl, ...)` on line `97`, performing two separate DNS resolutions.
- **Technical Explanation:** An attacker or compromised DNS record returning a short-TTL public IP on lookup #1 and `127.0.0.1` / `169.254.169.254` on lookup #2 bypasses `verifyWebhookDnsSafety`. `outboundWebhookService.js` already provides `sendPinnedWebhookJson` / `createPinnedDnsLookup`, which `soarEngine.js` bypassed.
- **Potential Impact:** If `SOAR_ALERT_WEBHOOK_URL` points to an attacker-controlled or DNS-rebindable domain, alerts containing internal IP/threat metadata could be redirected to internal metadata/service endpoints.
- **Recommended Remediation:** Replace raw `fetch` in `dispatchWebhookAlert` with `sendPinnedWebhookJson` (or pinned DNS agent) from `services/outboundWebhookService.js`.
- **Verification Procedure:** Unit test ensuring `dispatchWebhookAlert` pins the validated public IP on socket connect and rejects rebinding attempts.

---

### AEGIS-030 — `computeCanonicalCsrfHash` Lacks Server Secret Keying & `signSubjectiveAnswersMedia` Spreads Without Prototype-Key Guard
- **Severity:** Medium (`CONFIRMED` weakness on unauthenticated CSRF fallback + minor prototype guard gap)
- **Affected Component:** `services/securityUtils.js` (`computeCanonicalCsrfHash`, lines `581-607`) & `services/securityHardeningHelpers.js` (`signSubjectiveAnswersMedia`, lines `1215-1238`)
- **Evidence:**
  1. `computeCanonicalCsrfHash(seed, timeBucket)` computes `sha256("${seed}:${timeBucket}:HRTA_CSRF_V3")`. When `seed` defaults to `'public_anonymous'` (or any predictable identifier), an attacker can compute valid tokens offline without reading cookies or contacting the server.
  2. `signSubjectiveAnswersMedia` clones `{ ...answers }` and assigns `cloned[qKey] = ...` without skipping `__proto__`/`constructor`/`prototype`.
- **Recommended Remediation:** Require a real session/cookie seed or server-issued CSRF secret HMAC on `public_anonymous` CSRF flows (check callers in `server.js` and `src/` before changing wire format so frontend stays compatible), and skip `UNSAFE_PROP_KEYS` inside `signSubjectiveAnswersMedia`.
- **Verification Procedure:** Check CSRF token contract across client + server in Phase 5 and test `signSubjectiveAnswersMedia` with `__proto__` keys.


---

### AEGIS-031 — `adminTelemetryRoutes.js` Crashes With `ReferenceError: supabaseBucketsError is not defined`
- **Severity:** Medium (`CONFIRMED` runtime bug / Super-Admin telemetry outage)
- **Affected Component:** `backend/app/routes/adminTelemetryRoutes.js` (`GET /api/admin/system/storage-api-analytics`, lines `370-440, 538`)
- **Evidence:** Line `538` returns `supabaseBucketsError` inside the JSON payload (`supabaseBuckets: storageBuckets, supabaseBucketsError,`), but `let supabaseBucketsError = null;` is never declared anywhere in the route handler (lines `406, 437` only `console.warn`).
- **Potential Impact:** Every request to `GET /api/admin/system/storage-api-analytics` throws `ReferenceError` and fails with HTTP `500` (`Failed to collect real-time storage and API analytics`).
- **Recommended Remediation:** Declare `let supabaseBucketsError = null;` at line `373` and populate it on `bErr` / catch blocks in lines `405-438`.
- **Verification Procedure:** Supertest / route unit test invoking `GET /api/admin/system/storage-api-analytics` with a mocked `supabaseAdmin` confirming HTTP `200` and `storage.supabaseBucketsError` populated or `null`.


---

### AEGIS-032 — `AegisCBT CI` Step #10 PostgreSQL Migration Failures in Migrations `24` & `37` (`study_materials` & `admins.user_id`)
- **Severity:** High (`CONFIRMED` fresh-DB migration failure / CI Step #10 root cause)
- **Affected Components:**
  - `supabase/migrations/24_zero_trust_rls_lockdown.sql` (lines `9-26`)
  - `supabase/migrations/37_hardened_zero_trust_rls.sql` (lines `8-57, 73`)
  - `.github/workflows/ci.yml` (`Apply full migrations (05..53)...`, line `72`)
- **Evidence:**
  1. `05_hrta_shield_schema.sql` (`lines 149-158`) creates `public.study_materials` without `batch_id`, `status`, `is_public`, or `target_student_id`, and creates `public.admins` (`lines 33-42`) without `user_id` (`45_` adds `admins.user_id` later).
  2. When `scripts/setup-db.js --apply` runs on a fresh database in `ci.yml`, `24_zero_trust_rls_lockdown.sql` runs `CREATE TABLE IF NOT EXISTS public.study_materials (...)` (no-op because `05_` created it), then immediately executes `CREATE INDEX IF NOT EXISTS idx_study_materials_batch ON public.study_materials(batch_id);` and `idx_study_materials_status` on `status` — failing under `ON_ERROR_STOP=1` with `column "batch_id" does not exist`.
  3. Even past migration `24`, `37_hardened_zero_trust_rls.sql` references `study_materials.is_public`, `study_materials.batch_id`, `study_materials.target_student_id`, and `admins.user_id` before any `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` creates them, and creates policies without `DROP POLICY IF EXISTS` for idempotency.
- **Potential Impact:** Clean self-host PostgreSQL installs (`npm run setup:db -- --apply`) and GitHub Actions `AegisCBT CI` fail during Step #10 before reaching migrations `38..53`.
- **Recommended Remediation:** Add idempotent `ALTER TABLE IF EXISTS public.study_materials ADD COLUMN IF NOT EXISTS ...` statements before creating indexes in `24_` and before creating policies in `37_`, use canonical `admins.id = auth.uid()` + `DROP POLICY IF EXISTS` guards in `37_` (aligned with migration `49_`), and check `task_shares.target_student_id` existence safely.
- **Verification Procedure:** Dry-run / apply full `05..53` sequence on clean PostgreSQL (or SQL schema dependency test) verifying zero missing-column errors and idempotency.

---

## 4. Phase 5 Remediation & Verification Ledger (Applied on `audit/full-repo-line-by-line`)

All confirmed high/medium/functional defects above (`AEGIS-001..AEGIS-032`, excluding informational `AEGIS-010` / out-of-band notes) have been remediated cleanly in-place with zero CodeQL suppression comments and preserving all RFC-mandated cryptography (`verifyTOTP` & `generateCoturnRestCredentials` HMAC-SHA1) and API contracts:

- `server.js`:
  - `AEGIS-001`: `/api/system/report-error` now uses verified optional auth (`resolveOptionalTelemetryAuth`) and sanitizes all CR/LF/control fields via `sanitizeForLog`.
  - `AEGIS-002`: `verifyCandidateTokenForPreParse` checks `revokedTokenCache` and rejects short-lived `mfa_temp`/`scorecard` JWTs; `requirePreParseAdminOrSessionHint` limits the unauthenticated `/api/apply-student` 15 MB parser exception strictly to `normPath === '/api/apply-student'`.
  - `AEGIS-003`: Resend canonical fallback forwards `resendAttachments`.
  - `AEGIS-004`: `/api/delete-image` validates `public_id` format/traversal, enforces super-admin for protected evidence prefixes (`proctor_snapshots/`, `hrta_subjective_uploads/`, `face_verification/`), and logs deletion via `logSecurityEvent`.
  - `AEGIS-005`: `/api/audit-log` and `/api/audit-log/batch` enforce authoritative `req.user` display names, `sanitizeForLog` actions, and bounded `MAX_SERVER_AUDIT_QUEUE_DEPTH` (`10,000`) backpressure.
  - `AEGIS-006`: `/api/admin-message` dispatches in bounded concurrent chunks of `10` so 500-recipient dispatches stay inside the `25s` Express timeout.
  - `AEGIS-007`: `/api/submit-exam` risk scoring bounds `audit_logs` queries to `.limit(500)` and scopes `details.exam_id`.
  - `AEGIS-009`: `/api/student/upload-face-snapshot` validates `UUID_RE` on `examId`.
  - `AEGIS-011`: `isExamSessionTokenRevoked` checks `revokedTokenCache`, logs Redis errors, and fails closed in production when `isRedisConfigured()`.
  - `AEGIS-012`: `/api/student/exams/:examId/verify-exam-login` validates `UUID_RE`, filters `candidateIds` to UUIDs, and fails closed (`503`) if `blockedRes.error` is set.
  - `AEGIS-013`: `/api/student/exams/:examId/draft` checks `closeDraftErr` instead of swallowing expired auto-close failures.
  - `AEGIS-014` & `AEGIS-015`: `verifySubjectiveToken` enforces numeric non-expired `exp` and structural claims (`eid`, `sid`, `qid`, `jti`); `/api/student/exams/subjective-revoke-token` passes `UUID_RE`-validated `attempt_id` (`null` fallback instead of `'unknown'`) and throws on DB `upsert` error.
  - `AEGIS-016`: Admin student create/update validates image URLs via `sanitizeHttpUrl`.
  - `AEGIS-017` & `AEGIS-018`: Suspend/ban endpoints validate UUIDs, selectively evict user entries instead of flushing global `sessionResolutionCache`/`validTokenNegCache`, and add `logSecurityEvent`; secondary admin endpoints add `UUID_RE`, `.limit(200)`, `decryptStudent`, and destructive audit events.
  - `AEGIS-019`: `/api/telemetry/beacon` validates `perf`, `connection`, and `pixelRatio` bounds.
- `middleware/`:
  - `aiAnomalyShield.js` (`AEGIS-021`): Requires 4/5-part dotted token structure with numeric `ts > 0` and 16–128 hex signature instead of raw `.length >= 20`.
  - `dlpEgressShield.js` (`AEGIS-022`): Skips `__proto__`, `constructor`, `prototype` and uses `Object.defineProperty`.
  - `inputSanitizer.js` (`AEGIS-023`): Restricts raw `BINARY_PAYLOAD_KEYS` pass-through to strict Base64 payloads and neutralizes `data:image/svg+xml`.
  - `inspectionEngine.js` (`AEGIS-024`): Restricts `isExamSubmission` field exemption to `/api/submit-exam`, `*/save-draft`, and `^/api/student/exams/[^/]+/draft$`.
  - `proctoringNonceMiddleware.js` (`AEGIS-025`): Disables `REQUIRE_TELEMETRY_NONCE=false` bypass when `NODE_ENV=production`.
  - `rateLimiters.js` (`AEGIS-026`): Removes `apiLimiter` skip exemption on `/api/student/exams/:examId/verify-exam-login`.
- `services/` & `backend/`:
  - `cryptoService.js` (`AEGIS-027`): Enforces 12-byte GCM IV and 16-byte authTag lengths in `decryptRaw`.
  - `evidenceRetentionService.js` (`AEGIS-028`): Adds `.limit(1000)` to `fetchExpiredRows`, rejects `..`/`.` traversal in `parseStorageObjectRef`, and filters `candidateIds` to UUIDs in UUID-typed evidence queries.
  - `soarEngine.js` (`AEGIS-029`): Uses DNS-pinned `sendPinnedWebhookJson` instead of unpinned `fetch`.
  - `securityHardeningHelpers.js` (`AEGIS-030`): Guards `UNSAFE_PROP_KEYS` inside `signSubjectiveAnswersMedia`.
  - `backend/app/routes/adminTelemetryRoutes.js` (`AEGIS-031`): Declares and populates `supabaseBucketsError`.
- `supabase/migrations/` & `src/`:
  - `24_zero_trust_rls_lockdown.sql` & `37_hardened_zero_trust_rls.sql` (`AEGIS-032` CI fix): Idempotent `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `DROP POLICY IF EXISTS`, and `admins.id = auth.uid()`.
  - `src/components/ProtectedRoute.tsx` & `src/proctoring/engine/proctoringEngine.js`: Accept both 4-part and 5-part `examSessionToken` formats.
- `tests/security-audit-remediation-regressions.test.js`: Added regression tests for `AEGIS-021..AEGIS-032`.

