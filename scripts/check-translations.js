'use strict';
// Checks the farmer-side lines in server/public/lang.js using Sarvam (sarvam-translate:v1).
// Each line is translated BACK into English, so a non-speaker can spot lines whose meaning drifted.
// Nothing is changed automatically. Only app interface text is sent, never farmer data.
// Usage: node scripts/check-translations.js <envFile with SARVAM_API_KEY> [lang ...] > report.tsv
const fs = require('node:fs');
const [envFile, ...only] = process.argv.slice(2);
if (envFile && fs.existsSync(envFile)) process.loadEnvFile(envFile);
const KEY = process.env.SARVAM_API_KEY;
if (!KEY) { console.error('SARVAM_API_KEY is not set.'); process.exit(1); }
global.window = {}; require('../server/public/lang.js'); const L = window.BIMA_LANG;
const CODES = { mr: 'mr-IN', pa: 'pa-IN', bn: 'bn-IN', gu: 'gu-IN', kn: 'kn-IN', ta: 'ta-IN', te: 'te-IN', ml: 'ml-IN', od: 'od-IN' };

async function back(text, lang) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch('https://api.sarvam.ai/translate', { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { 'api-subscription-key': KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: text, source_language_code: CODES[lang], target_language_code: 'en-IN', model: 'sarvam-translate:v1' }) }).catch(() => null);
    if (r?.ok) return (await r.json()).translated_text;
    await new Promise(res => setTimeout(res, 1500 * (attempt + 1)));
  }
  return '(no answer)';
}
// Rough meaning overlap between the English source and the back-translation (0..1).
const words = s => new Set(String(s).toLowerCase().replace(/\{\w+\}/g, ' ').match(/[a-z]{3,}/g) || []);
function overlap(a, b) { const A = words(a), B = words(b); if (!A.size) return 1; let n = 0; for (const w of A) if ([...B].some(x => x.startsWith(w.slice(0, 4)))) n++; return n / A.size; }

(async () => {
  const langs = only.length ? only : Object.keys(CODES);
  console.log(['lang', 'key', 'score', 'english', 'line', 'back_to_english'].join('\t'));
  for (const lang of langs) {
    const keys = Object.keys(L.text.en).filter(k => !/^crop_|^cause_|^u_|^day\d|^d_/.test(k)); // single words are checked by eye
    const out = [];
    for (let i = 0; i < keys.length; i += 6) out.push(...await Promise.all(keys.slice(i, i + 6).map(async k => {
      const b = await back(L.text[lang][k], lang);
      return [lang, k, overlap(L.text.en[k], b).toFixed(2), L.text.en[k], L.text[lang][k], b];
    })));
    for (const row of out.sort((a, b) => a[2] - b[2])) console.log(row.map(x => String(x).replace(/\s+/g, ' ')).join('\t'));
    console.error(`${lang}: checked ${out.length}, low-overlap (<0.4): ${out.filter(r => r[2] < 0.4).length}`);
  }
})();
