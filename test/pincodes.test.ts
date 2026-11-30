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

  it('a PIN code checked against a state: right, wrong, by its other names and short forms, misspelt', () => {
    expect(tiny.check('380001', undefined, 'Gujarat')).toEqual({ pincode: '380001', correct: true, district: 'AHMADABAD', state: 'GUJARAT', why: '380001 is in AHMADABAD, GUJARAT - Gujarat.' });
    expect(tiny.check('380001', '', 'Maharashtra')).toMatchObject({ correct: false, why: '380001 is in AHMADABAD, GUJARAT - not Maharashtra.' });
    for (const name of ['gujarat', ' GJ ', 'Gujarat.']) expect(tiny.check('380001', undefined, name).correct, name).toBe(true);
    for (const name of ['Uttaranchal', 'UK']) expect(tiny.check('263642', undefined, name).correct, name).toBe(true);
    expect(tiny.check('110047', undefined, 'NCT of Delhi').correct).toBe(true);
    expect(tiny.check('380001', undefined, 'Gujrat')).toMatchObject({ correct: false, why: 'No state "Gujrat" in India Post\'s list - 380001 is in AHMADABAD, GUJARAT.', didYouMean: ['GUJARAT'] });
    expect(tiny.stateName('J&K')).toBeUndefined(); // (not in the tiny list)
  });

  it('a PIN code checked against a city and a state together: each said', () => {
    expect(tiny.check('411001', 'Pune', 'Maharashtra')).toMatchObject({ correct: true, cityCorrect: true, stateCorrect: true, why: '411001 is in PUNE, MAHARASHTRA - Pune, Maharashtra.' });
    expect(tiny.check('411001', 'Pune', 'Gujarat')).toMatchObject({ correct: false, cityCorrect: true, stateCorrect: false, why: '411001 is in PUNE, MAHARASHTRA - Pune, but not Gujarat.' });
    expect(tiny.check('411001', 'Surat', 'Maharashtra')).toMatchObject({ correct: false, cityCorrect: false, stateCorrect: true, why: '411001 is in PUNE, MAHARASHTRA - Maharashtra, but not Surat.' });
    expect(tiny.check('411001', 'Surat', 'Gujarat')).toMatchObject({ correct: false, why: '411001 is in PUNE, MAHARASHTRA - not Surat, Gujarat.' });
  });

  it('a state India Post leaves out ("NA") is filled from the PIN codes of the same area, or left unknown', () => {
    const data: PinData = structuredClone(TINY_PINS);
    data.pins['400998'] = { d: 'NA', s: 'NA', o: ['NDC Mumbai'], dl: false }; // area 400: all MAHARASHTRA
    data.pins['999001'] = { d: 'NA', s: 'NA', o: ['Nowhere'], dl: false }; // no other PIN code in area 999
    const dir = new PinDirectory(data);
    expect(dir.lookup('400998')).toMatchObject({ state: 'MAHARASHTRA', stateInferred: true });
    expect(dir.lookup('411001')).not.toHaveProperty('stateInferred');
    expect(dir.check('400998', undefined, 'Maharashtra').correct).toBe(true);
    expect(dir.check('999001', undefined, 'Maharashtra')).toMatchObject({ correct: false, state: 'NA', why: expect.stringMatching(/gives no state for 999001/) });
    expect(dir.stateName('NA')).toBeUndefined();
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
    expect(answer(tiny, 'POST', '/api/v1/check', '{"pincode": "411001"}')).toMatchObject({ status: 400, body: { error: 'Give the PIN code and a city, a state, or both - e.g. {"pincode": "411001", "city": "Pune"} or {"pincode": "411001", "state": "Maharashtra"}' } });
    expect(answer(tiny, 'POST', '/api/v1/check', 'pincode=411001')).toMatchObject({ status: 400, body: { error: expect.stringMatching(/^The body must be JSON/) } });
    expect(answer(tiny, 'POST', '/api/v1/cities/pincodes', '{}')).toMatchObject({ status: 400 });
    // a state instead of the city, or both; GET too
    expect(answer(tiny, 'POST', '/api/v1/check', '{"pincode": "380001", "state": "Gujarat"}')).toMatchObject({ status: 200, body: { correct: true } });
    expect(answer(tiny, 'GET', '/api/v1/check?pincode=380001&state=Kerala')).toMatchObject({ status: 200, body: { correct: false } });
    expect(answer(tiny, 'GET', '/api/v1/check?pincode=411001&city=Pune&state=MH')).toMatchObject({ status: 200, body: { correct: true, cityCorrect: true, stateCorrect: true } });
    expect(answer(tiny, 'POST', '/api/v1/check', '{"pincode": "380001", "state": "  "}')).toMatchObject({ status: 400 });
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
    // states, and India Post's "NA" states filled in (all but 2 of 120)
    expect(real.check('380001', undefined, 'Gujarat').correct).toBe(true);
    expect(real.check('190001', undefined, 'J&K').correct).toBe(true);
    expect(real.check('751001', undefined, 'Orissa').correct).toBe(true);
    expect(real.lookup('121999')).toMatchObject({ state: 'HARYANA', stateInferred: true });
    expect(Object.keys(JSON.parse(readFileSync(shipped, 'utf8')).pins).filter((p) => real.lookup(p)!.state === 'NA')).toHaveLength(2);
  });
});
