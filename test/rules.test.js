'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../functions/form_backend/lib/rules');
const { cell, toCsv } = require('../functions/form_backend/lib/csv');
const forms = require('../functions/form_backend/forms');

const input = (object) => new Map(Object.entries(object).map(([k, v]) => [k, Array.isArray(v) ? v : [v]]));
const fieldErrors = (form, object) => {
  try {
    rules.validate(form, input(object));
  } catch (err) {
    return Object.keys(err.fields || { [err.code]: 1 });
  }
  return [];
};

test('the shipped forms.js is valid, and mistakes in it are found', () => {
  rules.checkForms(forms);
  const good = { title: 'T', allowedOrigins: ['https://a.example'], fields: { a: {} } };
  rules.checkForms({ good });
  const bad = [
    { ...good, allowedOrigins: [] },
    { ...good, allowedOrigins: ['*'] },
    { ...good, allowedOrigins: ['https://a.example/'] },
    { ...good, allowedOrigins: ['https://a.example/page'] },
    { ...good, title: 'a\r\nBcc: x@y.example' },
    { ...good, fields: {} },
    { ...good, fields: { website: {} } },
    { ...good, fields: { a: { type: 'number' } } },
    { ...good, fields: { a: { type: 'choice' } } },
    { ...good, uniqueBy: 'b' },
    { ...good, uniqueBy: 'a' },
    { ...good, thanksUrl: 'javascript:alert(1)' },
  ];
  for (const form of bad) assert.throws(() => rules.checkForms({ bad: form }), /forms\.js: bad/, JSON.stringify(form));
  assert.throws(() => rules.checkForms({ "x' OR 1": good }), /ID/);
});

test('fields are validated', () => {
  const ok = { name: 'Ann', email: 'ann@example.com', message: 'Hi' };
  assert.deepEqual(rules.validate(forms.contact, input(ok)), ok);
  assert.deepEqual(fieldErrors(forms.contact, {}), ['name', 'email', 'message']);
  assert.deepEqual(fieldErrors(forms.contact, { ...ok, name: '  \u0000 ' }), ['name']);
  assert.deepEqual(fieldErrors(forms.contact, { ...ok, name: 'x'.repeat(101) }), ['name']);
  assert.deepEqual(fieldErrors(forms.contact, { ...ok, name: ['a', 'b'] }), ['name']);
  assert.deepEqual(fieldErrors(forms.contact, { ...ok, admin: 'true' }), ['unknown_field']);
  assert.deepEqual(fieldErrors(forms.contact, { ...ok, constructor: 'x' }), ['unknown_field']);
  assert.deepEqual(fieldErrors(forms.feedback, { rating: '6' }), ['rating']);
  assert.deepEqual(rules.validate(forms.feedback, input({ rating: '5', may_contact: 'on' })), { rating: '5', may_contact: 'yes' });
});

test('email addresses that could add recipients or headers are refused', () => {
  const base = { name: 'a', message: 'b' };
  for (const email of ['a@b', 'a b@c.example', 'a@b.example,c@d.example', 'a@b.example\nBcc: c@d.example', '<a@b.example>', '@b.example', 'a@-b.example', `${'a'.repeat(65)}@b.example`]) {
    assert.deepEqual(fieldErrors(forms.contact, { ...base, email }), ['email'], email);
  }
  for (const email of ['a@b.example', "o'neil+tag@mail.b-c.example"]) assert.deepEqual(fieldErrors(forms.contact, { ...base, email }), []);
});

test('answers that do not fit into the Text column are refused', () => {
  assert.deepEqual(JSON.parse(rules.toPayload({ a: 'nice 👍🏽 été' })), { a: 'nice 👍🏽 été' });
  assert.throws(() => rules.toPayload({ a: 'x'.repeat(10000) }), (err) => err.status === 413);
});

test('the notification keeps visitor text out of the subject and marks further lines', () => {
  const mail = rules.notification(forms.contact, { name: 'Ann', email: 'ann@example.com', message: 'Hi\nemail: fake@example.com' }, { from: 'f@e.example', to: ['o@e.example'] });
  assert.equal(mail.subject, 'New submission: Contact form');
  assert.match(mail.content, /\n {4}email: fake@example\.com/);
  assert.deepEqual(mail.reply_to, ['ann@example.com']);
  assert.equal(mail.html_mode, false);
});

test('CSV cells cannot start a formula', () => {
  const cases = {
    '=1+1': `"'=1+1"`,
    '+1': `"'+1"`,
    '-1': `"'-1"`,
    '@SUM(A1)': `"'@SUM(A1)"`,
    '  =1': `"'  =1"`,
    '\t=1': `"'\t'=1"`,
    '＝1': `"'＝1"`,
    '=HYPERLINK("http://x.example","y")': `"'=HYPERLINK(""http://x.example"",""y"")"`,
    'a";=1;"': `"a"";'=1;"""`,
    'a\n=1': `"a\n'=1"`,
    'a = b, 5-3': '"a = b, 5-3"',
  };
  for (const [value, expected] of Object.entries(cases)) assert.equal(cell(value), expected);
  assert.equal(cell(undefined), '""');
  assert.equal(toCsv(['a'], [['é']]), '\uFEFF"a"\r\n"é"\r\n');
});

test('keys that are short or placeholders do not count', () => {
  assert.equal(rules.readSettings({ OWNER_KEY: 'short' }).ownerKey, '');
  assert.equal(rules.sameSecret('', ''), false);
  assert.equal(rules.sameSecret(undefined, 'x'.repeat(24)), false);
  assert.equal(rules.readSettings({ MAIL_FROM: 'replace-me', MAIL_TO: 'replace-me' }).mail, undefined);
  assert.deepEqual(rules.readSettings({ MAIL_FROM: 'a@b.example', MAIL_TO: 'c@d.example, e@f.example' }).mail, { from: 'a@b.example', to: ['c@d.example', 'e@f.example'] });
});
