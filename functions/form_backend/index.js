'use strict';
const { createHandler } = require('./lib/app');
const { checkForms, readSettings } = require('./lib/rules');
const { connect } = require('./lib/store');

module.exports = createHandler({ connect, forms: checkForms(require('./forms')), settings: readSettings(process.env) });
