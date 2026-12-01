// The API on Cloudflare Workers. Each question is answered by answer() (src/api.ts); this file is the door around it:
//
//   1. HTTPS only: a plain http:// request is refused (an API key must never travel unencrypted).
//   2. CORS: any web page may call the API from a browser. GET / is the docs page; GET /api/v1/openapi.json the spec.
//   (Every answer, errors included, carries the data's credit: withCredit() in src/api.ts.)
//   3. API keys (header `x-api-key`), made by the owner with `npm run key:new` and switched off with `npm run key:off`.
//      Only a SHA-256 hash of each key is stored (KV namespace KEYS), never the key itself.
//   4. A rate limit: ANON_PER_MINUTE per IP address (IPv6: per /64) without a key, KEY_PER_MINUTE per key with one, counted by a
//      Durable Object per Cloudflare data centre (Counter in src/keys.ts).
//      KEYS_REQUIRED = "true" (wrangler.jsonc, vars) turns away every request without a key.
//
// The PIN code directory is bundled into the Worker and indexed once, when Cloudflare starts it (the start is not
// counted against a request's CPU time), so each question takes well under a millisecond.
import spec from '../docs/openapi.json';
import pins from '../data/pincodes.json';
import { answer, CREDIT_HEADERS, KEY_FORM, MAX_BODY, TOO_BIG, withCredit, type Reply } from './api';
import { DOCS_HTML } from './docs';
import { allow, ANON_PER_MINUTE, callerOf, KEY_PER_MINUTE, sha256, type Env, type KeyRecord } from './keys';

// the rate limit's Durable Object class: Cloudflare finds it among the main module's exports
export { Counter } from './keys';
import { PinDirectory, type PinData } from './lookup';

/** how long a key's record is kept in memory: a key switched off stops working within about this (plus KV's own delay) */
const KEY_CACHE_MS = 60_000;

const dir = new PinDirectory(pins as PinData);

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-api-key',
  'access-control-max-age': '86400',
  // so a web page can read the credit header too
  'access-control-expose-headers': 'x-data-credit, x-data-licence, x-ratelimit-limit, retry-after',
};

const json = (reply: Reply, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(withCredit(reply.body)), {
    status: reply.status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...CORS, ...CREDIT_HEADERS, ...extra },
  });

const error = (status: number, message: string, extra: Record<string, string> = {}) => json({ status, body: { error: message } }, extra);

// key records seen lately, by hash (null: no such key), so most requests need no KV read
const keyCache = new Map<string, { record: KeyRecord | null; until: number }>();

async function findKey(env: Env, hash: string): Promise<KeyRecord | null> {
  const seen = keyCache.get(hash);
  if (seen && seen.until > Date.now()) return seen.record;
  const record = ((await env.KEYS.get(`key:${hash}`, 'json')) as KeyRecord | null) ?? null;
  if (keyCache.size > 10_000) keyCache.clear();
  keyCache.set(hash, { record, until: Date.now() + KEY_CACHE_MS });
  return record;
}

/** The body as text, or undefined when it is over MAX_BODY (read no further than that). */
async function readBody(request: Request): Promise<string | undefined> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return undefined;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

const tooMany = (perMinute: number, withKey: boolean) =>
  error(429, `Too many requests: at most ${perMinute} a minute ${withKey ? `with this API key (need more? ask: ${KEY_FORM})` : `without an API key. For ${KEY_PER_MINUTE} a minute, get a free key: ${KEY_FORM} (send it in the x-api-key header)`}. Wait a minute and try again.`, {
    'retry-after': '60',
  });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      if (url.protocol !== 'https:' && !local) return error(403, `Use https:// - plain http is not accepted. Try https://${url.host}${url.pathname}`);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, ...CREDIT_HEADERS } });
      // the docs: the home page and the OpenAPI spec (not rate-limited; they are the same for everyone)
      const page = url.pathname.replace(/\/+$/, '') || '/';
      if (request.method === 'GET' && (page === '/' || page === '/api/v1' || page === '/docs')) {
        return new Response(DOCS_HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', ...CREDIT_HEADERS } });
      }
      if (request.method === 'GET' && page === '/api/v1/openapi.json') {
        return new Response(JSON.stringify(spec), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300', ...CORS, ...CREDIT_HEADERS } });
      }

      const reply = async (limits: Record<string, string>) => {
        const body = request.method === 'POST' ? await readBody(request) : '';
        if (body === undefined) return json(TOO_BIG, limits);
        return json(answer(dir, request.method, request.url, body), limits);
      };
      const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
      const colo = (request as { cf?: { colo?: string } }).cf?.colo; // the Cloudflare data centre it reached
      const key = request.headers.get('x-api-key')?.trim();
      if (key) {
        const hash = await sha256(key);
        // a key not seen lately costs a KV read: count it against the IP first, so made-up keys cannot use up the reads
        if (!keyCache.get(hash) || keyCache.get(hash)!.until <= Date.now()) {
          if (!(await allow(env.COUNTER, callerOf(ip), ANON_PER_MINUTE, colo))) return tooMany(ANON_PER_MINUTE, false);
        }
        let record: KeyRecord | null;
        try {
          record = await findKey(env, hash);
        } catch (e) {
          // KV unreachable or its free daily reads used up: serve the request as one without a key
          console.error('key check failed', e);
          if (env.KEYS_REQUIRED === 'true') return error(503, 'API keys cannot be checked just now. Please try again in a few minutes.');
          return reply({ 'x-ratelimit-limit': `${ANON_PER_MINUTE} per minute` });
        }
        if (!record) return error(401, `This API key is not valid. Check it, or leave the x-api-key header out to use the API without a key (at a lower rate). Get a free key: ${KEY_FORM}`);
        if (!record.active) return error(403, `This API key has been switched off. Ask for a new one: ${KEY_FORM}`);
        if (!(await allow(env.COUNTER, `key:${record.id}`, KEY_PER_MINUTE, colo))) return tooMany(KEY_PER_MINUTE, true);
        return reply({ 'x-ratelimit-limit': `${KEY_PER_MINUTE} per minute` });
      }
      if (env.KEYS_REQUIRED === 'true') return error(401, `An API key is needed: send it in the x-api-key header. Get a free key: ${KEY_FORM}`);
      if (!(await allow(env.COUNTER, callerOf(ip), ANON_PER_MINUTE, colo))) return tooMany(ANON_PER_MINUTE, false);
      return reply({ 'x-ratelimit-limit': `${ANON_PER_MINUTE} per minute` });
    } catch (e) {
      console.error(e);
      return error(500, 'Something went wrong on our side. Please try again.');
    }
  },
};
