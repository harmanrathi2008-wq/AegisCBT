# Contributing to AegisCBT

Thank you for helping make open-source computer-based testing fairer, more resilient, and more accessible for schools and coaching institutes!

## Core Engineering & Security Principles
1. **Honest Trust Boundaries:** Candidate browsers are untrusted. Server code must remain authoritative for exam timers, question/option randomization seeds, answer acceptance windows, and scoring.
2. **Human-in-the-Loop Proctoring:** Never introduce automatic disqualification based solely on browser telemetry signals. All client telemetry must be stored as reviewable risk signals for human invigilators.
3. **Zero Bypasses & Zero Secrets in Code:** Every admin/invigilator route must enforce server-side JWT & role validation (`verifyAdminJWT` / `requireSuperAdmin`), strict input validation, SSRF guards for outbound calls, and append-only audit logging. Never commit `.env` files or API keys.

## Local Setup & Verification
```bash
npm ci
npm test          # Runs Node unit, integrity, SSRF, CSV, NAT rate-limit, and RLS tests
npm run lint      # Runs server syntax check & frontend esbuild bundle verification
npm run build     # Produces the production Vite bundle
npm run setup:db -- --dry-run --seed
```

## Pull Request Checklist
- [ ] All existing and new unit/security tests pass (`npm test`).
- [ ] Static lint and production build succeed (`npm run lint && npm run build`).
- [ ] Any new API endpoint enforces appropriate auth middleware and writes audit logs for sensitive mutations.
- [ ] New environment variables are documented in `.env.example` without secret values.
- [ ] Changes to security controls or database policies update `THREAT_MODEL.md` / `SECURITY.md` where appropriate.
