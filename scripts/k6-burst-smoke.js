import http from 'k6/http';
import { check, sleep } from 'k6';

const baseUrl = String(__ENV.BASE_URL || '').replace(/\/+$/, '');
const readOnlyPath = String(__ENV.READ_ONLY_PATH || '/healthz');
const maxVus = Math.max(1, Math.min(1000, Number.parseInt(__ENV.K6_MAX_VUS || '50', 10) || 50));
const token = String(__ENV.BEARER_TOKEN || '');

if (!baseUrl) throw new Error('Set BASE_URL to the deployment you are authorized to test.');
if (!readOnlyPath.startsWith('/') || readOnlyPath.startsWith('//') || readOnlyPath.includes('://')) {
  throw new Error('READ_ONLY_PATH must be a same-origin path beginning with one slash.');
}

export const options = {
  scenarios: {
    read_only_burst: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '30s', target: maxVus },
        { duration: '60s', target: maxVus },
        { duration: '30s', target: 0 }
      ],
      gracefulRampDown: '10s'
    }
  },
  thresholds: {
    http_req_failed: ['rate<0.02'],
    http_req_duration: ['p(95)<3000']
  }
};

export default function () {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const response = http.get(`${baseUrl}${readOnlyPath}`, { headers, redirects: 0, tags: { test: 'read_only_burst' } });
  check(response, {
    'read-only endpoint returns 2xx': (res) => res.status >= 200 && res.status < 300
  });
  sleep(1);
}
