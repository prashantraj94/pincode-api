// The Cloudflare Worker, called the way Cloudflare calls it (a Request in, a Response out), with the real directory and
// stand-ins for Cloudflare's KV (the API keys) and rate limiters.
import { describe, expect, it } from 'vitest';
import { ANON_PER_MINUTE, callerOf, Counter, KEY_PER_MINUTE, sha256, type Env, type KeyRecord } from '../src/keys';
import { CREDIT, KEY_FORM } from '../src/api';
import worker from '../src/worker';

// Cloudflare's rate limiter stand-in: the real Counter class, one instance per Env, asked through a fake namespace
const counterNamespace = (down = false) => {
  const counter = new Counter();
  return { idFromName: (n: string) => n, get: () => ({ fetch: async (u: string) => (down ? Promise.reject(new Error('DO limit reached')) : counter.fetch(new Request(u))) }) };
};

/** an Env with these keys stored, as scripts/keys.ts stores them */
const makeEnv = async (keys: Record<string, KeyRecord> = {}, opts: { required?: boolean; kvDown?: boolean; counterDown?: boolean } = {}) => {
  const stored = new Map<string, KeyRecord>();
  for (const [key, rec] of Object.entries(keys)) stored.set(`key:${await sha256(key)}`, rec);
  const reads: string[] = [];
  const env: Env = {
    KEYS: {
      get: async (k) => {
        if (opts.kvDown) throw new Error('KV read limit reached');
        reads.push(k);
        return stored.get(k) ?? null;
      },
    },
    COUNTER: counterNamespace(opts.counterDown),
    KEYS_REQUIRED: opts.required ? 'true' : 'false',
  };
  return { env, reads };
};

const rec = (id: string, active = true): KeyRecord => ({ id, name: `test ${id}`, created: '2026-11-30', active });

const call = async (env: Env, method: string, path: string, init: { body?: string; headers?: Record<string, string>; base?: string; ip?: string } = {}) => {
  const res = await worker.fetch(
    new Request(`${init.base ?? 'https://pincode-api.pinlookup.workers.dev'}${path}`, { method, body: init.body, headers: { 'cf-connecting-ip': init.ip ?? '203.0.113.1', ...init.headers } }),
    env,
  );
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as Record<string, unknown> };
};

describe('the Worker: answers', () => {
  it('POST /api/v1/check with the PIN code and city in the body', async () => {
    const { env } = await makeEnv();
    const r = await call(env, 'POST', '/api/v1/check', { body: '{"pincode": "411001", "city": "Pune"}', headers: { 'content-type': 'application/json' } });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(r.body).toEqual({ pincode: '411001', city: 'Pune', correct: true, district: 'PUNE', state: 'MAHARASHTRA', why: '411001 is in PUNE, MAHARASHTRA - Pune.', credit: CREDIT });
  });

  it('GET answers too; mistakes and unknown addresses are JSON errors', async () => {
    const { env } = await makeEnv();
    expect(await call(env, 'GET', '/api/v1/pincodes/560001')).toMatchObject({ status: 200, body: { district: 'BENGALURU URBAN' } });
    expect(await call(env, 'GET', '/api/v1/cities/Lonavala/pincodes')).toMatchObject({ status: 200, body: { matchedBy: 'office' } });
    expect(await call(env, 'GET', '/api/v1/health')).toMatchObject({ status: 200, body: { ok: true } });
    expect(await call(env, 'GET', '/api/v1/pincodes/12')).toMatchObject({ status: 400, body: { error: expect.any(String) } });
    expect(await call(env, 'GET', '/nothing')).toMatchObject({ status: 404, body: { error: expect.any(String) } });
    expect(await call(env, 'PUT', '/api/v1/check', { body: '{}' })).toMatchObject({ status: 405 });
    expect(await call(env, 'POST', '/api/v1/check', { body: 'not json' })).toMatchObject({ status: 400 });
  });

  it('a body over 10 KB is refused (413), with or without a content-length', async () => {
    const { env } = await makeEnv();
    const big = JSON.stringify({ pincode: '411001', city: 'x'.repeat(20_000) });
    expect(await call(env, 'POST', '/api/v1/check', { body: big })).toMatchObject({ status: 413 });
    const streamed = new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(big)), c.close()) });
    const res = await worker.fetch(new Request('https://x.workers.dev/api/v1/check', { method: 'POST', body: streamed, duplex: 'half' } as RequestInit), env);
    expect(res.status).toBe(413);
  });
});

describe('the Worker: the data is credited in every answer (the licence requires it)', () => {
  it('answers, errors and the preflight all carry the credit', async () => {
    const { env } = await makeEnv();
    for (const [method, path, init] of [
      ['GET', '/api/v1/pincodes/411001', {}],
      ['GET', '/api/v1/pincodes/999999', {}],
      ['POST', '/api/v1/check', { body: 'not json' }],
      ['GET', '/api/v1/health', { headers: { 'x-api-key': 'pk_nonesuch' } }],
      ['GET', '/api/v1/health', { base: 'http://pincode-api.pinlookup.workers.dev' }],
    ] as const) {
      const r = await call(env, method, path, init);
      expect(r.body.credit, `${method} ${path} ${r.status}`).toBe(CREDIT);
      expect(r.headers.get('x-data-credit')).toBe(CREDIT);
    }
    const pre = await call(env, 'OPTIONS', '/api/v1/check');
    expect(pre.headers.get('x-data-credit')).toBe(CREDIT);
  });
});

describe('the Worker: docs', () => {
  it('the home page is the docs; the spec is at /api/v1/openapi.json; neither is rate-limited', async () => {
    const { env } = await makeEnv();
    for (const path of ['/', '/api/v1', '/api/v1/', '/docs']) {
      const res = await worker.fetch(new Request(`https://pincode-api.pinlookup.workers.dev${path}`), env);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(await res.text()).toContain('/api/v1/openapi.json');
    }
    const spec = await call(env, 'GET', '/api/v1/openapi.json');
    expect(spec).toMatchObject({ status: 200, body: { openapi: '3.1.0', info: { title: 'PIN code API (India)' } } });
    expect(spec.headers.get('access-control-allow-origin')).toBe('*');
    for (let i = 0; i < ANON_PER_MINUTE + 5; i++) expect((await call(env, 'GET', '/api/v1/openapi.json')).status).toBe(200);
  });
});

describe('the Worker: HTTPS and CORS', () => {
  it('plain http is refused, with the https address to use (but http://localhost works, for npm run dev)', async () => {
    const { env } = await makeEnv();
    const r = await call(env, 'GET', '/api/v1/health', { base: 'http://pincode-api.pinlookup.workers.dev' });
    expect(r).toMatchObject({ status: 403, body: { error: expect.stringContaining('https://pincode-api.pinlookup.workers.dev/api/v1/health') } });
    expect((await call(env, 'GET', '/api/v1/health', { base: 'http://localhost:8787' })).status).toBe(200);
  });

  it('CORS: every answer may be read by a web page; a preflight (OPTIONS) gets 204', async () => {
    const { env } = await makeEnv();
    const pre = await call(env, 'OPTIONS', '/api/v1/check', { headers: { origin: 'https://example.com', 'access-control-request-method': 'POST' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('*');
    expect(pre.headers.get('access-control-allow-headers')).toContain('x-api-key');
    expect((await call(env, 'GET', '/api/v1/pincodes/999999')).headers.get('access-control-allow-origin')).toBe('*'); // errors too
  });
});

describe('the Worker: API keys and the rate limit', () => {
  const many = async (env: Env, n: number, init: Parameters<typeof call>[3] = {}) => {
    const codes: number[] = [];
    for (let i = 0; i < n; i++) codes.push((await call(env, 'GET', '/api/v1/health', init)).status);
    return codes;
  };

  it('no key: allowed, limited per IP address; then 429 with Retry-After', async () => {
    const { env } = await makeEnv();
    expect((await call(env, 'GET', '/api/v1/health')).headers.get('x-ratelimit-limit')).toBe(`${ANON_PER_MINUTE} per minute`);
    expect(await many(env, ANON_PER_MINUTE - 1)).toEqual(Array(ANON_PER_MINUTE - 1).fill(200));
    const over = await call(env, 'GET', '/api/v1/health');
    expect(over).toMatchObject({ status: 429, body: { error: expect.stringContaining('x-api-key') } });
    expect(over.headers.get('retry-after')).toBe('60');
    expect(over.body.error).toContain(KEY_FORM); // says where to get a key
    expect((await call(env, 'GET', '/api/v1/health', { ip: '198.51.100.7' })).status).toBe(200); // another IP: its own count
  });

  it('a valid key: its own, higher limit; a wrong key 401; a switched-off key 403', async () => {
    const { env } = await makeEnv({ pk_good1: rec('k_good1'), pk_off1: rec('k_off1', false) });
    const ok = await call(env, 'GET', '/api/v1/pincodes/411001', { headers: { 'x-api-key': 'pk_good1' } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('x-ratelimit-limit')).toBe(`${KEY_PER_MINUTE} per minute`);
    const codes = await many(env, KEY_PER_MINUTE, { headers: { 'x-api-key': 'pk_good1' } });
    expect(codes.filter((c) => c === 200)).toHaveLength(KEY_PER_MINUTE - 1);
    expect(codes.at(-1)).toBe(429);
    expect(await call(env, 'GET', '/api/v1/health', { headers: { 'x-api-key': 'pk_wrong' }, ip: '198.51.100.2' })).toMatchObject({ status: 401, body: { error: expect.stringContaining('not valid') } });
    expect(await call(env, 'GET', '/api/v1/health', { headers: { 'x-api-key': 'pk_off1' }, ip: '198.51.100.3' })).toMatchObject({ status: 403, body: { error: expect.stringContaining('switched off') } });
  });

  it('a key is read from KV once, then remembered; made-up keys count against the IP, so they cannot use up KV reads', async () => {
    const { env, reads } = await makeEnv({ pk_cached: rec('k_cached') });
    expect(await many(env, 3, { headers: { 'x-api-key': 'pk_cached' } })).toEqual([200, 200, 200]);
    expect(reads).toHaveLength(1);
    const ip = '198.51.100.9';
    for (let i = 0; i < ANON_PER_MINUTE; i++) expect((await call(env, 'GET', '/api/v1/health', { headers: { 'x-api-key': `pk_madeup${i}` }, ip })).status).toBe(401);
    expect((await call(env, 'GET', '/api/v1/health', { headers: { 'x-api-key': 'pk_madeup_last' }, ip })).status).toBe(429);
    expect(reads).toHaveLength(1 + ANON_PER_MINUTE); // the last made-up key was stopped before KV
  });

  it('the counter unreachable (e.g. free daily Durable Object requests used up): requests are served, not failed', async () => {
    const { env } = await makeEnv({}, { counterDown: true });
    expect(await many(env, ANON_PER_MINUTE + 5)).toEqual(Array(ANON_PER_MINUTE + 5).fill(200));
  });

  it('without a key, IPv6 is counted per /64 network: changing address inside it does not get a new count', async () => {
    expect(callerOf('203.0.113.5')).toBe('ip:203.0.113.5');
    expect(callerOf('2405:201:4011:1285:c9b3:d05a:395:d528')).toBe('ip6:2405:201:4011:1285::/64');
    expect(callerOf('2405:0201:4011:1285::1')).toBe('ip6:2405:201:4011:1285::/64');
    expect(callerOf('2001:db8::1')).toBe('ip6:2001:db8:0:0::/64');
    const { env } = await makeEnv();
    const codes: number[] = [];
    for (let i = 0; i <= ANON_PER_MINUTE; i++) codes.push((await call(env, 'GET', '/api/v1/health', { ip: `2001:db8:aa:bb::${i.toString(16)}` })).status);
    expect(codes.at(-1)).toBe(429);
  });

  it('the counter: per key, starts again after a minute', () => {
    const c = new Counter();
    const t = 1_000_000;
    for (let i = 0; i < 3; i++) expect(c.hit('a', 3, t + i)).toBe(true);
    expect(c.hit('a', 3, t + 59_000)).toBe(false);
    expect(c.hit('b', 3, t + 59_000)).toBe(true);
    expect(c.hit('a', 3, t + 60_000)).toBe(true);
  });

  it('KEYS_REQUIRED: no key 401, a valid key works', async () => {
    const { env } = await makeEnv({ pk_req1: rec('k_req1') }, { required: true });
    expect(await call(env, 'GET', '/api/v1/health')).toMatchObject({ status: 401, body: { error: expect.stringContaining('x-api-key') } });
    expect((await call(env, 'GET', '/api/v1/health', { headers: { 'x-api-key': 'pk_req1' } })).status).toBe(200);
  });

  it('KV down (or its free daily reads used up): a keyed request is served at the no-key rate, not failed', async () => {
    const { env } = await makeEnv({}, { kvDown: true });
    const r = await call(env, 'POST', '/api/v1/check', { body: '{"pincode": "411001", "city": "Pune"}', headers: { 'x-api-key': 'pk_kvdown' } });
    expect(r).toMatchObject({ status: 200, body: { correct: true } });
    expect(r.headers.get('x-ratelimit-limit')).toBe(`${ANON_PER_MINUTE} per minute`);
  });
});
