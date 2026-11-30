// The PIN code API: India Post's PIN code directory as a read-only JSON API.
//
// Each question can be asked with its values in a JSON body (POST) or in the address (GET) - the same answers:
//
//   POST /api/pincodes          {"pincode": "411001"}                 -> its district, state and post offices
//   POST /api/cities/pincodes   {"city": "Mumbai"}                    -> the city's PIN codes (delivery ones first)
//   POST /api/check             {"pincode": "411001", "city": "Pune"} -> whether the PIN code is in that city
//
//   GET  /api/pincodes/{pincode}, /api/cities/{city}/pincodes, /api/check?pincode=411001&city=Pune (the same)
//   GET  /api/health                                                  -> the directory's source, date and size
//
// POST only reads (nothing is ever changed): it is how the values go in a body.
//
// `answer()` is the whole API as a plain function (no server), so any host can call it: the small Node server below
// (for trying it locally), and later the Cloudflare Worker.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PinDirectory } from './lookup';

/** the largest body taken, in bytes (a question is a few values; anything bigger is refused with 413) */
export const MAX_BODY = 10_000;

export type Reply = { status: number; body: unknown };

const TOO_BIG: Reply = { status: 413, body: { error: 'The body is too big - send only the PIN code and the city.' } };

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

/** Answer one request. The same for every host: no server, no network, nothing kept between calls. */
export function answer(dir: PinDirectory, method: string, rawUrl: string, rawBody = ''): Reply {
  const url = new URL(rawUrl, 'http://localhost');
  const path = url.pathname.replace(/\/+$/, '');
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
    if (path === '/api/pincodes') return value('pincode') ? pinReply(dir, value('pincode')) : { status: 400, body: { error: 'Give the PIN code in the body - e.g. {"pincode": "411001"}' } };
    if (path === '/api/cities/pincodes') return value('city') ? cityReply(dir, value('city')) : { status: 400, body: { error: 'Give the city in the body - e.g. {"city": "Mumbai"}' } };
    if (path === '/api/check') return checkReply(dir, value('pincode'), value('city'), '{"pincode": "411001", "city": "Pune"}');
    return { status: 404, body: { error: 'Not found. POST to /api/pincodes, /api/cities/pincodes or /api/check with a JSON body.' } };
  }
  if (method !== 'GET') return { status: 405, body: { error: 'Only GET and POST - this API is read-only.' } };
  if (path === '/api/health') return { status: 200, body: { ok: true, ...dir.about } };
  let m = /^\/api\/pincodes\/([^/]+)$/.exec(path);
  if (m) return pinReply(dir, decodeURIComponent(m[1]));
  m = /^\/api\/cities\/([^/]+)\/pincodes$/.exec(path);
  if (m) return cityReply(dir, decodeURIComponent(m[1]));
  if (path === '/api/check') return checkReply(dir, url.searchParams.get('pincode') ?? '', url.searchParams.get('city') ?? '', '/api/check?pincode=411001&city=Pune');
  return { status: 404, body: { error: 'Not found. Try POST /api/check with {"pincode": "411001", "city": "Pune"}, or GET /api/check?pincode=411001&city=Pune' } };
}

export interface PinApi {
  url: string;
  close(): Promise<void>;
}

/** Serve the API on this computer (127.0.0.1) for trying it locally. Port 0 picks any free port. */
export async function startPinApi(dir: PinDirectory, port = 8787): Promise<PinApi> {
  const server: Server = createServer((req, res) => {
    const send = (reply: Reply) => {
      res.writeHead(reply.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(reply.body));
    };
    // the body, read in full first - but no more than a question needs
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return send(TOO_BIG);
      try {
        send(answer(dir, req.method ?? 'GET', req.url ?? '/', Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        send({ status: 500, body: { error: `Something went wrong: ${(e as Error).message}` } });
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const at = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${at}`, close: () => new Promise((r) => server.close(() => r())) };
}
