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

const { estimatedHours, seedDemo } = require('../voice-desk');
test('72-hour estimate counts from the start of the loss day, India time (the cautious end)', () => {
    const now = Date.parse('2026-11-29T18:00:00+05:30');
    assert.equal(estimatedHours('2026-11-29', now), 54);
    assert.equal(estimatedHours('2026-11-26', now), -18);
    assert.equal(estimatedHours(null, now), null);
});

test('demo samples appear only in demo mode, are labelled, approved for the demo admin, and never duplicate', { skip: process.env.RUN_DB_TESTS !== '1' }, async t => {
    const { Pool } = require('pg'); const { randomUUID } = require('node:crypto'); const { migrate } = require('../db');
    const schema = `bms_test_${randomUUID().replace(/-/g, '')}`;
    const admin = new Pool({ connectionString: process.env.DATABASE_URL }); await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}` });
    t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });
    await migrate(pool);
    assert.equal(await seedDemo(pool, { demoMode: false }), 0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM cases')).rows[0].n, 0, 'Real deployments get no sample data.');
    await seedDemo(pool, { demoMode: true }); await seedDemo(pool, { demoMode: true });
    const cases = (await pool.query("SELECT id, fields FROM cases WHERE fields->>'sample'='true'")).rows;
    assert.equal(cases.length, 5); assert.ok(cases.every(c => /^CLM-[A-F0-9]{8}$/.test(c.id) && /\(sample\)/.test(c.fields.farmerName)));
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM case_consents WHERE grantee='local-administrator' AND state='approved'")).rows[0].n, 5);
    const ws = require('../workspace');
    assert.equal((await ws.allowedCases(pool, { kind: 'operator', id: 'local-administrator', verified: true })).length, 5);
    assert.equal((await ws.allowedCases(pool, { kind: 'operator', id: 'someone-else', verified: true })).length, 0, 'Other operators still need farmer consent.');
});
