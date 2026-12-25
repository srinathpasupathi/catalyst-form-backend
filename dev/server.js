'use strict';
// Runs the real function with a fake Catalyst, and the example pages on another
// port, so that the browser sees two different sites. Data is in memory.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createFakeCatalyst, catalystHeaders } = require('./fake-catalyst');

const sitePort = Number(process.env.PORT || 3000);
const apiPort = sitePort + 1;
const site = `http://127.0.0.1:${sitePort}`;
const api = `http://127.0.0.1:${apiPort}/server/form_backend`;
process.env.OWNER_KEY ||= 'local-owner-key-not-for-real-use';
process.env.MAIL_FROM ||= 'forms@example.com';
process.env.MAIL_TO ||= 'owner@example.com';

async function main() {
  const fake = createFakeCatalyst({ tables: require('./schema') });
  await fake.start();
  const forms = require('../functions/form_backend/forms');
  for (const form of Object.values(forms)) {
    form.allowedOrigins = [site];
    delete form.thanksUrl;
  }
  const handler = require('../functions/form_backend');

  http.createServer(async (req, res) => {
    // Stands in for Authorized Domains in the Catalyst console. Do not copy this
    // into the function: the browser would get the header twice.
    if (req.headers.origin === site) {
      res.setHeader('Access-Control-Allow-Origin', site);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') return res.end();
    req.url = req.url.replace('/server/form_backend', '') || '/';
    Object.assign(req.headers, catalystHeaders, { 'x-forwarded-for': req.socket.remoteAddress });
    const mails = fake.mails.length;
    await handler(req, res);
    for (const mail of fake.mails.slice(mails)) console.log(`\nEmail to ${mail.to_email}: ${mail.subject}\n${mail.content}\n`);
    return undefined;
  }).listen(apiPort, '127.0.0.1');

  http.createServer((req, res) => {
    const name = req.url === '/' ? 'contact.html' : path.basename(new URL(req.url, site).pathname);
    const file = path.join(__dirname, '..', 'examples', name);
    if (!name.endsWith('.html') || !fs.existsSync(file)) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(file, 'utf8').replaceAll('YOUR_FUNCTION_URL', api));
  }).listen(sitePort, '127.0.0.1', () => {
    console.log(`Plain HTML form: ${site}/contact.html`);
    console.log(`Form with fetch: ${site}/waitlist.html`);
    console.log(`Export:          curl -H "x-owner-key: ${process.env.OWNER_KEY}" ${api}/forms/contact/export.csv`);
  });
}
main();
