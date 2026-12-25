'use strict';
const http = require('node:http');
const { createFakeCatalyst, catalystHeaders } = require('../dev/fake-catalyst');
const { connect } = require('../functions/form_backend/lib/store');
const { createHandler } = require('../functions/form_backend/lib/app');
const { checkForms, readSettings } = require('../functions/form_backend/lib/rules');
const shipped = require('../functions/form_backend/forms');

const OWNER = 'test-owner-key-0123456789';
const SITE = 'https://www.example.com';

// The real function and the real SDK packages, against the fake.
async function start(t, { env = {}, forms = shipped, mailTimeoutMs } = {}) {
  const clock = { offset: 0 };
  const fake = createFakeCatalyst({ tables: require('../dev/schema') });
  await fake.start();
  const logs = [];
  const handler = createHandler({
    connect,
    forms: checkForms(forms),
    settings: readSettings({ OWNER_KEY: OWNER, MAIL_FROM: 'forms@example.com', MAIL_TO: 'owner@example.com', ...env }),
    now: () => Date.now() + clock.offset,
    log: { error: (line) => logs.push(line) },
    mailTimeoutMs,
  });
  const server = http.createServer((req, res) => {
    Object.assign(req.headers, catalystHeaders);
    handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fake.stop();
  });
  const url = `http://127.0.0.1:${server.address().port}`;

  return {
    fake, clock, logs, url,
    rows: () => fake.rows.Submissions,
    async json(form, body, headers = {}) {
      const res = await fetch(`${url}/forms/${form}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: SITE, ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    },
    // What a browser sends for a plain form.
    page: (form, fields, headers = {}) => fetch(`${url}/forms/${form}`, {
      method: 'POST', redirect: 'manual', headers: { Accept: 'text/html,*/*;q=0.8', Origin: SITE, ...headers }, body: new URLSearchParams(fields),
    }),
    async csv(form, query = '', key = OWNER) {
      clock.offset += 61000; // An export leaves out the last minute.
      const res = await fetch(`${url}/forms/${form}/export.csv${query}`, { headers: { 'x-owner-key': key } });
      // Not text(): that would drop the byte order mark.
      return { status: res.status, type: res.headers.get('content-type'), until: res.headers.get('x-export-until'), text: Buffer.from(await res.arrayBuffer()).toString('utf8') };
    },
  };
}

module.exports = { start, OWNER, SITE };
