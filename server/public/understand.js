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
    s = s.replace(/(\d)([^\d\s.,%])/gu, '$1 $2'); // "2acre" -> "2 acre"
    return s.replace(/[.,!?;:"'()\[\]|।॥]/g, ' ').replace(/\s+/g, ' ').trim();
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
    for (const [key, words] of Object.entries(map)) if (hasAny(toks, words)) return key;
    return null;
  }

  function numberAt(tok, lex) {
    if (/^\d+(\.\d+)?$/.test(tok)) return Number(tok);
    if (tok in lex.numbers) return lex.numbers[tok];
    return null;
  }

  function parseArea(toks, lex, lang) {
    for (const [unit, def] of Object.entries(lex.units)) {
      for (const w of def.words) {
        const i = indexOfWord(toks, w);
        if (i < 0) continue;
        // number is one or two words before the unit ("2 acre", "do bigha", "dhai kille")
        let n = null;
        for (let k = i - 1; k >= Math.max(0, i - 2) && n === null; k--) n = numberAt(toks[k], lex);
        if (n === null) continue;
        const per = def.acres ?? lex.bighaAcres[lang] ?? 0.625;
        return { n, unit, acres: Math.round(n * per * 100) / 100, confirm: Boolean(def.confirm && unit !== 'acre') };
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
    else if (dayOfMonth !== null) { d.setDate(dayOfMonth); if (d.getTime() > now) d.setMonth(d.getMonth() - 1); }
    else return null;
    // Countdown safety: without a time, assume the loss started at the very start of the day,
    // so we never show MORE hours than the farmer really has.
    d.setHours(night ? 20 : 0, 0, 0, 0);
    return { ms: d.getTime(), daysAgo, night };
  }

  function parseVillage(toks, lex, { direct = false } = {}) {
    const skip = t => lex.stopWords.includes(t) || lex.villageWords.some(w => tokenHit(t, w)) || /^\d/.test(t);
    const pretty = t => isLatin(t) ? t.charAt(0).toUpperCase() + t.slice(1) : t;
    if (direct) { // answer to "which village?": take the first real words
      const kept = toks.filter(t => !skip(t) && !lex.yes.includes(t)).slice(0, 2);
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
    const crop = findKey(toks, lex.crops); if (crop) out.crop = crop;
    const cause = findKey(toks, lex.causes); if (cause) out.cause = cause;
    const date = parseDate(toks, lex, now); if (date) out.date = date;
    const area = parseArea(toks, lex, lang); if (area) out.area = area;
    // a bare number answering "how much land?" means acres
    if (!area && field === 'area') { const n = toks.map(t => numberAt(t, lex)).find(v => v !== null); if (n) out.area = { n, unit: 'acre', acres: n, confirm: false }; }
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
    if (hit(lex.yes)) return 'yes';
    return null;
  }
  const intent = (text, lex) => findKey(tokens(text), lex.intents);
  const fieldNamed = (text, lex) => findKey(tokens(text), lex.fieldWords);
  const navTarget = (text, lex) => findKey(tokens(text), lex.nav);
  function scriptLang(text, lex) {
    for (const [id, re] of lex.scripts) if (re.test(text)) return id;
    return null;
  }

  const api = { norm, tokens, parse, answer, intent, fieldNamed, navTarget, scriptLang };
  if (typeof module !== 'undefined') module.exports = api; else root.BimaUnderstand = api;
})(typeof window !== 'undefined' ? window : globalThis);
