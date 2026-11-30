import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PinDirectory, placeName, type PinData } from '../src/lookup';
import { answer } from '../src/api';
import { startPinApi } from '../src/server';
import { TINY_PINS } from './pin-fixture';

const tiny = new PinDirectory(TINY_PINS);

describe('the PIN code list: a PIN code, a city, and whether the two go together', () => {
  it('a PIN code: its district, state and post offices', () => {
    expect(tiny.lookup('411001')).toEqual({ pincode: '411001', district: 'PUNE', state: 'MAHARASHTRA', offices: ['Pune City'], delivery: true });
    expect(tiny.lookup('999999')).toBeUndefined();
  });

  it('a city by its district, its state (Delhi), every district with its name (Mumbai Suburban), and its old names', () => {
    expect(tiny.cityPins('Mumbai')).toMatchObject({ matchedBy: 'district', places: ['MUMBAI', 'MUMBAI SUBURBAN'], pincodes: ['400001', '400099'], delivery: 1 });
    expect(tiny.cityPins(' delhi ')).toMatchObject({ matchedBy: 'state', pincodes: ['110001', '110047'] });
    expect(tiny.cityPins('Bombay')!.pincodes).toContain('400001');
    expect(tiny.cityPins('Ahmedabad')!.pincodes).toEqual(['380001']); // (India Post spells it AHMADABAD)
    expect(tiny.cityPins('Atlantis')).toBeUndefined();
    expect(placeName('Navi-Mumbai.')).toBe('NAVI MUMBAI');
  });

  it('a PIN code checked against a city: right, wrong (where it really is), not a PIN code, not in the list', () => {
    expect(tiny.check('110047', 'Delhi')).toEqual({ pincode: '110047', city: 'Delhi', correct: true, district: 'SOUTH', state: 'DELHI', why: '110047 is in SOUTH, DELHI - Delhi.' });
    expect(tiny.check('400001', 'Pune')).toMatchObject({ correct: false, why: '400001 is in MUMBAI, MAHARASHTRA - not Pune.' });
    expect(tiny.check('263642', 'Delhi')).toMatchObject({ correct: false, why: '263642 is in BAGESHWAR, UTTARAKHAND - not Delhi.' });
    expect(tiny.check('012345', 'Delhi')).toMatchObject({ correct: false, unknown: true });
    expect(tiny.check('999999', 'Delhi')).toMatchObject({ correct: false, unknown: true, why: "999999 is not in India Post's list of PIN codes." });
    expect(tiny.check('411001', 'Atlantis')).toMatchObject({ correct: false, why: 'No city "Atlantis" in India Post\'s list - 411001 is in PUNE, MAHARASHTRA.' });
  });

  it('a name close to one not found is offered ("Pnue" - PUNE)', () => {
    expect(tiny.suggest('Pnue')).toContain('PUNE');
  });

});

describe('the PIN code API (read-only, JSON)', () => {
  it('answers: a PIN code, a city\'s PIN codes, a check; mistakes said', () => {
    expect(answer(tiny, 'GET', '/api/v1/pincodes/411001')).toMatchObject({ status: 200, body: { district: 'PUNE' } });
    expect(answer(tiny, 'GET', '/api/v1/pincodes/41100')).toMatchObject({ status: 400 });
    expect(answer(tiny, 'GET', '/api/v1/pincodes/999999')).toMatchObject({ status: 404 });
    expect(answer(tiny, 'GET', '/api/v1/cities/Mumbai/pincodes')).toMatchObject({ status: 200, body: { count: 2, delivery: 1 } });
    expect(answer(tiny, 'GET', '/api/v1/cities/Pnue/pincodes')).toMatchObject({ status: 404, body: { didYouMean: expect.arrayContaining(['PUNE']) } });
    expect(answer(tiny, 'GET', '/api/v1/check?pincode=400001&city=Pune')).toMatchObject({ status: 200, body: { correct: false } });
    expect(answer(tiny, 'GET', '/api/v1/check?pincode=400001')).toMatchObject({ status: 400 });
    expect(answer(tiny, 'PUT', '/api/v1/pincodes/411001')).toMatchObject({ status: 405 });
    expect(answer(tiny, 'DELETE', '/api/v1/pincodes/411001')).toMatchObject({ status: 405 });
    expect(answer(tiny, 'GET', '/api/v1/health')).toMatchObject({ status: 200, body: { ok: true, pincodes: 9 } });
  });

  it('the same questions with the values in a JSON body (POST) - the same answers; a body that is no JSON, or lacks a value, said', () => {
    expect(answer(tiny, 'POST', '/api/v1/check', '{"pincode": "400001", "city": "Pune"}')).toEqual(answer(tiny, 'GET', '/api/v1/check?pincode=400001&city=Pune'));
    expect(answer(tiny, 'POST', '/api/v1/cities/pincodes', '{"city": "Mumbai"}')).toEqual(answer(tiny, 'GET', '/api/v1/cities/Mumbai/pincodes'));
    expect(answer(tiny, 'POST', '/api/v1/pincodes', '{"pincode": 411001}')).toMatchObject({ status: 200, body: { district: 'PUNE' } }); // (a number too)
    expect(answer(tiny, 'POST', '/api/v1/pincodes', '{"pincode": "999999"}')).toMatchObject({ status: 404 });
    expect(answer(tiny, 'POST', '/api/v1/check', '{"pincode": "411001"}')).toMatchObject({ status: 400, body: { error: 'Give both the PIN code and the city - e.g. {"pincode": "411001", "city": "Pune"}' } });
    expect(answer(tiny, 'POST', '/api/v1/check', 'pincode=411001')).toMatchObject({ status: 400, body: { error: expect.stringMatching(/^The body must be JSON/) } });
    expect(answer(tiny, 'POST', '/api/v1/cities/pincodes', '{}')).toMatchObject({ status: 400 });
    expect(answer(tiny, 'POST', '/api/v1/nothing', '{}')).toMatchObject({ status: 404 });
    // every address starts with /api/v1; one without it is told so
    expect(answer(tiny, 'POST', '/api/check', '{"pincode": "411001", "city": "Pune"}')).toMatchObject({ status: 404, body: { error: expect.stringContaining('/api/v1') } });
    expect(answer(tiny, 'GET', '/')).toMatchObject({ status: 404 });
    expect(answer(tiny, 'POST', '/api/v1/check', `{"city": "${'x'.repeat(20_000)}"}`)).toMatchObject({ status: 413 }); // (over 10 KB)
  });

  it('over HTTP: GET and POST answered, a body over 10 KB refused (413)', async () => {
    const api = await startPinApi(tiny, 0);
    try {
      expect(api.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const got = await fetch(`${api.url}/api/v1/check?pincode=411001&city=pune`);
      expect([got.status, got.headers.get('content-type'), await got.json()]).toEqual([200, 'application/json; charset=utf-8', expect.objectContaining({ correct: true, why: '411001 is in PUNE, MAHARASHTRA - pune.', credit: 'India Post, via data.gov.in, Government Open Data License - India' })]);
      const city = await fetch(`${api.url}/api/v1/cities/Atlantis/pincodes`);
      expect(city.status).toBe(404);
      // a body over HTTP, as Postman sends it
      const posted = await fetch(`${api.url}/api/v1/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pincode: '400001', city: 'Pune' }) });
      expect([posted.status, await posted.json()]).toEqual([200, expect.objectContaining({ correct: false, why: '400001 is in MUMBAI, MAHARASHTRA - not Pune.' })]);
      const big = await fetch(`${api.url}/api/v1/check`, { method: 'POST', body: 'x'.repeat(20_000) });
      expect(big.status).toBe(413);
    } finally {
      await api.close();
    }
  });
});

// the real directory in data/, made from India Post's file: well-known PIN codes and the big cities found
const shipped = join(__dirname, '..', 'data', 'pincodes.json');
describe.runIf(existsSync(shipped))('the real directory (India Post)', () => {
  const real = new PinDirectory(JSON.parse(readFileSync(shipped, 'utf8')) as PinData);
  it('well-known PIN codes and their cities check out; a state is no city', () => {
    for (const [pin, city] of [['110047', 'Delhi'], ['400001', 'Mumbai'], ['395003', 'Surat'], ['380001', 'Ahmedabad'], ['411001', 'Pune'], ['834001', 'Ranchi']]) {
      expect(real.check(pin, city).correct, `${pin} ${city}`).toBe(true);
    }
    for (const city of ['Bengaluru', 'Bangalore', 'Hyderabad', 'Chennai', 'Kolkata', 'Gurgaon', 'Noida', 'Lucknow', 'Jaipur', 'Chandigarh', 'Kochi', 'Vizag', 'Guwahati']) {
      expect(real.cityPins(city)?.delivery, city).toBeGreaterThan(5);
    }
    expect(real.cityPins('Gujarat')).toBeUndefined();
    expect(real.isState('Gujarat')).toBe(true);
    expect(real.size).toBeGreaterThan(19_000);
  });
});
