'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { validSignature, parseWebhook, allowedMediaUrl } = require('../meta');
const { isStart, normalizeDate, parseArea, reduceConversation } = require('../conversation');
const { createApp } = require('../index');

test('signatures cover the exact raw bytes, including Unicode', () => {
    const raw = Buffer.from('{"text":"फसल खराब हुई"}');
    const signature = `sha256=${createHmac('sha256', 'test-secret').update(raw).digest('hex')}`;
    assert.equal(validSignature(signature, raw, 'test-secret'), true);
    assert.equal(validSignature(signature, Buffer.concat([raw, Buffer.from(' ')]), 'test-secret'), false);
    assert.equal(validSignature(signature, raw, ''), false);
    assert.equal(validSignature('sha256=short', raw, 'test-secret'), false);
});

test('all message batches are parsed; private history and outgoing echoes are ignored', () => {
    const envelope = { object: 'whatsapp_business_account', entry: [
        { changes: [{ field: 'messages', value: { metadata: { phone_number_id: '123' },
            contacts: [{ wa_id: '919999000001', profile: { name: 'Synthetic farmer' } }],
            messages: [{ from: '919999000001', id: 'm1', type: 'text', text: { body: 'BIMASATHI' } },
                { from: '919999000001', id: 'm2', type: 'audio', audio: { id: '789' } }] } }] },
        { changes: [{ field: 'history', value: { messages: [{ id: 'private-chat' }] } },
            { field: 'smb_message_echoes', value: { messages: [{ id: 'sent-by-owner' }] } },
            { field: 'messages', value: { metadata: { phone_number_id: '123' }, statuses: [{ id: 'reply-1', status: 'delivered' }] } }] },
    ] };
    const result = parseWebhook(envelope);
    assert.deepEqual(result.messages.map(item => item.id), ['m1', 'm2']);
    assert.equal(result.messages[0].displayName, 'Synthetic farmer');
    assert.equal(result.statuses[0].status, 'delivered');
});

test('ordinary personal greetings do not start a bot session', () => {
    assert.equal(isStart('Hi'), false);
    assert.equal(isStart('please call me'), false);
    assert.equal(isStart('BIMASATHI'), true);
    assert.equal(isStart('/bimasathi'), true);
});

test('dates and area require valid, explicit values', () => {
    const now = new Date('2026-11-27T12:00:00Z');
    assert.equal(normalizeDate('31/02/2026', now), null);
    assert.equal(normalizeDate('2026-11-28', now), null);
    assert.equal(normalizeDate('kal', now), null);
    assert.equal(normalizeDate('27/11/2026', now), '2026-11-27');
    assert.equal(parseArea('aadhi fasal'), null);
    assert.equal(parseArea('1.5'), null);
    assert.equal(parseArea('-1 acres'), null);
    assert.deepEqual(parseArea('1.5 acres'), { value: 1.5, unit: 'acres' });
});

test('the complete intake stays a draft, with reviewed corrections', () => {
    let current = { id: 'CLM-TEST', step: 'story', status: 'Draft', fields: {} };
    const now = new Date('2026-11-27T12:00:00Z');
    for (const value of ['Rain damaged my field', 'Wheat', 'Rampur, Test district', '2026-11-26', '1.5 acres', 'UNKNOWN']) {
        current = reduceConversation(current, value, 'en', now).state;
    }
    assert.equal(current.step, 'review');
    assert.equal(current.fields.policy, null);
    current = reduceConversation(current, 'CONFIRM', 'en', now).state;
    assert.equal(current.step, 'complete');
    assert.equal(current.status, 'Draft');
    assert.equal(current.fields.confirmedAt, now.toISOString());
    current = reduceConversation(current, 'AREA 2 acres', 'en', now).state;
    assert.equal(current.step, 'review');
    assert.equal(current.fields.confirmedAt, null);
    assert.equal(current.fields.area.value, 2);
});

test('media URLs cannot target arbitrary servers or local services', () => {
    assert.equal(allowedMediaUrl('https://lookaside.fbsbx.com/whatsapp_business/attachments'), true);
    for (const url of ['http://lookaside.fbsbx.com/a', 'https://127.0.0.1/a', 'https://fbsbx.com.attacker.test/a', 'https://user:pass@lookaside.fbsbx.com/a']) {
        assert.equal(allowedMediaUrl(url), false);
    }
});

test('the website opens the operator workspace and redirects retired pages', async t => {
    const server = createApp({}, {}).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const home = await fetch(base);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /<body data-mode="operator"/);
    for (const page of ['/index.html', '/chat.html?quick=1', '/claim.html', '/camera.html']) {
        const response = await fetch(base + page, { redirect: 'manual' });
        assert.equal(response.status, 302, page);
        assert.equal(response.headers.get('location'), '/', page);
    }
    assert.equal((await fetch(base + '/chat.js')).status, 404);
    for (const page of ['operator.html', 'desk.html', 'farmer.html', 'document.html', 'capture.html']) {
        assert.equal((await fetch(base + '/' + page)).status, 200, page);
    }
});

test('HTTP verification, invalid signatures, and failed persistence behave correctly', async t => {
    const pool = { query: async () => ({ rows: [], rowCount: 0 }), connect: async () => { throw Object.assign(new Error('offline'), { code: 'TEST_OFFLINE' }); } };
    const config = { verifyToken: 'verify-test', appSecret: 'test-secret', phoneId: '123', operatorPassword: 'x'.repeat(32) };
    const server = createApp(pool, config).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const verification = await fetch(`${base}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=verify-test&hub.challenge=12345`);
    assert.equal(verification.status, 200); assert.equal(await verification.text(), '12345');
    assert.equal((await fetch(`${base}/webhook/whatsapp`)).status, 403);
    assert.equal((await fetch(`${base}/api/setup`)).status, 401);
    assert.equal((await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    const signature = `sha256=${createHmac('sha256', config.appSecret).update(raw).digest('hex')}`;
    const failed = await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }, body: raw });
    assert.equal(failed.status, 503);
    const invalidJson = '{bad-json';
    const invalidSignature = `sha256=${createHmac('sha256', config.appSecret).update(invalidJson).digest('hex')}`;
    assert.equal((await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': invalidSignature }, body: invalidJson })).status, 400);
});
