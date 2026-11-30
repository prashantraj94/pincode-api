// The PIN code list the old app checks against, made from India Post's directory (the Excel file from the Government's open
// data site: circlename, regionname, divisionname, officename, pincode, officetype, delivery, district, statename,
// latitude, longitude - one row per post office). Kept small: each PIN code once, with its district, state and offices.
//
// Run again when a newer file is downloaded:
//   npx esbuild scripts/build-pincodes.ts --bundle --platform=node --outfile=out/build-pincodes.cjs
//   node out/build-pincodes.cjs "C:\path\to\Pin Code.xlsx"
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ZipReader } from './zip';
import type { PinData } from '../src/lookup';

const file = process.argv[2];
if (!file) throw new Error('Give the Excel file: node out/build-pincodes.cjs "Pin Code.xlsx"');
const zip = new ZipReader(readFileSync(file), { maxEntries: 100, maxEntryBytes: 1024 ** 3, maxTotalBytes: 2 * 1024 ** 3 });

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
const tidy = (s: string) => decode(s).replace(/\s+/g, ' ').trim();

// shared strings: a cell of type "s" holds an index into this list
const shared: string[] = [];
for (const m of (zip.text('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)) {
  shared.push(tidy(Array.from(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g), (t) => t[1]).join('')));
}
const sheet = zip.text('xl/worksheets/sheet1.xml') ?? '';
const col = (ref: string) => ref.replace(/\d+/g, '').split('').reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

let header: string[] = [];
const pins: PinData['pins'] = {};
let rows = 0;
let skipped = 0;
for (const r of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
  const cells: string[] = [];
  for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const v = /<v>([\s\S]*?)<\/v>/.exec(c[3] ?? '')?.[1] ?? /<t[^>]*>([\s\S]*?)<\/t>/.exec(c[3] ?? '')?.[1] ?? '';
    cells[col(c[1])] = / t="s"/.test(c[2]) ? (shared[Number(v)] ?? '') : tidy(v);
  }
  if (!header.length) {
    header = cells.map((h) => (h ?? '').toLowerCase());
    for (const need of ['officename', 'pincode', 'district', 'statename', 'delivery']) if (!header.includes(need)) throw new Error(`The file has no "${need}" column.`);
    continue;
  }
  const at = (name: string) => cells[header.indexOf(name)] ?? '';
  const pin = at('pincode').replace(/\.0+$/, '');
  if (!/^[1-9]\d{5}$/.test(pin)) {
    skipped++;
    continue;
  }
  rows++;
  const [district, state] = [at('district'), at('statename')].map((s) => s.toUpperCase());
  const office = at('officename').replace(/\s+(B\.?O|S\.?O|H\.?O|G\.?P\.?O)\.?$/i, '').trim();
  const p = (pins[pin] ??= { d: district, s: state, o: [], dl: false });
  if (office && !p.o.includes(office)) p.o.push(office);
  if (/^delivery$/i.test(at('delivery'))) p.dl = true;
}
const out: PinData = { source: 'India Post - All India Pincode Directory (data.gov.in, Government Open Data License - India)', made: new Date().toISOString().slice(0, 10), offices: rows, pins };
mkdirSync(join(__dirname, '..', 'data'), { recursive: true });
const target = join(__dirname, '..', 'data', 'pincodes.json');
writeFileSync(target, JSON.stringify(out));
console.log(`${rows} post offices, ${Object.keys(pins).length} PIN codes (${skipped} rows without a PIN code skipped) -> ${target}`);
