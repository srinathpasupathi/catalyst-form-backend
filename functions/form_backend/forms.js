'use strict';
// Your forms. The key is the ID in the address: POST .../forms/contact
//
// allowedOrigins  sites that may send this form: scheme, host and port, no path
// fields          type: text (default), email, choice or checkbox
//                 required: true, max: length limit, options: for choice
// notify          true sends an email for every new submission
// thanksUrl       where a plain HTML form goes afterwards (optional)
// uniqueBy        keep only the first submission per value of this field (optional)
// limits          optional, see DEFAULT_LIMITS in lib/rules.js
module.exports = {
  contact: {
    title: 'Contact form',
    allowedOrigins: ['https://www.example.com'],
    fields: {
      name: { required: true, max: 100 },
      email: { type: 'email', required: true },
      message: { required: true, max: 5000 },
    },
    notify: true,
    thanksUrl: 'https://www.example.com/thanks.html',
  },

  waitlist: {
    title: 'Waitlist',
    allowedOrigins: ['https://www.example.com'],
    fields: {
      email: { type: 'email', required: true },
      company: { max: 100 },
    },
    uniqueBy: 'email',
    notify: false,
  },

  feedback: {
    title: 'Feedback',
    allowedOrigins: ['https://www.example.com', 'https://docs.example.com'],
    fields: {
      rating: { type: 'choice', options: ['1', '2', '3', '4', '5'], required: true },
      comment: { max: 2000 },
      may_contact: { type: 'checkbox' },
      email: { type: 'email' },
    },
    notify: true,
  },
};
