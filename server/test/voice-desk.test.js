'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validate, sortByUrgency, hoursLeft } = require('../voice-desk');
global.window = {};
require('../public/lang.js');
const U = require('../public/understand.js');
const lex = window.BIMA_LANG.lexicon;

const H = 3600000, NOW = Date.UTC(2026, 10, 29, 10);

test('desk refuses values it does not know instead of guessing', () => {
    assert.throws(() => validate({ lang: 'xx' }), /Unknown value/);
    assert.equal(validate({crop:'banana'}).crop,'banana');
    assert.throws(() => validate({ phone: '12345' }), /10-digit/);
    assert.throws(() => validate({ lossAt: NOW + 5 * H }, NOW), /Loss date/);
    assert.throws(() => validate({ damagePct: 140 }), /Damage/);
    assert.throws(() => validate({ village: 'x'.repeat(61) }), /too long/);
});

test('desk cleans phone numbers and text', () => {
    const v = validate({ phone: '+91 98765-43210', village: '  Sitapur <b> ', crop: 'wheat', areaAcres: '1.257' }, NOW);
    assert.equal(v.phone, '9876543210');
    assert.equal(v.village, 'Sitapur b');
    assert.equal(v.area_acres, 1.257);
});

test('queue puts the fewest hours left first, then missing dates, then passed deadlines', () => {
    const rows = [
        { ref: 'passed', verified_deadline: new Date(NOW - 8 * H) },
        { ref: 'h60', verified_deadline: new Date(NOW + 60 * H) },
        { ref: 'nodate', loss_at: null },
        { ref: 'h6', verified_deadline: new Date(NOW + 6 * H) },
        { ref: 'passed-long', verified_deadline: new Date(NOW - 128 * H) },
    ];
    assert.deepEqual(sortByUrgency(rows, NOW).map(r => r.ref), ['h6', 'h60', 'nodate', 'passed', 'passed-long']);
    assert.equal(hoursLeft(new Date(NOW - 66 * H), NOW), null);
    assert.equal(hoursLeft(null,NOW,new Date(NOW + 6 * H)),6);
});

test('one spoken line fills name, phone and farm details', () => {
    const line = 'Ramesh Kumar, Sitapur gaon, kal raat ole pade, do acre gehun, aadha nuksan, phone 98765 43210';
    assert.deepEqual(U.parsePerson(line, lex), { phone: '9876543210', name: 'Ramesh Kumar' });
    const p = U.parse(line, { lex, lang: 'hi' });
    assert.equal(p.village, 'Sitapur');
    assert.equal(p.crop, 'wheat');
    assert.equal(p.area.acres, 2);
});

test('a number after the phone is not glued onto it, and no name is invented', () => {
    const who = U.parsePerson('mobile 9123456789 3 din pehle baarish', lex);
    assert.equal(who.phone, '9123456789');
    assert.equal(who.name, undefined);
    assert.deepEqual(U.parsePerson('kal ole pade do acre gehun', lex), {});
});
