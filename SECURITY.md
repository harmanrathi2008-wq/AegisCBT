# AegisCBT — Database, RLS & Audit Security Policy

For the complete honest threat model (server-authoritative controls vs. client-side risk signals, free-tier ceilings, key management, and student privacy), read **[THREAT_MODEL.md](./THREAT_MODEL.md)**.

## 1. Row Level Security (RLS) & Automated Verification
All sensitive tables in PostgreSQL (`students`, `admins`, `exams`, `questions`, `exam_results`, `proctoring_events`, `signed_audit_logs`, `study_materials`, `candidate_consents`) enforce `ENABLE ROW LEVEL SECURITY`.
- Direct `anon` access to `questions` (which stores `correct_answer`) is explicitly revoked (`migrations/27_*` and `migrations/38_*`).
- Migration `54_consent_ledger.sql` enforces append-only `UPDATE`/`DELETE`/`TRUNCATE` immutability triggers and `service_role`-only RLS on `candidate_consents`; Migration `55_drop_unused_face_encoding.sql` removes the unused `face_encoding` column; Migration `56_audit_checkpoints_and_otp_cleanup_lockdown.sql` locks down audit checkpoints and OTP cleanup functions; Migration `57_deep_audit_schema_rls_and_indexes.sql` reconciles runtime constraints/columns, revokes legacy student self-update/table write grants, revokes `candidate_consents` mutation grants from `service_role`, and adds hot-table indexes.
- Run `npm run test:rls` after any migration change to audit SQL policy invariants. Set `RUN_LIVE_RLS_TESTS=true` with your staging `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to execute live multi-role isolation tests against real candidate/anon/service roles.

## 2. Append-Only Hash-Chained Audit Logs (Migration 39)
- `public.signed_audit_logs` records both a secret-independent SHA-256 hash chain (`prev_hash` → `entry_hash`) and an HMAC `signature`.
- Migration `39_append_only_audit_log_immutability.sql` installs unconditional `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers (with no session-variable bypass), revokes `UPDATE`/`DELETE`/`TRUNCATE` table privileges, and revokes destructive maintenance RPCs from `service_role`, `authenticated`, `anon`, and `PUBLIC`.
- Set `AUDIT_WORM_WEBHOOK_URL` to mirror chain heads outside the primary database so even a database superuser rewrite becomes detectable.

## 3. Service Role & Key Separation
- `SUPABASE_SERVICE_ROLE_KEY` and field-level AES-256-GCM keys (`STUDENT_DATA_ENCRYPTION_KEY`, `ENCRYPTION_KEY_ROTATION_STATE`) are backend-only and must never be prefixed with `VITE_`.
- Use distinct encryption keys per environment and manage production keys in an external KMS/secrets manager separate from database credentials.

## 4. Responsible Vulnerability Disclosure
Please **do not** open public GitHub issues for suspected security vulnerabilities (such as auth bypasses, RLS leaks, SSRF, or exam-timer manipulation).
- Report privately via GitHub Security Advisories or email the security contact configured in your institution's `SECURITY_EMAIL`.
- Include reproduction steps, affected route/file, and potential impact. Please do not test against production school deployments without written authorization.
- We aim to acknowledge reports within 48 hours and publish coordinated fixes with credit (unless you prefer anonymity).

