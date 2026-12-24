# Self-Hosting & Domain Integration Guide (AegisCBT)

This guide walks you step by step through deploying **AegisCBT** on your own domain and infrastructure. You can start with the **Core Setup (~10 minutes, free tiers)** and enable optional modules (LiveKit proctoring, Cloudflare Turnstile, Resend email, Groq AI, Upstash Redis, Cloudinary) whenever you need them.

---

## Architecture Overview

AegisCBT is split into two deployable parts:
1. **Frontend (Static SPA + PWA):** Built from `src/` into `dist/` via `npm run build`. Host on any static file host or web server (Nginx, Caddy, Vercel, Netlify, etc.) at your own domain.
2. **Backend API (`server.js`):** Node.js 20+ Express server. Host on any Node.js server, container, or VPS behind HTTPS (e.g., Nginx/Caddy reverse proxy).

---

## Step 1 — Configure Your Domain via `.env`

All runtime API origins, CORS/CSP headers, email links, and frontend URLs read automatically from `.env` (`PRIMARY_DOMAIN`, `FRONTEND_URL`, `API_DOMAIN`, `ALLOWED_ORIGINS`, `SUPPORT_EMAIL`, and `VITE_*`).

If you also build the optional Android app or self-host a Coturn TURN relay, update your organization ID/domain in:
- `capacitor.config.json` and `android/app/build.gradle` *(only if building the Android app)*
- `docs/COTURN_DEPLOYMENT.md` *(only if self-hosting Coturn TURN)*

---

## Step 2 — Generate Strong Cryptographic Secrets

Never reuse weak strings or commit `.env` to Git. Generate fresh 64-character hex secrets for each key:

```bash
node -e "
const crypto = require('crypto');
for (const key of [
  'JWT_SECRET',
  'SESSION_SECRET',
  'AUDIT_SECRET',
  'APP_HMAC_SECRET',
  'SERVER_SECRET',
  'OTP_HMAC_SECRET',
  'EXAM_SESSION_SECRET',
  'DATA_ENCRYPTION_KEY',
  'STUDENT_DATA_ENCRYPTION_KEY',
  'AEGIS_SECURITY_SALT',
  'SUPER_ADMIN_SECRET'
]) {
  console.log(key + '=' + crypto.randomBytes(32).toString('hex'));
}
"
```

Copy `.env.example` to `.env` and paste the generated values:
```bash
cp .env.example .env
```

---

## Step 3 — Set Up Supabase Database (Required Core)

1. Create a free project at [supabase.com](https://supabase.com).
2. From **Project Settings → API**, copy into `.env`:
   - `SUPABASE_URL` & `VITE_SUPABASE_URL`
   - `SUPABASE_ANON_KEY` & `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` *(backend ONLY — never prefix with `VITE_`!)*
3. **Apply SQL Migrations in the Correct Order:**
   Open **Supabase Dashboard → SQL Editor** and run the migrations inside `supabase/migrations/`.

   > **Important Ordering Note:** Use `npm run setup:db -- --apply` (or `--bundle=full_schema.sql`), which automatically runs `05_hrta_shield_schema.sql` **first** to create the core base tables (`students`, `admins`, `exams`, `questions`, `exam_results`), then applies every remaining migration in deterministic numeric order (do not use raw `supabase db push` due to historical shared numeric prefixes `07_`, `08_`, `23_`, `26_`, `27_`):
   > 1. `05_hrta_shield_schema.sql` *(creates core tables)*
   > 2. `03_immutable_signed_logs.sql` → `04_security_hardening.sql` → `06_peak_security_hardening.sql`
   > 3. `07_multitenant_ai_proctoring_schema.sql` → `07_subjective_unified_system.sql`
   > 4. `08_proctoring_policy_and_review.sql` → `08_student_batches_and_access.sql`
   > 5. `09_` through `57_` in ascending numeric order (`20_` → `39_append_only_audit_log_immutability.sql` → ... → `49_comprehensive_rls_security_hardening.sql` → `50_scale_100k_indexes.sql` → `51_aegis_security_hardening.sql` → `52_aegis_resilience_and_audit_v2.sql` → `53_revoke_post_06_rpc_exec.sql` → `54_consent_ledger.sql` → `55_drop_unused_face_encoding.sql` → `56_audit_checkpoints_and_otp_cleanup_lockdown.sql` → `57_deep_audit_schema_rls_and_indexes.sql`).

4. **Verify RLS Policies & Immutability Automatically:**
   ```bash
   npm run test:rls
   # Against a staging Supabase project with real anon & service_role keys:
   RUN_LIVE_RLS_TESTS=true npm run test:rls
   ```

5. **Create Your First Super Admin Account:**
   Run the following SQL in Supabase SQL Editor (replace email, name, and generate a real password hash via Argon2 or use OTP-based Super Admin login with `SUPER_ADMIN_EMAIL` + `SUPER_ADMIN_SECRET` set in `.env`):
   ```sql
   INSERT INTO public.admins (email, username, full_name, role, status)
   VALUES ('superadmin@YOUR_DOMAIN_HERE', 'superadmin', 'Platform Super Admin', 'super_admin', 'active')
   ON CONFLICT (email) DO UPDATE SET role = 'super_admin', status = 'active';
   ```

---

## Key Management & Environment Separation

- Field-level AES-256-GCM encryption protects sensitive columns (`v1:<iv>:<ciphertext>:<tag>`), **but only if encryption keys are isolated from database credentials**.
- If `STUDENT_DATA_ENCRYPTION_KEY` and `SUPABASE_SERVICE_ROLE_KEY` sit in the same free-tier `.env` file, a single leaked `.env` defeats field encryption.
- **Minimum practice:** Use distinct keys per environment (`dev`, `staging`, `prod`), inject production keys via a KMS/secrets manager (Vault, AWS/GCP Secret Manager, Doppler), and rotate keys using versioned `ENCRYPTION_KEY_ROTATION_STATE` while preserving older key versions for decryption.

---

## Step 4 — Configure Optional Integrations

Every optional service degrades gracefully when unconfigured and shows live status on `/system-status`. Before hosting real exams on free tiers, read **[THREAT_MODEL.md](./THREAT_MODEL.md)** for exact free-tier ceilings (Supabase 500 MB / 7-day auto-pause, Upstash 10k cmds/day, Render cold starts, LiveKit 50 GB egress) and mid-exam failure modes.

### A. Live Video Proctoring (LiveKit Cloud or Self-Hosted SFU)
1. Create a free project at [livekit.io](https://livekit.io) (or self-host LiveKit Server).
2. Add to backend `.env`:
   ```env
   LIVEKIT_URL=wss://your-project.livekit.cloud
   LIVEKIT_API_KEY=API...
   LIVEKIT_API_SECRET=...
   ```
3. *(Optional)* If you also want P2P TURN relay fallback behind strict campus firewalls, follow `docs/COTURN_DEPLOYMENT.md` and set `WEBRTC_STUN_URL`, `WEBRTC_TURN_URL`, and `WEBRTC_TURN_SECRET`.

### B. Bot Protection (Cloudflare Turnstile)
1. In Cloudflare Dashboard → **Turnstile**, create a widget for your domain (`YOUR_DOMAIN_HERE`, plus `localhost` for dev testing).
2. Set:
   ```env
   VITE_TURNSTILE_SITE_KEY=0x4AAA...
   VITE_CLOUDFLARE_TURNSTILE_SITE_KEY=0x4AAA...
   TURNSTILE_SECRET_KEY=0x4AAA...
   CLOUDFLARE_TURNSTILE_SECRET_KEY=0x4AAA...
   ```

### C. Transactional Emails & OTP Delivery (Resend)
1. Verify your domain (`YOUR_DOMAIN_HERE`) in [resend.com](https://resend.com).
2. Set `RESEND_API_KEY` and sender addresses (`OTP_FROM_EMAIL`, `FROM_EMAIL`, `ADMIN_FROM_EMAIL`, `SECURITY_FROM_EMAIL`).

### D. Media Uploads (Cloudinary)
Used for subjective mobile answer-sheet uploads, student avatars, study materials, and Stage-2 face snapshots.
1. Create an account at [cloudinary.com](https://cloudinary.com).
2. Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, and `VITE_CLOUDINARY_CLOUD_NAME`.

### E. Distributed Rate Limiting & Multi-Replica Locks (Upstash Redis)
Recommended if running multiple backend instances or high-concurrency exams. Note that free-tier Upstash caps at 10,000 commands/day; AegisCBT falls back automatically to bounded in-memory limits if the quota trips mid-exam.
1. Create a Redis database at [upstash.com](https://upstash.com).
2. Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

### F. AI Doubt Solver (Groq + Turso)
1. Get an API key from [console.groq.com](https://console.groq.com) (`GROQ_API_KEY`).
2. Create a free LibSQL database at [turso.tech](https://turso.tech) (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`). The `ai_uploaded_assets` and chat history tables initialize automatically on startup.

### G. Optional Multi-Gateway Batch Payments & Receipt Verification
Leave all payment keys blank if you only use manual admin batch enrollment, free batches, or join passcodes. To enable automated paid cohort checkout:
1. Configure server-only secrets for any combination of gateways in `.env` (never prefix secrets with `VITE_`):
   - **Razorpay:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - **Cashfree:** `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET`, `CASHFREE_ENV` (`sandbox` or `production`)
   - **Stripe:** `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
2. Point your payment gateway webhooks to `https://YOUR_DOMAIN_HERE/api/payments/webhooks/<gateway>` (`razorpay`, `cashfree`, or `stripe`) so asynchronous capture, failure, and refund events settle idempotently.
3. Public fee receipts and scorecards can be verified at `https://YOUR_DOMAIN_HERE/verify-scorecard` (and directly via `?receiptNo=<RECEIPT_NO>`).

### H. Full Feature & Interconnection Reference
See **[docs/PLATFORM_ARCHITECTURE_AND_GUIDE.md](./docs/PLATFORM_ARCHITECTURE_AND_GUIDE.md)** for the complete frontend/backend/database architecture map, middleware pipeline, and integration reference.


---

## Step 5 — One-Command Deploy (Docker) or Manual Production Deploy

### Option A: One-Command Docker Compose (Recommended)
```bash
docker compose up -d --build
```
Serves both the built React SPA (`dist/`) and Express API on port `3000` with an automated `/readyz` healthcheck (which precedes Host Lock; `/healthz` provides lightweight process liveness).

### Option B: Separate Backend & Static Frontend
- **Backend (`server.js`):** Node.js 20+ host or VPS + PM2/systemd (`npm start`).
- **Frontend (`dist/`):** Static host (`npm run build`) with SPA rewrite to `/index.html`.
- **Exam-Hall NAT Tuning:** For computer labs with >200 students behind one campus NAT IP, tune `AUTH_NAT_IP_MAX_PER_MIN` and `API_NAT_IP_MAX_PER_MIN` in `.env` (per-Application-ID limits remain tight).

---

## Step 6 — Tested Backup, Restore & Institutional Data Export

Test your recovery workflow **before** your first real exam:

```bash
# 1. Export verified JSON snapshot (PII redacted by default; add --include-pii for full DR archive)
npm run backup:export -- --out=./backups/pre-exam.json

# 2. Verify SHA-256 table checksums, audit hash-chain continuity, and ordered restore plan
npm run backup:verify -- --file=./backups/pre-exam.json
```

Super-Admins can also trigger authenticated exports directly via API:
- `GET /api/admin/export/snapshot` — Verified JSON backup bundle
- `GET /api/admin/export/results-csv/:examId` — Formula-injection-safe RFC-4180 CSV results sheet

---

## Step 7 — Verify Your Deployment

1. Open **`https://YOUR_DOMAIN_HERE/system-status`** — confirms real-time health of **Supabase**, **LiveKit**, and **Cloudflare Turnstile**.
2. Open **`https://YOUR_DOMAIN_HERE/verify-scorecard`** — confirms public scorecard and fee receipt verification lookups against live records.
3. Sign in to the Admin Portal and open **Security Command Center → API & System Health** to inspect extended backend probes (Redis, Turso, Cloudinary, and gateway uptime).
