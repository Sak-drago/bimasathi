'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeInput, command } = require('../commands');
const { reduceConversation, isStart } = require('../conversation');
const { checklist } = require('../case-workflows');

test('Wispr punctuation and common Hindi/Hinglish commands preserve intent', () => {
    for (const input of ['मेरा क्लेम दिखाओ।', 'Mera claim dikhao.', 'Show my claim!']) assert.equal(command(input), 'status');
    assert.equal(normalizeInput('हाँ।'), 'confirm');
    assert.equal(normalizeInput('Dobara batao.'), 'repeat');
    assert.equal(normalizeInput('Band karo.'), 'stop');
    assert.equal(normalizeInput('Change area to 1.5 acres.'), 'AREA 1.5 acres');
    assert.equal(normalizeInput('क्षेत्र १.५ acres कर दो।'), 'AREA 1.5 acres');
    assert.equal(normalizeInput('STATUS is wrong in this letter.'), 'STATUS is wrong in this letter');
    assert.equal(isStart('BIMASATHI.'), true);
    assert.equal(isStart('LOSS'), true);
    assert.equal(isStart('My loss was severe'), false);
});

test('a spoken confirmation works but an incidental yes in a longer story does not confirm', () => {
    const state = { id: 'CLM-TEST', fields: { crop: 'Wheat', village: 'Test', lossDate: '2026-11-26', area: { value: 1, unit: 'acres' }, policy: null }, step: 'review', status: 'Draft' };
    assert.equal(reduceConversation(state, 'हाँ।').state.step, 'complete');
    assert.equal(reduceConversation(state, 'Yes, but the area is wrong.').state.step, 'review');
    assert.equal(state.fields.confirmedAt, undefined);
});

test('checklists distinguish preparation gaps from official reporting', () => {
    const output = checklist({ id: 'CLM-TEST', fields: {} }, 0, 'en');
    assert.match(output, /exact loss date/);
    assert.match(output, /policy\/enrolment/);
    assert.match(output, /Do not delay urgent official reporting/);
    assert.doesNotMatch(output, /72 hours/);
});
