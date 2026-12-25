'use strict';
// All the rules, with no Catalyst calls. Everything here can be tested on its own.
const crypto = require('node:crypto');

// The spam trap. The page hides this field, so mostly bots fill it in.
const HONEYPOT = 'website';
const DEFAULT_LIMITS = {
  visitor: { max: 5, minutes: 10 }, // per IP address and form
  form: { max: 300, minutes: 60 }, // all visitors of one form together
};
// A Text column in Data Store holds 10,000 characters.
const MAX_PAYLOAD = 10000;
const TYPES = ['text', 'email', 'choice', 'checkbox'];

class AppError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

// Finds mistakes in forms.js when the function starts, not when a visitor sends the form.
function checkForms(forms) {
  const problem = (id, text) => { throw new Error(`forms.js: ${id}: ${text}`); };
  for (const [id, form] of Object.entries(forms)) {
    if (!/^[a-z][a-z0-9_-]{0,49}$/.test(id)) problem(id, 'use lower-case letters, digits, - and _ for the ID');
    if (!form.title || /[\r\n]/.test(form.title)) problem(id, 'needs a title on one line');
    if (!Array.isArray(form.allowedOrigins) || !form.allowedOrigins.length) problem(id, 'needs allowedOrigins');
    for (const origin of form.allowedOrigins) {
      if (!URL.canParse(origin) || new URL(origin).origin !== origin) problem(id, `"${origin}" is not an origin like https://www.example.com`);
    }
    if (!form.fields || !Object.keys(form.fields).length) problem(id, 'needs fields');
    for (const [name, field] of Object.entries(form.fields)) {
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,49}$/.test(name)) problem(id, `field name "${name}" is not allowed`);
      if (name === HONEYPOT) problem(id, `the field name "${HONEYPOT}" is used for the spam trap`);
      if (!TYPES.includes(field.type || 'text')) problem(id, `field "${name}" has an unknown type`);
      if (field.type === 'choice' && !(Array.isArray(field.options) && field.options.length)) problem(id, `field "${name}" needs options`);
    }
    if (form.uniqueBy && !(form.fields[form.uniqueBy] && form.fields[form.uniqueBy].required)) problem(id, 'uniqueBy must name a required field');
    if (form.thanksUrl && !/^https?:\/\//.test(form.thanksUrl)) problem(id, 'thanksUrl must be a full address');
  }
  return forms;
}

const isEmail = (text) => text.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(text);

function readSettings(env) {
  const set = (value) => (value && value !== 'replace-me' ? value : '');
  const to = set(env.MAIL_TO).split(',').map((a) => a.trim()).filter(Boolean);
  const from = set(env.MAIL_FROM);
  return {
    ownerKey: set(env.OWNER_KEY).length >= 24 ? env.OWNER_KEY : '',
    // Catalyst Mail takes up to 10 recipients.
    mail: isEmail(from) && to.length > 0 && to.length <= 10 && to.every(isEmail) ? { from, to } : undefined,
  };
}

function checkOrigin(form, origin) {
  // "null" and a missing header are refused too. See the README.
  if (!form.allowedOrigins.includes(origin)) {
    throw new AppError(403, 'origin_not_allowed', 'This site may not send this form');
  }
}

function cleanText(value) {
  return value
    .toWellFormed()
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    // Control characters except tab and new line, and marks that reverse the text direction.
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, '')
    .trim();
}

// input: a Map of field name to an array of strings. Returns the clean values.
function validate(form, input) {
  const values = {};
  const errors = {};
  for (const name of input.keys()) {
    if (name !== HONEYPOT && !Object.hasOwn(form.fields, name)) throw new AppError(400, 'unknown_field', `This form has no field "${name.slice(0, 50)}"`);
  }
  for (const [name, field] of Object.entries(form.fields)) {
    const given = input.get(name) || [];
    if (given.length > 1) {
      errors[name] = 'Send one value';
      continue;
    }
    const value = cleanText(given[0] || '');
    const type = field.type || 'text';
    const max = field.max || (type === 'email' ? 254 : 1000);
    if (type === 'checkbox') {
      const checked = !['', 'false', 'off', 'no', '0'].includes(value.toLowerCase());
      if (field.required && !checked) errors[name] = 'Please tick this';
      values[name] = checked ? 'yes' : 'no';
    } else if (!value) {
      if (field.required) errors[name] = 'Please fill this in';
    } else if (value.length > max) {
      errors[name] = `At most ${max} characters`;
    } else if (type === 'email' && !isEmail(value)) {
      errors[name] = 'This is not an email address';
    } else if (type === 'choice' && !field.options.includes(value)) {
      errors[name] = 'Choose one of the options';
    } else {
      values[name] = value;
    }
  }
  if (Object.keys(errors).length) throw new AppError(422, 'invalid', 'Please check the form', errors);
  return values;
}

const isTrapped = (input) => (input.get(HONEYPOT) || []).some((value) => value.trim() !== '');

function toPayload(values) {
  const payload = JSON.stringify(values);
  if (payload.length > MAX_PAYLOAD) throw new AppError(413, 'too_long', 'The text is too long');
  return payload;
}

const hash = (...parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// Goes into a unique column, so a double click or a reload is stored once.
// With an email address, the same answers count once a day. Without one, two people
// can easily send the same rating, so only the same IP address within 10 minutes counts.
function submissionKey(formId, form, values, ip, now) {
  if (form.uniqueBy) return hash('unique', formId, values[form.uniqueBy].toLowerCase());
  const hasEmail = Object.keys(form.fields).some((name) => form.fields[name].type === 'email' && values[name]);
  if (hasEmail) return hash('day', formId, Math.floor(now / 86400000), values);
  return hash('visitor', formId, ip || crypto.randomUUID(), Math.floor(now / 600000), values);
}

// One counter per form, visitor and time window. The address is hashed with the
// owner key, so the table does not hold a list of IP addresses.
function limitBuckets(formId, form, ip, secret, now) {
  const limits = { ...DEFAULT_LIMITS, ...form.limits };
  const bucket = (kind, who, { max, minutes }) => {
    const length = minutes * 60 * 1000;
    const window = Math.floor(now / length);
    const key = crypto.createHmac('sha256', secret || 'no-owner-key').update(JSON.stringify([kind, formId, who, minutes, window])).digest('hex');
    return { key, max, endsAt: (window + 1) * length };
  };
  const buckets = [bucket('form', '', limits.form)];
  if (ip) buckets.unshift(bucket('visitor', ip, limits.visitor));
  return buckets;
}

function sameSecret(given, expected) {
  const digest = (text) => crypto.createHash('sha256').update(text).digest();
  return typeof given === 'string' && Boolean(expected) && crypto.timingSafeEqual(digest(given), digest(expected));
}

// Plain text. Further lines of an answer are indented, so an answer cannot
// pretend to be another field.
function notification(form, values, mail) {
  const lines = Object.entries(values).map(([name, value]) => `${name}: ${value.replace(/\n/g, '\n    ')}`);
  const replyField = Object.keys(form.fields).find((name) => form.fields[name].type === 'email' && values[name]);
  return {
    from_email: mail.from,
    to_email: mail.to,
    // Nothing a visitor typed goes into the subject.
    subject: `New submission: ${form.title}`,
    content: `${lines.join('\n')}\n\n--\nA visitor wrote the text above. Be careful with links in it.`,
    html_mode: false,
    ...(replyField ? { reply_to: [values[replyField]] } : {}),
  };
}

module.exports = {
  HONEYPOT, AppError, checkForms, readSettings, checkOrigin, validate, isTrapped, toPayload,
  submissionKey, limitBuckets, sameSecret, notification,
};
