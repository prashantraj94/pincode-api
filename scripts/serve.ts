// Runs the API on this computer, for trying it before it goes online: npm start (then open the address it prints).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PinDirectory, type PinData } from '../src/lookup';
import { startPinApi } from '../src/server';

const dir = new PinDirectory(JSON.parse(readFileSync(join(__dirname, '..', 'data', 'pincodes.json'), 'utf8')) as PinData);
startPinApi(dir, Number(process.env.PORT ?? 8787)).then((api) => {
  console.log(`PIN code API (${dir.size} PIN codes) at ${api.url} - try ${api.url}/api/v1/pincodes/411001`);
  console.log('Press Ctrl+C to stop.');
});
