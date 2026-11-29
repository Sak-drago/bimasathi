'use strict';
const { normalizeDate, parseArea } = require('./conversation');
const fail = (message, status = 400) => Object.assign(new Error(message), { status, public: true });
function text(value, name, max = 2000, optional = false) {
    if (optional && (value === undefined || value === null || value === '')) return '';
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw fail(`${name} is required (maximum ${max} characters).`);
    return value.trim();
}
function date(value, name, future = false) {
    const result = new Date(value);
    if (!value || !Number.isFinite(result.getTime()) || (!future && result.getTime() > Date.now() + 60000)) throw fail(`${name} must be a valid ${future ? '' : 'non-future '}date.`);
    return result.toISOString();
}
function url(value) {
    try { const u = new URL(value); if (u.protocol !== 'https:' || u.username || u.password) throw 0; return u.href; }
    catch { throw fail('Use a public HTTPS source URL.'); }
}
const MATERIAL = ['crop','village','lossDate','area','policy','scheme','state','district','season','parcel','sowingDate','peril','stage','insuredArea','farmerName','damagePercent'];
function field(key, value) {
    if (![...MATERIAL, 'story'].includes(key)) throw fail('Unknown case field.');
    if(key==='crop'&&require('./crop-names').genericCrop(value))throw fail('Please name the crop, such as wheat or rice. The word crop alone does not identify it.');
    if (key === 'policy' && (value === null || require('./locale-values').unknownPolicy(value))) return null;
    if (key === 'damagePercent') { const n=Number(value);if(!Number.isInteger(n)||n<1||n>100)throw fail('Damage must be a whole percentage from 1 to 100.');return n; }
    if (['lossDate', 'sowingDate'].includes(key)) {
        const v = normalizeDate(value); if (!v) throw fail('Use a valid, non-future date: YYYY-MM-DD.'); return v;
    }
    if (['area','insuredArea'].includes(key)) {
        const v = typeof value === 'object' && value ? parseArea(`${value.value} ${value.unit}`) : parseArea(value);
        if (!v) throw fail('Include a positive area and verified unit: acres or hectares.'); return v;
    }
    return text(value, key, key === 'story' ? 6000 : 200);
}
function contradictions(fields) {
    const flags = [];
    if (fields.sowingDate && fields.lossDate && fields.sowingDate > fields.lossDate) flags.push('Sowing date is later than the loss date.');
    if (fields.insuredArea && fields.area) {
        const ha = area => area.value * (area.unit === 'acres' ? 0.40468564224 : 1);
        if (ha(fields.area) > ha(fields.insuredArea) + 0.00001) flags.push('Affected area is greater than the recorded insured area.');
    }
    return flags;
}
function mask(phone) { return phone ? `••••••${String(phone).slice(-4)}` : ''; }
module.exports = { fail, text, date, url, field, MATERIAL, contradictions, mask };
