import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PinDirectory, placeName, type PinData } from '../src/lookup';
import { answer, pickPin, pinClient, startPinApi } from '../src/server';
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

  it('a random PIN code of a city: one post is delivered to', () => {
    const found = { ok: true as const, pincodes: ['400001', '400099'], delivery: 1, places: [], matchedBy: 'district' };
    for (const r of [0, 0.5, 0.99]) expect(pickPin(found, () => r)).toBe('400001');
    expect(pickPin({ ...found, delivery: 0 }, () => 0.99)).toBe('400099');
  });
});

describe('the PIN code API (read-only, JSON)', () => {
  it('answers: a PIN code, a city\'s PIN codes, a check; mistakes said', () => {
    expect(answer(tiny, 'GET', '/api/pincodes/411001')).toMatchObject({ status: 200, body: { district: 'PUNE' } });
    expect(answer(tiny, 'GET', '/api/pincodes/41100')).toMatchObject({ status: 400 });
    expect(answer(tiny, 'GET', '/api/pincodes/999999')).toMatchObject({ status: 404 });
    expect(answer(tiny, 'GET', '/api/cities/Mumbai/pincodes')).toMatchObject({ status: 200, body: { count: 2, delivery: 1 } });
    expect(answer(tiny, 'GET', '/api/cities/Pnue/pincodes')).toMatchObject({ status: 404, body: { didYouMean: expect.arrayContaining(['PUNE']) } });
    expect(answer(tiny, 'GET', '/api/check?pincode=400001&city=Pune')).toMatchObject({ status: 200, body: { correct: false } });
    expect(answer(tiny, 'GET', '/api/check?pincode=400001')).toMatchObject({ status: 400 });
    expect(answer(tiny, 'PUT', '/api/pincodes/411001')).toMatchObject({ status: 405 });
    expect(answer(tiny, 'DELETE', '/api/pincodes/411001')).toMatchObject({ status: 405 });
    expect(answer(tiny, 'GET', '/api/health')).toMatchObject({ status: 200, body: { ok: true, pincodes: 9 } });
  });

  it('the same questions with the values in a JSON body (POST) - the same answers; a body that is no JSON, or lacks a value, said', () => {
    expect(answer(tiny, 'POST', '/api/check', '{"pincode": "400001", "city": "Pune"}')).toEqual(answer(tiny, 'GET', '/api/check?pincode=400001&city=Pune'));
    expect(answer(tiny, 'POST', '/api/cities/pincodes', '{"city": "Mumbai"}')).toEqual(answer(tiny, 'GET', '/api/cities/Mumbai/pincodes'));
    expect(answer(tiny, 'POST', '/api/pincodes', '{"pincode": 411001}')).toMatchObject({ status: 200, body: { district: 'PUNE' } }); // (a number too)
    expect(answer(tiny, 'POST', '/api/pincodes', '{"pincode": "999999"}')).toMatchObject({ status: 404 });
    expect(answer(tiny, 'POST', '/api/check', '{"pincode": "411001"}')).toMatchObject({ status: 400, body: { error: 'Give both the PIN code and the city - e.g. {"pincode": "411001", "city": "Pune"}' } });
    expect(answer(tiny, 'POST', '/api/check', 'pincode=411001')).toMatchObject({ status: 400, body: { error: expect.stringMatching(/^The body must be JSON/) } });
    expect(answer(tiny, 'POST', '/api/cities/pincodes', '{}')).toMatchObject({ status: 400 });
    expect(answer(tiny, 'POST', '/api/nothing', '{}')).toMatchObject({ status: 404 });
  });

  it('served on this computer only, and asked over HTTP by the old app', async () => {
    const api = await startPinApi(() => tiny, 47950);
    try {
      expect(api.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const client = pinClient(api.url);
      expect(await client.check('411001', 'pune')).toMatchObject({ correct: true, why: '411001 is in PUNE, MAHARASHTRA - pune.' });
      expect(await client.cityPins('Atlantis')).toMatchObject({ ok: false });
      expect(await client.cityPins('Mumbai')).toMatchObject({ ok: true, pincodes: ['400001', '400099'], delivery: 1 });
      // a body over HTTP, as Postman sends it
      const posted = await fetch(`${api.url}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pincode: '400001', city: 'Pune' }) });
      expect([posted.status, await posted.json()]).toEqual([200, expect.objectContaining({ correct: false, why: '400001 is in MUMBAI, MAHARASHTRA - not Pune.' })]);
      const big = await fetch(`${api.url}/api/check`, { method: 'POST', body: 'x'.repeat(20_000) });
      expect(big.status).toBe(413);
      // (a port in use: the next one)
      const second = await startPinApi(() => tiny, Number(api.url.split(':')[2]));
      expect(second.url).not.toBe(api.url);
      await second.close();
    } finally {
      await api.close();
    }
  });
});

// the list the old app ships, made from India Post's file: the cities the demo uses, and the big ones, found
const shipped = join(__dirname, '..', 'data', 'pincodes.json');
describe.runIf(existsSync(shipped))('the list the old app ships (India Post)', () => {
  const real = new PinDirectory(JSON.parse(readFileSync(shipped, 'utf8')) as PinData);
  it('the demo cities and their PIN codes check out; a state is no city', () => {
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
