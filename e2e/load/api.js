// Purpose: k6 load test before launch (performance.md "Load test"): API keys at their budget plus raw downloads.
// Run: k6 run -e BASE=https://drive.example.com -e KEY=od_live_... -e FOLDER=<uuid> -e FILE=<uuid> e2e/load/api.js
import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  scenarios: {
    api_keys: { executor: 'constant-arrival-rate', rate: 6, timeUnit: '1s', duration: '3m', preAllocatedVUs: 20, exec: 'apiCalls' },
    downloads: { executor: 'constant-vus', vus: 5, duration: '3m', exec: 'download' },
  },
  thresholds: {
    'http_req_duration{kind:list}': ['p(95)<300'],
    'http_req_duration{kind:detail}': ['p(95)<300'],
    'http_req_failed{kind:list}': ['rate<0.01'],
  },
}

const BASE = __ENV.BASE
const AUTH = { headers: { Authorization: `Bearer ${__ENV.KEY}` } }

export function apiCalls() {
  const list = http.get(`${BASE}/api/v1/folders/${__ENV.FOLDER}/files?limit=50`, { ...AUTH, tags: { kind: 'list' } })
  check(list, { 'list 200 or 429': (r) => r.status === 200 || r.status === 429 })
  const detail = http.get(`${BASE}/api/v1/files/${__ENV.FILE}`, { ...AUTH, tags: { kind: 'detail' } })
  check(detail, { 'detail 200 or 429': (r) => r.status === 200 || r.status === 429 })
}

export function download() {
  const link = http.post(`${BASE}/api/v1/files/${__ENV.FILE}/links`, JSON.stringify({ expiresInSeconds: 600 }), { headers: { ...AUTH.headers, 'Content-Type': 'application/json' } })
  if (link.status !== 201) return
  const url = link.json('data.url')
  const res = http.get(url, { headers: { Range: 'bytes=0-1048575' }, tags: { kind: 'download' } })
  check(res, { 'ranged download 206': (r) => r.status === 206 })
  sleep(1)
}
