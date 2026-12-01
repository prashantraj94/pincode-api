// A full check of the LIVE API, after a deploy or a data update: npm run check:live
// (add -- --limit to also check the rate limit; that uses up this computer's 30 requests for one minute).
// Every line says PASS or FAIL; the run ends with a count and exits with 1 if anything failed.
const LIVE = process.env.LIVE_URL ?? 'https://pincode-api.pinlookup.workers.dev';
const API = `${LIVE}/api/v1`;
const CREDIT = 'India Post, via data.gov.in, Government Open Data License - India';
const KEY_FORM = 'https://forms.gle/HoiDg3L7fFRSc1Mv5';

let passed = 0;
const failed: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) passed++;
  else failed.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  (${detail})`}`);
};

type Got = { status: number; headers: Headers; body: Record<string, unknown> | null; text: string };
async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Got> {
  const res = await fetch(url, {
    method,
    redirect: 'manual',
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* not JSON (the docs page) */
  }
  return { status: res.status, headers: res.headers, body: parsed, text };
}
const post = (path: string, body: unknown, headers?: Record<string, string>) => call('POST', `${API}${path}`, body, headers);
const get = (path: string, headers?: Record<string, string>) => call('GET', `${API}${path}`, undefined, headers);

async function main() {
  console.log(`Checking ${LIVE}\n`);

  // the data
  const health = await get('/health');
  check('health: 200, ok, ~19,586 PIN codes', health.status === 200 && health.body?.ok === true && Number(health.body?.pincodes) > 19_000, health.text.slice(0, 120));
  console.log(`      data made ${health.body?.made}, ${health.body?.pincodes} PIN codes, ${health.body?.offices} post offices`);

  // look up
  let r = await post('/pincodes', { pincode: '411001' });
  check('POST /pincodes 411001 -> PUNE, MAHARASHTRA', r.status === 200 && r.body?.district === 'PUNE' && r.body?.state === 'MAHARASHTRA');
  r = await get('/pincodes/560001');
  check('GET /pincodes/560001 -> BENGALURU URBAN', r.status === 200 && r.body?.district === 'BENGALURU URBAN');
  r = await get('/pincodes/121999');
  check('a filled-in state is marked stateInferred', r.status === 200 && r.body?.stateInferred === true && r.body?.state === 'HARYANA');

  // cities
  r = await post('/cities/pincodes', { city: 'Mumbai' });
  check("POST /cities/pincodes Mumbai -> many PIN codes", r.status === 200 && Number(r.body?.count) > 50);
  r = await get('/cities/Bombay/pincodes');
  check('old name Bombay works', r.status === 200 && Number(r.body?.count) > 50);
  r = await get('/cities/Lonavala/pincodes');
  check('a town found by its post office', r.status === 200 && r.body?.matchedBy === 'office');
  r = await post('/cities/pincodes', { city: 'Pnue' });
  check('misspelt city: 404 with didYouMean PUNE', r.status === 404 && (r.body?.didYouMean as string[] | undefined)?.includes('PUNE') === true);

  // check: city, state, both
  r = await post('/check', { pincode: '411001', city: 'Pune' });
  check('check city: right', r.status === 200 && r.body?.correct === true);
  r = await post('/check', { pincode: '400001', city: 'Pune' });
  check('check city: wrong, says where', r.status === 200 && r.body?.correct === false && String(r.body?.why).includes('MUMBAI'));
  r = await post('/check', { pincode: '380001', state: 'Gujarat' });
  check('check state: right', r.status === 200 && r.body?.correct === true);
  r = await post('/check', { pincode: '190001', state: 'J&K' });
  check('check state by short form J&K', r.status === 200 && r.body?.correct === true);
  r = await post('/check', { pincode: '411001', city: 'Pune', state: 'Gujarat' });
  check('check city + state: cityCorrect, not stateCorrect', r.status === 200 && r.body?.cityCorrect === true && r.body?.stateCorrect === false);
  r = await get('/check?pincode=751001&state=Orissa');
  check('GET check with old state name Orissa', r.status === 200 && r.body?.correct === true);

  // errors
  r = await post('/pincodes', { pincode: '41100' });
  check('400: not a PIN code', r.status === 400);
  r = await post('/check', { pincode: '411001' });
  check('400: no city or state', r.status === 400);
  r = await post('/check', 'pincode=411001');
  check('400: body not JSON', r.status === 400);
  r = await post('/pincodes', { pincode: '999999' });
  check('404: unknown PIN code', r.status === 404);
  r = await call('GET', `${LIVE}/api/health`);
  check('404: address without /api/v1', r.status === 404);
  r = await call('DELETE', `${API}/check`);
  check('405: DELETE', r.status === 405);
  r = await post('/check', { pincode: '411001', city: 'x'.repeat(11_000) });
  check('413: body over 10 KB', r.status === 413);
  r = await call('GET', `${LIVE.replace('https://', 'http://')}/api/v1/health`);
  check('403: plain http refused', r.status === 403 && String(r.body?.error).includes('https://'));
  r = await get('/health', { 'x-api-key': 'pk_live_check_wrong_key' });
  check('401: wrong API key, with the key form link', r.status === 401 && String(r.body?.error).includes(KEY_FORM));

  // credit, CORS, docs
  check('the data credit is in the answers and the x-data-credit header', r.body?.credit === CREDIT && health.body?.credit === CREDIT && health.headers.get('x-data-credit') === CREDIT);
  const pre = await call('OPTIONS', `${API}/check`, undefined, { origin: 'https://example.com', 'access-control-request-method': 'POST' });
  check('CORS: preflight 204, any origin', pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*');
  const page = await call('GET', `${LIVE}/`);
  check('docs page: HTML with the key form and the terms', page.status === 200 && page.text.includes('swagger-ui-bundle.js') && page.text.includes(KEY_FORM) && page.text.includes('id="terms"'));
  const spec = await get('/openapi.json');
  check('OpenAPI spec served', spec.status === 200 && spec.body?.openapi === '3.1.0');

  // the rate limit (optional: uses up this computer's quota for a minute)
  if (process.argv.includes('--limit')) {
    // the checks above used part of this minute's 30; wait for a fresh minute first
    console.log('      (waiting 65 s for a fresh minute, then sending 40 requests)');
    await new Promise((r) => setTimeout(r, 65_000));
    const answers: Got[] = [];
    for (let i = 0; i < 40; i++) answers.push(await get('/health'));
    const first = answers.findIndex((a) => a.status === 429);
    check('rate limit: 429 after about 30 requests in a minute', first >= 25 && first <= 35, `first 429 at request ${first + 1}`);
    const over = answers[first] ?? answers[answers.length - 1];
    check('429 says Retry-After 60 and where to get a key', over.status === 429 && over.headers.get('retry-after') === '60' && String(over.body?.error).includes(KEY_FORM));
  }

  console.log(`\n${passed} passed, ${failed.length} failed${failed.length ? `: ${failed.join('; ')}` : ''}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('The check could not run:', e);
  process.exit(1);
});
