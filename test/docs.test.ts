// The docs are made from real answers (scripts/docs.ts). They must match the API as it is: run `npm run docs` after
// changing an answer, and these tests pass again.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import SwaggerParser from '@apidevtools/swagger-parser';
import { buildDocs, CASES } from '../scripts/docs';

const saved = (f: string) => JSON.parse(readFileSync(join(__dirname, '..', 'docs', f), 'utf8'));

describe('the docs', () => {
  it('every example is a real answer, and the saved files are up to date (if not: npm run docs)', async () => {
    const { openapi, postman } = await buildDocs(); // (throws if an example no longer gets its status)
    expect(saved('openapi.json')).toEqual(JSON.parse(JSON.stringify(openapi)));
    expect(saved('pincode-api.postman_collection.json')).toEqual(JSON.parse(JSON.stringify(postman)));
  });

  it('the OpenAPI spec is valid', async () => {
    await expect(SwaggerParser.validate(join(__dirname, '..', 'docs', 'openapi.json'))).resolves.toBeTruthy();
  });

  it('the Postman collection has every request, and each error kind as an example', () => {
    const coll = saved('pincode-api.postman_collection.json');
    const items = coll.item.flatMap((f: { item: unknown[] }) => f.item) as { name: string; response: { code: number }[] }[];
    expect(items.length).toBe(CASES.filter((c) => !c.exampleOnly).length);
    const codes = new Set(items.flatMap((i) => i.response.map((r) => r.code)));
    for (const code of [200, 400, 401, 403, 404, 405, 413, 429]) expect(codes, String(code)).toContain(code);
  });
});
