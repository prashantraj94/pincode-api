// API keys for the live API (Cloudflare KV namespace KEYS). Run from the project folder, signed in to Cloudflare:
//
//   npm run key:new -- "Ravi's weather app"   make a key; it is shown ONCE (only its hash is stored) - send it to Ravi
//   npm run key:list                           every key: its id, name, date, on/off
//   npm run key:off -- k_3f9a1c                switch a key off (it stops working within about 2 minutes)
//   npm run key:on -- k_3f9a1c                 switch it back on
//
// (The npm scripts start with `node`, not `esbuild`: on Windows, a script that starts with a .cmd file gets its
// arguments escaped twice, and a name like "Ravi's app" arrives as "^Ravi's^ app^".)
//
// Each key is stored as "key:<sha-256 of the key>" -> {id, name, created, active}, with the same record as its metadata
// so that listing needs no extra reads.
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

interface KeyRecord {
  id: string;
  name: string;
  created: string;
  active: boolean;
}

const wrangler = (...args: string[]): string => {
  const bin = join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const r = spawnSync(process.execPath, [bin, 'kv', 'key', ...args, '--binding', 'KEYS', '--remote'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`wrangler failed:\n${r.stderr || r.stdout}`);
  return r.stdout;
};

const put = (hash: string, rec: KeyRecord) => wrangler('put', `key:${hash}`, JSON.stringify(rec), '--metadata', JSON.stringify(rec));

const list = (): { hash: string; rec: KeyRecord }[] => {
  const out = wrangler('list', '--prefix', 'key:');
  const rows = JSON.parse(out.slice(out.indexOf('['))) as { name: string; metadata?: KeyRecord }[];
  return rows.filter((r) => r.metadata).map((r) => ({ hash: r.name.slice('key:'.length), rec: r.metadata! }));
};

const switchKey = (id: string | undefined, active: boolean) => {
  const found = list().find((k) => k.rec.id === id);
  if (!found) throw new Error(`No key with id "${id}". See them with: npm run key:list`);
  put(found.hash, { ...found.rec, active });
  console.log(`${found.rec.id} (${found.rec.name}) is now ${active ? 'ON' : 'OFF'}. It takes effect within about 2 minutes.`);
};

const [command, ...rest] = process.argv.slice(2);
if (command === 'new') {
  const name = rest.join(' ').trim();
  if (!name) throw new Error('Give the key a name, e.g.: npm run key:new -- "Ravi\'s weather app"');
  const key = `pk_${randomBytes(24).toString('base64url')}`;
  const rec: KeyRecord = { id: `k_${randomBytes(3).toString('hex')}`, name, created: new Date().toISOString().slice(0, 10), active: true };
  put(createHash('sha256').update(key).digest('hex'), rec);
  console.log(`New API key for "${name}" (id ${rec.id}):\n\n  ${key}\n\nCopy it now: it is not stored and cannot be shown again. Send it in the x-api-key header.`);
} else if (command === 'list') {
  const keys = list();
  if (!keys.length) console.log('No API keys yet. Make one with: npm run key:new -- "Name"');
  for (const { rec } of keys) console.log(`${rec.id}  ${rec.active ? 'ON ' : 'OFF'}  ${rec.created}  ${rec.name}`);
} else if (command === 'off' || command === 'on') {
  switchKey(rest[0], command === 'on');
} else {
  console.log('Use: npm run key:new -- "Name" | npm run key:list | npm run key:off -- <id> | npm run key:on -- <id>');
}
