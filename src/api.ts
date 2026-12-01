// The PIN code API: India Post's PIN code directory as a read-only JSON API.
//
// Each question can be asked with its values in a JSON body (POST) or in the address (GET) - the same answers:
//
//   POST /api/v1/pincodes          {"pincode": "411001"}                 -> its district, state and post offices
//   POST /api/v1/cities/pincodes   {"city": "Mumbai"}                    -> the city's PIN codes (delivery ones first)
//   POST /api/v1/check             {"pincode": "411001", "city": "Pune"} -> whether the PIN code is in that city
//                                  (or "state": "Maharashtra" instead of the city, or both)
//
//   GET  /api/v1/pincodes/{pincode}, /api/v1/cities/{city}/pincodes, /api/v1/check?pincode=411001&city=Pune (the same)
//   GET  /api/v1/health                                                  -> the directory's source, date and size
//
// POST only reads (nothing is ever changed): it is how the values go in a body.
//
// `answer()` is the whole API as a plain function (no server, nothing from Node), so any host can call it: the
// Cloudflare Worker (src/worker.ts) and the small Node server for trying it locally (src/server.ts).
import type { PinDirectory } from './lookup';

/** Where people ask the owner for a free API key (a Google Form) */
export const KEY_FORM = 'https://forms.gle/HoiDg3L7fFRSc1Mv5';

/** The data's licence requires attribution: this goes in every answer (a `credit` field, and an x-data-credit header). */
export const CREDIT = 'India Post, via data.gov.in, Government Open Data License - India';
export const CREDIT_HEADERS = { 'x-data-credit': CREDIT, 'x-data-licence': 'https://www.data.gov.in/Godl' };

/** The body as sent: the answer with the credit added at the end. */
export const withCredit = (body: unknown) => (body && typeof body === 'object' && !Array.isArray(body) ? { ...body, credit: CREDIT } : { data: body, credit: CREDIT });

/** every address starts with this (a later, changed version of the API would be /api/v2) */
export const BASE = '/api/v1';
/** the largest body taken, in bytes (a question is a few values; anything bigger is refused with 413) */
export const MAX_BODY = 10_000;

export type Reply = { status: number; body: unknown };

export const TOO_BIG: Reply = { status: 413, body: { error: 'The body is too big (over 10 KB) - send only the PIN code, city and state.' } };

const pinReply = (dir: PinDirectory, pin: string): Reply => {
  if (!/^[1-9]\d{5}$/.test(pin)) return { status: 400, body: { error: 'A PIN code has 6 digits and does not start with 0.' } };
  const info = dir.lookup(pin);
  return info ? { status: 200, body: info } : { status: 404, body: { error: `${pin} is not in India Post's list of PIN codes.` } };
};

const cityReply = (dir: PinDirectory, city: string): Reply => {
  const found = dir.cityPins(city);
  if (found) return { status: 200, body: { ...found, count: found.pincodes.length } };
  return { status: 404, body: { error: dir.isState(city) ? `${city} is a state - give a city in it.` : `No city "${city}" in India Post's list.`, didYouMean: dir.isState(city) ? [] : dir.suggest(city) } };
};

const checkReply = (dir: PinDirectory, pin: string, city: string, state: string, example: string): Reply =>
  !pin || (!city && !state)
    ? { status: 400, body: { error: `Give the PIN code and a city, a state, or both - e.g. ${example}` } }
    : { status: 200, body: dir.check(pin, city, state) };

/** Answer one request. The same for every host: no server, no network, nothing kept between calls. */
export function answer(dir: PinDirectory, method: string, rawUrl: string, rawBody = ''): Reply {
  const url = new URL(rawUrl, 'http://localhost');
  const full = url.pathname.replace(/\/+$/, '');
  if (!full.startsWith(`${BASE}/`)) return { status: 404, body: { error: `Not found. Every address starts with ${BASE} - e.g. POST ${BASE}/check with {"pincode": "411001", "city": "Pune"}` } };
  const path = full.slice(BASE.length);
  if (method === 'POST') {
    if (new TextEncoder().encode(rawBody).length > MAX_BODY) return TOO_BIG;
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawBody || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      body = parsed as Record<string, unknown>;
    } catch {
      return { status: 400, body: { error: 'The body must be JSON - e.g. {"pincode": "411001", "city": "Pune"} (in Postman: Body - raw - JSON).' } };
    }
    // (a PIN code may come as a number: 411001)
    const value = (k: string) => (typeof body[k] === 'string' || typeof body[k] === 'number' ? String(body[k]).trim() : '');
    if (path === '/pincodes') return value('pincode') ? pinReply(dir, value('pincode')) : { status: 400, body: { error: 'Give the PIN code in the body - e.g. {"pincode": "411001"}' } };
    if (path === '/cities/pincodes') return value('city') ? cityReply(dir, value('city')) : { status: 400, body: { error: 'Give the city in the body - e.g. {"city": "Mumbai"}' } };
    if (path === '/check') return checkReply(dir, value('pincode'), value('city'), value('state'), '{"pincode": "411001", "city": "Pune"} or {"pincode": "411001", "state": "Maharashtra"}');
    return { status: 404, body: { error: 'Not found. POST to /api/v1/pincodes, /api/v1/cities/pincodes or /api/v1/check with a JSON body.' } };
  }
  if (method !== 'GET') return { status: 405, body: { error: 'Only GET and POST - this API is read-only.' } };
  if (path === '/health') return { status: 200, body: { ok: true, ...dir.about } };
  let m = /^\/pincodes\/([^/]+)$/.exec(path);
  if (m) return pinReply(dir, decodeURIComponent(m[1]));
  m = /^\/cities\/([^/]+)\/pincodes$/.exec(path);
  if (m) return cityReply(dir, decodeURIComponent(m[1]));
  if (path === '/check') return checkReply(dir, url.searchParams.get('pincode')?.trim() ?? '', url.searchParams.get('city')?.trim() ?? '', url.searchParams.get('state')?.trim() ?? '', '/api/v1/check?pincode=411001&city=Pune or ?pincode=411001&state=Maharashtra');
  return { status: 404, body: { error: 'Not found. Try POST /api/v1/check with {"pincode": "411001", "city": "Pune"}, or GET /api/v1/check?pincode=411001&city=Pune' } };
}
