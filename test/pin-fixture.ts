// A few PIN codes, as India Post's list has them, for tests that need the PIN code API without the whole list.
import { PinDirectory, type PinData } from '../src/lookup';
import { directClient } from '../src/server';

export const TINY_PINS: PinData = {
  source: 'test',
  made: '2026-11-30',
  offices: 9,
  pins: {
    '400001': { d: 'MUMBAI', s: 'MAHARASHTRA', o: ['Mumbai G.P.O.', 'Elephanta Caves'], dl: true },
    '400099': { d: 'MUMBAI SUBURBAN', s: 'MAHARASHTRA', o: ['Sahar P&T Colony'], dl: false },
    '411001': { d: 'PUNE', s: 'MAHARASHTRA', o: ['Pune City'], dl: true },
    '110047': { d: 'SOUTH', s: 'DELHI', o: ['Mehrauli'], dl: true },
    '110001': { d: 'NEW DELHI', s: 'DELHI', o: ['Parliament Street'], dl: true },
    '380001': { d: 'AHMADABAD', s: 'GUJARAT', o: ['Ahmedabad G.P.O.'], dl: true },
    '395003': { d: 'SURAT', s: 'GUJARAT', o: ['Surat City'], dl: true },
    '834001': { d: 'RANCHI', s: 'JHARKHAND', o: ['Ranchi G.P.O.'], dl: true },
    '263642': { d: 'BAGESHWAR', s: 'UTTARAKHAND', o: ['Bageshwar'], dl: true },
  },
};

export const tinyPins = () => directClient(new PinDirectory(TINY_PINS));
