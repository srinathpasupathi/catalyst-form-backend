'use strict';
const { AppError } = require('./rules');

const MAX_BODY_BYTES = 64 * 1024;

// Reads the three formats that a form or fetch sends. Returns a Map of name to values.
async function readForm(req) {
  const type = String(req.headers['content-type'] || '');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new AppError(413, 'too_large', 'The form is too large');
  const body = Buffer.concat(chunks);

  const input = new Map();
  const add = (name, value) => input.set(name, [...(input.get(name) || []), value]);
  if (/^application\/x-www-form-urlencoded\b/i.test(type)) {
    for (const [name, value] of new URLSearchParams(body.toString('utf8'))) add(name, value);
  } else if (/^multipart\/form-data\b/i.test(type)) {
    for (const [name, value] of await readMultipart(body, type)) {
      if (typeof value !== 'string') throw new AppError(400, 'no_files', 'This form does not take files');
      add(name, value);
    }
  } else if (/^application\/json\b/i.test(type)) {
    for (const [name, value] of Object.entries(readObject(body))) {
      if (value === null) continue;
      if (typeof value === 'object') throw new AppError(400, 'bad_json', `"${name.slice(0, 50)}" must be text`);
      add(name, String(value));
    }
  } else {
    throw new AppError(415, 'bad_type', 'Send a form or JSON');
  }
  return input;
}

async function readMultipart(body, type) {
  try {
    // Node's own parser, so there is no extra package.
    return await new Response(body, { headers: { 'Content-Type': type } }).formData();
  } catch {
    throw new AppError(400, 'bad_form', 'The form could not be read');
  }
}

function readObject(body) {
  let value;
  try {
    value = JSON.parse(body.toString('utf8'));
  } catch {
    throw new AppError(400, 'bad_json', 'The body is not valid JSON');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError(400, 'bad_json', 'The body must be a JSON object');
  return value;
}

module.exports = { readForm };
