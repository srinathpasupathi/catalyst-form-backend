'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, OWNER, SITE } = require('./helpers');
const shipped = require('../functions/form_backend/forms');

const contact = { name: 'Ann', email: 'ann@example.com', message: 'Hello' };
const isInsert = (call) => call.path === '/table/Submissions/row' && call.method === 'POST';
const isMail = (call) => call.path === '/email/send';
// Changes the outcome of the first matching call only.
const once = (matches, verdict) => {
  let done = false;
  return (call) => (!done && matches(call) ? ((done = true), verdict) : undefined);
};

test('a plain HTML form is stored, emailed and sent to the thanks page', async (t) => {
  const app = await start(t);
  const res = await app.page('contact', { ...contact, website: '' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), 'https://www.example.com/thanks.html');
  const [row] = app.rows();
  assert.deepEqual(JSON.parse(row.payload), contact);
  assert.equal(row.notified, 'yes');
  const [mail] = app.fake.mails;
  assert.deepEqual([mail.to_email, mail.reply_to, mail.html_mode], ['owner@example.com', 'ann@example.com', 'false']);
  assert.match(mail.content, /message: Hello/);
});

test('fetch works with FormData, URLSearchParams and JSON', async (t) => {
  const app = await start(t);
  const form = new FormData();
  for (const [k, v] of Object.entries(contact)) form.append(k, v);
  const bodies = [form, new URLSearchParams({ ...contact, message: 'Second' })];
  for (const body of bodies) {
    const res = await fetch(`${app.url}/forms/contact`, { method: 'POST', headers: { Origin: SITE }, body });
    assert.deepEqual([res.status, await res.json()], [200, { ok: true }]);
  }
  assert.equal((await app.json('contact', { ...contact, message: 'Third' })).status, 200);
  assert.deepEqual(app.rows().map((r) => JSON.parse(r.payload).message), ['Hello', 'Second', 'Third']);
});

test('other origins are refused, per form', async (t) => {
  const app = await start(t);
  for (const Origin of ['https://evil.example', 'null', 'http://www.example.com', 'https://www.example.com.evil.example', 'https://docs.example.com']) {
    assert.equal((await app.json('contact', contact, { Origin })).status, 403, Origin);
  }
  const noOrigin = await fetch(`${app.url}/forms/contact`, { method: 'POST', body: new URLSearchParams(contact) });
  assert.equal(noOrigin.status, 403);
  assert.equal((await app.json('feedback', { rating: '5' }, { Origin: 'https://docs.example.com' })).status, 200);
  assert.equal(app.rows().length, 1);
});

test('the function sets no CORS headers, because Catalyst does', async (t) => {
  const app = await start(t);
  const res = await fetch(`${app.url}/forms/contact`, { method: 'POST', headers: { Origin: SITE }, body: new URLSearchParams(contact) });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('the spam trap answers as usual and stores nothing', async (t) => {
  const app = await start(t);
  const answer = await app.json('contact', { ...contact, website: 'http://spam.example' });
  assert.deepEqual([answer.status, answer.body], [200, { ok: true }]);
  assert.equal(app.fake.log.length, 0);
});

test('errors come back as fields for fetch and as an escaped page for a plain form', async (t) => {
  const app = await start(t);
  const answer = await app.json('contact', { name: 'Ann', email: 'nope' });
  assert.equal(answer.status, 422);
  assert.deepEqual(Object.keys(answer.body.fields), ['email', 'message']);
  const page = await app.page('contact', { ...contact, '<script>alert(1)</script>': 'x' });
  assert.equal(page.status, 400);
  const html = await page.text();
  assert.ok(!html.includes('<script>'));
  assert.match(html, /back button/);
  assert.equal(app.rows().length, 0);
});

test('bodies that cannot be read are refused', async (t) => {
  const app = await start(t);
  assert.equal((await app.json('contact', '{')).status, 400);
  assert.equal((await app.json('contact', '[1]')).status, 400);
  assert.equal((await app.json('contact', { ...contact, name: { $ne: 1 } })).status, 400);
  assert.equal((await app.json('contact', 'x', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await app.json('contact', 'x', { 'Content-Type': 'multipart/form-data; boundary=a' })).status, 400);
  assert.equal((await app.json('contact', 'x'.repeat(70000))).status, 413);
  assert.equal((await app.json('nothing', contact)).status, 404);
  assert.equal((await app.json('constructor', contact)).status, 404);
  const file = new FormData();
  file.append('name', new Blob(['x']), 'x.txt');
  assert.equal((await fetch(`${app.url}/forms/contact`, { method: 'POST', headers: { Origin: SITE }, body: file })).status, 400);
  assert.equal(app.fake.log.length, 0);
});

test('a double click stores one submission and sends one email', async (t) => {
  const app = await start(t);
  const answers = await Promise.all(Array.from({ length: 4 }, () => app.json('contact', contact)));
  assert.ok(answers.every((a) => a.status === 200));
  assert.equal(app.rows().length, 1);
  assert.equal(app.fake.mails.length, 1);
});

test('the same anonymous rating from two visitors is stored twice', async (t) => {
  const app = await start(t);
  const send = (headers) => app.json('feedback', { rating: '5' }, headers);
  // A fixed time inside a window, so that a repeat cannot fall into the next one.
  app.clock.offset = 3600000 - (Date.now() % 3600000) + 1000;
  await send({ 'x-forwarded-for': '203.0.113.7' });
  await send({ 'x-forwarded-for': '203.0.113.8' });
  await send({ 'x-forwarded-for': '203.0.113.8' });
  assert.equal(app.rows().length, 2);
  await send({});
  await send({});
  assert.equal(app.rows().length, 4, 'without an address nobody is merged');
});

test('the waitlist keeps an address once and does not tell that it was there', async (t) => {
  const app = await start(t);
  const first = await app.json('waitlist', { email: 'ANN@example.com' });
  const second = await app.json('waitlist', { email: 'ann@example.com', company: 'Zylker' });
  assert.deepEqual(first, second);
  assert.equal(app.rows().length, 1);
  assert.equal(app.rows()[0].notified, 'off');
});

test('a form ID in the wrong case is unknown, and answers that differ in case are both kept', async (t) => {
  const app = await start(t);
  assert.equal((await app.json('Contact', contact)).status, 404);
  await app.json('contact', contact);
  await app.json('contact', { ...contact, message: 'HELLO' });
  assert.equal(app.rows().length, 2);
});

test('if the answer to the insert is lost, the owner still gets the email', async (t) => {
  const app = await start(t);
  app.fake.intercept = once(isInsert, 'drop');
  assert.equal((await app.json('contact', contact)).status, 200);
  assert.equal(app.fake.log.filter(isInsert).length, 2, 'the SDK repeated the insert');
  assert.equal(app.rows().length, 1);
  assert.equal(app.fake.mails.length, 1);
});

test('a failed or slow email does not lose the submission', async (t) => {
  await t.test('failed', async (t2) => {
    const app = await start(t2);
    app.fake.intercept = once(isMail, { status: 400, code: 'INVALID_INPUT' });
    assert.equal((await app.json('contact', contact)).status, 200);
    assert.equal(app.rows()[0].notified, 'no');
    assert.match(app.logs[0], /not confirmed: INVALID_INPUT/);
  });
  await t.test('slow', async (t2) => {
    const app = await start(t2, { mailTimeoutMs: 50 });
    app.fake.intercept = (call) => (isMail(call) ? new Promise((resolve) => { setTimeout(resolve, 300); }) : undefined);
    assert.equal((await app.json('contact', contact)).status, 200);
    assert.equal(app.rows()[0].notified, 'no');
  });
  await t.test('not set up', async (t2) => {
    const app = await start(t2, { env: { MAIL_TO: 'replace-me' } });
    assert.equal((await app.json('contact', contact)).status, 200);
    assert.equal(app.rows().length, 1);
    assert.match(app.logs[0], /MAIL_TO/);
  });
});

test('if storing fails, the visitor is told and no email goes out', async (t) => {
  const app = await start(t);
  app.fake.intercept = (call) => (isInsert(call) ? { status: 500, code: 'INTERNAL_DETAIL' } : undefined);
  const answer = await app.json('contact', contact);
  assert.equal(answer.status, 500);
  assert.ok(!JSON.stringify(answer.body).includes('INTERNAL_DETAIL'));
  assert.equal(app.fake.mails.length, 0);
});

test('the limit per visitor holds when requests arrive together', async (t) => {
  const app = await start(t);
  // Start just after a window begins, so the test cannot cross into the next one.
  const windowMs = 60 * 60 * 1000;
  app.clock.offset = windowMs - (Date.now() % windowMs) + 1000;
  const send = (ip, i) => app.json('contact', { ...contact, message: `m${i}` }, { 'x-forwarded-for': ip });
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => send('203.0.113.7', i)));
  assert.equal(answers.filter((a) => a.status === 200).length, 5);
  assert.equal(answers.filter((a) => a.status === 429).length, 15);
  assert.equal(app.rows().length, 5);
  assert.equal((await send('203.0.113.8', 99)).status, 200, 'another visitor is not affected');
  app.clock.offset += 10 * 60 * 1000;
  assert.equal((await send('203.0.113.7', 100)).status, 200, 'the next window is open');
  assert.ok(!JSON.stringify(app.fake.rows.RateLimits).includes('203.0.113'));
});

test('a lost answer to the counter never lets more through', async (t) => {
  const app = await start(t);
  app.clock.offset = 3600000 - (Date.now() % 3600000) + 1000;
  const isCount = (call) => call.path === '/query' && call.body.query.startsWith('UPDATE RateLimits');
  let answers = 0;
  for (let i = 0; i < 8; i += 1) {
    if (i === 3) app.fake.intercept = once(isCount, 'drop');
    if ((await app.json('contact', { ...contact, message: `m${i}` }, { 'x-forwarded-for': '203.0.113.7' })).status === 200) answers += 1;
  }
  assert.equal(answers, 4, 'one hit was counted twice');
});

test('an address that the visitor writes into the header does not get around the limit', async (t) => {
  const app = await start(t);
  app.clock.offset = 3600000 - (Date.now() % 3600000) + 1000;
  const answers = [];
  for (let i = 0; i < 8; i += 1) {
    // Catalyst keeps what the caller sent and adds the real address at the end.
    answers.push((await app.json('contact', { ...contact, message: `m${i}` }, { 'x-forwarded-for': `198.51.100.${i}, 203.0.113.7` })).status);
  }
  assert.deepEqual(answers, [200, 200, 200, 200, 200, 429, 429, 429]);
});

test('many addresses together do not get around the limit per form', async (t) => {
  const forms = { contact: { ...shipped.contact, limits: { form: { max: 8, minutes: 60 } } } };
  const app = await start(t, { forms });
  app.clock.offset = 3600000 - (Date.now() % 3600000) + 1000;
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => (
    app.json('contact', { ...contact, message: `m${i}` }, { 'x-forwarded-for': `203.0.113.${i}` }))));
  assert.equal(answers.filter((a) => a.status === 200).length, 8);
});

test('export: every page, safe cells, removed fields, date filter', async (t) => {
  const app = await start(t);
  await app.json('contact', { ...contact, name: '=HYPERLINK("http://x.example")', message: 'a "quote" 👍' });
  await app.json('waitlist', { email: 'other@example.com' });
  for (let i = 0; i < 450; i += 1) {
    app.fake.rows.Submissions.push({
      ROWID: String(5000 + i), submission_key: `k${i}`, owner_token: 'x', form_id: 'contact', submitted_at: String(Date.UTC(2026, 0, 2)), payload: JSON.stringify({ name: `n${i}`, old_field: 'kept' }), notified: 'yes',
    });
  }
  const { status, type, text } = await app.csv('contact');
  assert.equal(status, 200);
  assert.match(type, /^text\/csv/);
  assert.ok(text.startsWith('\uFEFF"submitted_at","name","email","message","old_field","notified"\r\n'));
  assert.equal(text.trimEnd().split('\r\n').length, 1 + 451);
  assert.ok(text.includes(`"'=HYPERLINK(""http://x.example"")"`));
  assert.ok(text.includes('"a ""quote"" 👍"'));
  assert.ok(!text.includes('other@example.com'));
  const recent = await app.csv('contact', '?since=2026-02-01');
  assert.equal(recent.text.trimEnd().split('\r\n').length, 2);
  for (const bad of ['?since=yesterday', "?since=1'%20OR%201=1", '?since=2026-13-01']) assert.equal((await app.csv('contact', bad)).status, 400);
});

test('an answer that arrives during an export is in the next one, once', async (t) => {
  const app = await start(t);
  const row = (id, at, message) => ({
    ROWID: String(id), submission_key: `k${id}`, owner_token: 'x', form_id: 'contact', submitted_at: String(at), payload: JSON.stringify({ message }), notified: 'yes',
  });
  for (let i = 0; i < 250; i += 1) app.fake.rows.Submissions.push(row(5000 + i, Date.now() - i, `old${i}`));
  let pages = 0;
  app.fake.intercept = (call) => {
    if (call.path !== '/query' || !call.body.query.includes('payload')) return undefined;
    pages += 1;
    if (pages === 2) {
      // Row IDs are not in insertion order: one lands before the cursor, one after it.
      const at = Date.now() + app.clock.offset;
      app.fake.rows.Submissions.push(row(10, at, 'new-low'), row(9000, at, 'new-high'));
    }
    return undefined;
  };
  const first = await app.csv('contact');
  assert.equal(first.text.trimEnd().split('\r\n').length, 1 + 250);
  assert.ok(!first.text.includes('new-'));
  const second = await app.csv('contact', `?since=${first.until}`);
  assert.equal(second.text.trimEnd().split('\r\n').length, 1 + 2);
  assert.match(second.text, /new-low/);
  assert.match(second.text, /new-high/);
});

test('export and cleanup need the owner key', async (t) => {
  const app = await start(t);
  await app.json('contact', contact);
  for (const key of ['', 'wrong', `${OWNER}x`]) {
    const { status, text } = await app.csv('contact', '', key);
    assert.equal(status, 401);
    assert.ok(!text.includes('ann@example.com'));
    assert.equal((await fetch(`${app.url}/cleanup`, { method: 'POST', headers: { 'x-owner-key': key } })).status, 401);
  }
  const open = await start(t, { env: { OWNER_KEY: '' } });
  assert.equal((await open.csv('contact', '', '')).status, 500);
});

test('cleanup removes only finished rate limit windows', async (t) => {
  const app = await start(t);
  await app.json('contact', contact, { 'x-forwarded-for': '203.0.113.7' });
  const cleanup = async () => (await fetch(`${app.url}/cleanup`, { method: 'POST', headers: { 'x-owner-key': OWNER } })).json();
  assert.deepEqual(await cleanup(), { removed: 0 });
  app.clock.offset = 2 * 3600 * 1000;
  await app.json('contact', { ...contact, message: 'later' }, { 'x-forwarded-for': '203.0.113.7' });
  assert.deepEqual(await cleanup(), { removed: 2 });
  assert.equal(app.fake.rows.RateLimits.length, 2);
  assert.equal(app.rows().length, 2);
});
