// The Cloudflare Worker, called the way Cloudflare calls it (a Request in, a Response out), with the real directory.
import { describe, expect, it } from 'vitest';
import worker from '../src/worker';

const call = async (method: string, path: string, body?: string, headers: Record<string, string> = {}) => {
  const res = await worker.fetch(new Request(`https://pincode-api.example.workers.dev${path}`, { method, body, headers }));
  return { status: res.status, type: res.headers.get('content-type'), body: (await res.json()) as Record<string, unknown> };
};

describe('the Worker', () => {
  it('POST /api/v1/check with the PIN code and city in the body', async () => {
    expect(await call('POST', '/api/v1/check', '{"pincode": "411001", "city": "Pune"}', { 'content-type': 'application/json' })).toEqual({
      status: 200,
      type: 'application/json; charset=utf-8',
      body: { pincode: '411001', city: 'Pune', correct: true, district: 'PUNE', state: 'MAHARASHTRA', why: '411001 is in PUNE, MAHARASHTRA - Pune.' },
    });
  });

  it('GET answers too; mistakes and unknown addresses are JSON errors', async () => {
    expect(await call('GET', '/api/v1/pincodes/560001')).toMatchObject({ status: 200, body: { district: 'BENGALURU URBAN' } });
    expect(await call('GET', '/api/v1/cities/Lonavala/pincodes')).toMatchObject({ status: 200, body: { matchedBy: 'office' } });
    expect(await call('GET', '/api/v1/health')).toMatchObject({ status: 200, body: { ok: true } });
    expect(await call('GET', '/api/v1/pincodes/12')).toMatchObject({ status: 400, body: { error: expect.any(String) } });
    expect(await call('GET', '/')).toMatchObject({ status: 404, type: 'application/json; charset=utf-8' });
    expect(await call('PUT', '/api/v1/check', '{}')).toMatchObject({ status: 405 });
    expect(await call('POST', '/api/v1/check', 'not json')).toMatchObject({ status: 400 });
  });

  it('a body over 10 KB is refused (413), with or without a content-length', async () => {
    const big = JSON.stringify({ pincode: '411001', city: 'x'.repeat(20_000) });
    expect(await call('POST', '/api/v1/check', big)).toMatchObject({ status: 413 });
    const streamed = new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(big)), c.close()) });
    const res = await worker.fetch(new Request('https://x.workers.dev/api/v1/check', { method: 'POST', body: streamed, duplex: 'half' } as RequestInit));
    expect(res.status).toBe(413);
  });
});
