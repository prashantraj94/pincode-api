# PIN code API (India)

A free, public REST API for India's PIN codes: look up a PIN code, list a city's PIN codes, and check whether a PIN
code belongs to a city or a state. Live, documented and tested, running on Cloudflare's free plan.

**Base address:** `https://pincode-api.pinlookup.workers.dev/api/v1`

- **Docs (try it in the browser):** https://pincode-api.pinlookup.workers.dev
- **OpenAPI spec:** https://pincode-api.pinlookup.workers.dev/api/v1/openapi.json (also [docs/openapi.json](docs/openapi.json))
- **Postman collection:** [docs/pincode-api.postman_collection.json](docs/pincode-api.postman_collection.json): in
  Postman, Import, then pick the file. Every request is ready to send, with saved example answers (errors included).

## How it's built

- **TypeScript on Cloudflare Workers**, no database. A build script condenses India Post's directory (1,65,627 post
  offices in an Excel file) into 19,586 PIN codes, bundled with the Worker and indexed in memory at start-up. Each
  answer takes well under a millisecond.
- **One core, several hosts:** `answer()` ([src/api.ts](src/api.ts)) is the whole API as a pure function. The Worker
  ([src/worker.ts](src/worker.ts)) adds HTTPS only, CORS, API keys and the rate limit; a small Node server runs it
  locally.
- **Rate limiting, measured:** Cloudflare's built-in rate limiter and an in-memory counter both let 100 requests in
  6 seconds through on the live API, because requests are spread over many machines. One global Durable Object fixed
  that but added ~250 ms per request. The final design is one Durable Object counter per Cloudflare data centre:
  exact, and the Worker stays at ~15 ms. IPv6 callers are counted per /64 network.
- **Fits the free plan's 10 ms CPU limit:** searching 1.6 lakh post-office names took ~38 ms per request; a sorted
  index with binary search brought it to ~0.1 ms, checked to give identical answers on 1,607 names.
- **API keys** are made by the owner (`npm run key:new`); only their SHA-256 hashes are stored (Cloudflare KV), and
  each can be switched off.
- **Data quality:** India Post gives no state for 120 PIN codes; 118 get the state of their 3-digit sorting area
  (where at least 95% agree), marked `stateInferred`; the other 2 stay unknown rather than guessed.
- **Docs from real answers:** [scripts/docs.ts](scripts/docs.ts) sends 27 example requests (errors included) to the
  Worker and writes the OpenAPI 3.1 spec and the Postman collection; a test fails if they drift from the API.
- **Tests:** 30 Vitest tests (lookups, every error, keys, limits, docs, terms) and `npm run check:live`, 29 checks
  against the live API.

### Built with AI

I set the goals and made the product decisions (the endpoints, values in POST bodies, the state check, how keys are
given out, privacy and terms), and reviewed and tested each step. The code was written with
[Claude Code](https://claude.com/claude-code), Anthropic's AI coding assistant, as a pair programmer: commits are
marked `Co-Authored-By: Claude`, and [CLAUDE.md](CLAUDE.md) is the working brief it followed.

### Run it yourself

```sh
npm install
npm test          # 30 tests
npm start         # the API on http://127.0.0.1:8787
npm run dev       # the Worker locally, as Cloudflare runs it
```

Deploying needs a Cloudflare account (`npx wrangler login`, then `npm run deploy`).

## Data credit

PIN code data: **India Post, via data.gov.in, Government Open Data License - India**
([licence](https://www.data.gov.in/Godl)). Every answer carries this credit in a `credit` field and an
`x-data-credit` header. If you show or pass on the data, keep the credit with it.

## Examples

Check that a PIN code is in a city (values in the JSON body):

```sh
curl -X POST https://pincode-api.pinlookup.workers.dev/api/v1/check \
  -H "content-type: application/json" \
  -d '{"pincode": "411001", "city": "Pune"}'
```

```json
{"pincode":"411001","city":"Pune","correct":true,"district":"PUNE","state":"MAHARASHTRA","why":"411001 is in PUNE, MAHARASHTRA - Pune.","credit":"India Post, via data.gov.in, Government Open Data License - India"}
```

| What | POST (JSON body) | GET (same answer) |
|---|---|---|
| A PIN code's district, state, post offices | `/pincodes` `{"pincode": "411001"}` | `/pincodes/411001` |
| A city's PIN codes (delivery ones first) | `/cities/pincodes` `{"city": "Mumbai"}` | `/cities/Mumbai/pincodes` |
| Is the PIN code in the city? | `/check` `{"pincode": "411001", "city": "Pune"}` | `/check?pincode=411001&city=Pune` |
| Is the PIN code in the state? | `/check` `{"pincode": "380001", "state": "Gujarat"}` | `/check?pincode=380001&state=Gujarat` |
| Both at once | `/check` `{"pincode": "411001", "city": "Pune", "state": "Maharashtra"}` | `/check?pincode=411001&city=Pune&state=Maharashtra` |
| The data's source, date and size | | `/health` |

States can be given by their old names and short forms too (Orissa, J&K, UP, TN, WB...). With both a city and a
state, the answer also has `cityCorrect` and `stateCorrect`. A name that is not found comes with `didYouMean`.

India Post's file gives no state for about 120 special PIN codes (e.g. `121999`, NDC Faridabad). For 118 of them the
state is taken from the other PIN codes in the same area (same first 3 digits), and the answer says
`"stateInferred": true`; the other 2 stay `"NA"`.

## API keys and limits

- Without a key: 30 requests a minute per IP address.
- With a key (header `x-api-key: pk_...`): 120 requests a minute. Keys are free: **[request one here](https://forms.gle/HoiDg3L7fFRSc1Mv5)**.
- HTTPS only. CORS is open, so web pages can call the API from the browser.

## Errors

Errors are JSON: `{"error": "what went wrong and what to do", "credit": "..."}`.

| Status | Meaning |
|---|---|
| 400 | A value is missing or wrong (e.g. a PIN code is 6 digits, not starting with 0) |
| 401 | The API key is not valid |
| 403 | Plain http (use https), or the API key has been switched off |
| 404 | No such PIN code, city or address (a city not found comes with `didYouMean`) |
| 405 | Only GET and POST |
| 413 | The body is over 10 KB |
| 429 | Too many requests: wait a minute (`Retry-After: 60`) |

## Terms of use

1. Free, and provided as is: there is no promise that the API or its data is correct, complete, up to date or always available. It may change, be limited or stop at any time.
2. The data is India Post's PIN code directory, published on data.gov.in under the Government Open Data License - India. It can have mistakes and gaps (for example, a few states are filled in by the API and marked stateInferred). Check it before relying on it for anything important.
3. Keep the credit: when you show or pass on the data, keep "India Post, via data.gov.in, Government Open Data License - India" with it.
4. Use it fairly: stay within the rate limits and do not try to get around them (for example with many addresses or many keys). Keys can be switched off, and access blocked, if the API is misused.
5. Privacy: the API asks for no personal data. To run it, Cloudflare keeps basic request logs for a few days, and the rate limit counts requests per IP address in memory for one minute. Answers to the API key form go only to the owner and are used only to handle the request.
6. The owner is not responsible for any loss or damage from using the API or its data.
7. These terms may be updated here. Using the API means accepting the terms shown at the time.

## Updating the data

When India Post publishes a new directory: see [docs/UPDATING-DATA.md](docs/UPDATING-DATA.md) (download, `npm run build:data`,
`npm run docs`, `npm test`, `npm run deploy`, `npm run check:live`).

## Keeping the docs right

The spec and the Postman collection are made from real answers: `npm run docs` sends every example to the API code
and writes what comes back. `npm test` fails when they are out of date. After changing an answer: `npm run docs`,
`npm test`, `npm run deploy`.

## Licence

The code is under the [MIT licence](LICENSE). The PIN code data is India Post's, via data.gov.in, under the
[Government Open Data License - India](https://www.data.gov.in/Godl).
