'use strict';
// Sarvam voice for the public farmer chat, used ONLY when the phone has no voice for the language
// (common for Odia, Punjabi, Kannada, Telugu on cheap Android phones).
// Without SARVAM_API_KEY + SPEECH_OUTPUT_ENABLED=true it answers 503 and the page shows text only.
// Guards, because this route needs no login: short text only, known languages only,
// a per-visitor rate limit, and a small cache so repeated bot lines cost nothing.
const express = require('express');
const crypto = require('node:crypto');
const speech = require('./speech');

const LANGS = new Set(['hi', 'en', 'bn', 'gu', 'kn', 'mr', 'pa', 'ta', 'te', 'ml', 'od']);
const MAX_CHARS = 500, PER_MINUTE = 20, CACHE_SIZE = 300;

function installFarmerVoice(app, config, { synthesize = speech.synthesize, now = Date.now } = {}) {
    const available = () => Boolean(config.sarvamKey && config.speechOutputEnabled);
    const cache = new Map(), hits = new Map();
    function allowed(ip) {
        const t = now(), list = (hits.get(ip) || []).filter(x => t - x < 60000);
        if (list.length >= PER_MINUTE) { hits.set(ip, list); return false; }
        list.push(t); hits.set(ip, list);
        if (hits.size > 5000) hits.clear(); // simple memory cap
        return true;
    }
    app.post('/api/farmer-voice', express.json({ limit: '8kb' }), async (req, res) => {
        if (!available()) return res.status(503).json({ error: 'VOICE_KEY_NOT_SET' });
        const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
        const lang = req.body?.language;
        if (!text || text.length > MAX_CHARS || !LANGS.has(lang)) return res.status(400).json({ error: 'BAD_REQUEST' });
        const key = crypto.createHash('sha256').update(`${lang}\n${text}`).digest('hex');
        let audio = cache.get(key);
        if (!audio) {
            if (!allowed(req.ip)) return res.status(429).json({ error: 'TOO_MANY' });
            try { audio = await synthesize(config, text, lang); }
            catch { return res.status(502).json({ error: 'VOICE_UNAVAILABLE' }); }
            cache.set(key, audio);
            if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value); // drop oldest
        }
        res.set('Cache-Control', 'no-store').type('audio/mpeg').send(audio);
    });
    return { available };
}
module.exports = { installFarmerVoice, MAX_CHARS };
