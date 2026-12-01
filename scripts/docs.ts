// Makes the API's documentation from real answers: every example below is sent to the Worker (in this process, with
// stand-ins for Cloudflare's KV and counter), and what comes back is written into
//   docs/openapi.json                      the OpenAPI 3.1 spec (also served by the Worker at /api/v1/openapi.json)
//   docs/pincode-api.postman_collection.json   a Postman collection (v2.1) with every request and its example answers
// Run: npm run docs   (and deploy, so the live spec matches). test/docs.test.ts fails when the files are out of date.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { CREDIT, KEY_FORM } from '../src/api';
import { ANON_PER_MINUTE, Counter, KEY_PER_MINUTE, sha256, type Env, type KeyRecord } from '../src/keys';
import worker from '../src/worker';

const LIVE = 'https://pincode-api.pinlookup.workers.dev';
const BASE = `${LIVE}/api/v1`;
/** example keys, known only to the stand-in KV */
const GOOD_KEY = 'pk_EXAMPLE_valid_key_for_the_docs';
const OFF_KEY = 'pk_EXAMPLE_switched_off_key';

type Op = 'lookupPost' | 'lookupGet' | 'cityPost' | 'cityGet' | 'checkPost' | 'checkGet' | 'health';

interface Case {
  op: Op;
  name: string;
  /** shown in the docs */
  note: string;
  method: string;
  /** after /api/v1 (or a full URL) */
  path: string;
  body?: string;
  headers?: Record<string, string>;
  status: number;
  /** the stand-in counter says "too many" */
  limited?: boolean;
  /** only a saved answer in Postman, not a request of its own (it cannot be reproduced at will) */
  exampleOnly?: boolean;
}

const json = (v: unknown) => JSON.stringify(v);
const BIG = json({ pincode: '411001', city: 'x'.repeat(11_000) });

export const CASES: Case[] = [
  { op: 'lookupPost', name: 'A PIN code', note: 'District, state and post offices of a PIN code.', method: 'POST', path: '/pincodes', body: json({ pincode: '411001' }), status: 200 },
  { op: 'lookupPost', name: 'A PIN code whose state is inferred', note: "India Post gives no state for this PIN code; it is taken from the PIN codes of the same area, and `stateInferred` says so.", method: 'POST', path: '/pincodes', body: json({ pincode: '121999' }), status: 200 },
  { op: 'lookupPost', name: 'Not a PIN code (400)', note: 'A PIN code has 6 digits and does not start with 0.', method: 'POST', path: '/pincodes', body: json({ pincode: '41100' }), status: 400 },
  { op: 'lookupPost', name: 'Unknown PIN code (404)', note: "Not in India Post's list.", method: 'POST', path: '/pincodes', body: json({ pincode: '999999' }), status: 404 },
  { op: 'lookupPost', name: 'Body too big (413)', note: 'Bodies over 10 KB are refused.', method: 'POST', path: '/pincodes', body: BIG, status: 413, exampleOnly: true },
  { op: 'lookupGet', name: 'A PIN code (GET)', note: 'The same answer as POST /pincodes.', method: 'GET', path: '/pincodes/411001', status: 200 },
  { op: 'cityPost', name: "A city's PIN codes", note: 'PIN codes where post is delivered come first; `delivery` says how many.', method: 'POST', path: '/cities/pincodes', body: json({ city: 'Chandigarh' }), status: 200 },
  { op: 'cityPost', name: 'A town found by its post office', note: 'A town that is not a district is found by its post offices (`matchedBy: office`).', method: 'POST', path: '/cities/pincodes', body: json({ city: 'Lonavala' }), status: 200 },
  { op: 'cityPost', name: 'Misspelt city (404, didYouMean)', note: 'Close names are offered.', method: 'POST', path: '/cities/pincodes', body: json({ city: 'Pnue' }), status: 404 },
  { op: 'cityPost', name: 'A state is not a city (404)', note: 'A big state is not taken as a city (Delhi, Chandigarh, Goa and Puducherry are).', method: 'POST', path: '/cities/pincodes', body: json({ city: 'Gujarat' }), status: 404 },
  { op: 'cityGet', name: "A city's PIN codes (GET)", note: 'The same answer as POST /cities/pincodes.', method: 'GET', path: '/cities/Chandigarh/pincodes', status: 200 },
  { op: 'checkPost', name: 'PIN code in the city', note: 'The main check: `correct` and a `why` in plain words.', method: 'POST', path: '/check', body: json({ pincode: '411001', city: 'Pune' }), status: 200 },
  { op: 'checkPost', name: 'PIN code not in the city', note: 'Says where the PIN code really is.', method: 'POST', path: '/check', body: json({ pincode: '400001', city: 'Pune' }), status: 200 },
  { op: 'checkPost', name: 'PIN code in the state', note: 'A state instead of the city. Old names and short forms work (Orissa, J&K, UP, TN...).', method: 'POST', path: '/check', body: json({ pincode: '380001', state: 'Gujarat' }), status: 200 },
  { op: 'checkPost', name: 'City and state together', note: 'With both, `cityCorrect` and `stateCorrect` say which one matched.', method: 'POST', path: '/check', body: json({ pincode: '411001', city: 'Pune', state: 'Gujarat' }), status: 200 },
  { op: 'checkPost', name: 'Misspelt state (didYouMean)', note: 'An unknown state name gets close names.', method: 'POST', path: '/check', body: json({ pincode: '380001', state: 'Gujrat' }), status: 200 },
  { op: 'checkPost', name: 'No city or state (400)', note: 'Give a city, a state, or both.', method: 'POST', path: '/check', body: json({ pincode: '411001' }), status: 400 },
  { op: 'checkPost', name: 'Body is not JSON (400)', note: 'The body must be a JSON object.', method: 'POST', path: '/check', body: 'pincode=411001&city=Pune', status: 400 },
  { op: 'checkPost', name: 'With an API key', note: `A key (header x-api-key) raises the limit from ${ANON_PER_MINUTE} to ${KEY_PER_MINUTE} requests a minute. Get a free key: ${KEY_FORM}`, method: 'POST', path: '/check', body: json({ pincode: '411001', city: 'Pune' }), headers: { 'x-api-key': GOOD_KEY }, status: 200 },
  { op: 'checkPost', name: 'Wrong API key (401)', note: 'Leave the header out to use the API without a key.', method: 'POST', path: '/check', body: json({ pincode: '411001', city: 'Pune' }), headers: { 'x-api-key': 'pk_wrong' }, status: 401 },
  { op: 'checkPost', name: 'Switched-off API key (403)', note: 'The owner has switched this key off.', method: 'POST', path: '/check', body: json({ pincode: '411001', city: 'Pune' }), headers: { 'x-api-key': OFF_KEY }, status: 403, exampleOnly: true },
  { op: 'checkPost', name: 'Too many requests (429)', note: `Over ${ANON_PER_MINUTE} a minute without a key (${KEY_PER_MINUTE} with one). Wait a minute (Retry-After: 60).`, method: 'POST', path: '/check', body: json({ pincode: '411001', city: 'Pune' }), status: 429, limited: true, exampleOnly: true },
  { op: 'checkGet', name: 'PIN code in the city (GET)', note: 'The same answer as POST /check; `city`, `state` or both.', method: 'GET', path: '/check?pincode=411001&city=Pune&state=Maharashtra', status: 200 },
  { op: 'health', name: 'Health', note: "The data's source, date and size.", method: 'GET', path: '/health', status: 200 },
  { op: 'health', name: 'Plain http (403)', note: 'Only https is accepted.', method: 'GET', path: 'http://pincode-api.pinlookup.workers.dev/api/v1/health', status: 403 },
  { op: 'health', name: 'Address without /api/v1 (404)', note: 'Every address starts with /api/v1.', method: 'GET', path: `${LIVE}/api/health`, status: 404 },
  { op: 'health', name: 'Method not allowed (405)', note: 'Only GET and POST: the API is read-only.', method: 'DELETE', path: '/health', status: 405 },
];

const SHOWN_HEADERS = ['content-type', 'x-ratelimit-limit', 'retry-after', 'x-data-credit'];

interface Answer {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

async function env(limited: boolean): Promise<Env> {
  const stored = new Map<string, KeyRecord>([
    [`key:${await sha256(GOOD_KEY)}`, { id: 'k_example', name: 'docs example', created: '2026-12-01', active: true }],
    [`key:${await sha256(OFF_KEY)}`, { id: 'k_off', name: 'docs example', created: '2026-12-01', active: false }],
  ]);
  const counter = new Counter();
  return {
    KEYS: { get: async (k) => stored.get(k) ?? null },
    COUNTER: { idFromName: (n) => n, get: () => ({ fetch: async (u) => (limited ? new Response(null, { status: 429 }) : counter.fetch(new Request(u))) }) },
    KEYS_REQUIRED: 'false',
  };
}

const urlOf = (c: Case) => (c.path.startsWith('http') ? c.path : `${BASE}${c.path}`);

async function run(c: Case): Promise<Answer> {
  const res = await worker.fetch(
    new Request(urlOf(c), { method: c.method, body: c.body, headers: { 'cf-connecting-ip': '203.0.113.1', ...(c.body ? { 'content-type': 'application/json' } : {}), ...c.headers } }),
    await env(!!c.limited),
  );
  const headers: Record<string, string> = {};
  for (const h of SHOWN_HEADERS) if (res.headers.get(h)) headers[h] = res.headers.get(h)!;
  const text = await res.text();
  if (res.status !== c.status) throw new Error(`${c.name}: expected ${c.status}, got ${res.status} ${text}`);
  return { status: res.status, headers, body: text ? JSON.parse(text) : null };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// --- OpenAPI -----------------------------------------------------------------------------------------------------

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const STATUS_TEXT: Record<number, string> = {
  200: 'OK',
  400: 'A value is missing or wrong',
  401: 'The API key is not valid',
  403: 'Plain http, or the API key is switched off',
  404: 'Not found',
  405: 'Only GET and POST',
  413: 'The body is over 10 KB',
  429: 'Too many requests: wait a minute',
};

const OPS: Record<Op, { path: string; method: string; summary: string; description: string; tag: string; ok: string; body?: string; params?: unknown[] }> = {
  lookupPost: { path: '/pincodes', method: 'post', tag: 'PIN codes', summary: 'Look up a PIN code', description: 'District, state and post offices of a PIN code. `delivery` is true when post is delivered to addresses there.', ok: 'PinInfo', body: 'PincodeBody' },
  lookupGet: {
    path: '/pincodes/{pincode}',
    method: 'get',
    tag: 'PIN codes',
    summary: 'Look up a PIN code (GET)',
    description: 'The same as POST /pincodes, with the PIN code in the address.',
    ok: 'PinInfo',
    params: [{ name: 'pincode', in: 'path', required: true, schema: { type: 'string', pattern: '^[1-9][0-9]{5}$' }, example: '411001' }],
  },
  cityPost: { path: '/cities/pincodes', method: 'post', tag: 'Cities', summary: "A city's PIN codes", description: 'Every PIN code of a city: by its district (Mumbai = MUMBAI and MUMBAI SUBURBAN), by its state for the small ones (Delhi, Chandigarh, Goa, Puducherry), or by its post offices (a town that is not a district). Old names work: Bombay, Bangalore, Madras, Gurgaon...', ok: 'CityPins', body: 'CityBody' },
  cityGet: { path: '/cities/{city}/pincodes', method: 'get', tag: 'Cities', summary: "A city's PIN codes (GET)", description: 'The same as POST /cities/pincodes, with the city in the address.', ok: 'CityPins', params: [{ name: 'city', in: 'path', required: true, schema: { type: 'string' }, example: 'Chandigarh' }] },
  checkPost: { path: '/check', method: 'post', tag: 'Check', summary: 'Is the PIN code in this city / state?', description: 'Checks a PIN code against a city, a state, or both. Always 200 when the question could be asked: `correct` is the answer and `why` says it in plain words, with where the PIN code really is.', ok: 'PinCheck', body: 'CheckBody' },
  checkGet: {
    path: '/check',
    method: 'get',
    tag: 'Check',
    summary: 'Is the PIN code in this city / state? (GET)',
    description: 'The same as POST /check, with the values in the query.',
    ok: 'PinCheck',
    params: [
      { name: 'pincode', in: 'query', required: true, schema: { type: 'string' }, example: '411001' },
      { name: 'city', in: 'query', schema: { type: 'string' }, example: 'Pune' },
      { name: 'state', in: 'query', schema: { type: 'string' }, example: 'Maharashtra' },
    ],
  },
  health: { path: '/health', method: 'get', tag: 'About', summary: "The data's source, date and size", description: 'Also shows that the API is up.', ok: 'Health' },
};

function openapi(answers: Map<Case, Answer>) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [op, o] of Object.entries(OPS) as [Op, (typeof OPS)[Op]][]) {
    const cases = CASES.filter((c) => c.op === op);
    const responses: Record<string, unknown> = {};
    for (const status of Array.from(new Set(cases.map((c) => c.status))).sort()) {
      const examples: Record<string, unknown> = {};
      for (const c of cases.filter((x) => x.status === status)) examples[slug(c.name)] = { summary: c.name, description: c.note, value: answers.get(c)!.body };
      responses[String(status)] = {
        description: STATUS_TEXT[status],
        ...(status === 429 ? { headers: { 'Retry-After': { schema: { type: 'integer' }, example: 60 } } } : {}),
        content: { 'application/json': { schema: status === 200 ? ref(o.ok) : ref('Error'), examples } },
      };
    }
    const requestExamples: Record<string, unknown> = {};
    for (const c of cases) if (c.body && c.body.length < 1000 && c.body.startsWith('{')) requestExamples[slug(c.name)] = { summary: c.name, value: JSON.parse(c.body) };
    (paths[o.path] ??= {})[o.method] = {
      operationId: op,
      tags: [o.tag],
      summary: o.summary,
      description: o.description,
      ...(o.params ? { parameters: o.params } : {}),
      ...(o.body ? { requestBody: { required: true, content: { 'application/json': { schema: ref(o.body), examples: requestExamples } } } } : {}),
      responses,
    };
  }
  const str = { type: 'string' };
  const credit = { type: 'string', const: CREDIT, description: 'The data credit the licence requires; in every answer.' };
  return {
    openapi: '3.1.0',
    info: {
      title: 'PIN code API (India)',
      version: '1.0.0',
      description: [
        "Free REST API for India's PIN codes: look up a PIN code, list a city's PIN codes, and check whether a PIN code belongs to a city or a state.",
        '',
        `**Data credit:** ${CREDIT} ([licence](https://www.data.gov.in/Godl)). Every answer carries it in a \`credit\` field and an \`x-data-credit\` header; keep it with the data if you show or pass it on.`,
        '',
        `**Limits:** ${ANON_PER_MINUTE} requests a minute per IP address without a key, ${KEY_PER_MINUTE} a minute with an API key (header \`x-api-key\`; keys are free: [get one](${KEY_FORM})). HTTPS only. CORS is open.`,
        '',
        'Every question can be asked with POST (values in a JSON body) or GET (values in the address); the answers are the same. Errors are JSON: `{"error": "...", "credit": "..."}`.',
      ].join('\n'),
      license: { name: 'Data: Government Open Data License - India', url: 'https://www.data.gov.in/Godl' },
      termsOfService: `${LIVE}/#terms`,
    },
    servers: [{ url: BASE }],
    security: [{}, { ApiKey: [] }],
    tags: [
      { name: 'PIN codes', description: 'Look up a PIN code' },
      { name: 'Cities', description: "A city's PIN codes" },
      { name: 'Check', description: 'Does a PIN code belong to a city or state?' },
      { name: 'About', description: 'The data and the API' },
    ],
    paths,
    components: {
      securitySchemes: { ApiKey: { type: 'apiKey', in: 'header', name: 'x-api-key', description: `Optional. Raises the limit to ${KEY_PER_MINUTE} requests a minute. Get a free key: ${KEY_FORM}` } },
      schemas: {
        PincodeBody: { type: 'object', required: ['pincode'], properties: { pincode: { type: ['string', 'integer'], description: '6 digits, not starting with 0', examples: ['411001'] } } },
        CityBody: { type: 'object', required: ['city'], properties: { city: { type: 'string', examples: ['Mumbai'] } } },
        CheckBody: {
          type: 'object',
          required: ['pincode'],
          anyOf: [{ required: ['city'] }, { required: ['state'] }],
          properties: { pincode: { type: ['string', 'integer'], examples: ['411001'] }, city: { type: 'string', examples: ['Pune'] }, state: { type: 'string', examples: ['Maharashtra'] } },
        },
        PinInfo: {
          type: 'object',
          required: ['pincode', 'district', 'state', 'offices', 'delivery', 'credit'],
          properties: {
            pincode: str,
            district: str,
            state: str,
            offices: { type: 'array', items: str },
            delivery: { type: 'boolean', description: 'Post is delivered to addresses with this PIN code' },
            stateInferred: { type: 'boolean', description: "Present (true) when India Post gives no state and it was taken from the PIN codes of the same area" },
            credit,
          },
        },
        CityPins: {
          type: 'object',
          required: ['city', 'matchedBy', 'places', 'pincodes', 'delivery', 'count', 'credit'],
          properties: {
            city: str,
            matchedBy: { type: 'string', enum: ['district', 'state', 'office'] },
            places: { type: 'array', items: str, description: 'The districts (or state) it was matched to' },
            pincodes: { type: 'array', items: str, description: 'Delivery PIN codes first, then the rest' },
            delivery: { type: 'integer', description: 'How many of `pincodes`, from the start, are delivered to' },
            count: { type: 'integer' },
            credit,
          },
        },
        PinCheck: {
          type: 'object',
          required: ['pincode', 'correct', 'why', 'credit'],
          properties: {
            pincode: str,
            city: { type: 'string', description: 'The city asked about, if any' },
            correct: { type: 'boolean' },
            cityCorrect: { type: 'boolean', description: 'With both a city and a state' },
            stateCorrect: { type: 'boolean', description: 'With both a city and a state' },
            unknown: { type: 'boolean', description: "The PIN code is not valid or not in India Post's list" },
            district: { type: 'string', description: 'Where the PIN code really is' },
            state: { type: 'string', description: 'Where the PIN code really is' },
            why: str,
            didYouMean: { type: 'array', items: str },
            credit,
          },
        },
        Health: { type: 'object', properties: { ok: { type: 'boolean' }, source: str, made: { type: 'string', format: 'date' }, offices: { type: 'integer' }, pincodes: { type: 'integer' }, credit } },
        Error: { type: 'object', required: ['error', 'credit'], properties: { error: str, didYouMean: { type: 'array', items: str }, credit } },
      },
    },
  };
}

// --- Postman (collection v2.1) -------------------------------------------------------------------------------------

function postmanRequest(c: Case, withKeyVar: boolean) {
  const full = c.path.startsWith('http');
  const [p, q] = (full ? new URL(c.path).pathname + new URL(c.path).search : c.path).split('?');
  const raw = full ? c.path : `{{baseUrl}}${c.path}`;
  const url: Record<string, unknown> = full
    ? { raw, protocol: new URL(c.path).protocol.replace(':', ''), host: new URL(c.path).hostname.split('.'), path: p.split('/').filter(Boolean) }
    : { raw, host: ['{{baseUrl}}'], path: p.split('/').filter(Boolean) };
  if (q) url.query = q.split('&').map((kv) => ({ key: kv.split('=')[0], value: decodeURIComponent(kv.split('=')[1] ?? '') }));
  const header: Record<string, unknown>[] = [];
  if (c.body) header.push({ key: 'content-type', value: 'application/json' });
  if (c.headers?.['x-api-key']) header.push({ key: 'x-api-key', value: c.headers['x-api-key'] === GOOD_KEY && withKeyVar ? '{{apiKey}}' : c.headers['x-api-key'] });
  return {
    method: c.method,
    header,
    ...(c.body ? { body: { mode: 'raw', raw: c.body.length > 1000 ? '(over 10 KB)' : c.body, options: { raw: { language: 'json' } } } } : {}),
    url,
    description: c.note,
  };
}

function postman(answers: Map<Case, Answer>) {
  const folders: Record<string, { name: string; item: unknown[] }> = {};
  const FOLDER: Record<Op, string> = { lookupPost: 'Look up a PIN code', lookupGet: 'Look up a PIN code', cityPost: "A city's PIN codes", cityGet: "A city's PIN codes", checkPost: 'Check a PIN code against a city or state', checkGet: 'Check a PIN code against a city or state', health: 'About the API, and general errors' };
  // requests: the reproducible cases; cases marked exampleOnly become saved answers of the first request of their op
  for (const c of CASES.filter((x) => !x.exampleOnly)) {
    const f = (folders[FOLDER[c.op]] ??= { name: FOLDER[c.op], item: [] });
    const a = answers.get(c)!;
    const isKeyed = c.headers?.['x-api-key'] === GOOD_KEY;
    const examples = [c, ...CASES.filter((x) => x.exampleOnly && x.op === c.op && CASES.find((y) => y.op === x.op && !y.exampleOnly) === c)];
    f.item.push({
      name: c.name,
      request: postmanRequest(c, true),
      event: [
        {
          listen: 'test',
          script: {
            type: 'text/javascript',
            exec: isKeyed
              ? ["pm.test('200, or 401 if {{apiKey}} is not set to a real key', () => pm.expect(pm.response.code).to.be.oneOf([200, 401]));"]
              : [
                  `pm.test('status ${c.status}', () => pm.response.to.have.status(${c.status}));`,
                  `pm.test('the data credit is there', () => pm.expect(pm.response.json().credit).to.eql(${json(CREDIT)}));`,
                ],
          },
        },
      ],
      response: examples.map((e) => {
        const ea = e === c ? a : answers.get(e)!;
        return {
          name: e.name,
          originalRequest: postmanRequest(e, true),
          status: e.status === 200 ? 'OK' : STATUS_TEXT[e.status],
          code: e.status,
          _postman_previewlanguage: 'json',
          header: Object.entries(ea.headers).map(([key, value]) => ({ key, value })),
          body: JSON.stringify(ea.body, null, 2),
        };
      }),
    });
  }
  return {
    info: {
      name: 'PIN code API (India)',
      description: [
        "Free REST API for India's PIN codes. Docs: https://pincode-api.pinlookup.workers.dev",
        '',
        `Data credit: ${CREDIT} (https://www.data.gov.in/Godl).`,
        '',
        `No key needed (${ANON_PER_MINUTE} requests a minute). With a key, set the collection variable apiKey and use the "With an API key" request (${KEY_PER_MINUTE} a minute). Get a free key: ${KEY_FORM}`,
      ].join('\n'),
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    variable: [
      { key: 'baseUrl', value: BASE },
      { key: 'apiKey', value: '' },
    ],
    item: Object.values(folders),
  };
}

/** Both documents, made from real answers. */
export async function buildDocs() {
  const answers = new Map<Case, Answer>();
  for (const c of CASES) answers.set(c, await run(c));
  return { openapi: openapi(answers), postman: postman(answers) };
}

if (process.argv[1]?.endsWith('docs.cjs')) {
  buildDocs().then(({ openapi: spec, postman: coll }) => {
    const dir = join(__dirname, '..', 'docs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'openapi.json'), JSON.stringify(spec, null, 2) + '\n');
    writeFileSync(join(dir, 'pincode-api.postman_collection.json'), JSON.stringify(coll, null, 2) + '\n');
    console.log(`docs/openapi.json and docs/pincode-api.postman_collection.json written (${CASES.length} examples, all real answers).`);
  });
}
