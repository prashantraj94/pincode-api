// The API on Cloudflare Workers. Each request is answered by answer() (src/api.ts); this file only reads the request
// and writes the reply. The PIN code directory is bundled into the Worker and indexed once, when Cloudflare starts it
// (the start is not counted against a request's CPU time), so each question takes well under a millisecond.
import pins from '../data/pincodes.json';
import { answer, MAX_BODY, TOO_BIG, type Reply } from './api';
import { PinDirectory, type PinData } from './lookup';

const dir = new PinDirectory(pins as PinData);

const json = (reply: Reply) =>
  new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });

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

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      const body = request.method === 'POST' ? await readBody(request) : '';
      if (body === undefined) return json(TOO_BIG);
      return json(answer(dir, request.method, request.url, body));
    } catch (e) {
      console.error(e);
      return json({ status: 500, body: { error: 'Something went wrong on our side. Please try again.' } });
    }
  },
};
