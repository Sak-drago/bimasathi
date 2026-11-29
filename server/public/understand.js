'use strict';
// Turns what the farmer said into claim fields. Rule-based on purpose:
// it runs on the phone, needs no key, and never "guesses" — if a word is not
// in the lexicon (lang.js), the field stays empty and the chat asks for it.
(function (root) {
  const DIGITS = [0x966, 0x9E6, 0xA66, 0xAE6, 0xB66, 0xBE6, 0xC66, 0xCE6, 0xD66];
  const isLatin = w => /^[\x00-\x7F]+$/.test(w);

  function norm(text) {
    let s = String(text || '').toLowerCase();
    // Indian-script digits (२, ੨, ২ …) -> 2
    s = s.replace(/[०-९০-৯੦-੯૦-૯୦-୯௦-௯౦-౯೦-೯൦-൯]/g,
      ch => String(ch.charCodeAt(0) - DIGITS.find(b => ch.charCodeAt(0) >= b && ch.charCodeAt(0) <= b + 9)));
    s = s.replace(/(\d)\s*%/g, '$1 %');
    s = s.replace(/(\d)([^\d\s.,%\-/])/gu, '$1 $2'); // Preserve dates and decimal quantities.
    return s.replace(/(?<!\d)\.|\.(?!\d)|[,!?;:"'()\[\]|।॥]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const tokens = text => norm(text).split(' ').filter(Boolean);

  // Does word w appear in token list? Latin: whole word. Indian scripts: token starts with w
  // (catches endings like ओले/ओलों). Very short Indian words must match exactly.
  function tokenHit(tok, w) {
    if (isLatin(w)) return tok === w;
    return w.length < 3 ? tok === w : tok.startsWith(w);
  }
  function indexOfWord(toks, w) {
    const parts = norm(w).split(' ');
    for (let i = 0; i + parts.length <= toks.length; i++) {
      if (parts.every((p, k) => (k === parts.length - 1 ? tokenHit(toks[i + k], p) : toks[i + k] === p))) return i;
    }
    return -1;
  }
  const hasAny = (toks, words) => words.some(w => indexOfWord(toks, w) >= 0);
  function findKey(toks, map) {
    const hits = [];
    for (const [key, words] of Object.entries(map)) for (const w of words) {
      const i = indexOfWord(toks, w); if (i < 0) continue;
      const negative = /^(not|no|nahi|nahin|नहीं|नही|नको|नाही|ਨਹੀਂ|নয়|নেই|નથી|ಅಲ್ಲ|இல்லை|కాదు|അല്ല|ନୁହେଁ)$/u;
      if (negative.test(toks[i-1] || '') || /^(a|the)$/u.test(toks[i-1] || '') && negative.test(toks[i-2] || '') || negative.test(toks[i + norm(w).split(' ').length] || '')) continue;
      hits.push({ key, i });
    }
    return hits.sort((a,b) => b.i - a.i)[0]?.key || null;
  }

  function numberAt(tok, lex) {
    if (/^\d+(\.\d+)?$/.test(tok)) return Number(tok);
    if (tok in lex.numbers) return lex.numbers[tok];
    return null;
  }

  function parseArea(toks, lex, lang) {
    for (const [unit, def] of Object.entries(lex.units)) {
      for (const w of def.words.flatMap(w=>isLatin(w)?[w,w+'s']:[w])) {
        const i = indexOfWord(toks, w);
        if (i < 0) continue;
        // number is one or two words before the unit ("2 acre", "do bigha", "dhai kille")
        let n = null;
        for (let k = i - 1; k >= Math.max(0, i - 2) && n === null; k--) n = numberAt(toks[k], lex);
        if (!(n > 0) || numberAt(toks[i - 2], lex) !== null && numberAt(toks[i - 1], lex) !== null) continue;
        // A local unit never acquires a conversion merely from the UI language.
        const per = unit === 'acre' ? 1 : unit === 'hectare' ? 2.4710538147 : null;
        return { n, unit, acres: per === null ? null : Math.round(n * per * 1000000) / 1000000,
          needsUnit: per === null, confirm: unit !== 'acre' };
      }
    }
    return null;
  }

  function parseDamage(toks, lex) {
    for (let i = 0; i < toks.length; i++) {
      const pctNext = toks[i + 1] && lex.percentWords.some(w => tokenHit(toks[i + 1], w));
      if (/^\d+$/.test(toks[i]) && pctNext) { const p = Number(toks[i]); if (p > 0 && p <= 100) return { pct: p }; }
    }
    const unitWords = Object.values(lex.units).flatMap(u => u.words);
    for (const pct of [100, 75, 25, 50]) {
      for (const w of lex.damage[pct]) {
        const i = indexOfWord(toks, w);
        if (i < 0) continue;
        const next = toks[i + norm(w).split(' ').length];
        if (next && unitWords.some(u => tokenHit(next, u))) continue; // "aadha acre" is area, not damage
        return { pct: Number(pct) };
      }
    }
    return null;
  }

  function parseDate(toks, lex, now) {
    const explicit = toks.join(' ').match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u);
    if (explicit) {
      const [y,m,d] = explicit[1] ? explicit.slice(1,4).map(Number) : [Number(explicit[6]),Number(explicit[5]),Number(explicit[4])];
      const date = new Date(y,m-1,d); if (date.getFullYear() !== y || date.getMonth() !== m-1 || date.getDate() !== d || date.getTime() > now) return null;
      return { ms:date.getTime(), exactDate:true, timeKnown:false };
    }
    const night = hasAny(toks, lex.nightWords);
    let daysAgo = null, dayOfMonth = null;
    for (const [d, words] of lex.days) if (daysAgo === null && hasAny(toks, words)) daysAgo = d;
    for (let i = 0; i < toks.length - 1 && daysAgo === null; i++) {
      const n = numberAt(toks[i], lex);
      if (n !== null && lex.dayWords.some(w => tokenHit(toks[i + 1], w)) && n > 0 && n < 60) daysAgo = n;
      if (n !== null && lex.dateWords.some(w => tokenHit(toks[i + 1], w)) && n >= 1 && n <= 31) dayOfMonth = n;
    }
    const d = new Date(now);
    if (daysAgo !== null) d.setDate(d.getDate() - daysAgo);
    else if (dayOfMonth !== null) return null; // Ask for month/year; never invent them.
    else return null;
    // Countdown safety: without a time, assume the loss started at the very start of the day,
    // so we never show MORE hours than the farmer really has.
    d.setHours(night ? 20 : 0, 0, 0, 0);
    return { ms: d.getTime(), daysAgo, night, timeKnown:false };
  }

  // True for words that carry farm meaning (crop, cause, unit, day, number...), so they are never
  // mistaken for a village or a person's name.
  function isFarmWord(t, lex) {
    if (/\d/.test(t) || lex.stopWords.includes(t)) return true;
    const groups = [lex.villageWords, lex.nameWords, lex.crops, lex.causes, lex.units, lex.damage, lex.percentWords, lex.dayWords, lex.dateWords, lex.nightWords, lex.numbers, lex.days];
    return groups.some(g => g && JSON.stringify(g) && flat(g).some(w => tokenHit(t, w)));
  }
  const flatCache = new WeakMap();
  function flat(g) {
    if (flatCache.has(g)) return flatCache.get(g);
    const out = []; const walk = x => { if (typeof x === 'string') out.push(x); else if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') { Object.keys(x).forEach(k => isNaN(k) && out.push(k)); Object.values(x).forEach(walk); } };
    walk(g); const res = out.filter(w => w.length > 1); flatCache.set(g, res); return res;
  }
  function parseVillage(toks, lex, { direct = false } = {}) {
    if (unknown(toks.join(' '))) return null;
    if(direct && (hasAny(toks,Object.values(lex.intents).flat()) || hasAny(toks,Object.values(lex.nav).flat())))return null;
    if(direct && (toks.length>6 || /^(?:why|how|what|can|please|क्या|क्यों|कैसे)$/u.test(toks[0])))return null;
    const skip = t => lex.stopWords.includes(t) || lex.villageWords.some(w => tokenHit(t, w)) || /^\d/.test(t) || (!direct && isFarmWord(t, lex));
    const pretty = t => isLatin(t) ? t.charAt(0).toUpperCase() + t.slice(1) : t;
    if(direct){const marker=toks.findIndex(t=>lex.villageWords.some(w=>tokenHit(t,w)));if(marker>=0){const after=toks.slice(marker+1).filter(t=>!skip(t)&&!['to','is','hai','है','को'].includes(t));if(after.length)return after.map(pretty).join(' ');}}
    if (direct) { // A direct name is retained whole, including multiword villages.
      const kept = toks.filter(t => !skip(t) && !lex.yes.includes(t));
      return kept.length ? kept.map(pretty).join(' ') : null;
    }
    for (let i = 0; i < toks.length; i++) {
      if (!lex.villageWords.some(w => tokenHit(toks[i], w))) continue;
      const after = toks[i + 1], before = toks[i - 1];
      if (after && !skip(after)) return pretty(after);
      if (before && !skip(before)) return pretty(before);
    }
    return null;
  }

  function parse(text, { lex, lang = 'hi', now = Date.now(), field = null } = {}) {
    const toks = tokens(text), out = {};
    if (unknown(text)) return out;
    const crop = findKey(toks, lex.crops); if (crop) out.crop = crop;
    const cause = findKey(toks, lex.causes); if (cause) out.cause = cause;
    const date = parseDate(toks, lex, now); if (date) out.date = date;
    const area = parseArea(toks, lex, lang); if (area) out.area = area;
    // A bare number has no unit. The next prompt asks for an explicit unit.
    const damage = parseDamage(toks, lex); if (damage) out.damage = damage;
    if (!damage && field === 'damage') { const n = toks.map(Number).find(v => v > 0 && v <= 100); if (n) out.damage = { pct: n }; }
    const village = parseVillage(toks, lex, { direct: field === 'village' }); if (village) out.village = village;
    return out;
  }

  // Short answers. "No" is checked FIRST, and words must match whole tokens,
  // so "change it" never counts as "han" (yes).
  function answer(text, lex) {
    const toks = tokens(text);
    const hit = list => list.some(w => toks.some(t => isLatin(w) ? t === w : (w.length < 3 ? t === w : t.startsWith(w))));
    if (hit(lex.no)) return 'no';
    const acknowledgements=new Set([...lex.yes.flatMap(w=>tokens(w)),'please','correct','right','okay','ok','hai','है','जी','सही','बिल्कुल']);
    if (hit(lex.yes) && toks.every(t=>acknowledgements.has(t))) return 'yes';
    return null;
  }
  const unknown = text => /(?:\b(?:i (?:do not|don't) know|unknown|not sure|pata nahi|malum nahi)\b|पता नहीं|पता नही|मालूम नहीं|माहित नाही|জানি না|ખબર નથી|ಗೊತ್ತಿಲ್ಲ|தெரியாது|తెలియదు|അറിയില്ല|ਜਾਣਕਾਰੀ ਨਹੀਂ|ଜାଣିନାହିଁ)/iu.test(String(text));
  const intent = (text, lex) => /^(?:report (?:crop )?loss|start (?:a )?(?:new )?(?:claim|report)|fill (?:the )?form)$/iu.test(norm(text)) ? 'report' : findKey(tokens(text), lex.intents);
  const fieldNamed = (text, lex) => findKey(tokens(text), lex.fieldWords);
  const navTarget = (text, lex) => findKey(tokens(text), lex.nav);
  function scriptLang(text, lex) {
    for (const [id, re] of lex.scripts) if (re.test(text)) return id;
    return null;
  }

  // Operator desk: pull a farmer's name and mobile number out of one spoken line.
  // Name only when clearly marked ("naam Ramesh Kumar") or when the line STARTS with a short
  // chunk that holds no farm words ("Ramesh Kumar, Sitapur, kal ole..."). Never guessed otherwise.
  function parsePerson(text, lex) {
    const out = {};
    // Mobile number: join spoken digit groups ("98765 43210") but stop at 10 digits,
    // so a following number ("3 din pehle") is not glued on.
    const seq = norm(text).split(' ');
    for (let i = 0; i < seq.length && !out.phone; i++) {
      let acc = '';
      for (let j = i; j < seq.length && /^\+?\d+$/.test(seq[j]); j++) {
        acc += seq[j].replace('+', '');
        const local = acc.replace(/^(91|0)(?=\d{10}$)/, '');
        if (/^[6-9]\d{9}$/.test(local)) { out.phone = local; break; }
        if (acc.length >= 12) break;
      }
    }
    const farmWord = t => isFarmWord(t, lex);
    const pretty = t => isLatin(t) ? t.charAt(0).toUpperCase() + t.slice(1) : t;
    const toks = tokens(text);
    for (let i = 0; i < toks.length; i++) {
      if (!lex.nameWords.some(w => tokenHit(toks[i], w))) continue;
      const after = []; for (let j = i + 1; j < toks.length && after.length < 3 && !farmWord(toks[j]); j++) after.push(toks[j]);
      const before = []; for (let j = i - 1; j >= 0 && before.length < 3 && !farmWord(toks[j]); j--) before.unshift(toks[j]);
      const pick = after.length ? after : before; // "naam Ramesh" or "Ramesh naam hai"
      if (pick.length) { out.name = pick.map(pretty).join(' '); return out; }
    }
    const first = tokens(String(text).split(/[,،।\n]/)[0]);
    if (first.length >= 1 && first.length <= 3 && first.every(t => !farmWord(t))) out.name = first.map(pretty).join(' ');
    return out;
  }
  const api = { norm, tokens, parse, parsePerson, answer, intent, fieldNamed, navTarget, scriptLang, unknown };
  if (typeof module !== 'undefined') module.exports = api; else root.BimaUnderstand = api;
})(typeof window !== 'undefined' ? window : globalThis);
