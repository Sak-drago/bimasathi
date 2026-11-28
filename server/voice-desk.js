'use strict';
// Voice desk: loss reports from the farmer chat + operator voice entry, sorted by hours left.
// Public:   POST /api/chat-reports           (the farmer chat sends its finished report)
// Operator: GET  /api/desk/reports           (queue, most urgent first)
//           POST /api/desk/reports           (operator saves a report filled by voice)
// Dummy data only: nothing here goes to an insurer or a government portal.
const crypto = require('node:crypto');

const CROPS = ['wheat', 'paddy', 'cotton', 'mustard', 'sugarcane', 'soybean', 'maize', 'gram', 'bajra'];
const CAUSES = ['hail', 'rain', 'flood', 'drought', 'pest', 'storm', 'fire', 'frost'];
const LANGS = ['hi', 'en', 'bn', 'gu', 'kn', 'mr', 'pa', 'ta', 'te', 'ml', 'od'];
const LIMIT_HOURS = 72, DAY = 86400000;
const bad = message => Object.assign(new Error(message), { status: 400, public: true });

function newRef(now = new Date()) {
    const p = n => String(n).padStart(2, '0');
    return `BS${String(now.getFullYear()).slice(2)}${p(now.getMonth() + 1)}${p(now.getDate())}${crypto.randomInt(1000, 10000)}`;
}
const cleanText = (value, max) => {
    if (value == null || value === '') return null;
    if (typeof value !== 'string') throw bad('Invalid text.');
    const s = value.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return null; if (s.length > max) throw bad('Text is too long.');
    return s;
};
// Checks every field; unknown values are refused, never guessed.
function validate(body, now = Date.now()) {
    const r = body || {};
    const pick = (v, list) => { if (v == null || v === '') return null; if (!list.includes(v)) throw bad('Unknown value.'); return v; };
    const out = {
        crop: pick(r.crop, CROPS), cause: pick(r.cause, CAUSES), lang: pick(r.lang, LANGS),
        village: cleanText(r.village, 60), farmer_name: cleanText(r.farmerName, 80), area_said: cleanText(r.areaSaid, 40),
        phone: null, loss_at: null, area_acres: null, damage_pct: null, photos: 0,
    };
    if (r.phone != null && r.phone !== '') { const d = String(r.phone).replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''); if (!/^[6-9]\d{9}$/.test(d)) throw bad('Phone must be a 10-digit mobile number.'); out.phone = d; }
    if (r.lossAt != null) { const t = Number(r.lossAt); if (!Number.isFinite(t) || t > now + 3600000 || t < now - 365 * DAY) throw bad('Loss date is not valid.'); out.loss_at = new Date(t); }
    if (r.areaAcres != null) { const a = Number(r.areaAcres); if (!(a > 0 && a <= 1000)) throw bad('Area is not valid.'); out.area_acres = Math.round(a * 100) / 100; }
    if (r.damagePct != null) { const d = Number(r.damagePct); if (!Number.isInteger(d) || d < 1 || d > 100) throw bad('Damage is not valid.'); out.damage_pct = d; }
    if (r.photos != null) { const n = Number(r.photos); if (!Number.isInteger(n) || n < 0 || n > 10) throw bad('Photo count is not valid.'); out.photos = n; }
    return out;
}
const hoursLeft = (lossAt, now = Date.now()) => lossAt ? Math.floor((new Date(lossAt).getTime() + LIMIT_HOURS * 3600000 - now) / 3600000) : null;
// Most urgent first: still-open deadlines by hours left, then missing dates, then passed deadlines.
function sortByUrgency(rows, now = Date.now()) {
    const rank = r => { const h = hoursLeft(r.loss_at, now); return h == null ? [1, 0] : h < 0 ? [2, -h] : [0, h]; };
    return [...rows].sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1]; });
}
const mask = phone => phone ? `•••••${phone.slice(-4)}` : null;
function present(r, now = Date.now()) {
    return { ref: r.ref, source: r.source, farmerName: r.farmer_name, phone: mask(r.phone), crop: r.crop, cause: r.cause,
        lossAt: r.loss_at ? new Date(r.loss_at).getTime() : null, areaAcres: r.area_acres == null ? null : Number(r.area_acres), areaSaid: r.area_said,
        damagePct: r.damage_pct, village: r.village, photos: r.photos, lang: r.lang, createdAt: new Date(r.created_at).getTime(), hoursLeft: hoursLeft(r.loss_at, now) };
}
async function insert(pool, source, fields, createdBy) {
    for (let attempt = 0; attempt < 5; attempt++) {
        const ref = newRef();
        const res = await pool.query(`INSERT INTO voice_reports(ref,source,farmer_name,phone,crop,cause,loss_at,area_acres,area_said,damage_pct,village,photos,lang,created_by)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (ref) DO NOTHING RETURNING ref`,
            [ref, source, fields.farmer_name, fields.phone, fields.crop, fields.cause, fields.loss_at, fields.area_acres, fields.area_said, fields.damage_pct, fields.village, fields.photos, fields.lang, createdBy]);
        if (res.rowCount) return ref;
    }
    throw new Error('Could not create a reference number.');
}
// A few dummy farmers so the desk is never empty in a demo. Names and villages are made up.
async function seedDemo(pool, now = Date.now()) {
    const have = await pool.query(`SELECT 1 FROM voice_reports WHERE source='demo' LIMIT 1`);
    if (have.rowCount) return;
    const H = 3600000;
    const rows = [
        ['Ramesh Yadav', '9876500011', 'wheat', 'hail', now - 66 * H, 2, '2 acre', 50, 'Rampur', 'hi'],
        ['Gurpreet Kaur', '9876500012', 'wheat', 'rain', now - 30 * H, 3, '3 killa', 75, 'Kotla', 'pa'],
        ['Sunita Devi', '9876500013', 'mustard', 'frost', now - 52 * H, 1.25, '2 bigha', 25, 'Sitapur', 'hi'],
        ['Mahadev Patil', '9876500014', 'cotton', 'pest', now - 8 * H, 4, '4 acre', 50, 'Wadgaon', 'mr'],
        ['Bikash Das', '9876500015', 'paddy', 'flood', now - 80 * H, 1, '3 bigha', 100, 'Barpeta', 'bn'],
    ];
    for (const [name, phone, crop, cause, loss, acres, said, dmg, village, lang] of rows)
        await insert(pool, 'demo', { farmer_name: name, phone, crop, cause, loss_at: new Date(loss), area_acres: acres, area_said: said, damage_pct: dmg, village, photos: 2, lang }, 'demo');
}

// Public route: register BEFORE the login guard, AFTER the same-origin check.
function installPublicChatReports(app, pool, { now = Date.now } = {}) {
    const hits = new Map();
    app.post('/api/chat-reports', async (req, res) => {
        const t = now(), list = (hits.get(req.ip) || []).filter(x => t - x < 60000);
        if (list.length >= 10) return res.status(429).json({ error: 'Too many reports. Please wait a minute.' });
        list.push(t); hits.set(req.ip, list); if (hits.size > 5000) hits.clear();
        const fields = validate(req.body, t);
        if (!fields.crop || !fields.cause || !fields.loss_at || !fields.area_acres || !fields.damage_pct || !fields.village) throw bad('Report is incomplete.');
        fields.farmer_name = null; fields.phone = null; // the chat does not collect identity in this demo
        res.status(201).json({ ref: await insert(pool, 'chat', fields, 'chat') });
    });
}
// Operator routes: register AFTER the login guard (req.actor is set).
function installVoiceDesk(app, pool, config) {
    const operatorOnly = req => { if (req.actor?.kind !== 'operator') throw Object.assign(new Error('Operators only.'), { status: 403, public: true }); };
    app.get('/api/desk/reports', async (req, res) => {
        operatorOnly(req);
        if (config.demoMode) await seedDemo(pool);
        const rows = (await pool.query('SELECT * FROM voice_reports ORDER BY created_at DESC LIMIT 500')).rows;
        const now = Date.now();
        res.json({ reports: sortByUrgency(rows, now).map(r => present(r, now)) });
    });
    app.post('/api/desk/reports', async (req, res) => {
        operatorOnly(req);
        const fields = validate(req.body);
        if (!fields.crop || !fields.loss_at || !fields.village) throw bad('Crop, loss date and village are needed.');
        res.status(201).json({ ref: await insert(pool, 'operator', fields, req.actor.id) });
    });
}
module.exports = { installPublicChatReports, installVoiceDesk, validate, sortByUrgency, hoursLeft, seedDemo };
