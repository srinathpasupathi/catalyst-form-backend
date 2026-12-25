'use strict';
// The tables from the README, for the fake.
module.exports = {
  Submissions: {
    submission_key: { max: 64, unique: true },
    owner_token: { max: 32 },
    form_id: { max: 50 },
    submitted_at: { type: 'bigint' },
    payload: { max: 10000 },
    notified: { max: 10 },
  },
  RateLimits: {
    bucket_key: { max: 64, unique: true },
    hits: { type: 'bigint' },
    window_ends: { type: 'bigint' },
  },
};
