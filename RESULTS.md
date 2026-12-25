# Test results

Measured on 25 December 2026 in the Development environment of a Catalyst project, India data centre. These are observations from one morning, not guarantees.

| | |
|---|---|
| Function | Advanced I/O, `node24` |
| Packages | auth 1.0.1, datastore 1.0.0, mail 1.0.0 |
| Forms | The ones in `forms.js`, plus a local test site as an allowed origin |
| Email | Switched off. No email was sent |
| Tables | Columns and unique settings as in the README. The `App User` permissions were left at their defaults |
| Data | Made up |

For the header, emoji and counter tests, a test-only entry file sat beside the unchanged code. It is not in this repo.

## What the live tests changed

- **The limits were rewritten.** The function now counts first and compares the returned number afterwards, and the fake lets updates overlap. The table below is for this version.
- **The limit per visitor could be avoided with one header.** The first version read the first address in `x-forwarded-for`. That one comes from the caller.
- **Emoji are safe.** An earlier README said that Data Store can turn them into `?`. It did not, so the workaround is gone.

## The visitor's address

| Sent by the caller | What the function got in `x-forwarded-for` |
|---|---|
| Nothing | `CALLER` |
| `203.0.113.7` | `203.0.113.7, CALLER` |
| `203.0.113.7, 198.51.100.4` | `203.0.113.7, 198.51.100.4, CALLER` |

Is `CALLER` really the caller? Two callers on different networks gave two different addresses, and each stayed the same when repeated. It was not compared with a known address.

## Emoji

`👍🏽 é 日 𠮷` went into a VarChar and a Text column. The answer to the insert, a ZCQL query and `getRow` all gave it back unchanged.

## Submissions

```bash
curl -H 'Origin: https://www.example.com' -H 'Content-Type: application/json' $API/forms/contact \
  -d '{"name":"Ann","email":"ann@example.com","message":"Hello"}'
```

| Test | Answer |
|---|---|
| Plain form | 303 to `thanksUrl` |
| Multipart; JSON | 200 `{"ok":true}` |
| The same answers again | 200, stored once |
| 5 equal waitlist entries at once | All 200, stored once |
| Spam trap filled in | 200, nothing stored |
| Another site, `null`, `http` instead of `https`, no origin | 403 |
| Missing and wrong fields | 422 with the names of the fields |
| Unknown field, broken JSON | 400 |
| Plain text; 70,000 bytes; unknown form | 415; 413; 404 |

## Limits

| Test | Runs | Result |
|---|---|---|
| 25 counts at once in one function, limit 5 | 5 | 5 allowed, 20 refused, counter at 25 |
| 12 submissions at once over HTTP, each with another forged address | 1 | 5 accepted, 7 refused with 429 |
| 7 submissions one after the other | 1 | 5 accepted, 2 refused with 429 |

## Browser, from another site

- **Plain form** (`examples/contact.html`): stored, and the browser went to the thanks page.
- **`fetch`** (`examples/waitlist.html`), site not in Authorized Domains: stored, but the browser hid the answer (`No 'Access-Control-Allow-Origin' header`), and the page said that it did not work.
- **`fetch` with the site in Authorized Domains:** not tested.

## Export

```bash
curl -H "x-owner-key: $KEY" $API/forms/feedback/export.csv
```

```text
"submitted_at","rating","comment","may_contact","email","notified"
"2026-12-25T03:48:07.212Z","5","'=HYPERLINK(""http://x.example"",""y"")","yes","","no"
"2026-12-25T03:48:07.353Z","4","'-2+3 ""quoted"", comma; '=1","no","","no"
```

| Test | Answer |
|---|---|
| Export and cleanup with no key, an empty key, a wrong key, a key without its last character | 401 |
| Key in the address instead of the header | 401 |
| `since` in the future; `since` with SQL in it | 200 with no rows; 400 |
| Cleanup with counters made old by hand | Removed them |

The file was not opened in a spreadsheet program. An export of more than one page was only tested locally.
