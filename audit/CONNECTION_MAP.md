# AegisCBT / HRTA AEGIS — System Trust Boundary & Connection Map

> **Status:** Phase 1 baseline mapped from `0e875a6` (`audit/full-repo-line-by-line`). Middleware/route/DB/network/secret cells are refined and cross-checked as Batches A–H are read line 1 to EOF.  
> **Rule:** Env var names only; never record secret values.

---

## 1. End-to-End Trust & Data-Flow Pipeline

```text
Internet / Campus NAT Client (Browser / PWA / Mobile QR Upload / Capacitor Android)
  │
  ▼ [TLS + Optional Cloudflare CDN/WAF]
Express App (`server.js:440+`)
  ├─ Layer 0A: `cookieParser`, `configureSecurityHeaders` (Helmet + nonce CSP), `protocolSmugglingGuardMiddleware`, strict `cors(corsOptions)`
  ├─ Layer 0B: `verifyCloudflareSecret`, `markCloudflareEdgeHeaders`, `cloudflareHeaderShield` -> authoritative `req.realIp = extractRealClientIp(req)`
  ├─ Layer 1-2 Edge IPS: `idsWatcherMiddleware` -> `hrtaShieldBlockMiddleware` -> `firewallMiddleware` -> `hrtaCanaryTrapMiddleware` -> `probingProtectionMiddleware` -> `stealthRouterMiddleware` -> `serverSideOriginValidation`
  ├─ Pre-Parser Guards: `/api/` `apiLimiter`; raw-body route carveouts (`server.js:1061` webhooks); `requirePreParseUploadCredential` (`25mb`); `requirePreParseAdminOrSessionHint` (`15mb`); default `1mb` JSON/urlencoded
  ├─ Post-Parser Inspection: `sanitizeObjectKeysMiddleware` -> `hrtaWafInspectionMiddleware` -> `sanitizeInputPayload` -> `aiAnomalyShieldMiddleware` -> `dlpEgressShieldMiddleware`
  ├─ Layer 3 Auth & CSRF (`server.js:3078..3361`):
  │    • `verifyCSRF` mounted on `/api` (`server.js:3217`) — enforces double-submit/header rules for cookie auth (skip-list to verify in Batch A/B)
  │    • `verifyUserJWT`, `verifyAdminJWT`, `requireSuperAdmin`, `requireStepUp2FA`, `resolveSessionToken` (exam session tokens)
  ├─ Modular Routers (`/api/...`): `aiRoutes`, `proctoringRoutes`, `paymentRoutes`, `paymentWebhookAdminRoutes`, `adminTelemetryRoutes`, `batchRoutes`, `adminExportWebhookImportRoutes`, `superAdminRoutes`
  └─ Monolith Handlers (`server.js`) & SPA Fallback (`dist/index.html` nonce-injected)
        │
        ├─► Data Plane: Supabase Main (`supabaseAdmin` / RLS `supabase`) + Supabase Shield (`securityDbClient.js`) + Upstash Redis REST (`distributedStore.js`) + Turso LibSQL (`tursoService.js`)
        └─► External Integrations: Resend / SMTP (`nodemailer`), Cloudinary, LiveKit (`livekit-server-sdk`), Groq AI, Cloudflare Turnstile & Edge API, Razorpay / Cashfree / Stripe, Outbound Webhooks (`outboundWebhookService.js`), WORM Audit Webhook
```

---

## 2. Express Middleware & Route Security Matrix

### 2.1 Global Pipeline (`server.js`)
| Order | Line | Middleware / Mount | Purpose & Notes | Batch Status |
|---|---|---|---|---|
| 1 | 474 | `cookieParser()` | Parses cookies for session/CSRF | Batch A verified |
| 2 | 496 | `configureSecurityHeaders` | Helmet CSP/HSTS/headers | Pending Batch B |
| 3 | 499 | `protocolSmugglingGuardMiddleware` | Rejects method/URL override headers, normalizes HPP | Pending Batch B |
| 4 | 561 | `cors(corsOptions)` + `OPTIONS *` | Origin allowlist enforcement | Batch A verified |
| 5 | 570, 598, 629 | `/healthz`, `/readyz`, `/internal/metrics` | Health/readiness (`isShuttingDown`), bearer-protected metrics | Batch A verified |
| 6 | 707–716 | `verifyCloudflareSecret`, `markCloudflareEdgeHeaders`, `cloudflareHeaderShield`, `req.realIp` | Edge lock + authoritative IP extraction | Pending Batch B |
| 7 | 722–737 | `idsWatcherMiddleware`, `hrtaShieldBlockMiddleware`, `firewallMiddleware`, `hrtaCanaryTrapMiddleware`, `probingProtectionMiddleware`, `stealthRouterMiddleware` | IPS blocklist, canary traps, path probe & stealth filtering | Pending Batch B |
| 8 | 798 | `serverSideOriginValidation` | Server-side origin/host check | Pending Batch B |
| 9 | 831 | `app.use('/api/', apiLimiter)` | Campus-NAT-aware rate limiter | Pending Batch B |
| 10 | 877 | `POST /api/system/report-error` | **Mounted BEFORE `parseJson1mb` & `verifyCSRF`!** (`50kb` JSON) -> feeds `pushSecurityEvent` | **AEGIS-001** |
| 11 | 1038–1074 | Pre-parse upload guards (`25mb`, `15mb`), raw webhook body capture (`1061`), `parseJson1mb`, `urlencoded(1mb)` | Guards memory DoS via `verifyCandidateTokenForPreParse` / `requirePreParseAdminOrSessionHint` | **AEGIS-002** |
| 12 | 1114–1126 | `sanitizeObjectKeysMiddleware`, `hrtaWafInspectionMiddleware`, `sanitizeInputPayload`, `aiAnomalyShieldMiddleware`, `dlpEgressShieldMiddleware` | Prototype pollution key strip, WAF, XSS/SQLi sanitizer, anomaly + DLP | Pending Batch B |
| 13 | 3217 | `app.use('/api', verifyCSRF)` | Cookie-session CSRF guard (routes mounted earlier bypass unless explicitly wired) | Batch A verify |
| 14 | 3220–3353 | Modular routers mounted under `/api` (`/api/ai`, `/api/proctoring`, `/api/*`) | Separate route modules under `backend/app/routes/` | Pending Batch D |

### 2.2 Modular Routers (`backend/app/routes/`)
| Router File | Base Path | Auth Applied at Mount | Internal Role / CSRF / Limiter Notes (To Verify in Batch D) |
|---|---|---|---|
| `aiRoutes.js` | `/api/ai` | `verifyUserJWT`, `createModularRouterLimiter('ai_router')` | Student `/student/quota-status`, `/conversations*`, `/upload-image`, `/chat`, `/doubt-solver`, `/solve-doubt`, `/proctoring-report`; Admin `/admin/quotas*` |
| `proctoringRoutes.js` | `/api/proctoring` | `verifyUserJWT`, `createModularRouterLimiter('proctoring_router')` (check webhook path!) | `/policy/:examId`, `/session-nonce`, `/heartbeat`, `/event(s)`, `/log-incident`, `/report/:examId`, `/review*`, `/summary/:examId`, `/events/:eventId/review`, `/accommodations/:examId/:studentId`, `/collusion-report/:examId`, `/purge-expired`; LiveKit webhook |
| `paymentRoutes.js` | `/api` | Passed `verifyUserJWT`, `checkDualRateLimit` into factory | Public `/payments/config`, `/public/verify-receipt/:receiptNo`; Student `/payments/quote`, `/payments/create-order`, `/payments/verify`, `/payments/orders/:orderId/reconcile`, `/payments/orders/:orderId/cancel`, `/payments/my-orders` |
| `paymentWebhookAdminRoutes.js` | `/api` | Passed `verifyAdminJWT`, `requireSuperAdmin`, raw webhook body | Unauthenticated signed webhook `/payments/webhooks/:gateway`; Admin `/admin/vouchers*`, `/admin/payments/orders*` |
| `adminTelemetryRoutes.js` | `/api` | Passed `verifyAdminJWT`, `requireSuperAdmin` | `/admin/payments/webhook-logs`, `/admin/vouchers/analytics`, `/admin/system/storage-api-analytics` |
| `batchRoutes.js` | `/api` | Passed `verifyUserJWT`, `verifyAdminJWT`, `requireSuperAdmin` | `/batches*`, `/upload-batch-banner`, `/batches/by-code/enroll`, `/batches/:id/enroll` |
| `adminExportWebhookImportRoutes.js` | `/api` | Mixed public (`/public/branding`) & admin | `/admin/export/*`, `/public/branding`, `/admin/webhooks*`, `/admin/import/preview`, `/admin/import/commit` |
| `superAdminRoutes.js` | `/api` | `verifyAdminJWT`, `requireSuperAdmin` | `/superadmin/live-stats`, `/superadmin/batch-analytics/:batchId`, `/superadmin/update-batch-banner`, `/superadmin/assign-exam`, `/superadmin/mark-attendance`, `/superadmin/post-announcement`, `/superadmin/upload-study-material`, `/superadmin/student-full-profile/:studentId` |

### 2.3 Inline Routes in `server.js` (High-Risk Groups — Verified Against Lines 1..10400 & Queued for 10401..22042)
*Full 200+ inline route inventory from `audit/_phase1_raw.json` spans pre-auth public endpoints, student exam lifecycle, WebRTC/LiveKit proctoring, QR subjective uploads, admin/superadmin controls, forensic watermarks, and telemetry:*
- **Unauthenticated / Public Endpoints (`server.js`):** `/healthz`, `/readyz`, `/health`, `/wakeup`, `/api/health`, `/api/wakeup`, `/api/student/wakeup`, `/api/keepalive`, `/internal/system/ping`, `/.well-known/security.txt`, `/security.txt`, `/robots.txt`, `/llms.txt`, `/hrta-bimi-logo.svg`, `/api/system-status`, `/api/system/report-error`, `/api/verify-turnstile`, `/api/verify-recaptcha`, `/api/security/captcha`, `/api/verify-mfa`, `/api/setup-mfa`, `/api/send-admin-otp`, `/api/aegis/perimeter-check`, `/api/send-superadmin-otp`, `/api/send-student-otp`, `/api/verify-otp`, `/api/contact`, `/api/verify-scorecard-token`, `/api/public/verify-scorecard`, `/api/student/login`, `/api/apply-student`, `/api/apply-student/verify-otp`, `/api/public/published-exams`, `/api/telemetry/session/handshake`, `/api/telemetry/heartbeat`, `/api/telemetry/disconnect`, `/api/scorecard/public-verify`, `/api/subjective-paper/finish-session` *(verify auth/token check in Batch A part 2!)*, `/api/subjective-paper/upload` *(verify token check in Batch A part 2!)*.
- **Special Conditional Auth Routes (`server.js`):**
  - `/api/student/exams/:examId/review` (`server.js:8147`) — accepts either user JWT OR signed scorecard token.
  - `/api/student/exams/:examId` (`server.js:11644`) — conditional next() wrapper *(verify in Batch A part 2!)*.
  - `/api/student/exams/:examId/save-draft` / `/draft` — exam session token + user JWT *(verify in Batch A part 2!)*.
  - `/api/telemetry/*` (`18858..19080`) — uses `telemetryLimiter` *(verify auth/HMAC in Batch A part 2!)*.

---

## 3. Supabase Database Tables, Views, Buckets & RPCs Referenced in Code

Total tables observed in Phase 1 code scan: **63 tables**, **14 RPCs**. Migration alignment (RLS enabled, policies, `SECURITY DEFINER` + `SET search_path`, grants) will be completed in **Batch F (`supabase/`, 50 files)**.

### 3.1 Tables (`63` referenced in JS code)
| Category | Tables |
|---|---|
| **Identity, Auth & Sessions** | `admins`, `students`, `student_applications`, `login_logs`, `persistent_otps`, `revoked_tokens`, `session_activity` |
| **Exams, Questions & Grading** | `exams`, `published_exams`, `questions`, `published_questions`, `exam_assignments`, `exam_batch_access`, `exam_late_requests`, `exam_sessions`, `exam_results`, `personal_assignments`, `scorecard_tokens`, `subjective_session_revocations`, `subjective_uploads` |
| **Batches, LMS & Support** | `batches`, `course_batches`, `batch_students`, `student_batch_enrollments`, `batch_announcements`, `batch_study_materials`, `announcements`, `study_materials`, `messages`, `support_tickets`, `tasks` |
| **Proctoring & Forensics** | `proctoring_sessions`, `proctoring_policies`, `proctoring_events`, `proctoring_evidence`, `proctor_locks`, `proctor_snapshots`, `proctor_face_snapshots`, `webrtc_signaling_state`, `turn_credentials`, `live_telemetry_events`, `active_visitor_sessions`, `forensic_watermarks`, `forensic_leak_incidents` |
| **Security, Audit & Governance** | `audit_logs`, `signed_audit_logs`, `intrusion_alerts`, `firewall_rules`, `waf_rules`, `shield_security_events`, `system_policies`, `batch_policies`, `student_policy_overrides` |
| **Payments, AI, Mail & Outbox** | `batch_payment_orders`, `batch_vouchers`, `batch_voucher_redemptions`, `payment_ledger_events`, `payment_webhook_deliveries`, `student_ai_quotas`, `mail_logs`, `notification_outbox`, `outbound_webhook_endpoints` |

### 3.2 RPCs (`14` referenced in JS code)
- `append_signed_audit_batch` (`services/auditLogQueue.js:261`)
- `batch_update_signed_audit_logs` (`server.js:15836`)
- `bulk_extend_exam_time` (`server.js:20475`)
- `check_rate_limit` (`server.js:14552`, `services/rateLimiterService.js:64`)
- `claim_exam_session_jti` (`server.js:11721`)
- `get_rls_audit_status` (`server.js:15624`)
- `increment_payment_ledger_replay` (`backend/app/routes/paymentWebhookAdminRoutes.js:341`)
- `increment_persistent_otp_attempts` (`services/otpService.js:194`)
- `mark_batch_voucher_redeemed_atomic` (`backend/app/services/paymentFlowService.js:230`)
- `redeem_batch_voucher_atomic` (`backend/app/services/paymentFlowService.js:187`)
- `redeem_batch_voucher_for_student_atomic` (`backend/app/services/paymentFlowService.js:162`)
- `release_batch_voucher_atomic` (`backend/app/services/paymentFlowService.js:207`)
- `release_batch_voucher_for_order_atomic` (`backend/app/services/paymentFlowService.js:200`)
- `verify_log_chain_integrity` (`services/securityDbClient.js:271`)

---

## 4. Outbound Network Calls & SSRF / Timeout Inventory

| Integration | Call Sites | Host / Protocol | SSRF / DNS-Pinning / Timeout Notes |
|---|---|---|---|
| **LiveKit Health Probe** | `server.js:2159-2265` (`probeLiveKit`) | Configured `LIVEKIT_URL` | Uses `createPinnedDnsLookup` + `resolveSafePublicDnsRecords` + explicit timeout (Batch A verified). |
| **LiveKit Webhook** | `backend/app/routes/proctoringRoutes.js:1534+` | Inbound webhook | Verifies HS256 JWT + raw body + distributed replay check (Verify in Batch D). |
| **Supabase Main & Shield** | `server.js`, `services/securityDbClient.js`, routes | `SUPABASE_URL`, `SUPABASE_SHIELD_URL` | REST/PostgREST clients with timeouts/circuit breakers (Verify in Batch C). |
| **Upstash Redis REST** | `services/distributedStore.js:192-247` | `UPSTASH_REDIS_REST_URL` | `fetchImpl` REST calls; verify fail-open vs fail-closed paths per caller in Batch C. |
| **Turso LibSQL** | `backend/app/config/turso.js`, `tursoService.js` | `TURSO_DATABASE_URL` | Persistent AI chat history; verify TLS & auth token gating in Batch D. |
| **Resend & SMTP (Nodemailer)** | `server.js:349, 1215, 4131-4325`, `services/notificationOutboxService.js` | `api.resend.com` / SMTP | Circuit breaker in `server.js`; Resend fallback drops attachments (**AEGIS-003**). |
| **Cloudinary** | `server.js:1232, 6458+`, `aiRoutes.js:1432`, `batchRoutes.js:586`, `tursoService.js`, `evidenceRetentionService.js`, `scripts/purge-expired-evidence.js` | `api.cloudinary.com`, `res.cloudinary.com` | Image/PDF uploads, signed URLs, destroy calls (`delete-image` prefix/ownership gap in **AEGIS-004**). |
| **Cloudflare Turnstile & Edge WAF** | `server.js:4326+`, `aiRoutes.js:103`, `services/cloudflareEdgeSync.js:67,122,134` | `challenges.cloudflare.com`, `api.cloudflare.com` | Verify timeouts and fail-open behavior in Batches A, C, D. |
| **Payment Gateways** | `services/paymentService.js:377+`, `paymentRoutes.js`, `paymentWebhookAdminRoutes.js` | Razorpay, Cashfree, Stripe APIs | Uses `safeFetchGatewayJson` with `10000ms` timeout (Verify in Batch C & D). |
| **Outbound Webhooks & WORM** | `services/outboundWebhookService.js:245-535`, `services/auditLogQueue.js:164` | Customer webhook URLs / `AUDIT_WORM_WEBHOOK_URL` | Uses `sendPinnedWebhookJson` / DNS lookup guard (Audit for IPv6-mapped/redirect edge cases in Batch C). |
| **SOAR Alert Webhook** | `services/soarEngine.js:97` | `SOAR_ALERT_WEBHOOK_URL` | Calls `fetch(urlCheck.normalizedUrl, ...)` — check if unpinned DNS TOCTOU exists in Batch C! |
| **Groq / HF AI** | `backend/app/services/ai/aiService.js` | Groq API / HuggingFace | Verify timeouts, prompt-injection containment, and error sanitization in Batch D. |

---

## 5. Cryptographic Secret & Token Domains

| Domain | Env Vars Observed | Intended Scope | Separation Notes (Verify Across Batches A–D) |
|---|---|---|---|
| **User / Student JWT** | `JWT_SECRET`, `SUPABASE_JWT_SECRET` | Student web sessions | Must remain isolated from admin & exam session verification. |
| **Admin / Superadmin JWT** | `ADMIN_JWT_SECRET`, `SUPER_ADMIN_SECRET`, `PREVIOUS_SUPER_ADMIN_SECRET` | Admin/Superadmin auth & key rotation | Verify `getJwtCandidateSecrets` never mixes `ADMIN_JWT_SECRET` into student-only flows. |
| **Exam Session Token** | `EXAM_SESSION_SECRET` (fallback `SUPER_ADMIN_SECRET`, `JWT_SECRET`) | 4-part / 5-part `examId.studentId.ts[.nonce].sig` | `resolveSessionToken` verified in `server.js:2845-2894`; check pre-parse guard in **AEGIS-002**. |
| **Platform / OTP / Integrity HMAC** | `APP_HMAC_SECRET`, `SERVER_SECRET`, `OTP_HMAC_SECRET`, `EXAM_ORDER_SECRET`, `EXAM_SHUFFLE_SECRET` | Nonces, OTPs, backups, payment hashes, question order | Check fallback chains when specific vars are unset (fail-closed vs weak fallback). |
| **Audit Chain & WORM** | `AUDIT_SECRET`, `PREVIOUS_AUDIT_SECRET`, `AUDIT_WORM_SECRET`, `BACKUP_SIGNING_SECRET` | `signed_audit_logs` chain & exports | Check `verifyLogChainDetailed` pagination boundary in Batch C. |
| **PII & Field Encryption** | `DATA_ENCRYPTION_KEY`, `STUDENT_DATA_ENCRYPTION_KEY`, `STUDENT_DATA_KEY`, `SESSION_KEY`, `PAYMENT_KEY`, `EXAM_KEY`, `VIDEO_KEY`, `ENCRYPTION_KEY_ROTATION_STATE` | AES-GCM encrypted fields & key ring | Audit key derivation, IV length, and rotation persistence in Batch C. |
| **WebRTC / LiveKit / Cloudflare / Webhooks** | `LIVEKIT_API_SECRET`, `WEBRTC_TURN_SECRET`, `CLOUDFLARE_SECRET`, `CLOUDFLARE_SECRET_TOKEN`, `RENDER_SECRET_TOKEN`, `RAZORPAY_*`, `CASHFREE_*`, `STRIPE_*`, `CRON_BACKEND_KEY`, `METRICS_ACCESS_TOKEN` | Service-to-service & media auth | Coturn HMAC-SHA1 & TOTP HMAC-SHA1 must stay SHA-1 per RFC specs. |
