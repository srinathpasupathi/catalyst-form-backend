'use strict';
// CSV that a spreadsheet shows as text and does not run.
// A cell that starts with = + - or @ is a formula. So is one after a
// semicolon, tab or new line, when a spreadsheet uses another separator than the comma.
const START = /^(\s*)([=+\-@＝＋－＠])/;
const INSIDE = /([;\t\n\r]\s*)([=+\-@＝＋－＠])/g;

function cell(value) {
  const text = String(value ?? '').replace(START, "'$1$2").replace(INSIDE, "$1'$2");
  return `"${text.replace(/"/g, '""')}"`;
}

function toCsv(header, rows) {
  // The byte order mark tells Excel that this is UTF-8.
  return `\uFEFF${[header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

module.exports = { cell, toCsv };
