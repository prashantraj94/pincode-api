# Updating the PIN code data

India Post now and then publishes a new version of its PIN code directory. This is how to bring the API up to date.
It takes about 10 minutes, and costs nothing.

## When

- About every few months, or when you hear of new or changed PIN codes.
- To see the date of the data the API uses now, open
  https://pincode-api.pinlookup.workers.dev/api/v1/health and look at `made` (the day the data was last built).

## 1. Download the new file

1. Go to https://www.data.gov.in and search for **"All India Pincode Directory"** (published by the Department of
   Posts).
2. Download it as **Excel (.xlsx)**. Save it, for example, as `C:\Users\you\Desktop\Pin Code.xlsx`
   (replacing the old one is fine: the data the API uses is kept in the project, not in this file).

The file must have these columns: `officename`, `pincode`, `district`, `statename`, `delivery`. If India Post renames
one, step 2 stops with a message naming the missing column; then ask for help to adjust `scripts/build-pincodes.ts`.

## 2. Rebuild the data

Open the project in VS Code and, in the terminal (in the `pincode-api` folder), run:

```
npm run build:data -- "C:\Users\you\Desktop\Pin Code.xlsx"
```

It takes a few seconds and ends with a line like:

```
165627 post offices, 19586 PIN codes (0 rows without a PIN code skipped) -> ...\data\pincodes.json
```

Check that the numbers look sensible: about the same as before, or a little more. If the PIN codes drop a lot (say
under 19,000), something is wrong with the file: stop here and undo with `git checkout -- data/pincodes.json`.

## 3. Update the docs and test

```
npm run docs
npm test
```

`npm run docs` remakes the example answers in the docs from the new data. `npm test` must end with all tests
**passed**. If a test fails, the new data answers a well-known question differently (for example a PIN code moved
district): stop here and ask for help before going on.

## 4. Put it online

```
npm run deploy
```

Look for `Worker Startup Time` in the output: it must stay under 1000 ms (it is about 300 ms now). If the data has
grown a lot and it gets close, ask for help.

## 5. Check the live API

```
npm run check:live
```

Every line must say **PASS**, and the `made` date in the first lines must be today's.

## 6. Save it

```
git add -A
git commit -m "Update the PIN code data from India Post (<month year>)"
git push
```

## If something goes wrong after deploying

**Quickest: put the previous version back online** (it takes a few seconds; your files stay as they are):

```
npx wrangler rollback
```

(The same is in the Cloudflare dashboard: Workers & Pages, pincode-api, Deployments, roll back.)

**Then undo the files:**

- Not yet saved with `git commit`: `git checkout -- data/pincodes.json docs/`
- Already saved: `git revert HEAD` (makes a new commit that undoes it), then `git push`
