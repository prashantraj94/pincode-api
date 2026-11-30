// The PIN code API: India Post's PIN code list served by the old app on this computer only (127.0.0.1 - nothing outside it
// can reach it). Read-only, JSON. the old app checks every PIN code it uses through it; it can be tried from Postman too.
//
// Each question can be asked with its values in a JSON body (POST) or in the address (GET) - the same answers:
//
//   POST /api/pincodes          {"pincode": "411001"}                 -> its district, state and post offices
//   POST /api/cities/pincodes   {"city": "Mumbai"}                    -> the city's PIN codes (delivery ones first)
//   POST /api/check             {"pincode": "411001", "city": "Pune"} -> whether the PIN code is in that city
//
//   GET  /api/pincodes/{pincode}, /api/cities/{city}/pincodes, /api/check?pincode=411001&city=Pune (the same)
//   GET  /api/health                                                  -> the list's source, date and size
//
// POST here only reads (nothing is ever changed): it is how the values go in a body.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PinDirectory } from './lookup';

export const PIN_API_PORT = 47811;
/** the largest body taken (a few values; anything bigger is no question for this API) */
const MAX_BODY = 10_000;

export interface PinApi {
  url: string;
  close(): Promise<void>;
}

type Reply = { status: number; body: unknown };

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

const checkReply = (dir: PinDirectory, pin: string, city: string, example: string): Reply =>
  !pin || !city ? { status: 400, body: { error: `Give both the PIN code and the city - e.g. ${example}` } } : { status: 200, body: dir.check(pin, city) };

/** Answer one request (kept apart from the server, so it can be tested without one). */
export function answer(dir: PinDirectory, method: string, rawUrl: string, rawBody = ''): Reply {
  const url = new URL(rawUrl, 'http://127.0.0.1');
  const path = url.pathname.replace(/\/+$/, '');
  if (method === 'POST') {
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
    if (path === '/api/pincodes') return value('pincode') ? pinReply(dir, value('pincode')) : { status: 400, body: { error: 'Give the PIN code in the body - e.g. {"pincode": "411001"}' } };
    if (path === '/api/cities/pincodes') return value('city') ? cityReply(dir, value('city')) : { status: 400, body: { error: 'Give the city in the body - e.g. {"city": "Mumbai"}' } };
    if (path === '/api/check') return checkReply(dir, value('pincode'), value('city'), '{"pincode": "411001", "city": "Pune"}');
    return { status: 404, body: { error: 'Not found. POST to /api/pincodes, /api/cities/pincodes or /api/check with a JSON body.' } };
  }
  if (method !== 'GET') return { status: 405, body: { error: 'Only GET and POST - this list is read-only.' } };
  if (path === '/api/health') return { status: 200, body: { ok: true, ...dir.about } };
  let m = /^\/api\/pincodes\/([^/]+)$/.exec(path);
  if (m) return pinReply(dir, decodeURIComponent(m[1]));
  m = /^\/api\/cities\/([^/]+)\/pincodes$/.exec(path);
  if (m) return cityReply(dir, decodeURIComponent(m[1]));
  if (path === '/api/check') return checkReply(dir, url.searchParams.get('pincode') ?? '', url.searchParams.get('city') ?? '', '/api/check?pincode=411001&city=Pune');
  return { status: 404, body: { error: 'Not found. Try POST /api/check with {"pincode": "411001", "city": "Pune"}, or GET /api/check?pincode=411001&city=Pune' } };
}

/** Start the API on 127.0.0.1 - on its usual port, or the next free one. The list is read when first asked for. */
export async function startPinApi(directory: () => PinDirectory, port = PIN_API_PORT): Promise<PinApi> {
  const server: Server = createServer((req, res) => {
    const send = (reply: Reply) => {
      res.writeHead(reply.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(reply.body));
    };
    // the body (a POST's values), read in full first - and no more than a question needs
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) tooBig = true;
      else chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return send({ status: 413, body: { error: 'The body is too big - send only the PIN code and the city.' } });
      try {
        send(answer(directory(), req.method ?? 'GET', req.url ?? '/', Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        send({ status: 500, body: { error: `The PIN code list could not be read: ${(e as Error).message}` } });
      }
    });
  });
  for (let p = port; p < port + 20; p++) {
    const ok = await new Promise<boolean>((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(p, '127.0.0.1', () => resolve(true));
    });
    if (ok) {
      const at = (server.address() as AddressInfo).port;
      return { url: `http://127.0.0.1:${at}`, close: () => new Promise((r) => server.close(() => r())) };
    }
  }
  throw new Error(`No free port for the PIN code API (tried ${port}-${port + 19}).`);
}

/** the old app's side: the API asked over HTTP, as any client would. */
export type CityAnswer = { ok: true; pincodes: string[]; delivery: number; places: string[]; matchedBy: string } | { ok: false; why: string; didYouMean: string[] };
export type CheckAnswer = { correct: boolean; why: string; district?: string; state?: string; /** not in India Post's list at all */ unknown?: boolean };

export interface PinClient {
  /** where the API is (for the user, and Postman) */
  url(): Promise<string>;
  cityPins(city: string): Promise<CityAnswer>;
  check(pincode: string, city: string): Promise<CheckAnswer>;
}

/** The API asked over HTTP. The address may still be coming (the API starts with the old app). */
export function pinClient(base: string | Promise<string>, get: (path: string) => Promise<{ status: number; body: Record<string, unknown> }> = async (path) => {
  const r = await fetch(`${await base}${path}`, { signal: AbortSignal.timeout(10_000) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}): PinClient {
  return {
    url: async () => base,
    async cityPins(city) {
      const { status, body } = await get(`/api/cities/${encodeURIComponent(city)}/pincodes`);
      return status === 200
        ? { ok: true, pincodes: body.pincodes as string[], delivery: Number(body.delivery ?? 0), places: body.places as string[], matchedBy: String(body.matchedBy) }
        : { ok: false, why: String(body.error), didYouMean: (body.didYouMean as string[]) ?? [] };
    },
    async check(pincode, city) {
      const { body } = await get(`/api/check?pincode=${encodeURIComponent(pincode)}&city=${encodeURIComponent(city)}`);
      return { correct: body.correct === true, why: String(body.why ?? body.error), district: body.district as string | undefined, state: body.state as string | undefined, ...(body.unknown === true ? { unknown: true } : {}) };
    },
  };
}

/** The same answers without a server (for tests): each request answered as the server would. */
export const directClient = (dir: PinDirectory): PinClient =>
  pinClient('http://127.0.0.1:0', async (path) => {
    const { status, body } = answer(dir, 'GET', path);
    return { status, body: body as Record<string, unknown> };
  });

/** One of the city's PIN codes, picked at random - one post is delivered to (where people live), if it has any. */
export const pickPin = (found: Extract<CityAnswer, { ok: true }>, rnd: () => number = Math.random) => {
  const from = found.delivery > 0 ? found.pincodes.slice(0, found.delivery) : found.pincodes;
  return from[Math.floor(rnd() * from.length)];
};
