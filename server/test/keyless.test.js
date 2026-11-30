'use strict';
// With no keys at all the app must start, show its main screen, and answer
// key-dependent routes with a clean 503 KEY_NOT_SET instead of crashing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../index');
const { configuration } = require('../config');

const fakePool = { query: async () => ({ rows: [], rowCount: 0 }) };

async function serve() {
    const config = configuration({ DATABASE_URL: 'postgresql://unused', DATA_DIR: require('node:os').tmpdir() });
    const server = createApp(fakePool, config).listen(0);
    await new Promise(r => server.once('listening', r));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

test('keyless start: main screen, integration list and KEY_NOT_SET errors', async () => {
    const s = await serve();
    try {
        const page = await fetch(`${s.base}/`);
        assert.equal(page.status, 200);
        const html = await page.text();
        assert.match(html, /BimaSathi/);
        assert.match(html, /id="integration-status"/);

        const info = await (await fetch(`${s.base}/api/demo-info`)).json();
        assert.equal(info.demoMode, true);
        assert.deepEqual(info.integrations.map(i => i.id), ['voiceInput', 'voiceOutput', 'ai', 'whatsapp']);
        assert.ok(info.integrations.every(i => i.enabled === false && i.needs.length));

        const speak = await fetch(`${s.base}/api/welcome/voice/speak`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: 'en' }) });
        assert.equal(speak.status, 503);
        const body = await speak.json();
        assert.equal(body.code, 'KEY_NOT_SET');
        assert.match(body.error, /key not set/);

        for (const method of ['GET', 'POST']) {
            const hook = await fetch(`${s.base}/webhook/whatsapp`, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
            assert.equal(hook.status, 503);
            assert.equal((await hook.json()).code, 'KEY_NOT_SET');
        }
    } finally { s.close(); }
});
