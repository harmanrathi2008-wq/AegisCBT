# AegisCBT — Complete Platform Architecture, Interconnections & Integration Guide

> **Purpose:** This document is the single technical reference for engineers, institutional operators, and contributors deploying, extending, or auditing **AegisCBT**. It explains every major feature, how the frontend (`src/`), backend (`server.js`, `backend/`, `middleware/`, `services/`), and database (`supabase/migrations/`) connect together, and how to hook up required and optional external services safely.

---

## 1. High-Level Architecture Overview

AegisCBT runs as a unified full-stack Node.js/Express application (`server.js`) that serves both the REST API (`/api/*`) and the React + Vite single-page application (`src/`, built to `dist/` in production) on port `3000`.

```text
Browser / Candidate SPA (React 18 + Vite + Tailwind + PWA)
   │  ├─ `src/lib/api.js` (apiClient + structured `api.*` namespaces)
   │  ├─ `src/App.jsx` (Route table + Global 1st-party CSRF/Trace fetch interceptor)
   │  └─ `src/lib/proctoringTelemetryClient.js` (Per-session nonce + monotonic seq + ephemeral HMAC)
   ▼
Express Edge & Security Pipeline (`server.js`)
   │  1. Trust Proxy, Cookie Parser, Helmet Security Headers (`middleware/securityHeaders.js`)
   │  2. Strict Origin/CORS & Host-Header Locking (`services/securityUtils.js`)
   │  3. Edge & Network Shields (`cloudflareTokenValidation`, `idsWatcher`, `blockManager`,
   │     `firewall`, `canaryShield`, `probingProtection`, `stealthRouter`, `originValidation`)
   │  4. NAT-Aware Rate Limiting (`apiLimiter`, `authLimiter`, `telemetryLimiter`, `submitExamLimiter`)
   │  5. Raw-Byte Webhook Parsers (`/api/payments/webhooks/:gateway`, `/api/proctoring/livekit-webhook`)
   │  6. Body Parsing + Sanitization + WAF + AI Anomaly Shield + DLP Egress Shield
   │  7. CSRF Gate (`verifyCSRF`) + Auth (`verifyUserJWT` / `verifyAdminJWT` / `requireSuperAdmin`)
   ▼
Modular Routers & Domain Services
   │  ├─ Auth, Admissions, Students, Batches, Exams, Scoring, Mail, Webhooks (`server.js`)
   │  ├─ Proctoring & Nonce Telemetry (`/api/proctoring/*` → `backend/app/routes/proctoringRoutes.js`)
   │  ├─ AI Doubt Solver & Quotas (`/api/ai/*` → `backend/app/routes/aiRoutes.js`)
   │  └─ 25 Backend Services (`services/*.js`)
   ▼
Data & Optional Infrastructure Plane
   ├─ Required: PostgreSQL via Supabase (Core tables + Migrations `05` → `57` + Zero-Trust RLS)
   ├─ Optional: Upstash Redis (multi-pod rate limits, leases, payment locks, caches)
   ├─ Optional: Razorpay / Cashfree / Stripe (automated batch checkout + webhooks)
   ├─ Optional: LiveKit SFU / Coturn TURN (multi-stream camera + screen proctoring)
   ├─ Optional: Groq LLM + Turso LibSQL (AI Doubt Solver + conversation persistence)
   ├─ Optional: Cloudinary (avatars, study PDFs, Visual Paper Studio snips, subjective uploads)
   ├─ Optional: Resend / SMTP (OTP login, scorecards, quota cooldown alerts, bulk mail)
   └─ Optional: Cloudflare Turnstile & Edge Ban Sync + Outbound Webhooks / WORM Audit Anchor
```

---

## 2. Express Request Pipeline (Execution Order in `server.js`)

Understanding middleware ordering prevents subtle security or webhook bugs when adding routes:

| Order | Layer / Middleware | File | What It Does |
| --- | --- | --- | --- |
| 1 | `cookieParser()` + `configureSecurityHeaders` | `middleware/securityHeaders.js` | Parses `hrta_session_token`, `hrta_exam_session_token`, `hrta_partial_exam_token`, and `hrta_csrf_seed` cookies; injects HSTS, strict CSP, `Permissions-Policy`, COOP/CORP, `X-Frame-Options`. |
| 2 | Dynamic Preflight + `cors(corsOptions)` + Host Lock | `server.js:441-509` | Restricts cross-origin & `Host` headers strictly to configured `PRIMARY_DOMAIN` / `ALLOWED_ORIGINS` (plus localhost in dev). |
| 3 | Pre-Body Edge / IDS / IPS | `server.js:526-555` | Runs **before JSON body parsing**: `verifyCloudflareSecret`, `cloudflareHeaderShield`, authoritative `req.realIp`, `idsWatcherMiddleware`, `hrtaShieldBlockMiddleware`, `firewallMiddleware`, `hrtaCanaryTrapMiddleware`, `probingProtectionMiddleware`, `stealthRouterMiddleware`. |
| 4 | Origin & Health / Keepalive | `server.js:626-654` | `serverSideOriginValidation`; `/health`, `/wakeup`, `/api/health`; dual-secret `/api/keepalive`. |
| 5 | `apiLimiter` + Size-Scoped Parsers | `server.js:657-776` | NAT-aware rate limits (`middleware/rateLimiters.js`); small body caps for `/api/csp-report` (`10kb`) and `/api/system/report-error` (`50kb`); `15mb`/`25mb` parsers for subjective/media/AI routes; **`express.raw()` for `/api/payments/webhooks/:gateway`** to preserve exact HMAC bytes; global `1mb` JSON fallback. |
| 6 | Payload Inspection & Egress DLP | `server.js:791-814` | Prototype-pollution key sanitization (`sanitizeObjectKeys`), `hrtaWafInspectionMiddleware` (`middleware/inspectionEngine.js`), `sanitizeInputPayload`, `aiAnomalyShieldMiddleware`, and `dlpEgressShieldMiddleware` (redacts secrets/stack traces on responses). |
| 7 | Server-to-Server Webhook Bypass | `server.js:2726` | Mounts `/api/proctoring/livekit-webhook` before `verifyCSRF` (authenticated via signed LiveKit JWT + SHA-256 body hash). Payment webhooks are authenticated via gateway HMAC signatures + exempted from browser CSRF. |
| 8 | `verifyCSRF` | `server.js:2733` | Validates `X-HRTA-CSRF` / `X-CSRF-Token` (`HRTA_CSRF_V3` HMAC) on browser mutations while safely allowing verified public/webhook exemptions. |
| 9 | Modular Feature Routers | `server.js:2734-2774` | Mounts `/api/ai` (`aiRoutes.js`), `/api/proctoring` (`proctoringRoutes.js`), `/api/payments/*` + `/api/public/verify-receipt/*` (`paymentRoutes.js`), webhooks & super-admin vouchers/orders (`paymentWebhookAdminRoutes.js`), and `/api/batches*` (`batchRoutes.js`). |

---

## 3. Complete Backend Module Map

### 3.1 Middleware (`middleware/` — 21 files)

| File | Responsibility |
| --- | --- |
| `securityHeaders.js` | Helmet headers, CSP directives (`connect-src`, `script-src`, `frame-src`), standardized `Permissions-Policy`. |
| `cloudflareTokenValidation.js` | Optional origin-lock header (`CLOUDFLARE_SECRET_TOKEN`) check marking `req.cfEdgeVerified`. |
| `cloudflareHeaderShield.js` | Validates Cloudflare edge forwarding metadata when behind Cloudflare proxy. |
| `originValidation.js` | Blocks forged direct browser access without trusted Origin/Referer headers on protected mutations. |
| `idsWatcher.js` | Passive HTTP anomaly & suspicious pattern telemetry collector feeding `securityEventQueue`. |
| `blockManager.js` | Sub-millisecond L1 + Upstash Redis IP blocklist (`hrtaShieldBlockMiddleware`) & Cloudflare Edge ban sync hook. |
| `firewall.js` | Database-backed firewall rule cache (`banned_ips`) and break-glass IP allowlist (`HRTA_ADMIN_BREAKGLASS_IPS`). |
| `canaryShield.js` | Decoy honeypot paths (`/wp-admin`, `/.git`, `/phpmyadmin`, etc.) that log scanners and trigger SOAR evaluation. |
| `probingProtection.js` | Rejects scanner probing for `/.env`, backup archives, or internal configs. |
| `stealthRouter.js` | Masks non-SPA direct browser probes while keeping legitimate public routes & verification pages intact. |
| `rateLimiters.js` | Exam-hall NAT-aware rate limiters (`apiLimiter`, `authLimiter`, `telemetryLimiter`, `submitExamLimiter`, `livekitTokenLimiter`). |
| `advancedRateLimiter.js` | Configurable sliding-window limiter used on public endpoints (`/api/public/*`) and high-sensitivity paths. |
| `inspectionEngine.js` | Adaptive WAF signature matcher (SQLi, XSS, path traversal, command injection). |
| `inputSanitizer.js` | Deep payload sanitizer stripping dangerous HTML/script payloads while preserving math/exam tokens. |
| `aiAnomalyShield.js` | Fast behavioral risk scoring middleware with optional async Groq zero-day payload triage (`ENABLE_AUTONOMOUS_AI_WAF`). |
| `dlpEgressShield.js` | Response "exit check" redacting leaked secrets, stack traces, or CSV-injection attempts. |
| `hmacValidation.js` | HMAC request verification utilities & clock-drift validation (`HMAC_MAX_DRIFT_MS`). |
| `proctoringNonceMiddleware.js` | Generates 256-bit CSPRNG session nonces + ephemeral HMAC keys and enforces monotonic `seq`, `eventNonce` single-use leases, and drift windows on `/api/proctoring/events`, `/event`, `/log-incident`, `/heartbeat`. |
| `adminProtection.js` | Additional administrative route protection helpers. |
| `validator.js` | `express-validator` schemas for email, OTP verification, audit logs, and image upload payloads. |
| `errorTemplates.js` | Sanitized HTML/JSON forbidden & error templates with zero stack leakage. |

### 3.2 Domain Services (`services/` — 25 files)

| Service | Primary Consumers | Responsibility |
| --- | --- | --- |
| `paymentService.js` | `server.js`, `aiRoutes.js`, `proctoringRoutes.js` | Optional multi-gateway orchestration (Razorpay, Cashfree, Stripe), integer paise pricing, voucher SHA-256 hashing, server receipt numbers, webhook verification, enrollment activation/expiry & `evaluateBatchAccessState`. |
| `accessPolicyService.js` | `server.js`, `aiRoutes.js` | 3-tier access policy engine (`system_policies` GLOBAL_DEFAULT → highest `batch_policies` tier → `student_policy_overrides`) with short TTL cache. |
| `examIntegrityService.js` | `server.js`, `proctoringRoutes.js`, `proctoringNonceMiddleware.js` | Deterministic HMAC seeded question/option shuffler (`EXAM_ORDER_SECRET`), server answer-window gate, `TelemetryReplayGuard`, `TelemetryLivenessMonitor`, accommodation weighting, collusion pair detector. |
| `cryptoService.js` | `server.js`, `proctoringRoutes.js` | Argon2 password hashing, AES-256-GCM field encryption (`v1:iv:ct:tag`) with key rotation (`ENCRYPTION_KEY_ROTATION_STATE`), SHA-256 + HMAC audit log chaining (`signLogEntry`, `verifyLogChainDetailed`). |
| `securityHardeningHelpers.js` | `server.js`, `aiRoutes.js` | Pure helpers: Cloudinary path validation, subjective answer merge (never overwrites mobile uploads), numerical range parsing, MCQ-multiple partial marking, clamped scoring, account lock & policy field allowlist helpers. |
| `securityUtils.js` | `server.js`, `aiRoutes.js`, `proctoringRoutes.js` | PostgREST filter sanitization, HTML escaping, URL sanitization (`sanitizeHttpUrl`), constant-time string compare, JWT secret candidates, role & enrollment status helpers. |
| `aegisSecurityEngine.js` | `server.js` | Lockout jail state, geo-fencing (`AEGIS_ALLOWED_COUNTRIES` / `AEGIS_ALLOWED_REGIONS`), failure tracking. |
| `rateLimiterService.js` | `server.js` | Dual identity + IP rate checking and account lockouts. |
| `natAwareRateLimit.js` | `middleware/rateLimiters.js` | NAT-safe key generator weighting candidate `Application ID` / user ID separately from shared exam-hall campus IPs. |
| `otpService.js` | `server.js` | CSPRNG OTP generation, hashed storage (`persistent_otps`), attempt counting, single-use verification across login/apply/MFA. |
| `distributedStore.js` | Middleware & Services | Upstash Redis REST wrapper + `BoundedTtlCache` L1 fallback for single-use leases, token revocation, and quota state. |
| `auditLogQueue.js` | `server.js`, `proctoringRoutes.js`, `proctoringNonceMiddleware.js` | Serialized hash-chained append queue writing `signed_audit_logs` + optional external `AUDIT_WORM_WEBHOOK_URL` anchoring. |
| `securityEventQueue.js` | Middleware & Services | Batched security event ingestion into `security_events` / `intrusion_alerts` and SOAR pipeline. |
| `soarEngine.js` | `server.js` | Automated Security Orchestration & Response (blocks malicious IPs, dispatches `SOAR_ALERT_WEBHOOK_URL`), explicitly skips auto-banning shared NAT IPs on student exam telemetry (`_soarHandled: true`). |
| `threatScorer.js` & `aiThreatPredictor.js` | `server.js`, `soarEngine.js` | Multi-signal IP/session threat scoring and auth anomaly detection. |
| `cloudflareEdgeSync.js` | `blockManager.js` | Optional Cloudflare WAF IP Access Rules sync (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID`). |
| `outboundWebhookService.js` | `server.js` | SSRF-protected (blocks loopback/RFC1918/link-local/metadata IPs) HMAC-SHA256 signed webhook dispatcher for institutional ERP events (`exam.submitted`, `payment.captured`, `payment.refunded`, `bulk.imported`, etc.). |
| `notificationOutboxService.js` | `server.js` | Persistent email/notification outbox queue with retries (`Resend` / `Nodemailer`). |
| `brandingService.js` | `server.js` | Public white-label institution config (`INSTITUTE_NAME`, `INSTITUTE_LOGO_URL`, accent color, support email). |
| `bulkImportService.js` | `server.js` | Two-step dry-run CSV preview & server-validated commit for bulk students and questions. |
| `liveExamOpsService.js` | `server.js` | Live invigilator announcements (`broadcasts`), validated candidate time extensions, and live attempt roster ops. |
| `backupExportService.js` | `server.js`, `scripts/backup-export.js` | Verified JSON institutional snapshot export (PII redacted by default) + formula-injection-safe RFC-4180 CSV export. |
| `resilienceService.js` | `server.js` | Circuit breakers and graceful degradation probes for optional services. |
| `securityDbClient.js` | `server.js` | Optional isolated security telemetry Supabase client (`SECURITY_SUPABASE_URL`) falling back to primary `supabaseAdmin`. |

### 3.3 Modular Backend Sub-Apps (`backend/app/`)
- `backend/app/routes/proctoringRoutes.js`: Policy read (`GET /api/proctoring/policy/:examId`), cryptographic nonce issuance (`POST /api/proctoring/session-nonce`), liveness heartbeat (`POST /api/proctoring/heartbeat`), replay-protected telemetry (`POST /api/proctoring/events`, `/event`, `/log-incident`), human-review queue (`GET /api/proctoring/review/:submissionId`, `PATCH /api/proctoring/events/:eventId/review`), accommodations (`PATCH /api/proctoring/accommodations/:examId/:studentId`), collusion pair report (`GET /api/proctoring/collusion-report/:examId`), TTL evidence purge (`POST /api/proctoring/purge-expired`), and LiveKit server webhook handler (`createLiveKitWebhookHandler()`).
- `backend/app/routes/aiRoutes.js`: Pre-LLM prompt injection guardrail, 3-tier quota resolution + 5-hour lockout engine (`GET /api/ai/student/quota-status`, `POST /api/ai/chat`, `POST /api/ai/solve-doubt`), private Cloudinary student image upload scoped to `hrta_student_doubts/<slug>/`, Turso LibSQL conversation CRUD (`/api/ai/conversations/*`), and admin quota management (`/api/ai/admin/quotas*`).
- `backend/app/services/paymentFlowService.js`: Shared payment & voucher ledger orchestration (`lookupActiveVoucherByCode`, `getStudentVoucherUsageCount`, atomic Migration 43 `reserveVoucherForStudent` with Migration 41 fallback, `releaseVoucherSlot`, `finalizeVerifiedPaymentOrder`, `revokeEnrollmentForOrder`).
- `backend/app/routes/paymentRoutes.js`: Gateway config discovery (`GET /api/payments/config`), public receipt verification (`GET /api/public/verify-receipt/:receiptNo`), dual rate-limited anti-enumeration voucher quoting (`POST /api/payments/quote`), concurrency-locked order creation (`POST /api/payments/create-order`), cryptographic + S2S verification (`POST /api/payments/verify`), order reconciliation & cancellation, and student receipt history.
- `backend/app/routes/paymentWebhookAdminRoutes.js`: Raw-bytes HMAC webhooks (`/api/payments/webhooks/:gateway`, `/api/razorpay/webhook`) with fail-closed S2S re-verification fallback, plus Super-Admin hashed voucher (`per_student_limit`) and payment ledger revocation APIs.
- `backend/app/routes/batchRoutes.js`: Batch catalog filtering (`GET /api/batches`), Super-Admin batch CRUD/email invites (`POST/PUT/DELETE /api/batches*`), Cloudinary banner upload, and passcode-gated enrollment (`/api/batches/by-code/enroll`, `/api/batches/:id/enroll`).

---

## 4. Complete Frontend Module Map (`src/`)

- **Core Entry & Transport (`src/App.jsx`, `src/lib/api.js`, `src/lib/authToken.js`, `src/components/ProtectedRoute.tsx`):**
  - `apiClient()` automatically attaches `Authorization: Bearer <token>`, `X-HRTA-CSRF: 1`, `X-CSRF-Token` (`HRTA_CSRF_V3`), `X-HRTA-Trace-ID`, `X-Session-ID`, and `x-exam-session-token`, and performs silent 401 token refresh for non-public endpoints.
  - `src/App.jsx` also wraps first-party `window.fetch` calls to `/api/*` so even components calling `fetch()` directly receive CSRF + trace headers.
  - `ProtectedRoute` guards `/admin/*` (`['admin', 'super_admin']`) and `/student/*` (`['student']`) with sessionStorage + JWT role checks.
- **Public & Verification Routes (`src/pages/public/`):**
  - `/` (`LandingPage`), `/login` (`MainLogin`), `/executive-access` (`ExecutiveAccess`), `/apply` (`StudentApply`), `/system-status` (`SystemStatusPage`), `/verify-scorecard` (`VerifyScorecardSearch` — verifies **both** scorecards and `?receiptNo=` payment receipts), `/scorecard/verify` (`ScorecardVerificationView`), `/upload-paper` (`MobileSubjectiveUpload`), plus `/features`, `/security`, `/how-it-works`, `/pricing`, `/about`, `/contact`, `/privacy`, `/terms`, `/timer`.
- **Candidate Terminal & Portal (`src/pages/student/`):**
  - `StudentDashboard` (enrolled batches, catalog checkout/join-code, order reconciliation, printable receipts), `StudentBatchView` (gated workspace), `AIDoubtSolverPage`, `StudentExams`, `StudentMaterials`, `StudentMessages`, `StudentTasks`, `Leaderboard`, `StudentProfile`, `StudentResults`.
  - **Exam Flow:** `ExamLogin` (DOB/password or direct-access check → mints `examSessionToken`) → `ExamFaceVerification` (Stage 2 webcam capture) → `ExamInstructions` → `ExamInterface` (`useProctoring` + `proctoringTelemetryClient` + seeded questions + mobile QR subjective sync + broadcasts) → `ExamReviewInterface`.
- **Admin & Security Consoles (`src/pages/admin/`):**
  - `AdminDashboard` (Students, Batches + Pricing/Visibility/Join-Code, Vouchers & Payment Ledger, Exams, Mail, Policies, Analytics), `ManageStudents`, `ExamsList`, `CreateExam`, `EditExam`, `ExamQuestions`, `VisualPaperStudio` (PDF snip-to-question), `ResultsManagement`, `ReviewSubmission` (human-in-the-loop proctoring signal review, mark overrides, accommodations), `AdminScorecard`, `ManageSupportTickets`, `SecurityCommandCenter` (live IDS/SOAR feed, audit chain verification, firewall rules, collusion report, evidence purge, outbound webhooks, CSV bulk import, verified snapshot export).

---

## 5. End-to-End Feature Lifecycles & Cross-Layer Interconnections

### Lifecycle A: Candidate Onboarding, Auth & Session Integrity
1. **Self-Application or Admin Creation:** Public candidate applies on `/apply` (`POST /api/apply-student` + Turnstile + OTP → `/api/apply-student/verify-otp`) or Admin creates/imports candidates (`POST /api/admin/students` or CSV importer). PII (`full_name`, `email`, `phone`, etc.) is encrypted via AES-256-GCM (`cryptoService.js`) before storage.
2. **OTP / MFA Login:** `MainLogin` (`/login`) or `ExecutiveAccess` (`/executive-access`) calls `/api/send-student-otp` | `/api/send-admin-otp` | `/api/send-superadmin-otp` → `/api/verify-otp` (and `/api/verify-mfa` for step-up). Passwords/DOBs verify via Argon2; sessions are persisted in `session_activity` and delivered via signed JWT + HttpOnly cookie (`hrta_session_token`).
3. **Liveness & Revocation:** `App.jsx` polls `/api/session-heartbeat` every 45s. Admin suspend/ban (`POST /api/admin/students/:id/suspend` or `/ban`) immediately sets `studentStatusCache` + Redis `student:blocked:<id>`, locks active `exam_sessions`, and revokes `session_activity` tokens across both L1 RAM and Redis.

### Lifecycle B: Batches, Optional Payments, Vouchers & Access Control
Payments are **100% optional** and activate dynamically when a batch has `price_paise > 0` or `access_policy = 'paid'` AND at least one gateway key is configured.
1. **Catalog & Eligibility:** `GET /api/batches` uses `filterBatchesForViewer()` so archived and `visibility='private'` batches never leak to non-admin students (`AdminDashboard` sets `visibility: 'public' | 'private'`, `price_paise`, `access_policy`, `join_code`).
2. **Pricing Quote & Checkout (`BatchCheckoutModal.jsx` + `paymentRoutes.js`):**
   - `POST /api/payments/quote` applies strict dual rate limiting (`checkDualRateLimit`, 12/min student, 30/min IP) on voucher probes, returns uniform indistinguishable rejection messages (`UNIFORM_VOUCHER_ERROR`) to stop code enumeration, and computes integer paise subtotal, per-student voucher eligibility (`per_student_limit`), discount, and payable total **exclusively server-side** using `calculateServerOrderPricing()`.
   - `POST /api/payments/create-order` checks account status (`isStudentAccountBlocked(student)`), enforces a single active pending checkout per student+batch via `idx_unique_active_pending_order_per_student_batch` (Migration 43), reserves both global `max_uses` and `per_student_limit` atomically via `redeem_batch_voucher_for_student_atomic` (with Migration 41 fallback), validates `returnUrl` using exact `URL.origin` equality (`sanitizePaymentReturnUrl()`), creates the gateway order via `createGatewayOrder()`, and persists `batch_payment_orders` (rolling back voucher reservations cleanly if any waiver/order step fails).
3. **Settlement, Reconcile & Webhooks (`paymentRoutes.js` + `paymentWebhookAdminRoutes.js`):**
   - Client return triggers `POST /api/payments/verify` (verifies Razorpay HMAC signature AND runs S2S confirmation via `fetchGatewayPaymentStatus`, rejecting Razorpay `amount_refunded > 0`, verifying Cashfree `/payments` sub-resource `SUCCESS` + amount + `order_id`, and checking Stripe `metadata.student_id` / `client_reference_id` ownership).
   - Gateway webhooks hit `/api/payments/webhooks/:gateway` (`express.raw()` preserving raw bytes), verify HMAC signatures (`verifyRazorpayWebhookSignature`, `verifyCashfreeWebhookSignature`, `verifyStripeWebhookSignature`), and fail closed to S2S verification whenever capture payloads omit exact `amount` or `currency`.
   - Settlement runs idempotently (`finalizeVerifiedPaymentOrder`), activates `student_batch_enrollments` (`access_source='payment'`), marks voucher redemption as `redeemed`, and emits `payment.captured` to `outboundWebhookManager`.
   - Pending orders can be re-checked via `POST /api/payments/orders/:orderId/reconcile` or abandoned via `cancel` (releasing both `used_count` and the student redemption slot). Refunds/chargebacks via webhook or admin revoke (`POST /api/admin/payments/orders/:orderId/revoke`) revoke enrollment and emit `payment.refunded`.
4. **Public Receipt & Scorecard Verification Gate:** `/verify-scorecard` (`VerifyScorecardSearch.jsx`) supports both Scorecard verification (`POST /api/public/verify-scorecard`) and Payment Receipt verification (`GET /api/public/verify-receipt/:receiptNo`, auto-loaded via `?receiptNo=...`), returning masked PII and safe print layouts (`src/lib/printableDocument.js` via blob print preview + `html2canvas` fallback — never `document.write()`).
5. **Downstream Batch Access Gates:** `evaluateBatchAccessState()` and `isEnrollmentCurrentlyActive()` are enforced across exam listings, exam login, exam questions, late-access requests (`canRequestLateExamAccess`), proctoring (`proctoringRoutes.js`), AI Doubt Solver (`aiRoutes.js`), batch study materials, and announcements.

### Lifecycle C: Exam Delivery, Seeded Randomization & Authoritative Scoring
1. **Authoring:** `CreateExam`, `EditExam`, `ExamQuestions`, or `VisualPaperStudio` (uploads source PDF + crops raster question images via `POST /api/admin/exams/:examId/snip-question`).
2. **Pre-Exam Gate:** `ExamLogin` verifies assignment/batch enrollment + optional DOB/direct-access pass (`POST /api/student/exams/:examId/verify-exam-login`) and returns a signed `x-exam-session-token`. `ExamFaceVerification` captures Stage 2 selfie (`POST /api/student/upload-face-snapshot`) validated for photographic complexity (`hasMinimumPhotographicComplexity`).
3. **Seeded Delivery:** `GET /api/student/exams/:examId/questions` checks terminal token + schedule window (`validateExamAcceptanceWindow`), strips answer keys (`scrubQuestionForCandidate`), and shuffles questions/options deterministically per `(examId, studentId, attemptNumber)` using `EXAM_ORDER_SECRET`.
4. **Drafting & Mobile Subjective Sync:** `ExamInterface` auto-saves via `save-draft`. Candidates can scan a QR code (`/upload-paper?token=...`) to upload handwritten answer pages from a phone; `mergeExamAnswersPreservingSubjective()` guarantees desktop saves never erase mobile-uploaded subjective images.
5. **Submission & Scoring (`POST /api/submit-exam`):** Server recomputes total score from canonical `questions` rows (`parseNumericalRangeSafe`, `computeMcqMultiplePartialScore`, `computeClampedScoreSummary`), inspects answer timing (`analyzeAnswerTimingAnomalies`), updates `exam_results`, and emits `exam.submitted` outbound webhook.

### Lifecycle D: Replay-Protected Proctoring & Human Review
1. **Nonce Bootstrap:** `proctoringTelemetryClient.js` requests a 256-bit nonce + ephemeral session HMAC key from `POST /api/proctoring/session-nonce` (stored in `telemetryReplayGuard` + Redis).
2. **Telemetry & Heartbeats:** `ExamInterface` (`ProctoringEngine`) and `api.proctoring.logIncident` all route through `sendSequencedProctoringEvent()` + `startTelemetryHeartbeat()`, attaching `{ sessionId, nonce, seq, eventNonce, signature }` to every packet. `proctoringEventNonceValidator` & `proctoringHeartbeatNonceValidator` reject replays, gaps, stale timestamps, or missing nonces with `403` and emit alerts to `securityEventQueue` + `signed_audit_logs`.
3. **LiveKit Media Webhooks:** If LiveKit is enabled, server webhooks hit `POST /api/proctoring/livekit-webhook` (JWT + SHA-256 body hash + JTI replay cache) to record `server_observed_media_event` facts when a camera/room drops.
4. **Human-in-the-Loop Triage:** Client telemetry **never** auto-disqualifies a candidate. Invigilators review evidence on `ReviewSubmission` (`/admin/results/:submissionId`) via `PATCH /api/proctoring/events/:eventId/review` (clearing false positives recalculates `ai_risk_score`), manage accessibility accommodations (`PATCH /api/proctoring/accommodations/:examId/:studentId`), and inspect post-exam collusion leads (`GET /api/proctoring/collusion-report/:examId`).

### Lifecycle E: AI Doubt Solver & 3-Tier Policy/Quota Chain
- Access requires an active, non-suspended student account, active batch enrollment (when opened inside a batch), and **no active `in_progress` exam** within the past 4 hours (anti-cheating shield).
- Policy precedence: `student_policy_overrides` → highest limit across enrolled `batch_policies` (`premium` > `standard` > `free`) → `system_policies` (`GLOBAL_DEFAULT`).
- Exceeding daily quota triggers a persisted 5-hour cooldown lockout (`student_ai_quotas.locked_until`) and sends a notification email; Super Admins can lift locks or override limits from `/admin/dashboard`.

---

## 6. How to Hook Systems Up (`.env`, SQL Migrations & External Services)

### 6.1 Required Core Setup
1. **Secrets (`.env`):** Generate 64-hex CSPRNG strings for `JWT_SECRET`, `SESSION_SECRET`, `AUDIT_SECRET`, `APP_HMAC_SECRET`, `SERVER_SECRET`, `OTP_HMAC_SECRET`, `EXAM_SESSION_SECRET`, `EXAM_ORDER_SECRET`, `STUDENT_DATA_ENCRYPTION_KEY`, `DATA_ENCRYPTION_KEY`, `AEGIS_SECURITY_SALT`, `SUPER_ADMIN_SECRET`. Never prefix server secrets with `VITE_`.
2. **Supabase PostgreSQL:** Set `SUPABASE_URL`, `VITE_SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
3. **Migrations Order (`supabase/migrations/`):**
   1. Run `05_hrta_shield_schema.sql` **first** (creates core tables: `students`, `admins`, `exams`, `questions`, `exam_results`).
   2. Run `03_immutable_signed_logs.sql` → `04_security_hardening.sql` → `06_peak_security_hardening.sql` → `07_*` → `08_*`.
   3. Run `09_` through `57_deep_audit_schema_rls_and_indexes.sql` in ascending numeric order:
      - `39_append_only_audit_log_immutability.sql` (append-only triggers on `signed_audit_logs`)
      - `40_human_review_and_accommodations.sql` (proctoring human disposition columns)
      - `41_bank_grade_batch_payments.sql` (`batch_payment_orders`, `batch_vouchers`, `voucher_redemptions`, paid enrollment provenance)
      - `42_security_audit_hardening.sql` (`batches.visibility` `'public' | 'private'`)
      - `54_consent_ledger.sql` & `55_drop_unused_face_encoding.sql` (DPDP/GDPR consent ledger & cleanup)
      - `56_audit_checkpoints_and_otp_cleanup_lockdown.sql` & `57_deep_audit_schema_rls_and_indexes.sql` (RLS/privilege lockdown, schema reconciliation & hot-path indexes)

### 6.2 Optional Integrations Cookbook

| Feature / Module | Required Env Keys | Webhook / Callback URL to Configure Externally | Graceful Fallback When Unconfigured |
| --- | --- | --- | --- |
| **Razorpay Batch Checkout** | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | `https://YOUR_DOMAIN/api/payments/webhooks/razorpay` | Disabled in `GET /api/payments/config`; manual/passcode/free batch enrollment stays active. |
| **Cashfree Batch Checkout** | `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET`, `CASHFREE_ENV` (`sandbox`/`production`) | `https://YOUR_DOMAIN/api/payments/webhooks/cashfree` | Disabled unless configured. |
| **Stripe Batch Checkout** | `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `https://YOUR_DOMAIN/api/payments/webhooks/stripe` | Disabled unless configured. |
| **Live Video Proctoring (LiveKit)** | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | `https://YOUR_DOMAIN/api/proctoring/livekit-webhook` | Falls back to peer-to-peer encrypted WebRTC (`webrtc-signal/*`) or client-only camera monitoring. |
| **P2P TURN Relay (Coturn)** | `WEBRTC_STUN_URL`, `WEBRTC_TURN_URL`, `WEBRTC_TURN_SECRET` (see `docs/COTURN_DEPLOYMENT.md`) | — | Public Google STUN fallback in `/api/webrtc-config`. |
| **Distributed State & Leases (Redis)** | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | — | Bounded L1 in-memory `BoundedTtlCache` (single-instance safe). |
| **AI Doubt Solver (Groq + Turso)** | `GROQ_API_KEY`, `GROQ_PRIMARY_MODEL`, `GROQ_FALLBACK_MODEL`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | — | `/api/ai/conversations` returns `503` cleanly when Turso is absent; `/api/ai/*` quota gates still work. |
| **Bot Protection (Turnstile)** | `VITE_TURNSTILE_SITE_KEY`, `VITE_CLOUDFLARE_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `CLOUDFLARE_TURNSTILE_SECRET_KEY` | Allowlist domain in Cloudflare Turnstile | Falls back to built-in signed challenge CAPTCHA (`/api/security/captcha`) when unconfigured. |
| **Email & OTP (Resend)** | `RESEND_API_KEY` (or `RESEND_OTP_API_KEY` / `RESEND_MAIL_API_KEY`), `OTP_FROM_EMAIL`, `FROM_EMAIL`, `ADMIN_FROM_EMAIL`, `SECURITY_FROM_EMAIL` | Domain SPF/DKIM in Resend | Outbox logs safely; dev OTPs remain inspectable via server logs when non-prod. |
| **Media Storage (Cloudinary)** | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `VITE_CLOUDINARY_CLOUD_NAME` | — | Upload endpoints return clear configuration errors rather than crashing. |
| **Edge / SOAR / Audit WORM** | `CLOUDFLARE_SECRET_TOKEN`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID`, `SOAR_ALERT_WEBHOOK_URL`, `AUDIT_WORM_WEBHOOK_URL` | Outbound HTTPS receiver | Optional edge sync & external WORM mirroring skipped cleanly when unset. |

---

## 7. Cross-Layer Audit Summary & Improvement Roadmap

### 7.1 Bugs Discovered & Resolved During Full-Codebase Mapping
1. **Sequenced Proctoring Telemetry (`src/pages/student/ExamInterface.jsx`, `src/lib/api.js`):** Exam proctoring telemetry and `api.proctoring.logIncident` route through `sendSequencedProctoringEvent` with per-session nonce, monotonic `seq`, `eventNonce`, and ephemeral HMAC signature whenever `REQUIRE_TELEMETRY_NONCE=true` (the default).
2. **Batch Assignment Payload Mismatch (`src/lib/api.js` vs `server.js`):** `api.superadmin.assignStudentToBatch` sent `{ batch_id }` while `POST /api/admin/students/:id/assign-batch` expected `{ batchId }`. Fixed both client (`{ batchId }`) and server (`extractAssignBatchId` accepting `batchId` or `batch_id` + audit log), and made `POST /api/admin/students/:id/assign-exam` accept both `exam_id` and `examId`.
3. **Divergent Duplicate Policy Routes (`server.js`):** Unified `PUT /api/admin/policies/system` with `PUT /api/admin/policies/global` (both now `.upsert` `GLOBAL_DEFAULT` cleanly with `logSecurityEvent`) and unified `PUT /api/admin/policies/student/:studentId` with `PUT /api/admin/students/:studentId/policy` (both now allow `proctoring_strictness` and log `STUDENT_POLICY_OVERRIDE`).
4. **Public Endpoint Retry Hygiene (`src/lib/api.js`):** Added `/api/public/verify-receipt`, `/api/public/branding`, `/api/payments/config`, `/api/scorecard/public-verify`, `/api/system-status`, and `/api/verify-turnstile` to `PUBLIC_PATHS`.

### 7.2 High-Value Areas for Future Improvement
- **Persistent Outbound Webhooks & Modularized Backend Routes (Completed):** `outboundWebhookManager` now persists endpoints with AES-256-GCM encrypted secrets in `public.outbound_webhook_endpoints` (`46_outbound_webhooks_persistence.sql`) and hydrates on startup; exports, webhooks, CSV import, and SuperAdmin consoles have been extracted into `backend/app/routes/adminExportWebhookImportRoutes.js` and `backend/app/routes/superAdminRoutes.js`.
- **Admin Policy Management UI Consolidation:** Ensure every option supported by `/api/admin/policies/*` (`proctoring_strictness`, batch AI minute/hourly/daily limits, student accommodations) is consistently surfaced and edited via unified `apiClient` helpers rather than mixed raw `fetch()` calls.
- **Automated Payment Webhook Staging Drills:** Periodically run gateway sandbox webhook tests (`razorpay`, `cashfree`, `stripe`) against `/api/payments/webhooks/:gateway` with Redis enabled to confirm cross-pod idempotency under duplicate webhook retries.
- **Modularize `server.js` Domain Routers:** Over time, extract remaining inline route groups in `server.js` (auth, batches/payments, exams/scoring, admin operations) into `backend/app/routes/*.js` matching `aiRoutes.js` and `proctoringRoutes.js`.
