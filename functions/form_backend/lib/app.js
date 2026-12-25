'use strict';
const rules = require('./rules');
const { readForm } = require('./body');
const { createSubmissions } = require('./submissions');

const { AppError } = rules;

function createHandler({ connect, forms, settings, now, log = console, mailTimeoutMs }) {
  const open = async (req) => createSubmissions({ store: await connect(req), settings, now, log, mailTimeoutMs });

  function checkOwner(req) {
    if (!settings.ownerKey) throw new Error('OWNER_KEY is missing or shorter than 24 characters');
    if (!rules.sameSecret(req.headers['x-owner-key'], settings.ownerKey)) throw new AppError(401, 'wrong_key', 'Wrong owner key');
  }

  async function submit(req, res, formId, form) {
    rules.checkOrigin(form, req.headers.origin);
    const input = await readForm(req);
    // A bot gets the normal answer, so it does not learn that it was noticed.
    if (!rules.isTrapped(input)) {
      const values = rules.validate(form, input);
      await (await open(req)).submit(formId, form, values, visitorIp(req));
    }
    if (!wantsPage(req)) return sendJson(res, 200, { ok: true });
    if (form.thanksUrl) {
      res.writeHead(303, { Location: form.thanksUrl, 'Cache-Control': 'no-store' });
      return res.end();
    }
    return sendPage(res, 200, 'Thank you', ['We have received your message.']);
  }

  return async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      const route = url.pathname.replace(/\/+$/, '');
      const [, formId, action] = /^\/forms\/([^/]+)(\/export\.csv)?$/.exec(route) || [];
      const form = formId && Object.hasOwn(forms, formId) ? forms[formId] : undefined;

      if (req.method === 'POST' && form && !action) return await submit(req, res, formId, form);
      if (req.method === 'GET' && action) {
        checkOwner(req);
        if (!form) throw new AppError(404, 'not_found', 'No such form');
        const { csv, until } = await (await open(req)).exportCsv(formId, form, readSince(url.searchParams.get('since')));
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${formId}.csv"`,
          'X-Export-Until': until,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(csv);
      }
      if (req.method === 'POST' && route === '/cleanup') {
        checkOwner(req);
        return sendJson(res, 200, await (await open(req)).cleanup());
      }
      throw new AppError(404, 'not_found', 'No such form');
    } catch (err) {
      const known = err instanceof AppError;
      // The SDK rejects with plain objects, so there may be no stack. Log chosen fields only.
      if (!known) log.error(`form_backend failed: ${(err && err.statusCode) || ''} ${(err && err.code) || ''} ${err && err.message}`);
      const { status, code, message, fields } = known ? err : { status: 500, code: 'server_error', message: 'Something went wrong. Please try again.' };
      if (!wantsPage(req)) return sendJson(res, status, { ok: false, error: code, message, ...(fields ? { fields } : {}) });
      const lines = Object.entries(fields || {}).map(([name, text]) => `${name}: ${text}`);
      return sendPage(res, status, message, [...lines, 'Use the back button of your browser to return to the form.']);
    }
  };
}

// Browsers ask for text/html when they send a plain form. fetch asks for anything.
const wantsPage = (req) => String(req.headers.accept || '').includes('text/html');

// Catalyst adds the address of the caller at the end of this header. Everything before
// it comes from the caller, who can write anything there. So use only the last entry.
const visitorIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim().slice(0, 100);

function readSince(value) {
  if (value === null) return 0;
  const time = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/.test(value) ? Date.parse(value) : NaN;
  if (!(time >= 0)) throw new AppError(400, 'bad_date', 'Write since as YYYY-MM-DD, or use the X-Export-Until value of an earlier export');
  return time;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function sendPage(res, status, title, lines) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body><main><h1>${escapeHtml(title)}</h1>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</main></body>
</html>
`);
}

module.exports = { createHandler };
