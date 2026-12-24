# AegisCBT Full-Repository Audit File Inventory

- **Baseline Commit:** `0e875a6`
- **Total `git ls-files`:** 396
- **Auditable Non-Binary / Non-Lockfile Files:** 360
- **Excluded Pure Binaries / Lockfiles:** 36 (`package-lock.json`, images, fonts, PDFs)

## Batch Breakdown
- **Batch A:** 1 files
- **Batch B:** 19 files
- **Batch C:** 30 files
- **Batch D:** 15 files
- **Batch E:** 136 files
- **Batch F:** 50 files
- **Batch G:** 99 files
- **Batch H:** 10 files

## Master File Table
| Path | Lines | Batch | Status | Findings IDs | Commit | Notes |
| --- | ---: | :---: | --- | --- | --- | --- |
| `.dockerignore` | 33 | G | PENDING | — | — | |
| `.env.example` | 231 | G | PENDING | — | — | |
| `.github/ISSUE_TEMPLATE/bug_report.md` | 26 | H | PENDING | — | — | |
| `.github/ISSUE_TEMPLATE/config.yml` | 6 | H | PENDING | — | — | |
| `.github/ISSUE_TEMPLATE/feature_request.md` | 16 | H | PENDING | — | — | |
| `.github/PULL_REQUEST_TEMPLATE.md` | 15 | H | PENDING | — | — | |
| `.github/codeql/codeql-config.yml` | 7 | H | PENDING | — | — | |
| `.github/dependabot.yml` | 33 | H | PENDING | — | — | |
| `.github/workflows/ci.yml` | 197 | H | PENDING | — | — | |
| `.github/workflows/codeql.yml` | 41 | H | PENDING | — | — | |
| `.github/workflows/release-provenance.yml` | 106 | H | PENDING | — | — | |
| `.github/workflows/security.yml` | 41 | H | PENDING | — | — | |
| `.gitignore` | 50 | G | PENDING | — | — | |
| `CODE_OF_CONDUCT.md` | 17 | G | PENDING | — | — | |
| `CONTRIBUTING.md` | 25 | G | PENDING | — | — | |
| `Dockerfile` | 40 | G | PENDING | — | — | |
| `LICENSE` | 730 | G | PENDING | — | — | |
| `NOTICE` | 16 | G | PENDING | — | — | |
| `README.md` | 93 | G | PENDING | — | — | |
| `SECURITY.md` | 25 | G | PENDING | — | — | |
| `SELF_HOSTING.md` | 191 | G | PENDING | — | — | |
| `THREAT_MODEL.md` | 98 | G | PENDING | — | — | |
| `android/.gitignore` | 102 | G | PENDING | — | — | |
| `android/app/.gitignore` | 3 | G | PENDING | — | — | |
| `android/app/build.gradle` | 56 | G | PENDING | — | — | |
| `android/app/capacitor.build.gradle` | 20 | G | PENDING | — | — | |
| `android/app/proguard-rules.pro` | 22 | G | PENDING | — | — | |
| `android/app/src/androidTest/java/com/aegiscbt/portal/PortalPackageInstrumentedTest.java` | 20 | G | PENDING | — | — | |
| `android/app/src/main/AndroidManifest.xml` | 49 | G | PENDING | — | — | |
| `android/app/src/main/java/com/aegiscbt/portal/MainActivity.java` | 6 | G | PENDING | — | — | |
| `android/app/src/main/res/drawable-v24/ic_launcher_foreground.xml` | 35 | G | PENDING | — | — | |
| `android/app/src/main/res/drawable/ic_launcher_background.xml` | 171 | G | PENDING | — | — | |
| `android/app/src/main/res/layout/activity_main.xml` | 13 | G | PENDING | — | — | |
| `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` | 5 | G | PENDING | — | — | |
| `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml` | 5 | G | PENDING | — | — | |
| `android/app/src/main/res/values/ic_launcher_background.xml` | 4 | G | PENDING | — | — | |
| `android/app/src/main/res/values/strings.xml` | 8 | G | PENDING | — | — | |
| `android/app/src/main/res/values/styles.xml` | 22 | G | PENDING | — | — | |
| `android/app/src/main/res/xml/file_paths.xml` | 5 | G | PENDING | — | — | |
| `android/app/src/test/java/com/aegiscbt/portal/PortalSanityUnitTest.java` | 14 | G | PENDING | — | — | |
| `android/build.gradle` | 30 | G | PENDING | — | — | |
| `android/capacitor.settings.gradle` | 4 | G | PENDING | — | — | |
| `android/gradle.properties` | 23 | G | PENDING | — | — | |
| `android/gradle/wrapper/gradle-wrapper.properties` | 8 | G | PENDING | — | — | |
| `android/gradlew` | 252 | G | PENDING | — | — | |
| `android/gradlew.bat` | 95 | G | PENDING | — | — | |
| `android/settings.gradle` | 5 | G | PENDING | — | — | |
| `android/variables.gradle` | 16 | G | PENDING | — | — | |
| `backend/app/config/index.js` | 77 | D | AUDITED | — | — | Central config; fails on missing prod secrets if `STRICT_STARTUP=true`. |
| `backend/app/config/turso.js` | 238 | D | AUDITED | — | — | Turso libSQL client + schema setup; local file fallback disabled in production. |
| `backend/app/routes/adminExportWebhookImportRoutes.js` | 413 | D | AUDITED | — | — | Superadmin export/webhook/bulk import routes; bounded & CSV-escaped. |
| `backend/app/routes/adminTelemetryRoutes.js` | 555 | D | AUDITED | AEGIS-031 | — | Runtime `ReferenceError`: `supabaseBucketsError` used at line 538 without declaration. |
| `backend/app/routes/aiRoutes.js` | 2329 | D | AUDITED | — | — | AI quota, Turso convs, Turnstile replay guard, Cloudinary ownership & exam-shield. |
| `backend/app/routes/batchRoutes.js` | 888 | D | AUDITED | — | — | Batch CRUD & enrollment; paid batch passcode bypass blocked cleanly. |
| `backend/app/routes/paymentRoutes.js` | 974 | D | AUDITED | — | — | Checkout, S2S verify, reconcile, IDOR checks & distributed checkout locks. |
| `backend/app/routes/paymentWebhookAdminRoutes.js` | 999 | D | AUDITED | — | — | Raw-bytes HMAC webhooks + ledger replay protection + voucher admin. |
| `backend/app/routes/proctoringRoutes.js` | 1719 | D | AUDITED | — | — | Nonce telemetry, human review queue, collusion leads, retention & LiveKit webhooks. |
| `backend/app/routes/superAdminRoutes.js` | 382 | D | AUDITED | — | — | Superadmin stats/analytics/assignments/profile; UUID/HTTPS validated. |
| `backend/app/services/ai/aiQuotaService.js` | 663 | D | AUDITED | — | — | Deterministic IST quota resolution & Redis/RAM concurrency guards. |
| `backend/app/services/ai/aiService.js` | 855 | D | AUDITED | — | — | Groq-only router, backoff/decommission handling & report sanitization. |
| `backend/app/services/ai/tursoService.js` | 659 | D | AUDITED | — | — | Parameterized LibSQL queries & Cloudinary asset ownership checks. |
| `backend/app/services/paymentFlowService.js` | 536 | D | AUDITED | — | — | Atomic voucher slot reserve/release, enrollment activation & revocation. |
| `backend/app/services/proctoring/proctoringService.js` | 302 | D | AUDITED | — | — | Event normalization, human-review risk math (no auto-DQ). |
| `capacitor.config.json` | 9 | G | PENDING | — | — | |
| `docker-compose.yml` | 21 | G | PENDING | — | — | |
| `docs/COTURN_DEPLOYMENT.md` | 206 | G | PENDING | — | — | |
| `docs/PLATFORM_ARCHITECTURE_AND_GUIDE.md` | 233 | G | PENDING | — | — | |
| `docs/design-research/BACKGROUND-CATALOG.md` | 15 | G | PENDING | — | — | |
| `docs/design-research/COMPONENT-CATALOG.md` | 29 | G | PENDING | — | — | |
| `docs/design-research/DESIGN-PROGRESS.md` | 64 | G | PENDING | — | — | |
| `docs/design-research/GRAPHICS-CATALOG.md` | 12 | G | PENDING | — | — | |
| `docs/design-research/INTEGRATION-DECISIONS.md` | 15 | G | PENDING | — | — | |
| `docs/design-research/LICENSE-AND-ATTRIBUTION.md` | 22 | G | PENDING | — | — | |
| `docs/design-research/MOTION-CATALOG.md` | 24 | G | PENDING | — | — | |
| `docs/design-research/PAGE-COVERAGE.md` | 55 | G | PENDING | — | — | |
| `docs/design-research/PERFORMANCE-IMPACT.md` | 32 | G | PENDING | — | — | |
| `docs/design-research/SOURCE-INVENTORY.md` | 19 | G | PENDING | — | — | |
| `docs/design-research/TEMPLATE-CATALOG.md` | 16 | G | PENDING | — | — | |
| `index.html` | 94 | G | PENDING | — | — | |
| `jsconfig.json` | 16 | G | PENDING | — | — | |
| `middleware/advancedRateLimiter.js` | 221 | B | AUDITED | — | — | Read lines 1..220 (EOF). |
| `middleware/aiAnomalyShield.js` | 190 | B | AUDITED | AEGIS-021 | — | Read lines 1..189 (EOF). |
| `middleware/blockManager.js` | 481 | B | AUDITED | — | — | Read lines 1..480 (EOF). |
| `middleware/canaryShield.js` | 153 | B | AUDITED | — | — | Read lines 1..152 (EOF). |
| `middleware/cloudflareHeaderShield.js` | 187 | B | AUDITED | — | — | Read lines 1..186 (EOF). |
| `middleware/cloudflareTokenValidation.js` | 88 | B | AUDITED | — | — | Read lines 1..87 (EOF). |
| `middleware/dlpEgressShield.js` | 503 | B | AUDITED | AEGIS-022 | — | Read lines 1..502 (EOF). |
| `middleware/errorTemplates.js` | 544 | B | AUDITED | — | — | Read lines 1..543 (EOF). |
| `middleware/firewall.js` | 179 | B | AUDITED | — | — | Read lines 1..178 (EOF). |
| `middleware/idsWatcher.js` | 146 | B | AUDITED | — | — | Read lines 1..145 (EOF). |
| `middleware/inputSanitizer.js` | 189 | B | AUDITED | AEGIS-023 | — | Read lines 1..188 (EOF). |
| `middleware/inspectionEngine.js` | 542 | B | AUDITED | AEGIS-024 | — | Read lines 1..541 (EOF). |
| `middleware/originValidation.js` | 72 | B | AUDITED | — | — | Read lines 1..71 (EOF). |
| `middleware/probingProtection.js` | 44 | B | AUDITED | — | — | Read lines 1..43 (EOF). |
| `middleware/proctoringNonceMiddleware.js` | 669 | B | AUDITED | AEGIS-025 | — | Read lines 1..668 (EOF). |
| `middleware/rateLimiters.js` | 393 | B | AUDITED | AEGIS-026 | — | Read lines 1..392 (EOF). |
| `middleware/securityHeaders.js` | 292 | B | AUDITED | — | — | Read lines 1..291 (EOF). |
| `middleware/stealthRouter.js` | 124 | B | AUDITED | — | — | Read lines 1..123 (EOF). |
| `middleware/validator.js` | 16 | B | AUDITED | — | — | Read lines 1..15 (EOF). |
| `package.json` | 100 | G | PENDING | — | — | |
| `postcss.config.js` | 7 | G | PENDING | — | — | |
| `public/assets/brand/aegis-blue-field.svg` | 57 | G | PENDING | — | — | |
| `public/assets/brand/aegis-blue-floor.svg` | 9 | G | PENDING | — | — | |
| `public/assets/brand/ambient-grain.svg` | 7 | G | PENDING | — | — | |
| `public/hrta-bimi-logo.svg` | 95 | G | PENDING | — | — | |
| `public/legacy-cleanup.js` | 32 | G | PENDING | — | — | |
| `public/llms.txt` | 26 | G | PENDING | — | — | |
| `public/manifest.json` | 33 | G | PENDING | — | — | |
| `public/robots.txt` | 8 | G | PENDING | — | — | |
| `public/sitemap.xml` | 60 | G | PENDING | — | — | |
| `scripts/backup-export.js` | 93 | G | PENDING | — | — | |
| `scripts/k6-burst-smoke.js` | 41 | G | PENDING | — | — | |
| `scripts/purge-expired-evidence.js` | 71 | G | PENDING | — | — | |
| `scripts/restore-verify.js` | 57 | G | PENDING | — | — | |
| `scripts/setup-db.js` | 108 | G | PENDING | — | — | |
| `scripts/verify-ambient-visual.mjs` | 129 | G | PENDING | — | — | |
| `scripts/verify-audit-chain.js` | 125 | G | PENDING | — | — | |
| `server.js` | 22043 | A | AUDITED | AEGIS-001..AEGIS-020 | — | Full sequential read lines 1..22042 (EOF). |
| `services/academicAnalyticsService.js` | 300 | C | AUDITED | — | — | Clean math & tie-aware ranking/percentiles/streaks. |
| `services/accessPolicyService.js` | 389 | C | AUDITED | — | — | Clean policy cascade, bounded caches & `sanitizeForLog`. |
| `services/aegisSecurityEngine.js` | 399 | C | AUDITED | — | — | Clean progressive jail & geo-fence spoofing check. |
| `services/aiThreatConsensus.js` | 227 | C | AUDITED | — | — | Clean multi-pass verdict reconciliation. |
| `services/aiThreatPredictor.js` | 401 | C | AUDITED | — | — | Clean bounded behavioral predictor. |
| `services/auditLogQueue.js` | 341 | C | AUDITED | — | — | Clean atomic audit batch + lock + WORM webhook; dead assign on line 217. |
| `services/backupExportService.js` | 265 | C | AUDITED | — | — | Clean CSV formula escaping & HMAC manifest verify. |
| `services/brandingService.js` | 127 | C | AUDITED | — | — | Clean `sanitizeBrandUrl` & `sanitizeText`. |
| `services/bulkImportService.js` | 318 | C | AUDITED | — | — | Clean bounded CSV import using `Map` + proto-key skip. |
| `services/cloudflareEdgeSync.js` | 176 | C | AUDITED | — | — | Clean CF IP Access Rules sync with public IP guard. |
| `services/cryptoService.js` | 484 | C | AUDITED | AEGIS-027 | — | `decryptRaw` lacks `iv`/`authTag` length checks. |
| `services/distributedStore.js` | 679 | C | AUDITED | — | — | Clean `BoundedTtlCache`, Redis circuit breaker & distributed lock. |
| `services/evidenceRetentionService.js` | 538 | C | AUDITED | AEGIS-028 | — | Unbounded `fetchExpiredRows`, missing `..` path check, `22P02` UUID `.in()` hazard. |
| `services/examAccessFallback.js` | 10 | C | AUDITED | — | — | Clean fail-closed helper. |
| `services/examIntegrityService.js` | 1093 | C | AUDITED | — | — | Clean HMAC shuffle, window guard, replay/liveness & collusion detector. |
| `services/liveExamOpsService.js` | 141 | C | AUDITED | — | — | Clean broadcasts & bounded time extensions. |
| `services/natAwareRateLimit.js` | 170 | C | AUDITED | — | — | Clean dual-bucket NAT limiter. |
| `services/notificationOutboxService.js` | 498 | C | AUDITED | — | — | Clean outbox with `escapeHtml` templates & lease lock. |
| `services/otpService.js` | 254 | C | AUDITED | — | — | Clean CSPRNG OTP, domain-separated v2 HMAC & DB RPC limiter. |
| `services/outboundWebhookService.js` | 604 | C | AUDITED | — | — | Clean SSRF validator + DNS-pinned HTTPS transport. |
| `services/paymentService.js` | 1039 | C | AUDITED | — | — | Clean minor-unit pricing, S2S verification & access state evaluator. |
| `services/paymentTelemetryService.js` | 768 | C | AUDITED | — | — | Clean secret redaction with `Map` + proto-key skip. |
| `services/rateLimiterService.js` | 361 | C | AUDITED | — | — | Clean Redis/Postgres/bounded-RAM rate limiter & lockout store. |
| `services/resilienceService.js` | 306 | C | AUDITED | — | — | Clean circuit breaker, bulkhead & single-flight cache. |
| `services/securityDbClient.js` | 308 | C | AUDITED | — | — | Clean isolated security schema client & fail-closed RPC verify. |
| `services/securityEventQueue.js` | 157 | C | AUDITED | — | — | Clean bounded async threat queue with SOAR dispatch. |
| `services/securityHardeningHelpers.js` | 1246 | C | AUDITED | AEGIS-030 | — | Clean helpers/scoring; `signSubjectiveAnswersMedia` spreads `answers` without proto-key skip on mutation. |
| `services/securityUtils.js` | 1336 | C | AUDITED | AEGIS-030 | — | `computeCanonicalCsrfHash` uses no server secret (weak on `'public_anonymous'`). |
| `services/soarEngine.js` | 344 | C | AUDITED | AEGIS-029 | — | `dispatchWebhookAlert` uses unpinned `fetch` after DNS check (TOCTOU DNS rebinding). |
| `services/threatScorer.js` | 83 | C | AUDITED | — | — | Clean MITRE scorer & IP hash. |
| `src/App.jsx` | 421 | E | PENDING | — | — | |
| `src/components/AegisCardWaveEngine.jsx` | 383 | E | PENDING | — | — | |
| `src/components/AegisCrystalStage.jsx` | 52 | E | PENDING | — | — | |
| `src/components/AegisMeasure.jsx` | 20 | E | PENDING | — | — | |
| `src/components/AegisPageTurn.jsx` | 35 | E | PENDING | — | — | |
| `src/components/AmbientLightField.jsx` | 183 | E | PENDING | — | — | |
| `src/components/CommandPalette.jsx` | 174 | E | PENDING | — | — | |
| `src/components/ErrorBoundary.jsx` | 121 | E | PENDING | — | — | |
| `src/components/HRTAChat/AISidebar.jsx` | 340 | E | PENDING | — | — | |
| `src/components/HRTAChat/ChatHeader.jsx` | 151 | E | PENDING | — | — | |
| `src/components/HRTAChat/ChatInput.jsx` | 322 | E | PENDING | — | — | |
| `src/components/HRTAChat/ChatMessage.jsx` | 288 | E | PENDING | — | — | |
| `src/components/HRTAChat/HRTAChat.jsx` | 646 | E | PENDING | — | — | |
| `src/components/HRTAChat/MermaidDiagram.jsx` | 229 | E | PENDING | — | — | |
| `src/components/HRTAChat/PhysicsDiagramRenderer.jsx` | 829 | E | PENDING | — | — | |
| `src/components/HRTAChat/TypingIndicator.jsx` | 23 | E | PENDING | — | — | |
| `src/components/HRTAChat/chatStateUtils.js` | 222 | E | PENDING | — | — | |
| `src/components/HRTAErrorPage.jsx` | 87 | E | PENDING | — | — | |
| `src/components/MediaProtectionShield.jsx` | 14 | E | PENDING | — | — | |
| `src/components/OfflineIndicator.jsx` | 23 | E | PENDING | — | — | |
| `src/components/PWAInstallButton.jsx` | 76 | E | PENDING | — | — | |
| `src/components/PortalMotionField.jsx` | 259 | E | PENDING | — | — | |
| `src/components/ProtectedRoute.tsx` | 262 | E | PENDING | — | — | |
| `src/components/QRCodeGenerator.jsx` | 53 | E | PENDING | — | — | |
| `src/components/SEOHead.jsx` | 186 | E | PENDING | — | — | |
| `src/components/ScrollToTop.jsx` | 33 | E | PENDING | — | — | |
| `src/components/UniversalPreloader.jsx` | 102 | E | PENDING | — | — | |
| `src/components/admin/AdminTelemetryAnalyticsConsole.jsx` | 233 | E | PENDING | — | — | |
| `src/components/admin/LiveKitExamProctorGrid.jsx` | 1009 | E | PENDING | — | — | |
| `src/components/admin/SecurityThreatMatrix.jsx` | 488 | E | PENDING | — | — | |
| `src/components/admin/StorageApiAnalyticsPanel.jsx` | 346 | E | PENDING | — | — | |
| `src/components/admin/SystemHealthMonitor.jsx` | 584 | E | PENDING | — | — | |
| `src/components/admin/VoucherAnalyticsPanel.jsx` | 308 | E | PENDING | — | — | |
| `src/components/admin/WebhookIdempotencyPanel.jsx` | 507 | E | PENDING | — | — | |
| `src/components/proctoring/SystemCheckGate.jsx` | 935 | E | PENDING | — | — | |
| `src/components/student/BatchCheckoutModal.jsx` | 707 | E | PENDING | — | — | |
| `src/components/ui/ConfirmDialog.jsx` | 221 | E | PENDING | — | — | |
| `src/components/ui/Tactile3D.jsx` | 677 | E | PENDING | — | — | |
| `src/config/subjectiveConfig.js` | 51 | E | PENDING | — | — | |
| `src/hooks/useOnlineStatus.js` | 23 | E | PENDING | — | — | |
| `src/hooks/usePWAInstall.js` | 58 | E | PENDING | — | — | |
| `src/index.css` | 742 | E | PENDING | — | — | |
| `src/lib/api.js` | 264 | E | PENDING | — | — | |
| `src/lib/authToken.js` | 121 | E | PENDING | — | — | |
| `src/lib/branding.js` | 67 | E | PENDING | — | — | |
| `src/lib/clientNodeIdentity.js` | 30 | E | PENDING | — | — | |
| `src/lib/dynamicFavicon.js` | 50 | E | PENDING | — | — | |
| `src/lib/examScoringMath.js` | 44 | E | PENDING | — | — | |
| `src/lib/faviconManager.js` | 131 | E | PENDING | — | — | |
| `src/lib/htmlTagSanitizer.js` | 330 | E | PENDING | — | — | |
| `src/lib/offlineDraftQueue.js` | 361 | E | PENDING | — | — | |
| `src/lib/paymentAnalyticsLogic.js` | 115 | E | PENDING | — | — | |
| `src/lib/printableDocument.js` | 301 | E | PENDING | — | — | |
| `src/lib/proctoringPolicy.js` | 124 | E | PENDING | — | — | |
| `src/lib/proctoringTelemetryClient.js` | 352 | E | PENDING | — | — | |
| `src/lib/realtimeBroadcast.js` | 10 | E | PENDING | — | — | |
| `src/lib/subjectiveImageOptimizer.js` | 294 | E | PENDING | — | — | |
| `src/lib/supabase.ts` | 68 | E | PENDING | — | — | |
| `src/lib/supabaseShield.js` | 27 | E | PENDING | — | — | |
| `src/lib/svgSanitizer.js` | 57 | E | PENDING | — | — | |
| `src/lib/systemHealthLogic.js` | 244 | E | PENDING | — | — | |
| `src/lib/universalTelemetry.js` | 316 | E | PENDING | — | — | |
| `src/lib/urlSafety.js` | 50 | E | PENDING | — | — | |
| `src/lib/utils.ts` | 34 | E | PENDING | — | — | |
| `src/lib/webrtcCrypto.js` | 99 | E | PENDING | — | — | |
| `src/main.jsx` | 49 | E | PENDING | — | — | |
| `src/pages/AccessDenied.jsx` | 7 | E | PENDING | — | — | |
| `src/pages/LandingPage/LandingPage.jsx` | 132 | E | PENDING | — | — | |
| `src/pages/LandingPage/components/CandidateToolsSpotlight.jsx` | 280 | E | PENDING | — | — | |
| `src/pages/LandingPage/components/ExamLifecycle.jsx` | 149 | E | PENDING | — | — | |
| `src/pages/LandingPage/components/FeaturesGrid.jsx` | 153 | E | PENDING | — | — | |
| `src/pages/LandingPage/components/HeroSection.jsx` | 43 | E | PENDING | — | — | |
| `src/pages/LandingPage/components/InstitutionalFooter.jsx` | 257 | E | PENDING | — | — | |
| `src/pages/LandingPage/components/InstitutionalTrust.jsx` | 135 | E | PENDING | — | — | |
| `src/pages/LandingPage/components/MetricsBar.jsx` | 84 | E | PENDING | — | — | |
| `src/pages/LandingPage/components/Navbar.jsx` | 330 | E | PENDING | — | — | |
| `src/pages/LandingPage/components/PreFooterCTA.jsx` | 76 | E | PENDING | — | — | |
| `src/pages/MainLogin.jsx` | 862 | E | PENDING | — | — | |
| `src/pages/PageNotFound.tsx` | 8 | E | PENDING | — | — | |
| `src/pages/admin/AdminDashboard.jsx` | 10293 | E | PENDING | — | — | |
| `src/pages/admin/AdminScorecard.jsx` | 1072 | E | PENDING | — | — | |
| `src/pages/admin/CreateExam.jsx` | 363 | E | PENDING | — | — | |
| `src/pages/admin/EditExam.jsx` | 467 | E | PENDING | — | — | |
| `src/pages/admin/ExamQuestions.jsx` | 1127 | E | PENDING | — | — | |
| `src/pages/admin/ExamsList.jsx` | 268 | E | PENDING | — | — | |
| `src/pages/admin/ExecutiveAccess.jsx` | 636 | E | PENDING | — | — | |
| `src/pages/admin/ManageStudents.jsx` | 629 | E | PENDING | — | — | |
| `src/pages/admin/ManageSupportTickets.jsx` | 545 | E | PENDING | — | — | |
| `src/pages/admin/ResultsManagement.jsx` | 614 | E | PENDING | — | — | |
| `src/pages/admin/ReviewSubmission.jsx` | 1437 | E | PENDING | — | — | |
| `src/pages/admin/SecurityCommandCenter.jsx` | 2714 | E | PENDING | — | — | |
| `src/pages/admin/VisualPaperStudio.jsx` | 1238 | E | PENDING | — | — | |
| `src/pages/public/AboutUs.jsx` | 112 | E | PENDING | — | — | |
| `src/pages/public/ContactUs.jsx` | 302 | E | PENDING | — | — | |
| `src/pages/public/FeaturesOverview.jsx` | 163 | E | PENDING | — | — | |
| `src/pages/public/HowItWorks.jsx` | 146 | E | PENDING | — | — | |
| `src/pages/public/Maintenance.jsx` | 13 | E | PENDING | — | — | |
| `src/pages/public/MobileSubjectiveUpload.jsx` | 605 | E | PENDING | — | — | |
| `src/pages/public/Pricing.jsx` | 424 | E | PENDING | — | — | |
| `src/pages/public/PrivacyPolicy.jsx` | 144 | E | PENDING | — | — | |
| `src/pages/public/RateLimitExceeded.jsx` | 13 | E | PENDING | — | — | |
| `src/pages/public/ScorecardVerificationView.jsx` | 296 | E | PENDING | — | — | |
| `src/pages/public/SecurityProtocol.jsx` | 126 | E | PENDING | — | — | |
| `src/pages/public/StudentApply.jsx` | 760 | E | PENDING | — | — | |
| `src/pages/public/StudyTimer.jsx` | 825 | E | PENDING | — | — | |
| `src/pages/public/SystemStatusPage.jsx` | 42 | E | PENDING | — | — | |
| `src/pages/public/TermsOfUse.jsx` | 137 | E | PENDING | — | — | |
| `src/pages/public/VerifyScorecardSearch.jsx` | 687 | E | PENDING | — | — | |
| `src/pages/student/AIDoubtSolverPage.jsx` | 67 | E | PENDING | — | — | |
| `src/pages/student/ExamFaceVerification.jsx` | 622 | E | PENDING | — | — | |
| `src/pages/student/ExamInstructions.jsx` | 562 | E | PENDING | — | — | |
| `src/pages/student/ExamInterface.jsx` | 4604 | E | PENDING | — | — | |
| `src/pages/student/ExamLogin.jsx` | 615 | E | PENDING | — | — | |
| `src/pages/student/ExamReviewInterface.jsx` | 954 | E | PENDING | — | — | |
| `src/pages/student/Leaderboard.jsx` | 233 | E | PENDING | — | — | |
| `src/pages/student/StudentBatchView.jsx` | 1066 | E | PENDING | — | — | |
| `src/pages/student/StudentDashboard.jsx` | 1376 | E | PENDING | — | — | |
| `src/pages/student/StudentExams.jsx` | 600 | E | PENDING | — | — | |
| `src/pages/student/StudentMaterials.jsx` | 167 | E | PENDING | — | — | |
| `src/pages/student/StudentMessages.jsx` | 152 | E | PENDING | — | — | |
| `src/pages/student/StudentProfile.jsx` | 237 | E | PENDING | — | — | |
| `src/pages/student/StudentResults.jsx` | 1333 | E | PENDING | — | — | |
| `src/pages/student/StudentTasks.jsx` | 759 | E | PENDING | — | — | |
| `src/proctoring/engine/proctoringEngine.js` | 570 | E | PENDING | — | — | |
| `src/proctoring/engine/warningEngine.js` | 415 | E | PENDING | — | — | |
| `src/styles/aegis-blue-system.css` | 366 | E | PENDING | — | — | |
| `src/styles/aegis-cinematic-landing.css` | 139 | E | PENDING | — | — | |
| `src/styles/aegis-page-design.css` | 49 | E | PENDING | — | — | |
| `src/styles/ambient-light-field.css` | 33 | E | PENDING | — | — | |
| `src/styles/landing.css` | 740 | E | PENDING | — | — | |
| `src/styles/obsidian-holographic.css` | 847 | E | PENDING | — | — | |
| `src/styles/saas-portal.css` | 267 | E | PENDING | — | — | |
| `src/styles/signature-experience.css` | 152 | E | PENDING | — | — | |
| `src/utils/pricingEstimator.ts` | 52 | E | PENDING | — | — | |
| `src/utils/prismWaveMath.ts` | 209 | E | PENDING | — | — | |
| `src/vite-env.d.ts` | 3 | E | PENDING | — | — | |
| `supabase/diagnostics/check_schema.sql` | 117 | F | AUDITED | — | — | Diagnostics for RLS, grants, search_path, FKs & triggers. |
| `supabase/migrations/03_immutable_signed_logs.sql` | 70 | F | AUDITED | — | — | Initial audit log immutability trigger & RLS. |
| `supabase/migrations/04_security_hardening.sql` | 60 | F | AUDITED | — | — | `revoked_tokens` & `persistent_otps` schema + RLS. |
| `supabase/migrations/05_hrta_shield_schema.sql` | 363 | F | AUDITED | AEGIS-032 | — | Base tables (`study_materials` lacks `batch_id`/`status`; `admins` lacks `user_id`). |
| `supabase/migrations/06_peak_security_hardening.sql` | 298 | F | AUDITED | — | — | Dedicated `security` schema, hash chains & REVOKE. |
| `supabase/migrations/07_multitenant_ai_proctoring_schema.sql` | 177 | F | AUDITED | — | — | Multi-tenant & proctoring session/event base schema. |
| `supabase/migrations/07_subjective_unified_system.sql` | 56 | F | AUDITED | — | — | Subjective questions & `subjective_session_revocations`. |
| `supabase/migrations/08_proctoring_policy_and_review.sql` | 61 | F | AUDITED | — | — | Proctoring policies, incidents & review tables. |
| `supabase/migrations/08_student_batches_and_access.sql` | 149 | F | AUDITED | — | — | Batches, enrollments, scorecard_tokens & batch sub-tables. |
| `supabase/migrations/09_comprehensive_security_hardening.sql` | 138 | F | AUDITED | — | — | Revokes anon/public grants & adds audit tamper trigger. |
| `supabase/migrations/10_grant_anon_select_with_rls.sql` | 21 | F | AUDITED | — | — | Legacy anon SELECT grants (superseded by 25/26/38/49). |
| `supabase/migrations/11_grant_anon_access_and_rls_policies.sql` | 102 | F | AUDITED | — | — | Legacy permissive policies (superseded by 24/25/26/49). |
| `supabase/migrations/12_superadmin_dashboard_and_domain_security.sql` | 145 | F | AUDITED | — | — | Batch banners, exam_assignments, attendance, announcements. |
| `supabase/migrations/20_proctoring_and_sessions.sql` | 290 | F | AUDITED | — | — | Proctoring sessions, WebRTC signaling, drafts, evidence. |
| `supabase/migrations/21_security_and_assignments_schema_patch.sql` | 38 | F | AUDITED | — | — | `shield_security_events` table & candidate index. |
| `supabase/migrations/22_proctor_face_snapshots_schema.sql` | 69 | F | AUDITED | — | — | `proctor_snapshots` table (permissive policies dropped in 49). |
| `supabase/migrations/23_live_multi_stream_proctoring.sql` | 84 | F | AUDITED | — | — | Multi-stream screen share & multi-viewer signaling columns. |
| `supabase/migrations/23_superadmin_dashboard_permissions_patch.sql` | 45 | F | AUDITED | — | — | Legacy grants/policies (superseded by 25/26/49). |
| `supabase/migrations/24_zero_trust_rls_lockdown.sql` | 112 | F | AUDITED | AEGIS-032 | — | CI Step #10 crash: indexes `study_materials(batch_id,status)` before columns exist. |
| `supabase/migrations/25_public_role_lockdown.sql` | 87 | F | AUDITED | — | — | Revokes broad browser SELECTs & adds published views. |
| `supabase/migrations/26_public_role_privilege_repair.sql` | 128 | F | AUDITED | — | — | Strips anon/public policies & residual privileges. |
| `supabase/migrations/26_student_operations_and_access_control.sql` | 250 | F | AUDITED | — | — | `check_rate_limit`, `notification_outbox`, `student_applications`, policies. |
| `supabase/migrations/27_revoke_question_base_access.sql` | 37 | F | AUDITED | — | — | Revokes `questions` direct SELECT from authenticated. |
| `supabase/migrations/27_student_applications_and_direct_access_patch.sql` | 62 | F | AUDITED | — | — | Direct access flags & `clean_expired_persistent_otps` trigger. |
| `supabase/migrations/28_fix_persistent_otps_schema.sql` | 58 | F | AUDITED | — | — | Reconciles `persistent_otps.recipient` & `is_used`. |
| `supabase/migrations/29_harden_security_invoker_views.sql` | 83 | F | AUDITED | — | — | Converts views to `security_invoker = true`. |
| `supabase/migrations/30_visual_paper_studio_schema.sql` | 25 | F | AUDITED | — | — | Studio source PDF & question image/solution columns. |
| `supabase/migrations/31_audit_log_serialization_and_repair.sql` | 103 | F | AUDITED | — | — | Historical maintenance RPCs (revoked in 39 & 53). |
| `supabase/migrations/32_ai_limits_and_proctoring_schema.sql` | 55 | F | AUDITED | — | — | Per-exam proctor switches & `student_ai_quotas`. |
| `supabase/migrations/33_telemetry_and_forensic_provenance.sql` | 122 | F | AUDITED | — | — | `live_telemetry_events`, `forensic_watermarks`, `forensic_leak_incidents`. |
| `supabase/migrations/34_active_visitor_telemetry_engine.sql` | 76 | F | AUDITED | — | — | `active_visitor_sessions` & `prune_stale_active_sessions`. |
| `supabase/migrations/35_ai_batch_quotas_and_5hr_lockout.sql` | 70 | F | AUDITED | — | — | Quota columns & GLOBAL_DEFAULT seed. |
| `supabase/migrations/36_superadmin_batch_ai_permissions.sql` | 99 | F | AUDITED | — | — | Fail-closed `batch_policies` defaults & overrides. |
| `supabase/migrations/37_hardened_zero_trust_rls.sql` | 82 | F | AUDITED | AEGIS-032 | — | CI Step #10 crash: references missing `study_materials(is_public,batch_id,target_student_id)` & `admins.user_id`. |
| `supabase/migrations/38_revoke_anon_exam_question_access.sql` | 28 | F | AUDITED | — | — | Revokes direct `exams`/`questions`/published view access from anon/authenticated. |
| `supabase/migrations/39_append_only_audit_log_immutability.sql` | 116 | F | AUDITED | — | — | Unconditional immutability trigger, hash-chain cols & checkpoints. |
| `supabase/migrations/40_human_review_and_accommodations.sql` | 29 | F | AUDITED | — | — | Human review disposition, retention TTL & accommodations. |
| `supabase/migrations/41_bank_grade_batch_payments.sql` | 191 | F | AUDITED | — | — | Payments, hashed vouchers, ledger & atomic RPCs. |
| `supabase/migrations/42_security_audit_hardening.sql` | 22 | F | AUDITED | — | — | Batch `visibility` column & index. |
| `supabase/migrations/43_voucher_per_student_and_payment_hardening.sql` | 178 | F | AUDITED | — | — | Per-student voucher redemptions & active pending order lock. |
| `supabase/migrations/44_webhook_delivery_logs_and_telemetry.sql` | 88 | F | AUDITED | — | — | Webhook deliveries table & replay counter RPC. |
| `supabase/migrations/45_schema_reconciliation_and_rls_cleanup.sql` | 153 | F | AUDITED | — | — | Schema parity + `get_rls_audit_status` RPC. |
| `supabase/migrations/46_outbound_webhooks_persistence.sql` | 27 | F | AUDITED | — | — | Persistent SSRF-guarded webhook endpoints table. |
| `supabase/migrations/47_rls_telemetry_lockdown_and_scale_indexes.sql` | 61 | F | AUDITED | — | — | Drops anon telemetry policy & adds composite scale indexes. |
| `supabase/migrations/48_complete_schema_and_constraint_reconciliation.sql` | 290 | F | AUDITED | — | — | Runtime schema/view/unique constraint parity. |
| `supabase/migrations/49_comprehensive_rls_security_hardening.sql` | 253 | F | AUDITED | — | — | `hrta_is_admin()`, dynamic policy scrub & search_path pinning. |
| `supabase/migrations/50_scale_100k_indexes.sql` | 43 | F | AUDITED | — | — | 100k scale composite indexes. |
| `supabase/migrations/51_aegis_security_hardening.sql` | 162 | F | AUDITED | — | — | Visitor RLS, proctor_lock downgrade trigger & atomic OTP attempt RPC. |
| `supabase/migrations/52_aegis_resilience_and_audit_v2.sql` | 302 | F | AUDITED | — | — | Advisory-locked `append_signed_audit_batch`, `claim_exam_session_jti`, `bulk_extend_exam_time`. |
| `supabase/migrations/53_revoke_post_06_rpc_exec.sql` | 44 | F | AUDITED | — | — | Idempotently revokes PUBLIC/anon/authenticated EXECUTE on post-06 RPCs. |
| `tailwind.config.js` | 60 | G | PENDING | — | — | |
| `tests/ai-quota-bypass-fixes.test.js` | 301 | G | PENDING | — | — | |
| `tests/audit-chain-and-backup.test.js` | 162 | G | PENDING | — | — | |
| `tests/audit-remediation-round2.test.js` | 157 | G | PENDING | — | — | |
| `tests/audit-remediation-verification.test.js` | 390 | G | PENDING | — | — | |
| `tests/audit-remediations-round5.test.js` | 407 | G | PENDING | — | — | |
| `tests/batch-enrollment-race.test.js` | 129 | G | PENDING | — | — | |
| `tests/deep-reverse-audit-fixes.test.js` | 438 | G | PENDING | — | — | |
| `tests/deep-scale-and-continuity-hardening.test.js` | 552 | G | PENDING | — | — | |
| `tests/ecosystem-features.test.js` | 263 | G | PENDING | — | — | |
| `tests/endpoint-distributed-hardening.test.js` | 236 | G | PENDING | — | — | |
| `tests/exam-integrity.test.js` | 230 | G | PENDING | — | — | |
| `tests/executive-security-connectivity.test.js` | 211 | G | PENDING | — | — | |
| `tests/master-hardening-regressions.test.js` | 208 | G | PENDING | — | — | |
| `tests/nat-rate-limiter.test.js` | 69 | G | PENDING | — | — | |
| `tests/payment-telemetry-analytics.test.js` | 302 | G | PENDING | — | — | |
| `tests/payments-security.test.js` | 490 | G | PENDING | — | — | |
| `tests/platform-audit-fixes.test.js` | 235 | G | PENDING | — | — | |
| `tests/proctoring-nonce-middleware.test.js` | 407 | G | PENDING | — | — | |
| `tests/real-math-and-analytics.test.js` | 135 | G | PENDING | — | — | |
| `tests/rls-policy.test.js` | 202 | G | PENDING | — | — | |
| `tests/security-audit-hardening.test.js` | 791 | G | PENDING | — | — | |
| `tests/security-hardening-round3.test.js` | 339 | G | PENDING | — | — | |
| `tests/telemetry-liveness-and-anomalies.test.js` | 239 | G | PENDING | — | — | |
| `tests/threat-defense-hardening.test.js` | 307 | G | PENDING | — | — | |
| `vite.config.js` | 257 | G | PENDING | — | — | |
