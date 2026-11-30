// What the Worker's door shares with its tests: the limits, the shapes of Cloudflare's bindings, and the key hash.
// (A Worker's main module may export only its handler, so these live here.)

/** requests per minute: per IP address without a key, per key with one */
export const ANON_PER_MINUTE = 30;
export const KEY_PER_MINUTE = 120;

/** the part of Cloudflare's Durable Object namespace binding used here */
export interface CounterNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string): Promise<Response> };
}
export interface Env {
  KEYS: { get(key: string, type: 'json'): Promise<unknown> };
  COUNTER: CounterNamespace;
  KEYS_REQUIRED?: string;
}
/** what is stored for each key, under "key:<sha-256 of the key>" */
export interface KeyRecord {
  id: string;
  name: string;
  created: string;
  active: boolean;
}

export async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

// The rate limit. Counting in the Worker itself does not work: Cloudflare spreads requests over many machines, each
// with its own copy of the Worker, so no copy sees more than a few of a client's requests. Cloudflare's rate limiter
// binding did no better on the live API (100 requests in 6 s all let through a 30-a-minute limit, 2026-11-30).
//
// So the counting is done by a Durable Object, Counter: one instance per Cloudflare data centre (request.cf.colo),
// created next to the data centre that first asks it. A client's requests keep reaching the same nearby data centre,
// so its count is in one place and the counter is close. (One worldwide counter, tried first, added ~250 ms to every
// request from the far side of the world; one per continent did too, as Cloudflare's continent is the caller's, not
// the data centre's.) Counts are in memory only (no storage written), in fixed one-minute windows: a burst across a
// minute boundary can get up to twice the limit. A counter is awake only while its data centre sends requests; one
// awake all day is ~11,000 GB-s of the free plan's 13,000 a day. Each request costs one Durable Object request (free:
// 100,000 a day, the same as the Worker's own limit).

/** Counts requests per key in fixed one-minute windows. Ask it with GET /hit?key=...&max=...: 200 within, 429 over. */
export class Counter {
  private windows = new Map<string, { start: number; count: number }>();

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const key = url.searchParams.get('key') ?? '';
    const max = Number(url.searchParams.get('max'));
    return new Response(null, { status: this.hit(key, max) ? 200 : 429 });
  }

  hit(key: string, perMinute: number, now = Date.now()): boolean {
    let w = this.windows.get(key);
    if (!w || now - w.start >= 60_000) {
      if (this.windows.size > 20_000) for (const [k, v] of this.windows) if (now - v.start >= 60_000) this.windows.delete(k);
      w = { start: now, count: 0 };
      this.windows.set(key, w);
    }
    return ++w.count <= perMinute;
  }
}

/** Whether a request under `key` may go ahead. If the counter cannot be asked (e.g. the free daily Durable Object
 *  requests are used up), the request goes ahead: better an unlimited API for a while than a broken one. */
export async function allow(counters: CounterNamespace, key: string, perMinute: number, colo = 'local'): Promise<boolean> {
  try {
    const counter = counters.get(counters.idFromName(`counter-${colo}`));
    const res = await counter.fetch(`https://counter/hit?key=${encodeURIComponent(key)}&max=${perMinute}`);
    return res.status !== 429;
  } catch (e) {
    console.error('rate limit counter unreachable', e);
    return true;
  }
}

/** Who to count a request without a key against: its IPv4 address, or for IPv6 its /64 network (one home or phone
 *  gets a whole /64 and could change address within it at will). */
export function callerOf(ip: string): string {
  if (!ip.includes(':')) return `ip:${ip}`;
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return `ip6:${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
