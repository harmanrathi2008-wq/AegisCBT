# AegisCBT — Open-Source Institutional CBT & Proctoring Review Platform

A self-hostable Computer-Based Testing (CBT) platform built with **React, Vite, Express, Supabase, LiveKit, and Cloudflare Turnstile**—designed for schools, coaching institutes, universities, and bootcamps that need reliable online exams without per-candidate proctoring fees.

> **Honest Threat Model:** AegisCBT **raises the cost of cheating and produces reviewable evidence**—we do not claim "zero-trust" on a browser client because the candidate controls their own device. Server-side controls enforce everything authoritative (timers, per-candidate randomized question/option seeds, answer acceptance windows, scoring, RLS, and append-only audit chains), while client-side proctoring signals are combined into a human-review score and **never** auto-disqualify a candidate alone. Read **[THREAT_MODEL.md](./THREAT_MODEL.md)** before deploying.

---

## Key Capabilities

- **Server-Authoritative Exam Engine:** Server enforces start/end schedules, attempt timers, answer acceptance windows, and scoring (Single MCQ, Multi-Correct with partial marking, Numerical Ranges, and Mobile QR Subjective Uploads).
- **Per-Candidate Seeded Randomization:** Deterministically shuffles question order (within subject sections) and MCQ options per candidate from a server-side HMAC seed so leaked screenshots are far less useful, while page reloads stay consistent.
- **Human-in-the-Loop Proctoring Review:** Replay-protected telemetry (server-issued session nonce + monotonic sequence number + short drift window) combines browser/camera signals into a prioritized review queue with raw evidence for human invigilators—no automatic disqualification on client events alone.
- **Exam-Hall NAT-Safe Rate Limiting:** Weights Application ID / session identity tightly while keeping shared-NAT IP ceilings generous so 100–500 students behind one campus router can log in and submit simultaneously.
- **Append-Only Hash-Chained Audit Logs:** SHA-256 hash chaining (`prev_hash` → `entry_hash`) + HMAC signatures + Migration 39 unconditional immutability triggers (`UPDATE`/`DELETE`/`TRUNCATE` and rewrite RPCs revoked from `service_role`) + optional external WORM webhook anchoring (`AUDIT_WORM_WEBHOOK_URL`).
- **Tested Backup, Restore & CSV Export:** One-command verified JSON snapshot export (SHA-256 manifest), restore dry-run verifier, and formula-injection-safe CSV result exports.
- **Optional Multi-Gateway Batch Payments & Public Receipt Verification:** Supports optional Razorpay, Cashfree, and Stripe checkouts with server-side paise pricing, SHA-256 hashed voucher codes, HMAC-verified webhooks, and tamper-evident public receipt & scorecard verification (`/verify-scorecard`), while keeping manual enrollment and passcode cohorts working with zero payment keys configured.

---

## One-Command Deploy (Docker)

```bash
cp .env.example .env
# Add your Supabase URL/keys and generated secrets (see SELF_HOSTING.md)
docker compose up -d --build
```

Open `http://localhost:3000/system-status` for live dependency checks or `http://localhost:3000/verify-scorecard` for public scorecard and receipt verification.

---

## Local Quick Start & Migrations

### 1. Clone, Install & Configure
```bash
git clone https://github.com/harmanrathi2008-wq/AegisCBT.git
cd AegisCBT
npm install
cp .env.example .env
```

### 2. Apply Migrations & Create Super Admin
Run `npm run setup:db -- --apply` (which applies `05_hrta_shield_schema.sql` first, followed deterministically through `50_scale_100k_indexes.sql`, `53_revoke_post_06_rpc_exec.sql`, `54_consent_ledger.sql`, `55_drop_unused_face_encoding.sql`, `58_pin_search_path_and_role_check.sql`, and `59_exam_result_seal_hmac.sql`), then insert your initial active `super_admin` record in `public.admins` (see [SELF_HOSTING.md](./SELF_HOSTING.md)). Note: use `npm run setup:db` rather than raw `supabase db push` because historical shared numeric prefixes (`07_`, `08_`, `23_`, `26_`, `27_`) are intentionally ordered deterministically by `scripts/setup-db.js`.

### 3. Start Full-Stack Dev Server (Port 3000)
```bash
npm run dev
```

---

## Privacy, Consent & Operator Configuration Checklist

- **Built-In Affirmative Consent Gate (Migration 54):** Candidates must grant itemized, unchecked-by-default privacy & proctoring consent (`/api/consent/notice`, `/api/consent/record`) before face capture, exam start, or LiveKit token issuance (`HTTP 451 CONSENT_REQUIRED` fail-closed). Under-18 candidates require verifiable parent/guardian/institutional attestation. Candidates can withdraw consent and trigger snapshot media deletion via `/api/consent/withdraw` or Candidate Profile Privacy Controls.
- **Self-Hosted Fonts & Zero Pre-Consent Google Fonts Requests:** `Plus Jakarta Sans` and `JetBrains Mono` are bundled locally (`@fontsource/*`) with zero external `fonts.googleapis.com` / `fonts.gstatic.com` CSP or network calls.
- **Opt-In Groq Anomaly Inspection & PII Scrubbing:** Background LLM inspection (`ENABLE_AI_DEEP_INSPECTION`) defaults to **`false`** (disabled). Even when opted in, sensitive auth/OTP/exam-submit/profile routes are excluded from body snippet capture and payloads pass through deterministic recursive PII redaction.
- **Operator Responsibilities:** Configure `CONSENT_NOTICE_VERSION` & `DATA_GRIEVANCE_CONTACT` for your institution; ensure your Cloudinary console enforces authenticated signed delivery (`type: 'authenticated'`); and schedule `npm run evidence:purge` via external cron whenever `ENABLE_BACKGROUND_WORKERS=false`.

---

## Verification, RLS Tests & Backup Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start full-stack Express + Vite server on port `3000` |
| `npm run build` | Production frontend bundle (`dist/`) |
| `npm start` | Run production Express server (`node server.js`) |
| `npm test` | Run all unit & security invariant tests (`tests/*.test.js`) |
| `npm run test:rls` | Audit RLS policies & audit immutability (`RUN_LIVE_RLS_TESTS=true` enables live multi-role DB checks) |
| `npm run backup:export` | Export SHA-256 verified institutional JSON snapshot |
| `npm run backup:verify -- --file=backups/snapshot.json` | Verify backup checksums, audit hash chain, and FK restore order |

---

## Critical Operational Guides

- **[docs/PLATFORM_ARCHITECTURE_AND_GUIDE.md](./docs/PLATFORM_ARCHITECTURE_AND_GUIDE.md)** — Complete feature reference, frontend/backend/database interconnection map, middleware pipeline, and integration hook-up cookbook.
- **[THREAT_MODEL.md](./THREAT_MODEL.md)** — Honest trust boundaries, free-tier operational ceilings & mid-exam failure behavior, key management/KMS guidance, and regional student-privacy compliance (DPDP, GDPR, FERPA).
- **[SELF_HOSTING.md](./SELF_HOSTING.md)** — Step-by-step domain setup, migration order (`05` → `53`), backup/restore workflows, and optional integrations.
- **[SECURITY.md](./SECURITY.md)** — Database RLS policy overview and append-only audit enforcement.

---

## Modular Backend & 3D AI-Era Frontend Highlights

- **Modular Express Routers (`backend/app/routes/`):** Dedicated route modules for AI Doubt Solver (`aiRoutes.js`), Proctoring & LiveKit (`proctoringRoutes.js`), Batches (`batchRoutes.js`), Payments & Webhooks (`paymentRoutes.js`, `paymentWebhookAdminRoutes.js`), Telemetry (`adminTelemetryRoutes.js`), Exports/Webhooks/CSV Import (`adminExportWebhookImportRoutes.js`), and SuperAdmin (`superAdminRoutes.js`).
- **Persistent SSRF-Safe Outbound Webhooks:** Webhook registrations (`outbound_webhook_endpoints`) are encrypted at rest with AES-256-GCM and hydrated automatically on server startup (`46_outbound_webhooks_persistence.sql`).
- **Tactile 3D Obsidian & Prism UI:** Includes interactive `AegisPrismCore3D`, cursor-reactive `AegisHairlineGrid`, real-time 3D vector mechanics & Gaussian optics sliders (`PhysicsDiagramRenderer`), and mechanical 3D toggles across Admin/Student consoles.

---

## Attribution, Dual License & Zero-Liability Disclaimer

- **Author & Transparency:** Architecture and core engineering by **Harman Rathi (HRTA AEGIS)**, with AI assistance also used during development.
- **Open-Source Requirement (`AGPL-3.0-or-later`):** Anyone may use, modify, fork, deploy, or host this software **for free ONLY if** you open-source the **complete source code and all files** of your modified work and integrated online examination system under the **[GNU AGPL v3.0+](./LICENSE)**.
- **Commercial / Closed-Source Option (`support@hrtacbt.in`):** Want to keep your code or exam platform **closed-source**? You **must** email **`support@hrtacbt.in`** sending your code/modifications for review and receive **explicit written approval** from **Harman Rathi (HRTA AEGIS)** *before* closed-source deployment. Otherwise, mandatory open-source rules apply strictly.
- **Mandatory Attribution:** If you use, modify, or deploy this software, you **must** keep the **[NOTICE](./NOTICE)** file and visibly credit:
  > **Developed by Harman Rathi (HRTA AEGIS)**
- **Strict "Use At Your Own Risk" Disclaimer:** This software is provided strictly **"AS IS"**, with **zero responsibility or liability under any condition or circumstance**. **Harman Rathi (HRTA AEGIS)** and contributors are **not responsible or liable in any way** for any bug, exam disruption, proctoring outcome, outage, security incident, data loss, or damages arising from using, modifying, or hosting this software. All usage and deployment is 100% at your own risk.

