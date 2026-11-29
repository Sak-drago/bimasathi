'use strict';
// Voice desk: permission-scoped canonical cases and unconfirmed operator registration.
// Browser case routes are installed by web-cases.js; legacy voice_reports remain untouched.
// Operator: GET  /api/desk/reports           (queue, most urgent first)
//           POST /api/desk/reports           (operator saves a report filled by voice)
// Saving is preparation only; no insurer/government submission is performed.

const CROPS = ['wheat', 'paddy', 'cotton', 'mustard', 'sugarcane', 'soybean', 'maize', 'gram', 'bajra'];
const CAUSES = ['hail', 'rain', 'flood', 'drought', 'pest', 'storm', 'fire', 'frost'];
const LANGS = ['hi', 'en', 'bn', 'gu', 'kn', 'mr', 'pa', 'ta', 'te', 'ml', 'od'];
const DAY = 86400000;
const bad = message => Object.assign(new Error(message), { status: 400, public: true });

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
        crop:r.crop?require('./validation').field('crop',cleanText(r.crop,80)):null, cause:r.cause?require('./validation').field('peril',cleanText(r.cause,80)):null, lang: pick(r.lang, LANGS),
        village: cleanText(r.village, 60), farmer_name: cleanText(r.farmerName, 80), area_said: cleanText(r.areaSaid, 40),
        phone: null, loss_at: null, area_acres: null, damage_pct: null, photos: 0,
    };
    if (r.phone != null && r.phone !== '') { const d = String(r.phone).replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''); if (!/^[6-9]\d{9}$/.test(d)) throw bad('Phone must be a 10-digit mobile number.'); out.phone = d; }
    if (r.lossAt != null) { const t = Number(r.lossAt); if (!Number.isFinite(t) || t > now + 3600000 || t < now - 365 * DAY) throw bad('Loss date is not valid.'); out.loss_at = new Date(t); }
    if (r.areaAcres != null) { const a = Number(r.areaAcres); if (!(a > 0 && a <= 1000)) throw bad('Area is not valid.'); out.area_acres = a; }
    if (r.damagePct != null) { const d = Number(r.damagePct); if (!Number.isInteger(d) || d < 1 || d > 100) throw bad('Damage is not valid.'); out.damage_pct = d; }
    if (r.photos != null) { const n = Number(r.photos); if (!Number.isInteger(n) || n < 0 || n > 10) throw bad('Photo count is not valid.'); out.photos = n; }
    if(r.lossDate!=null){out.lossDate=require('./validation').field('lossDate',r.lossDate);}
    if(r.story)out.story=cleanText(r.story,6000);
    return out;
}
const hoursLeft = (lossAt, now = Date.now(), verifiedDeadline = null) => verifiedDeadline ? Math.floor((new Date(verifiedDeadline).getTime() - now) / 3600000) : null;
// Most urgent first: still-open deadlines by hours left, then missing dates, then passed deadlines.
function sortByUrgency(rows, now = Date.now()) {
    const rank = r => { const h = hoursLeft(r.loss_at, now,r.verified_deadline); return h == null ? [1, 0] : h < 0 ? [2, -h] : [0, h]; };
    return [...rows].sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1]; });
}
const mask = phone => phone ? `•••••${phone.slice(-4)}` : null;
// Operator routes: register AFTER the login guard (req.actor is set).
function installVoiceDesk(app, pool, config) {
    const operatorOnly = req => { if (req.actor?.kind !== 'operator' || !req.actor.verified || req.actor.disabled) throw Object.assign(new Error('Operators only.'), { status: 403, public: true }); };
    app.get('/api/desk/reports', async (req, res) => {
        operatorOnly(req);
        const ws=require('./workspace');const claims=await ws.allowedCases(pool,req.actor);
        const counts=(await pool.query('SELECT case_id,count(*)::integer AS count FROM evidence WHERE case_id=ANY($1::text[]) AND withdrawn_at IS NULL GROUP BY case_id',[claims.map(c=>c.id)])).rows;
        const photos=new Map(counts.map(c=>[c.case_id,c.count])),reports=[];
        for(const claim of claims){const f=claim.fields;reports.push({ref:claim.id,caseId:claim.id,source:'chat',farmerName:f.farmerName || claim.display_name,phone:mask(claim.farmer_phone),crop:f.crop,cause:f.peril,village:f.village,areaAcres:f.area ? f.area.value*(f.area.unit==='hectares'?2.4710538147:1):null,areaSaid:f.area?`${f.area.value} ${f.area.unit}`:null,damagePct:f.damagePercent,lossAt:f.lossDate?`${f.lossDate}T00:00:00+05:30`:null,photos:photos.get(claim.id)||0,lang:claim.language,hoursLeft:hoursLeft(null,Date.now(),f.reportingRule?.deadline),status:claim.status,reviewed:Boolean(f.confirmedAt)});}
        reports.sort((a,b)=>(a.hoursLeft??Infinity)-(b.hoursLeft??Infinity));res.json({reports});
    });
    app.post('/api/desk/reports', async (req, res) => {
        operatorOnly(req);
        if(req.actor.role==='readonly')throw Object.assign(new Error('This account is read-only.'),{status:403,public:true});
        const fields = validate(req.body);
        if (!fields.phone || !fields.crop || !fields.loss_at || !fields.village) throw bad('Phone, crop, loss date and village are needed.');
        res.status(201).json(await require('./db').transaction(pool,client=>require('./web-cases').recordCase(client,req.actor,req.body,fields)));
    });
}
module.exports = { installVoiceDesk, validate, sortByUrgency, hoursLeft };
