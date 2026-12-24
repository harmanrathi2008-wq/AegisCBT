# AegisCBT — Honest Threat Model & Operational Risk Guide

> **Core Positioning:** AegisCBT **raises the cost of cheating and produces reviewable evidence** for schools and coaching institutes that cannot pay per-candidate commercial proctoring fees.
>
> We explicitly **do not** claim "zero-trust" or "cheat-proof" execution on a browser client. A candidate's browser and operating system are inherently untrusted.

---

## 1. Trust Boundaries: What Is Authoritative vs. What Is a Risk Signal

| Control Layer | Authoritative? | What It Actually Protects | Known Limitations |
| --- | --- | --- | --- |
| **Exam start/end windows & individual attempt timers** | **Server-Authoritative** | Server enforces `start_datetime`, `end_datetime`, `started_at + duration_minutes`, and answer acceptance grace window (`/draft`, `/save-draft`, `/submit-exam`). Late payloads are discarded in favor of last synced draft. | Clock drift on candidate device is ignored; server clock governs all deadlines. |
| **Per-candidate question & option randomization** | **Server-Authoritative** | HMAC-SHA256 server seed (`examId:studentId:attemptNumber`) deterministically permutes question order (within subject sections) and MCQ option order so leaked screenshots ("Q4 is B") are far less useful. | Reloading keeps identical order for the same candidate; does not prevent someone photographing and reading full text aloud. |
| **Answer key isolation & scoring** | **Server-Authoritative** | `correct_answer` is stripped before question delivery, `anon` direct DB access to `questions` is revoked, and all scoring runs exclusively on the backend. | Depends on properly applied RLS migrations (verify via `npm run test:rls`). |
| **Append-only audit log hash chain** | **Server + DB Enforced** | Migration 52 appends timestamp-bound v2 rows through a Postgres-serialized RPC after comparing the submitted previous head. The database remains the source of ordering; Redis is not required for chain correctness. Optional external WORM delivery uses signed Merkle checkpoints. | A database superuser/owner with direct Postgres console access can still alter tables. WORM delivery is asynchronous and its bounded pending queue is in process memory, so a prolonged receiver outage or process loss can leave an unanchored interval. |
| **Signed telemetry replay guard (per-session ephemeral key)** | **In-Transit Integrity Only** | Server issues a per-session `nonce`, monotonic `seq`, and **per-session ephemeral HMAC key** derived from `(serverSecret, sessionId, nonce)` — no global HMAC secret ever ships in the browser/WASM bundle. Prevents replay and cross-session forgery within a 60s drift window. | **Cannot** prove the client reported every real violation on an untrusted device. Client signatures authenticate the session channel, not the honesty of the host OS. |
| **Dead-man's-switch liveness & LiveKit server webhooks** | **Server-Observed Risk Signal** | Browser sends periodic sequenced heartbeats (`POST /api/proctoring/heartbeat`); if answer auto-saves keep arriving while heartbeats go silent (`>45s`) or sequence numbers jump, the **server itself** records `TELEMETRY_SILENCE_DETECTED` / `TELEMETRY_SEQUENCE_GAP`. LiveKit server webhooks (`POST /api/proctoring/livekit-webhook`, verified via `LIVEKIT_API_SECRET` JWT) record `MEDIA_SERVER_CAMERA_UNPUBLISHED` / `MEDIA_SERVER_PARTICIPANT_LEFT` directly from the media server. | Network dropouts can also cause heartbeat gaps; treated strictly as human-review signals and waived automatically for candidates with approved `webcamExempt` / `telemetryExempt` accommodations. |
| **Server-side behavioral timing & wrong-answer similarity** | **Server-Observed Risk Signal** | Server analyzes its own draft-save timestamps for impossible rapid answer bursts (`RAPID_ANSWER_BURST`, `IDLE_THEN_INSTANT_BURST`) and offers an admin post-exam report (`GET /api/proctoring/collusion-report/:examId`) flagging pairs sharing unusual *wrong* answers within a narrow window despite different seeded orders. | Statistical review leads only — fast guessing or shared textbook misconceptions can trigger leads; never auto-disqualifies. |
| **Browser/webcam/tab/face proctoring & Human Review Queue** | **Untrusted Risk Signal (Human Review Only)** | Combines face visibility, tab blur, screen-share loss, and multi-person detectors into a prioritized **human-review risk score**, applies grace-period debouncing (<2s OS notification blurs, <3s dim-light dips) and server-stored accessibility accommodations (`screenReader`, `keyboardOnly`, `webcamExempt`, `extraTimeMultiplier`), and gives invigilators per-event **Clear (False Positive)** / **Confirm Flag** controls inside `ReviewSubmission` backed by audit logs and configurable retention auto-purge (`npm run evidence:purge`). | **Never used for automatic disqualification.** Poor lighting, shared study rooms, glasses, camera glitches, or assistive tech produce false positives. Only an authenticated human administrator can lock or disqualify an attempt. |

---

## 2. Exam-Hall NAT Rate Limiting

Schools and coaching institutes routinely run 100–500 candidates behind a single campus NAT IP.
- **Identity-weighted keying (`services/natAwareRateLimit.js`):** Auth, submission, and API limiters key primarily by verified **User ID / Application ID / Session Key** (e.g., 15 auth attempts/min per identity when identified, 20 submit retries/30s per candidate).
- **Generous shared-NAT IP ceilings:** Shared-NAT IP ceilings default to `API_NAT_IP_MAX_PER_MIN=2000`, `AUTH_NAT_IP_MAX_PER_MIN=3000`, `HEAVY_NAT_IP_MAX_PER_MIN=1000`, and `SUBMIT_NAT_IP_MAX_PER_30S=1500` (with local fallback dual-bucket defaults `ipMax=600` / `anonymousIpMax=90` in `services/natAwareRateLimit.js`, configurable via `.env`) so an entire computer lab logging in at 09:00 or auto-submitting at 12:00 does not get locked out, while brute-force attacks against any single Application ID remain tightly bounded.

---

## 3. Key Management & Encryption Boundary

AegisCBT supports field-level **AES-256-GCM** encryption (`services/cryptoService.js`) with versioned envelopes (`v1:<iv>:<ciphertext>:<tag>`) across 5 data domains (`student`, `exam`, `payment`, `video`, `session`).

**Honest warning on free-tier `.env` deployments:**
- If `STUDENT_DATA_ENCRYPTION_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `JWT_SECRET` all live in the same `.env` file or single hosting dashboard, **a single leaked `.env` compromises both the database credentials and the encryption keys**.
- **Minimum production standard:**
  1. Use **separate keys per environment** (`dev`, `staging`, `prod`) — never reuse staging keys in production.
  2. Store encryption keys in a dedicated secrets manager / KMS (AWS KMS, GCP Secret Manager, HashiCorp Vault, Doppler, or Infisical) separate from database credentials whenever handling real student PII.
  3. Rotate keys using versioned `ENCRYPTION_KEY_ROTATION_STATE` (keep historical versions readable while encrypting new writes with `v2`, `v3`, etc.). Never overwrite `v1` without re-encrypting existing rows first.

---

## 4. Free-Tier Operational Ceilings & Mid-Exam Failure Behavior

### Failure-mode matrix for the controls added in Migration 52

| Failure | Exam/API behavior | Operator action and evidence |
| --- | --- | --- |
| Redis unavailable | Redis-backed controls enter their configured circuit-breaker fallback. Proctoring replay validation returns 503 rather than accepting telemetry without shared replay state in production. Per-process in-memory rate limiting does not provide a shared cross-replica quota. Active exam-session fencing and audit-chain serialization use PostgreSQL and do not depend on Redis. | Monitor `redis_circuit_open` and restore Redis. `ALLOW_LOCAL_TELEMETRY_REPLAY_FALLBACK=true` is only safe for a single application instance; never enable it across replicas. |
| PostgreSQL/Supabase unavailable | Readiness returns 503 after its short cache expires. Draft saves, session claims, audit appends, and submissions that need database writes fail; the browser can retain encrypted queued drafts and retry, but server acceptance still requires database recovery. | Keep the same browser profile open and retry after service recovery. The displayed receipt code is a local reference, not a server-verifiable proof or a way for an administrator to decrypt the draft. Check the database and audit-chain head before resuming a high-stakes session. |
| Audit WORM endpoint missing or unavailable | PostgreSQL audit writes continue; external checkpoint delivery retries and retains pending records in a bounded in-memory queue. | Set `AUDIT_WORM_WEBHOOK_URL` and a dedicated `AUDIT_WORM_SECRET`, monitor WORM delivery errors, and account for unanchored records after process loss. A WORM receiver must independently persist and verify the signed checkpoint. |
| Exam session opened on a second device | The new active JTI replaces the old one when a valid session is intentionally resumed. The stale device receives 409 `SESSION_SUPERSEDED` on protected draft operations. | Confirm the candidate identity before authorizing a resume; session fencing is per attempt row and does not replace account authentication. |
| Campus proxy address is not configured | Express does not trust forwarded IP headers unless the direct peer is in `TRUSTED_PROXY_CIDRS`. This avoids accepting a candidate-supplied `X-Forwarded-For` as their address. | Configure the exact proxy CIDRs and hop count before relying on forwarded IP-based controls. Test the deployed proxy path from the network edge. |
| Application process is alive but database is unavailable | `/healthz` reports that the process responds; `/readyz` reports 503 when the database probe fails. | Route traffic using `/readyz`; use `/healthz` only for process liveness. Readiness is cached for up to five seconds. |

The metrics endpoint at `/internal/metrics` is disabled (404) unless `METRICS_ACCESS_TOKEN` is set and uses process-local, bounded counters. It is not a cluster-wide metrics backend. The `exam_submit_duration_ms` histogram is useful for an instance-level trend only; pair it with infrastructure and database telemetry for capacity decisions.

`scripts/k6-burst-smoke.js` provides a read-only burst baseline for `/healthz` or another operator-selected GET path. It does not exercise candidate authentication, answer saves, scoring, PostgreSQL write contention, or LiveKit bandwidth, so it cannot certify exam capacity. Run any write or media load test only against an isolated test deployment with dedicated candidate data and explicit rate limits.

Audit exports can be checked offline with `node scripts/verify-audit-chain.js --file=./backups/snapshot.json`. Set `AUDIT_SECRET` (or `SUPER_ADMIN_SECRET`) to check HMAC signatures; `--hash-only` checks the SHA-256 chain without disclosing that secret. WORM receivers should retain each exact raw request body and its `X-Aegis-Worm-Signature` header together, then provide them as `[{"body":"…","signature":"sha256=…"}]` to `--checkpoint-file`. Checkpoint verification also requires the matching audit rows with their sequence numbers.

### Media transport scope

This release uses LiveKit when configured and retains the existing peer-to-peer fallback. It does not implement a separate WebSocket media relay or a MediaMTX adapter, and it does not publish a live `active_ws_proctor_sessions` metric. Bandwidth adaptation and large-cohort media capacity still require deployment-specific LiveKit/SFU sizing and a representative test environment. Exam delivery and media/proctoring availability are separate service concerns.

Free tiers are an **availability risk**, not just a pricing perk. Know the ceilings before running a real exam:

| Service | Typical Free-Tier Ceiling | What Happens Mid-Exam If Hit | Built-In Mitigation & Recommendation |
| --- | --- | --- | --- |
| **Supabase Free** | 500 MB DB, 5 GB egress/mo, 200 concurrent realtime connections, **auto-pauses after 7 days of inactivity** | Draft auto-saves and submissions return HTTP 500/503; realtime proctoring broadcasts fail. | Candidates keep local draft state in browser until reconnected, but **upgrade to Supabase Pro ($25/mo) before any live high-stakes exam > 50 students** and disable inactivity pause. |
| **Upstash Redis Free** | 10,000 commands/day, 256 MB RAM | Distributed controls may degrade; production proctoring telemetry fails closed with HTTP 503 when shared replay protection is unavailable. | Restore Redis or use pay-as-you-go. `ALLOW_LOCAL_TELEMETRY_REPLAY_FALLBACK=true` is only safe for a single application instance; do not enable it across replicas. |
| **Render / Railway Free Compute** | 512 MB RAM, **15-min idle sleep / 30–60s cold start** | First candidates clicking Start hit 502/timeout; Argon2id login spikes (64 MB/hash) can trigger OOM if unbounded. | Argon2 concurrency is capped (`ARGON2_MAX_CONCURRENT=8`). Always run at least a small always-on VPS/container (1–2 GB RAM, ~$5–10/mo) for exam day. |
| **LiveKit Cloud Free** | 50 GB monthly egress, ~100 concurrent participants | New invigilator/candidate video tracks fail to publish once participant or bandwidth ceiling is reached. | Exam delivery continues unaffected (video proctoring degrades gracefully to periodic Stage-2 snapshots + telemetry). Self-host LiveKit + Coturn for large cohorts. |
| **Cloudinary Free** | 25 credits/mo (storage + bandwidth + transforms) | Mobile subjective answer-sheet uploads or face snapshots fail with HTTP 401/420. | Optimize images client-side (`subjectiveImageOptimizer.js`) and monitor quota before subjective exams. |

---

## 5. Backup, Restore & Institutional Data Export

A tested export and recovery path matters more to a school than an extra WAF rule:
- **CLI Verified Snapshot Export:** `npm run backup:export` writes a JSON snapshot with per-table SHA-256 checksums and an overall `manifestSha256` (PII redacted by default; pass `--include-pii` for full disaster-recovery archive).
- **CLI Integrity & Restore Dry-Run:** `npm run backup:verify -- --file=./backups/snapshot.json` validates every table checksum, verifies the audit-log SHA-256 hash chain, and outputs a foreign-key-ordered restore plan.
- **Super-Admin API Exports:**
  - `GET /api/admin/export/snapshot` (Super-Admin only, audit-logged)
  - `GET /api/admin/export/results-csv/:examId` (RFC-4180 CSV with spreadsheet formula-injection neutralization)

---

## 6. Student Privacy, Consent Ledger & Operator Responsibilities

If you deploy AegisCBT for schools or minors, verify your legal obligations **before** enabling camera/face snapshots:
- **India (DPDP Act 2023 / DPDP Rules May 2027) & Built-In Consent Gate (`services/consentService.js`, Migration 54):**
  - **Code-Enforced Controls:** Face snapshot uploads (`/api/student/upload-face-snapshot`), exam session start (`/api/exam-session/start`), draft initialization (`/api/student/exams/:examId/draft`), and candidate LiveKit tokens (`/api/webrtc/livekit-token`) fail closed (`HTTP 451 CONSENT_REQUIRED`) unless the append-only `public.candidate_consents` ledger shows an active `GRANTED` record for the current `CONSENT_NOTICE_VERSION`. Under-18 candidates (enforced from `students.date_of_birth` server-side as well as client declaration) require verifiable parent/guardian/institutional attestation fields (`guardianName`, `guardianContact`, `verificationMethod`, `referenceToken`, `confirmed: true`). Candidates can withdraw consent at any time via `POST /api/consent/withdraw` or the Student Profile Privacy section, which records `WITHDRAWN` in the immutable ledger, halts protected proctoring/exam token operations, and invokes `purgeWithdrawnConsentMedia()` (`services/evidenceRetentionService.js`) to purge proctoring snapshots/events and Cloudinary/Supabase media assets. No facial biometric templates/embeddings are extracted or stored (`55_drop_unused_face_encoding.sql` removes the legacy unused `face_encoding` column).
  - **Retention & Live Streaming Enforcement:** LiveKit proctoring streams are live-only (no continuous video egress recording). `npm run evidence:purge`, `POST /api/proctoring/purge-expired`, and the worker-enabled periodic cleanup loop purge expired `proctoring_events`, `proctoring_evidence`, `proctor_snapshots`, `proctor_face_snapshots`, backing Cloudinary/Supabase Storage assets, and stale `snapshot_url`/`face_snapshot_url` references; `DELETE /api/admin/students/:id` also erases student media and Turso AI attachments.
- **Third-Party Data Flows & Self-Hosted Fonts:** `Plus Jakarta Sans` and `JetBrains Mono` are self-hosted via `@fontsource/*` with zero external Google Fonts requests. Background Groq anomaly inspection (`ENABLE_AI_DEEP_INSPECTION`) defaults to **`false`** (explicit opt-in); when enabled, `middleware/aiAnomalyShield.js` skips sensitive OTP/auth/apply/submit/profile/consent/payment routes and runs deterministic recursive + regex PII redaction before queuing.
- **Operator Configuration Checklist (Outside Repo Control):**
  1. **Cloudinary Delivery Mode:** Confirm in your Cloudinary console that `authenticated` asset delivery restrictions are strictly enforced so signed URLs are mandatory.
  2. **Scheduled Evidence Purge:** If `ENABLE_BACKGROUND_WORKERS=false` on serverless/web pods, schedule an external cron job to invoke `npm run evidence:purge` daily so retention policy (`PROCTORING_EVIDENCE_RETENTION_DAYS=30`) does not rely on manual admin triggers.
  3. **Notice & Grievance Governance:** Customize `INSTITUTION_NAME`, `DATA_GRIEVANCE_CONTACT`, and `CONSENT_NOTICE_VERSION` in `.env`, verify minor-consent verification procedures for your jurisdiction, and review Groq/LiveKit/Cloudflare account data-retention settings before production launch.
- **European Union (GDPR Art. 8 & Art. 9) & United States (FERPA / COPPA):** Host Supabase/Postgres and object storage in an appropriate jurisdiction, enforce OTP verification on candidate portal sign-in when DOB-only login is disabled per institutional exam configuration, and run **CBT-Only Mode** (`enable_proctoring = false`) with zero webcam/snapshot collection whenever institutional policy requires.
