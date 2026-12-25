# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Form backend for static sites on Catalyst by Zoho. One Advanced I/O function, two Data Store tables, Catalyst Mail.

## Layout

- `functions/form_backend/forms.js`: the forms. Most changes belong here
- `functions/form_backend/lib/rules.js`: field rules, duplicate keys, limits, email text. No I/O
- `functions/form_backend/lib/csv.js`: safe CSV
- `functions/form_backend/lib/body.js`: reads URL-encoded, multipart and JSON bodies
- `functions/form_backend/lib/submissions.js`: submit, export, cleanup
- `functions/form_backend/lib/store.js`: the only file with Catalyst SDK calls
- `functions/form_backend/lib/app.js`: routes, owner key, answers
- `examples/`: pages to copy to a site
- `dev/`: fake Catalyst API, table schema and local server, never deployed

## Commands

- `npm run setup`: install the function
- `npm test`: 32 tests
- `npm run dev`: example pages on port 3000, function on port 3001
- `catalyst deploy --only functions:form_backend`: ask the user first

## Catalyst facts this code relies on

- Use the pinned `@zcatalyst/*` versions, Node 22 or later, stack `node24`. On Node 20 an unpinned install silently gives 0.0.x.
- Do not add `zcatalyst-sdk-node`. It has been [deprecated since 1 October 2026](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Pass `scope` to every `zcAuth.init`. Always pass the app to the service class, so calls run with the scope you chose.
- The mail package exports `Mail`. `sendMail` takes `from_email`, `to_email`, `subject`, `content`, `html_mode` and `reply_to`.
- The SDK repeats a request after a network error, writes and emails included.
- A duplicate in a unique column rejects with `code: 'DUPLICATE_VALUE'`. Failed calls reject with plain objects, not an `Error`. Log chosen fields only, never the whole error.
- ZCQL has no bind parameters here. Only values that pass `text()`, `int()` or `rowNumber()` in `store.js` may go into a query. Answers go in with `insertRow` only.
- A conditional UPDATE is not a lock; use an insert into a unique column, or count first and compare the returned number.
- Keep a unique column in `RateLimits`: the counter depends on it.
- ZCQL `=` ignores upper and lower case, a unique column does not. Form IDs are lower case, and the other keys are lower-case hex.
- Catalyst adds the caller's address at the end of `x-forwarded-for`. Everything before it can be forged.
- A SELECT returns at most 300 rows by default. The export pages by `ROWID`, which is not in insertion order, so it reads only a period that ended a minute ago.
- Numbers come back as text. `ROWID` is too long for a JavaScript number.
- Do not set CORS headers in the function. Authorized Domains in the console does that.
- The functions folder in `catalyst.json` is set with `source`.

## Do not change

- `submission_key` and `bucket_key` stay unique.
- `countHit` adds one first and compares the returned number afterwards.
- `visitorIp` takes the last address, not the first.
- Store first, email second. A mail error never becomes an error for the visitor.
- Nothing a visitor typed goes into the email subject, and `html_mode` stays `false`.
- Keep the upper time limit of the export.
- Every CSV cell goes through `cell()`.
- The spam trap and a repeated waitlist address get the normal answer.
- Export and cleanup need the owner key. Never log the key, answers or addresses.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
