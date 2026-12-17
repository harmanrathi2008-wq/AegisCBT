import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  sanitizeObjectKeys,
  normalizeCanonicalUrlPath,
  matchCanaryTrapPath,
  isProbingAttemptPath,
  DEFAULT_MAX_OBJECT_DEPTH
} from '../services/securityUtils.js';
import {
  sanitizeString,
  sanitizeObject,
  sanitizeObjectKeysMiddleware,
  sanitizeInputPayload,
  protocolSmugglingGuardMiddleware,
  MAX_PAYLOAD_DEPTH
} from '../middleware/inputSanitizer.js';
import {
  scoreCrossSignalCorrelation,
  shouldTriggerSecondPass,
  reconcileMultiPassVerdicts
} from '../services/aiThreatConsensus.js';

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function invokeMiddleware(mw, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      body: null,
      setHeader(k, v) {
        this.headers[k] = v;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve({ nextCalled: false, res });
        return this;
      },
      send(payload) {
        this.body = payload;
        resolve({ nextCalled: false, res });
        return this;
      }
    };
    mw(req, res, () => resolve({ nextCalled: true, res }));
  });
}

test('sanitizeObjectKeys strips prototype pollution, $ operators, null bytes, and blocks deep/circular payloads', () => {
  const payload = JSON.parse(
    '{"email.primary":"student.demo@hrta.in","__proto__":{"isAdmin":true},"constructor":{"bad":1},"prototype":{"x":1},"$where":"1==1","meta\\u0000key":"drop"}'
  );
  const cleaned = sanitizeObjectKeys(payload);
  assert.equal(cleaned['email.primary'], 'student.demo@hrta.in');
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'prototype'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '$where'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'meta\0key'), false);
  assert.equal(({}).isAdmin, undefined);

  // Shared non-cyclic sibling objects remain valid
  const shared = { ok: true };
  const validDag = { a: shared, b: shared };
  assert.deepEqual(sanitizeObjectKeys(validDag), { a: { ok: true }, b: { ok: true } });

  // True cycles fail closed cleanly
  const cyclic = { self: null };
  cyclic.self = cyclic;
  assert.throws(() => sanitizeObjectKeys(cyclic), (err) => err?.code === 'CIRCULAR_PAYLOAD');

  // Deep nesting > DEFAULT_MAX_OBJECT_DEPTH throws bounded error instead of V8 stack overflow
  let deep = { leaf: 'ok' };
  for (let i = 0; i < DEFAULT_MAX_OBJECT_DEPTH + 4; i++) {
    deep = { nested: deep };
  }
  assert.throws(() => sanitizeObjectKeys(deep), (err) => err?.code === 'PAYLOAD_DEPTH_EXCEEDED');
});

test('sanitizeString & fail-closed sanitizeInputPayload protect against XSS without corrupting math or images', async () => {
  // Math inequalities and benign long essays must pass completely uncorrupted
  const mathExpr = 'Let a < b and 5 > x when integral f(x) >= 0.';
  assert.equal(sanitizeString(mathExpr), mathExpr);

  const validPngDataUri = 'data:image/png;base64,' + 'A'.repeat(3000);
  assert.equal(sanitizeString(validPngDataUri, 'imageData'), validPngDataUri);

  // Active vectors and null bytes must be neutralized
  assert.equal(sanitizeString('hi\0<iframe src="evil">bad</iframe><svg onload="alert(1)">'), 'hi<svg data-blocked-onload="alert(1)">');
  assert.equal(/(?<![a-z-])onload\s*=/i.test(sanitizeString('<svg onload="alert(1)">')), false);
  assert.equal(sanitizeString('vbscript:msgbox(1)'), 'no-vbscript:msgbox(1)');
  assert.equal(sanitizeString('javascript:alert(1)'), 'no-javascript:alert(1)');
  assert.equal(sanitizeString('data:text/html,<script>x</script>'), 'data:text/plain,');

  // Deep nesting triggers 400 fail-closed response (never falls through to next())
  let deepBody = { answer: 'A' };
  for (let i = 0; i < MAX_PAYLOAD_DEPTH + 3; i++) {
    deepBody = { child: deepBody };
  }
  const keyGuardOut = await invokeMiddleware(sanitizeObjectKeysMiddleware, { body: deepBody });
  assert.equal(keyGuardOut.nextCalled, false);
  assert.equal(keyGuardOut.res.statusCode, 400);
  assert.equal(keyGuardOut.res.body.code, 'PAYLOAD_DEPTH_EXCEEDED');

  const valGuardOut = await invokeMiddleware(sanitizeInputPayload, { body: deepBody });
  assert.equal(valGuardOut.nextCalled, false);
  assert.equal(valGuardOut.res.statusCode, 400);
  assert.equal(valGuardOut.res.body.code, 'PAYLOAD_DEPTH_EXCEEDED');

  // Standalone sanitizeObject strips prototype keys even if sanitizeObjectKeysMiddleware wasn't called first
  const objOut = sanitizeObject(JSON.parse('{"__proto__":{"polluted":1},"safe":"hello"}'));
  assert.equal(Object.prototype.hasOwnProperty.call(objOut, '__proto__'), false);
  assert.equal(objOut.safe, 'hello');
});

test('protocolSmugglingGuardMiddleware blocks method/URL override headers and normalizes HPP query arrays', async () => {
  for (const spoofHeader of [
    'x-http-method-override',
    'x-method-override',
    'x-original-url',
    'x-rewrite-url'
  ]) {
    const out = await invokeMiddleware(protocolSmugglingGuardMiddleware, {
      headers: { [spoofHeader]: '/api/admin/rotate-keys' },
      query: {}
    });
    assert.equal(out.nextCalled, false);
    assert.equal(out.res.statusCode, 403);
    assert.equal(out.res.body.code, 'HEADER_OVERRIDE_BLOCKED');
  }

  const req = {
    headers: {},
    query: {
      status: ['draft', 'published'],
      q: 'physics'
    }
  };
  const okOut = await invokeMiddleware(protocolSmugglingGuardMiddleware, req);
  assert.equal(okOut.nextCalled, true);
  assert.equal(req.query.status, 'published');
  assert.equal(req.query.q, 'physics');
});

test('normalizeCanonicalUrlPath closes traversal/double-slash bypasses on canary and probing shields', () => {
  assert.equal(normalizeCanonicalUrlPath('///WP-Admin//'), '/wp-admin/');
  assert.equal(normalizeCanonicalUrlPath('/%2e%2e/.env'), '/.env');
  assert.equal(normalizeCanonicalUrlPath('/api/../.git/config?foo=1'), '/.git/config');
  assert.equal(normalizeCanonicalUrlPath('/%2e%2e/.env%zz'), '/.env%zz');

  assert.equal(matchCanaryTrapPath('/api/..//.git/config?probe=1'), '/.git');
  assert.equal(matchCanaryTrapPath('///WP-Admin//'), '/wp-admin');
  assert.equal(matchCanaryTrapPath('/%2e%2e/.env.production'), '/.env');
  assert.equal(matchCanaryTrapPath('/api/student/exams'), null);

  assert.equal(isProbingAttemptPath('/%2e%2e/.env.production'), true);
  assert.equal(isProbingAttemptPath('/api/..///actuator/health'), true);
  assert.equal(isProbingAttemptPath('/api/health'), false);

  const canarySrc = readRel('middleware/canaryShield.js');
  const probingSrc = readRel('middleware/probingProtection.js');
  const stealthSrc = readRel('middleware/stealthRouter.js');
  assert.ok(canarySrc.includes('matchCanaryTrapPath('));
  assert.ok(probingSrc.includes('isProbingAttemptPath('));
  assert.ok(stealthSrc.includes('normalizeCanonicalUrlPath('));
  assert.ok(stealthSrc.includes('matchSecurityPathPrefix('));
});

test('aiThreatPredictor reconciles 2-pass multi-model verdicts cleanly and avoids false-positive self-DoS', async () => {
  const pass1Borderline = {
    isAttack: true,
    confidence: 0.68,
    attackType: 'SQL_INJECTION',
    suggestedRegex: '',
    reasoning: 'Suspicious predicate pattern'
  };
  const item = { path: '/api/admin/students', reasons: ['PAYLOAD_OBFUSCATION_HEURISTIC(25)'] };
  assert.equal(shouldTriggerSecondPass(pass1Borderline, item), true);

  // Frontier Pass 2 confirms -> consensus promotion
  const confirmed = reconcileMultiPassVerdicts(
    pass1Borderline,
    {
      isAttack: true,
      confidence: 0.96,
      attackType: 'SQL_INJECTION',
      suggestedRegex: 'union\\s+select',
      reasoning: 'Confirmed tautology exploit'
    },
    item
  );
  assert.equal(confirmed.confirmedAttack, true);
  assert.equal(confirmed.verificationMode, 'multi_pass_consensus');

  // Frontier Pass 2 vetoes tentative false positive -> safe pass without alert/WAF lock
  const vetoed = reconcileMultiPassVerdicts(
    pass1Borderline,
    {
      isAttack: false,
      confidence: 0.91,
      attackType: 'BENIGN',
      suggestedRegex: '',
      reasoning: 'Valid physics formula'
    },
    item
  );
  assert.equal(vetoed.confirmedAttack, false);
  assert.equal(vetoed.disagreed, true);
  assert.equal(vetoed.verificationMode, 'multi_pass_veto');

  // Normal exam continuity heartbeat remains low-risk
  const continuityCorr = scoreCrossSignalCorrelation({
    cleanPath: '/api/exam-heartbeat',
    rawBodyString: '{"examSessionId":"sess-1","answers":{"q1":"A"}}',
    routeCount: 1,
    failedCount: 0,
    skipCorrelation: true
  });
  assert.equal(continuityCorr.totalDelta, 0);

  // Auth failures + sensitive admin target + obfuscation escalates cross-signal correlation
  const attackerCorr = scoreCrossSignalCorrelation({
    cleanPath: '/api/admin/students',
    rawBodyString: '${global.process.mainModule.require("child_process")} %3Cscript%3E %27 %22 %3B %2f %5c %28 %29 %3c %3e',
    routeCount: 14,
    failedCount: 4,
    skipCorrelation: false
  });
  assert.ok(attackerCorr.reasons.includes('COMPOUND_CAMPAIGN_CORRELATION'));
  assert.ok(attackerCorr.reasons.includes('HIGH_SENSITIVITY_TARGET_CORRELATION'));
  assert.ok(attackerCorr.totalDelta >= 35);

  const predictorSrc = readRel('services/aiThreatPredictor.js');
  const srvSrc = readRel('server.js');
  assert.ok(predictorSrc.includes('scoreCrossSignalCorrelation('));
  assert.ok(predictorSrc.includes('reconcileMultiPassVerdicts('));
  assert.ok(srvSrc.includes('runGroqAppSecPass('));
  assert.ok(srvSrc.includes('verifySecondPassFn:'));
});

test('Wiz-style Prepare Exposure Gate: all admin & superadmin routes enforce authentication and hardened container/CI configs', () => {
  const serverSrc = readRel('server.js');
  const publicAdminAuthExceptions = new Set(['/api/admin/login', '/api/admin/logout']);

  const routeRegex = /app\.(?:get|post|put|patch|delete)\(\s*(\[[^\]]+\]|['"`][^'"`]+['"`])\s*,([\s\S]{0,400}?)(?=(?:async\s*)?\([^)]*\)\s*=>|handle[A-Z]\w*\s*\))/g;
  let match;
  let checkedAdminRoutes = 0;
  while ((match = routeRegex.exec(serverSrc)) !== null) {
    const rawPathSpec = match[1];
    const middlewareChain = match[2];
    const isAdminOrSuperAdmin =
      rawPathSpec.includes('/api/admin') || rawPathSpec.includes('/api/superadmin');
    if (!isAdminOrSuperAdmin) continue;

    const isAllowlistedPublic = Array.from(publicAdminAuthExceptions).some((p) =>
      rawPathSpec.includes(p)
    );
    if (isAllowlistedPublic) continue;

    checkedAdminRoutes += 1;
    assert.ok(
      middlewareChain.includes('verifyAdminJWT'),
      `Exposed admin route missing verifyAdminJWT: ${rawPathSpec} -> ${middlewareChain.trim()}`
    );
  }
  assert.ok(checkedAdminRoutes >= 40, `Expected >=40 admin routes checked, saw ${checkedAdminRoutes}`);

  // Modular routers mounted securely in server.js
  assert.ok(serverSrc.includes("app.use('/api/ai', verifyUserJWT, aiRoutes)"));
  assert.ok(serverSrc.includes("app.use('/api/proctoring', verifyUserJWT, proctoringRoutes)"));
  assert.ok(serverSrc.includes('app.use(protocolSmugglingGuardMiddleware);'));
  assert.ok(serverSrc.includes('app.use(sanitizeObjectKeysMiddleware);'));

  // SuperAdmin router enforces verifyAdminJWT + requireSuperAdmin on every route
  const superAdminSrc = readRel('backend/app/routes/superAdminRoutes.js');
  const superRouteMatches = [...superAdminSrc.matchAll(/router\.\w+\(([^\n]+)/g)];
  assert.ok(superRouteMatches.length >= 8);
  for (const m of superRouteMatches) {
    assert.ok(
      m[1].includes('verifyAdminJWT') && m[1].includes('requireSuperAdmin'),
      `SuperAdmin route missing dual guard: ${m[0]}`
    );
  }

  // Container & CI security gates
  const dockerfile = readRel('Dockerfile');
  assert.ok(dockerfile.includes('COPY --from=builder --chown=node:node /app/src/lib ./src/lib'));
  assert.ok(dockerfile.includes('USER node'));
  assert.equal(dockerfile.includes('|| npm install'), false);

  const ciYml = readRel('.github/workflows/ci.yml');
  assert.ok(ciYml.includes('npm audit'));

  const codeqlYml = readRel('.github/workflows/codeql.yml');
  assert.ok(codeqlYml.includes('github/codeql-action'));
  assert.ok(codeqlYml.includes('security-extended'));
});
