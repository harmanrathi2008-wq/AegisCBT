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
| **Append-only audit log hash chain** | **Server + DB Enforced** | Each `signed_audit_logs` row links `prev_hash` -> `entry_hash` (SHA-256) and HMAC `signature`. Migration 39 revokes `UPDATE`/`DELETE`/`TRUNCATE` and rewrite RPCs from `service_role`. Optional `AUDIT_WORM_WEBHOOK_URL` anchors chain heads externally. | A database superuser/owner with direct Postgres console access can still alter tables; external WORM anchoring is required to detect superuser rewrites. |
| **Signed telemetry replay guard (per-session ephemeral key)** | **In-Transit Integrity Only** | Server issues a per-session `nonce`, monotonic `seq`, and **per-session ephemeral HMAC key** derived from `(serverSecret, sessionId, nonce)` — no global HMAC secret ever ships in the browser/WASM bundle. Prevents replay and cross-session forgery within a 60s drift window. | **Cannot** prove the client reported every real violation on an untrusted device. Client signatures authenticate the session channel, not the honesty of the host OS. |
| **Dead-man's-switch liveness & LiveKit server webhooks** | **Server-Observed Risk Signal** | Browser sends periodic sequenced heartbeats (`POST /api/proctoring/heartbeat`); if answer auto-saves keep arriving while heartbeats go silent (`>45s`) or sequence numbers jump, the **server itself** records `TELEMETRY_SILENCE_DETECTED` / `TELEMETRY_SEQUENCE_GAP`. LiveKit server webhooks (`POST /api/proctoring/livekit-webhook`, verified via `LIVEKIT_API_SECRET` JWT) record `MEDIA_SERVER_CAMERA_UNPUBLISHED` / `MEDIA_SERVER_PARTICIPANT_LEFT` directly from the media server. | Network dropouts can also cause heartbeat gaps; treated strictly as human-review signals and waived automatically for candidates with approved `webcamExempt` / `telemetryExempt` accommodations. |
| **Server-side behavioral timing & wrong-answer similarity** | **Server-Observed Risk Signal** | Server analyzes its own draft-save timestamps for impossible rapid answer bursts (`RAPID_ANSWER_BURST`, `IDLE_THEN_INSTANT_BURST`) and offers an admin post-exam report (`GET /api/proctoring/collusion-report/:examId`) flagging pairs sharing unusual *wrong* answers within a narrow window despite different seeded orders. | Statistical review leads only — fast guessing or shared textbook misconceptions can trigger leads; never auto-disqualifies. |
| **Browser/webcam/tab/face proctoring & Human Review Queue** | **Untrusted Risk Signal (Human Review Only)** | Combines face visibility, tab blur, screen-share loss, and multi-person detectors into a prioritized **human-review risk score**, applies grace-period debouncing (<2s OS notification blurs, <3s dim-light dips) and server-stored accessibility accommodations (`screenReader`, `keyboardOnly`, `webcamExempt`, `extraTimeMultiplier`), and gives invigilators per-event **Clear (False Positive)** / **Confirm Flag** controls inside `ReviewSubmission` backed by audit logs and configurable retention auto-purge (`npm run evidence:purge`). | **Never used for automatic disqualification.** Poor lighting, shared study rooms, glasses, camera glitches, or assistive tech produce false positives. Only an authenticated human administrator can lock or disqualify an attempt. |

---

## 2. Exam-Hall NAT Rate Limiting

Schools and coaching institutes routinely run 100–500 candidates behind a single campus NAT IP.
- **Identity-weighted keying (`services/natAwareRateLimit.js`):** Auth, submission, and API limiters key primarily by verified **User ID / Application ID / Session Key** (e.g., 15 auth attempts/min per Application ID, 20 submit retries/30s per candidate).
- **Generous shared-NAT IP ceilings:** IP-level fallbacks default to 400–600 req/min (configurable via `AUTH_NAT_IP_MAX_PER_MIN`, `API_NAT_IP_MAX_PER_MIN`) so an entire computer lab logging in at 09:00 or auto-submitting at 12:00 does not get locked out, while brute-force attacks against any single Application ID are tightly blocked.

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

Free tiers are an **availability risk**, not just a pricing perk. Know the ceilings before running a real exam:

| Service | Typical Free-Tier Ceiling | What Happens Mid-Exam If Hit | Built-In Mitigation & Recommendation |
| --- | --- | --- | --- |
| **Supabase Free** | 500 MB DB, 5 GB egress/mo, 200 concurrent realtime connections, **auto-pauses after 7 days of inactivity** | Draft auto-saves and submissions return HTTP 500/503; realtime proctoring broadcasts fail. | Candidates keep local draft state in browser until reconnected, but **upgrade to Supabase Pro ($25/mo) before any live high-stakes exam > 50 students** and disable inactivity pause. |
| **Upstash Redis Free** | 10,000 commands/day, 256 MB RAM | Distributed rate-limit & audit-lock calls fail once daily command quota is exhausted. | `services/distributedStore.js` trips an internal circuit breaker and falls back to bounded in-memory rate limiting automatically so the exam does not crash. For > 100 concurrent candidates, disable Redis or use pay-as-you-go. |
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

## 6. Student Privacy & Regional Data-Residency Obligations

If you deploy AegisCBT for schools or minors, verify your legal obligations **before** enabling camera/face snapshots:
- **India (DPDP Act 2023):** Students under 18 require verifiable parental/guardian consent before processing biometric/webcam data; define clear retention limits and provide data-erasure workflows.
- **European Union (GDPR Art. 8 & Art. 9):** Facial imagery used for identity verification may qualify as special-category biometric data; host Supabase/Postgres and object storage in an EU region, minimize retention (e.g., auto-purge face snapshots 30 days after results finalize), and document lawful basis.
- **United States (FERPA / COPPA):** Educational records and student PII must remain under institutional control with strict role isolation (RLS) and no unauthorized third-party AI training on student submissions.
- **Data Minimization:** You can run AegisCBT in **CBT-Only Mode** (`enable_proctoring = false`) with zero webcam, microphone, or biometric collection whenever institutional policy or student bandwidth prohibits video proctoring.
