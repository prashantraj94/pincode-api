# PIN code API: a personal, public, free project

A public REST API for Indian PIN codes, built for fun and learning. It is the owner's **personal** project. It is not
for an employer and not tied to any company.

## Where it came from

The code started on 2026-11-30 as a local-only API inside another of the owner's projects. Now it stands alone.

- `src/lookup.ts`: `PinDirectory`, the lookup itself. Every question must stay well under 10 ms CPU (free Workers
  limit): indexes are built in the constructor, never by scanning all offices per request. `lookup(pin)`, `cityPins(city)`, `check(pin, city)`,
  `suggest()` ("did you mean"), city aliases (Bombay→Mumbai, Bangalore, Ahmedabad→AHMADABAD, Vizag…), small states as
  cities (Delhi, Chandigarh, Goa, Puducherry; ≤200 PINs), `delivery` (PINs where post is delivered).
- `src/api.ts`: `answer(dir, method, url, body)`, the routes as a pure function (no Node). The core.
- `src/worker.ts`: the Cloudflare Worker: HTTPS only (403 on http), CORS, API keys, rate limit, then `answer()`.
  Its main module may export only the handler and Durable Object classes; shared helpers live in `src/keys.ts`.
- `src/keys.ts`: limits (30/min per IP without a key, IPv6 per /64; 120/min per key), the key hash, and `Counter`,
  the rate-limit Durable Object (one per Cloudflare data centre, counts in memory). Do NOT go back to Cloudflare's
  ratelimits binding or an in-Worker counter: on the live API both let 100 requests in 6 s through (each request may
  run on a different machine). One worldwide or per-continent counter added ~250 ms per request. All tried 2026-11-30.
- `scripts/keys.ts`: `npm run key:new -- "Name"` (shown once; only its SHA-256 is stored, KV namespace KEYS),
  `key:list`, `key:off -- <id>`, `key:on -- <id>`. A switched-off key stops within ~2 minutes.
  `KEYS_REQUIRED` in `wrangler.jsonc` vars: "true" makes keys required. npm scripts must start with `node`, not a
  `.cmd` (esbuild), or Windows npm double-escapes arguments ("^Ravi's^ app^"). Data bundled in
  Data bundled in (905 KB gzipped). `wrangler.jsonc` holds its settings. `npm run dev` / `npm run deploy`.
- `src/server.ts` + `scripts/serve.ts`: a Node server on 127.0.0.1 for trying it locally (`npm start`).
- `data/pincodes.json`: 3.2 MB, 19,586 PIN codes from 1,65,627 post offices. Format:
  `{source, made, offices, pins: {pin: {d: district, s: state, o: [offices], dl: delivered?}}}`.
- `scripts/build-pincodes.ts` + `scripts/zip.ts`: rebuild the data from India Post's Excel file
  (`npm run build:data -- "<path to Pin Code.xlsx>"`). The owner's copy was at
  `C:\Users\you\Desktop\Pin Code.xlsx`.
- `test/`: the existing tests. Some still mention the old app by name; reword them.

Endpoints (every address starts with `/api/v1`, decided by the owner 2026-11-30; `BASE` in `src/server.ts`):
- POST `/api/v1/check {"pincode": "411001", "city": "Pune"}` is the main one; `state` works instead of or with
  `city` (added 2026-12-01 at the owner's request; state aliases in `STATE_ALIASES`, "NA" states filled by 3-digit
  area in `fillMissingStates`, marked `stateInferred`). The owner wants values in the JSON body
  for POST. Also POST `/api/v1/pincodes {pincode}` and `/api/v1/cities/pincodes {city}`.
- GET (same answers): `/api/v1/pincodes/{pin}`, `/api/v1/cities/{city}/pincodes`, `/api/v1/check?pincode=&city=`,
  `/api/v1/health`.
- Body limit 10 KB (413). Other methods get 405.

## Live

- Code: **https://github.com/prashantraj94/pincode-api** (created by the owner 2026-12-01 as private; prepared for PUBLIC on 2026-12-02 for the owner's job search:
  history cleaned of personal paths and the old app, MIT licence, README "How it's built" + "Built with AI"). Commits use the
  owner's GitHub noreply email (set in this repo's git config); keep it that way. Everything pushed is
  public: no personal paths, emails or notes meant only for Claude.
- **https://pincode-api.pinlookup.workers.dev** (first deployed 2026-11-30). Cloudflare account subdomain `pinlookup`,
  chosen by the owner (the account's auto-made name contained the owner's name; never use that one).
- `npm run deploy` publishes (owner signed in with `npx wrangler login`). Worker startup time on deploy: ~300 ms (limit
  1 s); watch it if the data or the indexes grow.
- Testing from this machine: it reaches Cloudflare by IPv6 (via EWR) and IPv4 (via SIN), i.e. as two callers with
  separate limits; use `curl -6` for rate-limit checks. ~0.7 s per request here is network; the Worker takes ~15 ms.

## The plan (agreed 2026-11-30)

1. (done) Make it standalone. Remove the old app's comments and wording. Keep `answer()` as the core.
2. (done 2026-11-30) Host it on **Cloudflare Workers, free plan** (about 100k requests/day). The data is bundled in, or put in KV/R2 if
   it is too big for the script limit. Stay on free plans and add no paid services without asking the owner. A custom
   domain is optional and comes later; the owner buys it.
3. (done 2026-11-30; owner chose: no-key use allowed at a lower rate, owner makes the keys) Protection for a public URL:
   - HTTPS (Cloudflare provides it);
   - free API keys, which can be switched off;
   - a rate limit per key/IP;
   - `/api/v1` in the address (done);
   - CORS for browser use;
   - clear JSON errors.
4. (done 2026-12-01: `credit` field + `x-data-credit` header on every answer via `withCredit()` in `src/api.ts`;
   README.md; licence page is https://www.data.gov.in/Godl) **Credit the data in every answer and in the docs:** "India Post, via data.gov.in, Government Open Data License -
   India". The licence requires attribution.
5. (done 2026-12-01: `npm run docs` -> docs/openapi.json + docs/pincode-api.postman_collection.json (v2.1, for the
   Import button), made by scripts/docs.ts from real answers; test/docs.test.ts keeps them current; GET / on the Worker
   is a Swagger UI page, GET /api/v1/openapi.json the spec) Docs: an OpenAPI spec and a Postman collection with examples, including error answers.
6. (done 2026-12-02: `npm run check:live`) Tests pass locally, then one live check after deploy.
7. (done 2026-12-02: docs/UPDATING-DATA.md; trial rebuild from the owner's Excel gave identical data; `npm run
   check:live` checks the live API, `-- --limit` also the rate limit) Keeping the data current: a documented re-run of `build:data` when India Post updates the directory.

## Rules

- **No employer or other company names, products, URLs or emails anywhere.** That covers code, docs, test data and
  commit messages. India Post data is the only data source; never add another.
- Never commit secrets: Cloudflare tokens, API keys, `.dev.vars`, `.env`.
- The owner is not a professional coder. Explain steps in plain words, say what is being done, and ask before
  anything that costs money or publishes something.
- Commit and push tested work without asking, once a GitHub repo exists. Ask the owner before creating a public repo.
