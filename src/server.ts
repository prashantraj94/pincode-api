// The API on this computer (127.0.0.1), for trying it before it goes online: npm start. Online, Cloudflare runs
// src/worker.ts instead; both answer with answer() from src/api.ts.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { answer, CREDIT_HEADERS, MAX_BODY, TOO_BIG, withCredit, type Reply } from './api';
import type { PinDirectory } from './lookup';

export interface PinApi {
  url: string;
  close(): Promise<void>;
}

/** Serve the API on this computer (127.0.0.1) for trying it locally. Port 0 picks any free port. */
export async function startPinApi(dir: PinDirectory, port = 8787): Promise<PinApi> {
  const server: Server = createServer((req, res) => {
    const send = (reply: Reply) => {
      res.writeHead(reply.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CREDIT_HEADERS });
      res.end(JSON.stringify(withCredit(reply.body)));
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
