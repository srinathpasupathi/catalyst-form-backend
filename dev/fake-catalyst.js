'use strict';
// A small in-memory stand-in for the Catalyst REST calls that lib/store.js makes,
// so the real @zcatalyst packages run in the tests and in `npm run dev`.
// It copies the documented behaviour that the code relies on. It is not proof of
// how the real service behaves.
const http = require('node:http');

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

function createFakeCatalyst({ tables = {} }) {
  const fake = {
    rows: Object.fromEntries(Object.keys(tables).map((name) => [name, []])),
    mails: [],
    log: [],
    // Tests set this to break things: 'drop' does the work and loses the answer,
    // { status, code } refuses. May be async.
    intercept: () => undefined,
  };
  let nextId = 1000;

  // ---- Data Store ----
  function check(table, row, self) {
    for (const [column, value] of Object.entries(row)) {
      const spec = tables[table][column];
      if (!spec) throw fail(400, 'INVALID_COLUMN', `No column ${column} in ${table}`);
      if (spec.max && String(value).length > spec.max) throw fail(400, 'INVALID_INPUT', `${column} is too long`);
      if (spec.type === 'bigint' && !/^-?\d+$/.test(String(value))) throw fail(400, 'INVALID_INPUT', `${column} must be a number`);
      if (spec.unique && fake.rows[table].some((r) => r !== self && r[column] === String(value))) {
        throw fail(409, 'DUPLICATE_VALUE', 'The value already exists');
      }
    }
  }

  const OPERATORS = {
    '=': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '>': (a, b) => a > b, '>=': (a, b) => a >= b,
  };
  function matching(table, where) {
    const parts = where ? where.split(' AND ') : [];
    if (parts.length > 5) throw fail(400, 'ZCQL_ERROR', 'More than five conditions');
    return parts.reduce((rows, part) => {
      const [, column, operator, list, string, number] = /^(\w+) (?:(=|!=|<|>|>=) |IN \((.+)\)$)(?:'([^']*)'|(\d+))?$/.exec(part) || [];
      if (!column || !(column === 'ROWID' || tables[table][column])) throw fail(400, 'ZCQL_ERROR', `The fake cannot run: ${part}`);
      if (list) return rows.filter((r) => list.slice(1, -1).split("','").includes(r[column]));
      return rows.filter((r) => (number === undefined
        // ZCQL ignores upper and lower case here. A unique column does not.
        ? OPERATORS[operator](r[column].toLowerCase(), string.toLowerCase())
        : OPERATORS[operator](BigInt(r[column]), BigInt(number))));
    }, [...fake.rows[table]]);
  }

  // Strict on purpose. An UPDATE picks its rows first and writes a moment later, so the
  // tests fail if somebody uses a conditional UPDATE as a lock, or drops the unique
  // column that a counter depends on.
  async function query(zcql) {
    const update = /^UPDATE (\w+) SET (.+) WHERE (.+)$/.exec(zcql);
    if (update && tables[update[1]]) {
      const [, table, set, where] = update;
      const picked = matching(table, where);
      const hasUnique = Object.values(tables[table]).some((column) => column.unique);
      const before = picked.map((row) => ({ ...row }));
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      return picked.map((row, index) => {
        const base = hasUnique ? row : before[index];
        const changes = Object.fromEntries(set.split(', ').map((part) => {
          const [, column, string, literal, from, sign, by] =
            /^(\w+) = (?:'([^']*)'|(\d+|true|false)|(\w+) ([+-]) (\d+))$/.exec(part) || [];
          if (!column) throw fail(400, 'ZCQL_ERROR', `The fake cannot run: ${part}`);
          return [column, String(string ?? literal ?? (sign === '+' ? Number(base[from]) + Number(by) : Number(base[from]) - Number(by)))];
        }));
        check(table, changes, row);
        return { [table]: { ...Object.assign(row, changes) } };
      });
    }
    const [, columns, table, where, order, limit = '300'] =
      /^SELECT (.+?) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY (\w+) ASC)?(?: LIMIT (\d+))?$/.exec(zcql) || [];
    if (!tables[table]) throw fail(400, 'ZCQL_ERROR', `The fake cannot run: ${zcql}`);
    if (Number(limit) > 300) throw fail(400, 'ZCQL_ERROR', 'ZCQL CANNOT HAVE MORE THAN 300 ROWS in LIMIT');
    const rows = matching(table, where);
    if (order) rows.sort((a, b) => Number(BigInt(a[order]) - BigInt(b[order])));
    const pick = (row) => (columns === '*' ? { ...row } : Object.fromEntries(columns.split(', ').map((c) => [c, row[c]])));
    return rows.slice(0, Number(limit)).map((row) => ({ [table]: pick(row) }));
  }

  function table(name, ids, method, body) {
    const rows = fake.rows[name];
    if (!rows) throw fail(404, 'INVALID_ID', 'No such table');
    if (method === 'POST') {
      return body.map((row) => {
        check(name, row);
        // Data Store answers with text.
        const asText = Object.entries(row).map(([k, v]) => [k, String(v)]);
        const saved = { ...Object.fromEntries(asText), ROWID: String(nextId++) };
        rows.push(saved);
        return { ...saved };
      });
    }
    if (method === 'PATCH') {
      return body.map(({ ROWID, ...changes }) => {
        const saved = rows.find((r) => r.ROWID === String(ROWID));
        if (!saved) throw fail(404, 'INVALID_ID', 'No such row');
        check(name, changes, saved);
        return { ...Object.assign(saved, changes) };
      });
    }
    if (method === 'DELETE') {
      fake.rows[name] = rows.filter((r) => !ids.includes(r.ROWID));
      return [];
    }
    throw fail(400, 'BAD_REQUEST', `The fake does not know ${method} on a table`);
  }

  fake.handle = async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://local');

    const path = url.pathname.replace(/^\/baas\/v1\/project\/\w+/, '');
    const isJson = /json/.test(req.headers['content-type'] || '');
    const call = { method: req.method, path, body: isJson && raw.length ? JSON.parse(raw) : raw.toString(), auth: req.headers.authorization };
    fake.log.push(call);
    const verdict = await fake.intercept(call);
    let status = 200;
    let answer;
    try {
      if (call.auth !== 'Zoho-oauthtoken admin') throw fail(401, 'NO_ACCESS', 'No permission');
      if (verdict && verdict.status) throw fail(verdict.status, verdict.code, 'Injected failure');
      const [, name] = /^\/table\/(\w+)\/row$/.exec(path) || [];
      let data;
      if (path === '/query') data = await query(call.body.query);
      else if (path === '/email/send') {
        fake.mails.push(readMail(call.body));
        data = { to_email: [] };
      } else if (name) data = table(name, (url.searchParams.get('ids') || '').split(','), req.method, call.body);
      else throw fail(400, 'BAD_REQUEST', `The fake does not know ${req.method} ${path}`);
      answer = { status: 'success', data };
    } catch (err) {
      if (!err.status) throw err;
      status = err.status;
      answer = { status: 'failure', data: { error_code: err.code, message: err.message } };
    }
    if (verdict === 'drop') return req.socket.destroy();
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(answer));
  };

  fake.start = async () => {
    fake.server = http.createServer(fake.handle);
    await new Promise((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
    fake.url = `http://127.0.0.1:${fake.server.address().port}`;
    // The SDK reads its API address from this variable.
    process.env.X_ZOHO_CATALYST_CONSOLE_URL = fake.url;
  };
  fake.stop = () => new Promise((resolve) => {
    fake.server.closeAllConnections();
    fake.server.close(resolve);
  });
  return fake;
}

// The mail package sends multipart/form-data. Returns { field: text }.
function readMail(body) {
  const parts = body.matchAll(/name="(\w+)"\r\n[^\r\n]*\r\n\r\n([\s\S]*?)\r\n--/g);
  return Object.fromEntries([...parts].map(([, name, value]) => [name, value]));
}

// The headers that Catalyst adds to a request before the function sees it.
// The caller is not signed in, as with a public link.
const catalystHeaders = {
  'x-zc-projectid': '1',
  'x-zc-project-key': '1',
  'x-zc-environment': 'Development',
  'x-zc-project-domain': 'example.test',
  'x-zc-user-type': 'admin',
  'x-zc-admin-cred-type': 'token',
  'x-zc-admin-cred-token': 'admin',
};

module.exports = { createFakeCatalyst, catalystHeaders };
