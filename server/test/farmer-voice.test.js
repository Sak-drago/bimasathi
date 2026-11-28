'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { installFarmerVoice } = require('../farmer-voice');

async function serve(config, synthesize, now) {
    const app = express();
    installFarmerVoice(app, config, { synthesize, now });
    const server = app.listen(0);
    await new Promise(r => server.once('listening', r));
    const url = `http://127.0.0.1:${server.address().port}/api/farmer-voice`;
    const post = body => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { post, close: () => server.close() };
}
const KEYED = { sarvamKey: 'test-key', speechOutputEnabled: true };

test('farmer voice says "key not set" without a Sarvam key', async () => {
    const s = await serve({ sarvamKey: '', speechOutputEnabled: false }, async () => { throw new Error('must not call'); });
    try {
        const r = await s.post({ text: 'ନମସ୍କାର', language: 'od' });
        assert.equal(r.status, 503);
        assert.equal((await r.json()).error, 'VOICE_KEY_NOT_SET');
    } finally { s.close(); }
});

test('farmer voice rejects long text and unknown languages', async () => {
    const s = await serve(KEYED, async () => Buffer.from('mp3'));
    try {
        assert.equal((await s.post({ text: 'a'.repeat(501), language: 'hi' })).status, 400);
        assert.equal((await s.post({ text: 'hello', language: 'xx' })).status, 400);
        assert.equal((await s.post({ text: '', language: 'hi' })).status, 400);
    } finally { s.close(); }
});

test('farmer voice returns audio and caches repeated lines', async () => {
    let calls = 0;
    const s = await serve(KEYED, async (config, text, lang) => { calls++; return Buffer.from(`${lang}:${text}`); });
    try {
        for (let i = 0; i < 3; i++) {
            const r = await s.post({ text: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ', language: 'pa' });
            assert.equal(r.status, 200);
            assert.equal(r.headers.get('content-type'), 'audio/mpeg');
            assert.equal(Buffer.from(await r.arrayBuffer()).toString(), 'pa:ਸਤ ਸ੍ਰੀ ਅਕਾਲ');
        }
        assert.equal(calls, 1);
    } finally { s.close(); }
});

test('farmer voice limits each visitor to 20 new lines a minute', async () => {
    let t = 0;
    const s = await serve(KEYED, async () => Buffer.from('mp3'), () => t);
    try {
        for (let i = 0; i < 20; i++) assert.equal((await s.post({ text: `line ${i}`, language: 'hi' })).status, 200);
        assert.equal((await s.post({ text: 'line 20', language: 'hi' })).status, 429);
        assert.equal((await s.post({ text: 'line 3', language: 'hi' })).status, 200, 'cached lines are still allowed');
        t += 61000;
        assert.equal((await s.post({ text: 'line 21', language: 'hi' })).status, 200);
    } finally { s.close(); }
});

test('farmer voice reports a provider failure without crashing', async () => {
    const s = await serve(KEYED, async () => { throw Object.assign(new Error('x'), { code: 'SARVAM_500' }); });
    try { assert.equal((await s.post({ text: 'hello', language: 'en' })).status, 502); } finally { s.close(); }
});
