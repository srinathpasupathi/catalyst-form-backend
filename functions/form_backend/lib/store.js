'use strict';
// The only file that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');
const { Mail } = require('@zcatalyst/mail');

const SUBMISSIONS = 'Submissions';
const LIMITS = 'RateLimits';

// Admin scope: visitors of a public form have no Catalyst account, and sending mail
// needs admin scope. The checks in app.js and submissions.js run before any write.
async function connect(req) {
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);
  const mail = new Mail(app);
  const query = async (table, zcql) => (await datastore.executeZCQLQuery(zcql)).map((row) => row[table]);

  return {
    // Returns { isNew, rowId }. The unique column decides, also between two
    // requests that arrive together.
    async insertSubmission(s) {
      try {
        const row = await datastore.table(SUBMISSIONS).insertRow({
          submission_key: s.key,
          owner_token: s.token,
          form_id: s.formId,
          submitted_at: s.submittedAt,
          payload: s.payload,
          notified: s.notified,
        });
        return { isNew: true, rowId: String(row.ROWID) };
      } catch (err) {
        if (!err || err.code !== 'DUPLICATE_VALUE') throw err;
        // The SDK repeats an insert after a network error, so the duplicate can be
        // our own row. The token tells.
        const [row] = await query(SUBMISSIONS,
          `SELECT ROWID, owner_token FROM ${SUBMISSIONS} WHERE submission_key = ${text(s.key)} LIMIT 1`);
        if (!row) throw err;
        return { isNew: row.owner_token === s.token, rowId: String(row.ROWID) };
      }
    },

    markNotified: (rowId) => datastore.table(SUBMISSIONS).updateRow({ ROWID: rowId, notified: 'yes' }),

    // Counts one hit. False means that the limit is reached. It adds one first and then
    // compares the new count. Do not move the limit into the WHERE: a conditional UPDATE
    // is not a lock. Keep a unique column in this table: the counter depends on it.
    async countHit({ key, max, endsAt }) {
      const add = async () => {
        const [row] = await query(LIMITS, `UPDATE ${LIMITS} SET hits = hits + 1 WHERE bucket_key = ${text(key)}`);
        return row ? Number(row.hits) : 0;
      };
      let hits = await add();
      if (!hits) {
        // The first hit of this window makes the row. The unique column lets only one do it.
        try {
          await datastore.table(LIMITS).insertRow({ bucket_key: key, hits: 1, window_ends: endsAt });
          hits = 1;
        } catch (err) {
          if (!err || err.code !== 'DUPLICATE_VALUE') throw err;
          hits = await add();
        }
      }
      return hits >= 1 && hits <= max;
    },

    // One page of submissions. Data Store returns at most 300 rows a query. Row IDs are
    // not in insertion order, so this is only safe for a period that gets no new rows.
    async page(formId, { since, until }, afterRowId, size) {
      const rows = await query(SUBMISSIONS,
        `SELECT ROWID, submitted_at, payload, notified FROM ${SUBMISSIONS} WHERE form_id = ${text(formId)}`
        + ` AND submitted_at >= ${int(since)} AND submitted_at < ${int(until)}`
        + ` AND ROWID > ${rowNumber(afterRowId)} ORDER BY ROWID ASC LIMIT ${int(size)}`);
      return rows.map((r) => ({
        rowId: String(r.ROWID), submittedAt: Number(r.submitted_at), values: JSON.parse(r.payload), notified: r.notified,
      }));
    },

    async deleteOldLimits(now) {
      const rows = await query(LIMITS, `SELECT ROWID FROM ${LIMITS} WHERE window_ends < ${int(now)} ORDER BY ROWID ASC LIMIT 100`);
      if (rows.length) await datastore.table(LIMITS).deleteRows(rows.map((r) => String(r.ROWID)));
      return rows.length;
    },

    sendMail: (message) => mail.sendMail(message),
  };
}

// ZCQL has no bind parameters. Only form IDs, hashes and numbers go into a query,
// so refuse anything else instead of trying to escape it.
function text(value) {
  if (!/^[a-z0-9_-]{1,64}$/.test(value)) throw new Error('Unsafe text for a ZCQL query');
  return `'${value}'`;
}
function int(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Unsafe number for a ZCQL query');
  return String(value);
}
// Row IDs are too long for a JavaScript number, so they stay text.
function rowNumber(value) {
  if (!/^\d{1,19}$/.test(value)) throw new Error('Unsafe row ID for a ZCQL query');
  return value;
}

module.exports = { connect };
