# Form backend for static sites on Catalyst by Zoho

A small form backend on Catalyst by Zoho: contact, waitlist and feedback forms on a static site post to one function, which stores the answers, sends you an email and exports them as CSV.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

- Works with a plain HTML form and with `fetch`. No JavaScript is needed on your site.
- Each form has its own list of allowed sites, fields and limits, all in one file: `functions/form_backend/forms.js`.
- Spam trap, limits per visitor and per form, and no duplicate from a double click.
- The answer is stored first and emailed second, so a mail problem does not lose it.
- The CSV export is written so that a spreadsheet does not run an answer as a formula.

```
your site                    Catalyst
  form or fetch  -- POST ->  form_backend     Advanced I/O function, Node 24
                               1. origin, spam trap, field rules
                               2. RateLimits    Data Store
                               3. Submissions   Data Store
                               4. email to you  Mail
  you  -- GET export.csv ->  form_backend     needs your owner key
```

## Status

Tested on 25 December 2026. [RESULTS.md](RESULTS.md) has the commands and the answers.

- **Live, in the Development environment (India data centre):** plain, multipart and JSON submissions, a plain form sent from another site in a browser, refused origins, bad input, the spam trap, repeats, both limits with requests that arrive together, forged addresses, emoji, the CSV export, access without the key, and the cleanup.
- **Only locally:** 32 automated tests with the real `@zcatalyst` packages and a small fake of the Catalyst API (`dev/fake-catalyst.js`), including answers that get lost on the network and everything about email.
- **Not tested:** sending a real email (it was switched off), reading the answer with `fetch` after adding the site to Authorized Domains, the scheduled job in step 7 (its address was called by hand), the Production environment and other data centres.

Do the checks in step 6 before you rely on this.

## Quickest way

Give [PROMPT.md](PROMPT.md) to your coding agent.

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

It prints the addresses of the two example pages. Emails appear in the terminal. Data is in memory and is gone when you stop it.

## Set it up yourself

### 1. Tables

In the Catalyst console, open Data Store and create two tables.

`Submissions`

| Column | Type | Settings |
|---|---|---|
| `submission_key` | VarChar, 64 | **Is Unique**, mandatory |
| `owner_token` | VarChar, 32 | |
| `form_id` | VarChar, 50 | |
| `submitted_at` | BigInt | milliseconds since 1970 |
| `payload` | Text | the answers, as JSON |
| `notified` | VarChar, 10 | `yes`, `no`, or `off` |

`RateLimits`

| Column | Type | Settings |
|---|---|---|
| `bucket_key` | VarChar, 64 | **Is Unique**, mandatory |
| `hits` | BigInt | |
| `window_ends` | BigInt | milliseconds since 1970 |

Do not leave out **Is Unique**. It keeps repeats out, and the counter in `RateLimits` depends on it too, see [Limits](#limits).

For both, open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User`. The answers are personal data. Only the function should read them.

### 2. Email

In Mail, add and verify the address that sends the notifications. [Catalyst needs both the address and its domain to be verified](https://docs.catalyst.zoho.com/en/cloud-scale/help/mail/send-emails/).

### 3. Your forms

Edit `functions/form_backend/forms.js`. Replace the `example.com` addresses with your site, and change the fields. The comments in the file explain each option. The function checks the file when it starts, and a mistake is named in the log.

### 4. Settings

```bash
cp functions/form_backend/catalyst-config.example.json functions/form_backend/catalyst-config.json
node -p "crypto.randomBytes(24).toString('hex')"
```

Git ignores the copy, because it holds your key.

| Variable | Meaning |
|---|---|
| `OWNER_KEY` | Put the random value here. Whoever has it can read all answers. At least 24 characters |
| `MAIL_FROM` | The verified address |
| `MAIL_TO` | Where notifications go. Up to 10 addresses, separated by commas |

### 5. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy --only functions:form_backend
```

Check afterwards that the content of `catalyst.json` is unchanged. The deploy prints the address of the function.

Copy a page from `examples/` to your site, or change your own form:

```html
<form method="post" action="YOUR_FUNCTION_URL/forms/contact">
```

Keep the hidden `website` field from the examples. It is the spam trap.

**Only for `fetch`:** add your site to [Authorized Domains](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/whitelisting/authorized-domains/implementation/) with CORS switched on. That page is in the Authentication part of the console, and an authentication type has to be set up first. A plain HTML form does not need this.

### 6. Check it

1. Send the form from your site. The email must arrive, and the row must say `notified` = `yes`.
2. Send it 6 times within 10 minutes with different text. The sixth must be refused. If it is not, see the note about the visitor's address below.
3. Wait a minute, then download the export and open it.

### 7. Schedule the cleanup

Old counters in `RateLimits` do no harm, but they add up. In [Job Scheduling](https://docs.catalyst.zoho.com/en/job-scheduling/help/jobpool/introduction/), create a Webhook job pool and a cron that runs once a day:

- URL: `YOUR_FUNCTION_URL/cleanup`, method `POST`
- Header: `x-owner-key` with your owner key

## API

```bash
API=YOUR_FUNCTION_URL       # no slash at the end

# Send a form. JSON, URL-encoded and multipart bodies work.
curl -H 'Origin: https://www.example.com' -H 'Content-Type: application/json' $API/forms/waitlist \
  -d '{"email":"ann@example.com","company":"Zylker"}'
# {"ok":true}

# Export, all or from a date (UTC). -D - shows the headers.
curl -H "x-owner-key: YOUR_OWNER_KEY" "$API/forms/contact/export.csv" -D - -o contact.csv
curl -H "x-owner-key: YOUR_OWNER_KEY" "$API/forms/contact/export.csv?since=2026-12-01" -D - -o contact.csv
```

An export leaves out the last minute. To fetch only what is new, pass the `X-Export-Until` header of the last export as `since` in the next one.

A browser that sends a plain form gets a redirect to `thanksUrl`, or a small page. Everything else gets JSON.

| Status | Meaning |
|---|---|
| 200, 303 | Received. A repeat gets the same answer |
| 400, 413, 415 | The body cannot be read, is too large, or has an unknown field |
| 401 | Wrong owner key |
| 403 | This site is not in `allowedOrigins` |
| 404 | No such form |
| 422 | A field is missing or wrong. `fields` says which |
| 429 | Too many submissions. With `too_many` in the body it comes from this function, otherwise from Catalyst |

## Repeats

| Form | What counts as the same submission |
|---|---|
| With `uniqueBy` | The same value in that field, ever. The first one is kept |
| With an email address filled in | The same answers on the same day (UTC) |
| Without one | The same answers from the same IP address within 10 minutes |

A unique column decides, so this also holds for requests that arrive together. The SDK repeats an insert after a network error, and then the "duplicate" is the function's own row. Each row has a random `owner_token` to tell the two cases apart, so your email is still sent.

## Limits

By default, one address can send a form 5 times in 10 minutes, and a form takes 300 submissions an hour. Change this with `limits` in `forms.js`.

The function adds one to a counter and then compares the number that came back. A conditional UPDATE is not a lock; use an insert into a unique column, or count first and compare the returned number. Measured on 25 December 2026 in the Development environment: 25 calls at once against a limit of 5 let exactly 5 through, in each of 5 runs.

**Keep a unique column in this table: the counter depends on it.** The docs do not promise how overlapping updates behave.

## Things that can catch you out

- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, `npm install @zcatalyst/auth` without a version quietly installs 0.0.4. The versions here are pinned; keep them pinned.
- **The origin check stops other websites, not scripts.** Browsers set the `Origin` header honestly, but any script can write what it likes there. The limits and the spam trap are for those.
- **Use only the last address in `x-forwarded-for`.** Measured on 25 December 2026 in the Development environment: Catalyst keeps what the caller wrote there and adds the caller's address at the end. The first entry can be anything. No public Catalyst page that I found describes this, so check it with step 6. If you put a proxy or CDN in front, the last address is probably that one, and all visitors would share one limit.
- **An address is not a person.** Everybody behind one office network shares a limit, and somebody with many addresses gets around it. The limit per form still holds then, but a script can use it up and block real visitors until the next hour. If spam becomes a problem, add a CAPTCHA.
- **Row IDs are not in insertion order** (measured on 25 December 2026 in the Development environment). A new row can get a lower `ROWID` than an old one. So the export pages by `ROWID` only within a period that is already over, which is why it leaves out the last minute. Do not use `ROWID` to find new answers.
- **A deploy replaces the environment variables.** With `env_variables` in `catalyst-config.json`, variables that you added in the console are gone after a deploy (observed on the same day).
- **Limits use fixed windows.** Somebody can send 5 at the end of one window and 5 at the start of the next. After a network error, one submission can count twice, so a visitor may be stopped earlier. It never lets more through.
- **An email can arrive more than once.** The SDK also repeats a mail request after a broken connection.
- **`notified` = `no` means "not confirmed".** The email failed, took longer than 10 seconds, or was sent just before the function stopped. It is not sent again. The column is in the export, so look there.
- **`fetch` fails although the answer was stored.** The browser hides the response when your site is not in Authorized Domains with CORS on. Do not add `Access-Control-Allow-Origin` in the code as well: with the header twice, browsers refuse the answer.
- **A page with `Referrer-Policy: no-referrer` is refused.** Browsers then send `Origin: null`.
- **The export has a `'` in front of some answers.** That keeps a spreadsheet from running `=...` as a formula. Some spreadsheets show the character. If another program reads the file, remove it there. Do not trust an export again after a spreadsheet has saved it.
- **A waitlist answer does not say whether an address was there already.** With `notify: true`, the time it takes can give a hint. Nobody confirms the address either: anyone can enter anyone's email.
- **A large export can take too long.** The function has [30 seconds](https://docs.catalyst.zoho.com/en/serverless/help/functions/advanced-io/) by default. Use `since`.
- **There is no delete button.** If someone asks you to remove their data, delete the row in Data Store.

## When not to use this

If you need file uploads, a form designer, approvals or answers that start a workflow, use a form product such as Zoho Forms.

## Limits of Catalyst

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-cron-heartbeat](https://github.com/srinathpasupathi/catalyst-cron-heartbeat): get an alert when a scheduled job did not run
- [catalyst-feed-digest](https://github.com/srinathpasupathi/catalyst-feed-digest): read RSS and Atom feeds and make one digest a day
- [catalyst-scheduled-reports](https://github.com/srinathpasupathi/catalyst-scheduled-reports): email a daily or weekly report from a table, once per period
- [catalyst-uptime-monitor](https://github.com/srinathpasupathi/catalyst-uptime-monitor): check sites on a schedule and show a status page

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
