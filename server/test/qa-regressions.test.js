'use strict';
// Regressions found by /qa on 2026-11-29 (UX pass before the hackathon demo).
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global.window || {};
require('../public/lang.js');
const U = require('../public/understand.js');
const lex = window.BIMA_LANG.lexicon;

test('natural English damage words are understood ("3 acres fully")', () => {
    for (const word of ['fully', 'totally', 'completely', 'entirely']) assert.equal(U.parse(`rice 3 acres ${word}`, { lex, lang: 'en' }).damage?.pct, 100, word);
    // "destroyed" is deliberately not a damage word: "hail destroyed my wheat, half gone" means half.
    assert.equal(U.parse('hail destroyed my wheat, half gone', { lex, lang: 'en' }).damage.pct, 50);
});

test('one sentence that also names a field still yields every field it contains', () => {
    const found = U.parse('yesterday hail destroyed my wheat, 2 acres, about half gone, village Rampur', { lex, lang: 'en', field: 'crop' });
    assert.deepEqual(Object.keys(found).sort(), ['area', 'cause', 'crop', 'damage', 'date', 'village']);
    assert.equal(U.fieldNamed('yesterday hail destroyed my wheat, village Rampur', lex), 'village');
});
