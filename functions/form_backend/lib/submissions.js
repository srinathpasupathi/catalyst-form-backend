'use strict';
const crypto = require('node:crypto');
const rules = require('./rules');
const { toCsv } = require('./csv');

const { AppError } = rules;
const PAGE = 200;
// A submission gets its time before it is stored. The function runs for at most 30 seconds,
// so after a minute nothing older can still arrive.
const SETTLE_MS = 60 * 1000;

function createSubmissions({ store, settings, now = Date.now, log = console, mailTimeoutMs = 10000 }) {
  async function notify(form, values, rowId) {
    if (!settings.mail) {
      log.error('submission stored without an email: MAIL_FROM or MAIL_TO is missing or not valid');
      return;
    }
    let timer;
    try {
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), mailTimeoutMs); });
      await Promise.race([store.sendMail(rules.notification(form, values, settings.mail)), timeout]);
      await store.markNotified(rowId);
    } catch (err) {
      // The submission is safe, so the visitor gets a normal answer. The row keeps
      // notified = no, which shows in the export.
      log.error(`email for submission ${rowId} not confirmed: ${(err && err.code) || ''} ${err && err.message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async submit(formId, form, values, ip) {
      const payload = rules.toPayload(values);
      for (const bucket of rules.limitBuckets(formId, form, ip, settings.ownerKey, now())) {
        if (!(await store.countHit(bucket))) throw new AppError(429, 'too_many', 'Too many submissions. Please try again later');
      }
      const { isNew, rowId } = await store.insertSubmission({
        key: rules.submissionKey(formId, form, values, ip, now()),
        token: crypto.randomBytes(16).toString('hex'),
        formId,
        submittedAt: now(),
        payload,
        notified: form.notify ? 'no' : 'off',
      });
      // A repeat gets the same answer as the first one. For a waitlist, that also
      // means nobody can find out whether an address is on it.
      if (isNew && form.notify) await notify(form, values, rowId);
    },

    // Returns { csv, until }. Everything from since up to until is in the file, and nothing
    // else. The next export can start at until.
    async exportCsv(formId, form, since) {
      const until = now() - SETTLE_MS;
      const submissions = [];
      let after = '0';
      for (;;) {
        const page = await store.page(formId, { since, until }, after, PAGE);
        submissions.push(...page);
        if (page.length < PAGE) break;
        after = page.at(-1).rowId;
      }
      submissions.sort((a, b) => a.submittedAt - b.submittedAt);
      // Fields that were removed from forms.js later still have answers.
      const names = [...new Set([...Object.keys(form.fields), ...submissions.flatMap((s) => Object.keys(s.values))])];
      const csv = toCsv(
        ['submitted_at', ...names, 'notified'],
        submissions.map((s) => [new Date(s.submittedAt).toISOString(), ...names.map((name) => s.values[name]), s.notified]),
      );
      return { csv, until: new Date(until).toISOString() };
    },

    async cleanup() {
      let removed = 0;
      for (let batch = 0; batch < 20; batch += 1) {
        const count = await store.deleteOldLimits(now());
        removed += count;
        if (count < 100) break;
      }
      return { removed };
    },
  };
}

module.exports = { createSubmissions };
