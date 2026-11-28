'use strict';
// BimaSathi chat. Follows the project doc's voice flow:
// greet -> farmer speaks freely -> fill 6 fields -> ask only missing ones, one at a time ->
// two guided photos -> read back "Sahi hai?" -> send -> reference number + 72-hour countdown.
// Rejected claims (photo fix or late-reporting appeal) live inside the same chat.
// All words come from lang.js. Voice uses the browser's own engine: no API key needed.
(() => {
  const L = window.BIMA_LANG, U = window.BimaUnderstand, lex = L.lexicon;
  const $ = id => document.getElementById(id);
  const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
  const store = {
    get: (k, fb) => safe(() => JSON.parse(localStorage.getItem(k)) ?? fb, fb),
    set: (k, v) => safe(() => localStorage.setItem(k, JSON.stringify(v))),
    del: k => safe(() => localStorage.removeItem(k)),
  };
  const K = { lang: 'bimasathi-language', hands: 'bimasathi-handsfree', draft: 'bimasathi-chat-draft', reports: 'bimasathi-chat-reports', pending: 'bimasathi-chat-pending', rejected: 'bimasathi-camera-claims' };
  const FIELDS = ['crop', 'cause', 'date', 'area', 'damage', 'village'];
  const FIELD_ICON = { crop: '🌾', cause: '⛈️', date: '📅', area: '📐', damage: '💔', village: '🏡' };
  const HOUR = 3600000, DAY = 24 * HOUR, LIMIT_H = 72;

  // ---------- language ----------
  function defaultLang() {
    const saved = safe(() => localStorage.getItem(K.lang), null);
    if (L.text[saved]) return saved;
    for (const l of navigator.languages || []) { const b = l.slice(0, 2) === 'or' ? 'od' : l.slice(0, 2); if (L.text[b] && b !== 'en') return b; }
    return 'hi';
  }
  let lang = defaultLang();
  const t = (key, vars = {}) => (L.text[lang][key] ?? L.text.en[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  const code = () => L.speechCodes[lang];
  function fmtDate(ms) {
    const f = safe(() => new Intl.DateTimeFormat(code(), { day: 'numeric', month: 'long' }), null);
    // Some browsers have no month names for a language (Odia): show 18/11 instead of English.
    const out = f && f.resolvedOptions().locale.startsWith(code().slice(0, 2)) ? f.format(ms) : '';
    // Some browsers lack month names for a language (Odia, Punjabi -> "M11 28"): use 28/11/2026.
    if (!out || (lang !== 'en' && /[A-Za-z]/.test(out))) { const d = new Date(ms); return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`; }
    return out;
  }
  function translateStatic() {
    document.documentElement.lang = lang;
    for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t);
    $('text').placeholder = t('typeHere');
    setStatus();
  }

  // ---------- speaking (text-to-speech) ----------
  let voices = [], noVoiceShown = false, lastBotText = '';
  const loadVoices = () => { voices = window.speechSynthesis ? speechSynthesis.getVoices() : []; };
  if (window.speechSynthesis) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
  const pickVoice = () => { const c = code().toLowerCase(); return voices.find(v => v.lang.toLowerCase().replace('_', '-') === c) || voices.find(v => v.lang.toLowerCase().startsWith(c.slice(0, 2))); };
  let speaking = false;
  const hush = () => { window.speechSynthesis?.cancel(); window.BimaVoice?.stop(); };
  // Bot lines are spoken with Sarvam's voice (through our server) when a key is set: clearer and
  // the same on every phone. No key, or Sarvam fails: the phone's own voice, then text only.
  async function say(text, opts = {}) {
    if (window.BimaVoice && await window.BimaVoice.available()) {
      window.speechSynthesis?.cancel();
      speaking = true; setStatus();
      const played = await window.BimaVoice.speak(text, lang);
      speaking = false; setStatus();
      if (played) { $('voice-note').hidden = true; return; }
    }
    return browserSay(text, opts);
  }
  function browserSay(text, { interrupt = true } = {}) {
    return new Promise(resolve => {
      const voice = window.speechSynthesis && pickVoice();
      if (!voice) {
        // No voice on this phone for the language: try Sarvam through our server, else show text only.
        speaking = true; setStatus();
        return Promise.resolve(false).then(played => {
          speaking = false; setStatus();
          if (played) $('voice-note').hidden = true;
          else if (!noVoiceShown) { $('voice-note').textContent = t('noVoice'); $('voice-note').hidden = false; noVoiceShown = true; }
          resolve();
        });
      }
      $('voice-note').hidden = true;
      if (interrupt) speechSynthesis.cancel();
      // Chrome cuts long speech: speak sentence by sentence.
      const parts = String(text).split(/(?<=[.?!।॥])\s+/).filter(Boolean);
      let left = parts.length; speaking = true; setStatus();
      const end = () => { if (--left <= 0) { speaking = false; setStatus(); resolve(); } };
      const guard = setTimeout(() => { left = 0; speaking = false; setStatus(); resolve(); }, 2500 + text.length * 110);
      for (const p of parts) {
        const u = new SpeechSynthesisUtterance(p); u.voice = voice; u.lang = voice.lang; u.rate = 0.9;
        u.onend = u.onerror = () => { end(); if (left <= 0) clearTimeout(guard); };
        speechSynthesis.speak(u);
      }
    });
  }

  // ---------- listening (speech-to-text) ----------
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, listening = false, handsFree = store.get(K.hands, true), silences = 0;
  function setStatus() {
    $('status').textContent = listening ? t('listeningSub') : speaking ? t('speakingSub') : t('online');
    $('mic').classList.toggle('listening', listening); $('mic').setAttribute('aria-pressed', String(listening));
  }
  function listen() {
    if (!Recognition) { $('text').focus(); return; }
    if (listening) { rec?.stop(); return; }
    hush();
    rec = new Recognition(); rec.lang = code(); rec.interimResults = true; rec.maxAlternatives = 1;
    let final = null, conf = 0;
    rec.onresult = e => {
      const r = e.results[e.results.length - 1];
      $('text').value = r[0].transcript;
      if (r.isFinal) { final = r[0].transcript.trim(); conf = r[0].confidence; }
    };
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { handsFree = false; syncHands(); bot(t('micUnsupported'), { speak: false }); }
    };
    rec.onend = () => {
      listening = false; setStatus();
      if (final) { $('text').value = ''; silences = 0; input(final, { confidence: conf }); }
      else onSilence();
    };
    listening = true; setStatus();
    safe(() => rec.start(), null);
  }
  function stopListening() { if (rec && listening) safe(() => rec.abort()); listening = false; setStatus(); }

  // After the bot finishes talking, start listening by itself (hands-free).
  let waiting = false;
  async function turn(lines, { listenAfter = true } = {}) {
    for (const line of [].concat(lines)) await say(line);
    waiting = listenAfter;
    if (listenAfter && handsFree && Recognition && document.visibilityState === 'visible') listen();
  }
  function onSilence() {
    if (!waiting) return;
    silences++;
    if (silences === 1) { // ask again in simpler words
      const line = S.field ? t('simple_' + S.field) : t('notHeard');
      bot(line); turn(line);
    } else { // second silence: picture buttons, and stop auto-listening until a tap
      const line = `${t('notHeard')} ${S.field === 'village' ? t('typeHere') : t('pickBelow')}`;
      bot(line); pictures(S.field); turn(line, { listenAfter: false });
    }
  }

  // ---------- chat bubbles ----------
  const log = $('log');
  const time = () => new Date().toLocaleTimeString(code(), { hour: 'numeric', minute: '2-digit' });
  function bubble(cls, content) {
    const m = document.createElement('div'); m.className = 'msg ' + cls; m.lang = lang;
    if (typeof content === 'string') { const p = document.createElement('p'); p.textContent = content; m.append(p); } else m.append(content);
    const meta = document.createElement('div'); meta.className = 'meta';
    const tm = document.createElement('span'); tm.textContent = time(); meta.append(tm); m.append(meta);
    log.append(m); log.scrollTop = log.scrollHeight;
    return { m, meta };
  }
  function bot(text, { speak = true } = {}) {
    const { m, meta } = bubble('bot', text);
    if (typeof text === 'string') {
      lastBotText = text;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'replay'; b.textContent = '🔊'; b.setAttribute('aria-label', t('hearAgain'));
      b.addEventListener('click', () => say(text)); meta.prepend(b);
    }
    return m;
  }
  const me = text => bubble('me', text);
  function chips(list, { pictures = false } = {}) {
    const box = $('chips'); box.replaceChildren(); box.classList.toggle('pictures', pictures);
    for (const c of list) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'chip';
      if (c.icon) { const i = document.createElement('span'); i.className = 'pic'; i.textContent = c.icon; i.setAttribute('aria-hidden', 'true'); b.append(i); }
      b.append(document.createTextNode(c.label));
      b.addEventListener('click', () => { stopListening(); hush(); box.replaceChildren(); me(c.label); c.run(); });
      box.append(b);
    }
  }
  const clearChips = () => $('chips').replaceChildren();

  // ---------- the claim being built (saved as a draft on the phone) ----------
  let S = store.get(K.draft, null) || fresh();
  function fresh() { return { stage: 'menu', claim: {}, field: null, fails: 0, pendingArea: null, photos: 0, photosAsked: false, rejId: null }; }
  const save = () => store.set(K.draft, { ...S, savedAt: Date.now() });

  const label = {
    crop: c => t('crop_' + c.crop),
    cause: c => t('cause_' + c.cause),
    date: c => fmtDate(c.date.ms) + (c.date.daysAgo != null && c.date.daysAgo <= 3 ? ` (${t('day' + c.date.daysAgo)})` : ''),
    area: c => `${c.area.acres} ${t('u_acre')}` + (c.area.unit !== 'acre' ? ` (${c.area.n} ${t('u_' + c.area.unit)})` : ''),
    damage: c => ({ 100: t('d_full'), 50: t('d_half'), 25: t('d_quarter'), 75: t('d_3q') })[c.damage.pct] || t('d_pct', { n: c.damage.pct }),
    village: c => c.village,
  };
  function card() {
    const wrap = document.createElement('div');
    const h = document.createElement('h3'); h.textContent = t('gotIt');
    const dl = document.createElement('dl');
    for (const f of FIELDS) {
      const dt = document.createElement('dt'); dt.innerHTML = ''; const ic = document.createElement('span'); ic.textContent = FIELD_ICON[f]; ic.setAttribute('aria-hidden', 'true'); dt.append(ic, document.createTextNode(t('f_' + f)));
      const dd = document.createElement('dd'); const has = S.claim[f] != null;
      dd.textContent = has ? label[f](S.claim) : '—'; if (!has) dd.className = 'missing';
      dl.append(dt, dd);
    }
    wrap.append(h, dl);
    const { m } = bubble('bot card', wrap); return m;
  }

  // ---------- 72-hour countdown pinned on top ----------
  let spokeDeadline = false;
  function hoursLeft() { return S.claim.date ? Math.floor((S.claim.date.ms + LIMIT_H * HOUR - Date.now()) / HOUR) : null; }
  function renderDeadline() {
    const h = hoursLeft(), bar = $('deadline');
    if (h === null || S.stage === 'menu' && !S.claim.date) { bar.hidden = true; return; }
    bar.hidden = false; bar.classList.toggle('urgent', h < 24);
    bar.textContent = h > 0 ? `⏳ ${t('hoursShort', { h })}` : `⚠️ ${t('deadlineShort')}`;
  }
  setInterval(renderDeadline, 60000);

  // ---------- applying what was understood ----------
  function apply(found) {
    let changed = false;
    for (const f of FIELDS) {
      if (found[f] == null) continue;
      if (f === 'area' && found.area.confirm) { S.pendingArea = found.area; changed = true; continue; }
      S.claim[f] = found[f]; changed = true;
    }
    if (found.date) renderDeadline();
    save(); return changed;
  }

  // Decide what to ask next. Only empty fields, one at a time.
  async function next() {
    clearChips(); save(); renderDeadline();
    if (S.claim.date && !spokeDeadline) {
      spokeDeadline = true; const h = hoursLeft();
      const line = h > 0 ? t('hoursLeft', { h }) : t('deadlinePassed'); bot(line); await say(line);
    }
    if (S.pendingArea) {
      S.stage = 'convert';
      const a = S.pendingArea, line = t('convertConfirm', { n: a.n, unit: t('u_' + a.unit) || a.unit, acres: a.acres });
      bot(line); yesNo(() => { S.claim.area = { ...S.pendingArea, unit: S.pendingArea.unit }; S.pendingArea = null; next(); }, () => { S.pendingArea = null; S.claim.area = null; askField('area'); });
      return turn(line);
    }
    const missing = FIELDS.find(f => S.claim[f] == null);
    if (missing) return askField(missing);
    if (!S.photosAsked) {
      S.stage = 'photos'; S.photosAsked = true; save();
      const line = t('photoAsk'); bot(line);
      chips([{ label: '📷 ' + t('photoBtn'), run: takePhotos }, { label: t('photoSkip'), run: () => { S.photos = 0; next(); } }]);
      return turn(line);
    }
    return readback();
  }
  function askField(f) {
    S.stage = 'collect'; S.field = f; save();
    const line = S.fails ? t('simple_' + f) : t('ask_' + f);
    bot(line); if (S.fails >= 2) pictures(f);
    return turn(line);
  }
  function readback() {
    S.stage = 'confirm'; S.field = null; save();
    card();
    const c = S.claim;
    const line = t('readback', { crop: label.crop(c), cause: label.cause(c), date: fmtDate(c.date.ms), area: c.area.acres, damage: label.damage(c), village: c.village });
    bot(line);
    yesNo(submit, askWhatsWrong);
    return turn(line);
  }
  function askWhatsWrong() {
    S.stage = 'fix'; save();
    const line = t('whatWrong'); bot(line);
    chips(FIELDS.map(f => ({ label: t('f_' + f), icon: FIELD_ICON[f], run: () => { S.claim[f] = null; S.fails = 0; next(); } })), { pictures: true });
    return turn(line);
  }
  function yesNo(onYes, onNo) {
    S.onYes = onYes; S.onNo = onNo;
    chips([{ label: '✅ ' + t('yes'), run: onYes }, { label: '❌ ' + t('no'), run: onNo }]);
  }

  // Picture buttons for people who cannot be understood by voice (noise, accent).
  function pictures(f) {
    if (!f) return chips(menuChips());
    const set = (val) => () => { S.claim[f] = val; S.fails = 0; next(); };
    const now = Date.now();
    const opts = {
      crop: Object.keys(lex.crops).map(k => ({ label: t('crop_' + k), icon: lex.cropIcons[k], run: set(k) })),
      cause: Object.keys(lex.causes).map(k => ({ label: t('cause_' + k), icon: lex.causeIcons[k], run: set(k) })),
      date: [0, 1, 2, 3].map(d => ({ label: t('day' + d), icon: '📅', run: () => { const x = new Date(now - d * DAY); x.setHours(0, 0, 0, 0); S.claim.date = { ms: x.getTime(), daysAgo: d }; S.fails = 0; next(); } })),
      area: [1, 2, 3, 5, 10].map(n => ({ label: `${n}`, icon: '📐', run: set({ n, unit: 'acre', acres: n }) })),
      damage: [[25, '◔'], [50, '◑'], [75, '◕'], [100, '●']].map(([p, i]) => ({ label: ({ 25: t('d_quarter'), 50: t('d_half'), 75: t('d_3q'), 100: t('d_full') })[p], icon: i, run: set({ pct: p }) })),
      village: [],
    }[f];
    if (f === 'village') { $('text').focus(); return; }
    chips(opts, { pictures: true });
  }
  const menuChips = () => [
    { label: t('menuReport'), icon: '🌾', run: () => { S = fresh(); S.stage = 'collect'; spokeDeadline = false; next(); } },
    { label: t('menuRejected'), icon: '📄', run: startRejected },
    { label: t('menuHelp'), icon: '❓', run: help },
  ];
  function help() { const line = t('help'); bot(line); chips(menuChips()); return turn(line); }

  // ---------- photos ----------
  async function takePhotos() {
    stopListening(); clearChips();
    const photos = await window.SmartCamera.capture({ shots: ['wide', 'close'], t, say: (txt, o) => say(txt, o) });
    if (!photos) { const line = t('photoAsk'); bot(line); chips([{ label: '📷 ' + t('photoBtn'), run: takePhotos }, { label: t('photoSkip'), run: () => next() }]); return turn(line); }
    showPhotos(photos); S.photos = photos.length; save();
    const line = t('photoDone'); bot(line); await say(line);
    return next();
  }
  function showPhotos(photos) {
    for (const p of photos) {
      const box = document.createElement('div');
      const img = document.createElement('img'); img.src = p.url; img.alt = t('shot_' + p.kind);
      const cap = document.createElement('p');
      cap.textContent = `${t('shot_' + p.kind)} · ${t('takenAt', { time: new Date(p.at).toLocaleTimeString(code(), { hour: 'numeric', minute: '2-digit' }) })}${p.place ? ' · 📍' : ''}`;
      box.append(img, cap); bubble('me photo-msg', box);
    }
  }

  // ---------- sending ----------
  const pad = n => String(n).padStart(2, '0');
  const newRef = () => { const d = new Date(); return 'BS' + String(d.getFullYear()).slice(2) + pad(d.getMonth() + 1) + pad(d.getDate()) + Math.floor(1000 + Math.random() * 9000); };
  const spell = ref => ref.split('').join(' ');
  // Send the finished report to the operator desk. Offline: keep it on the phone and send later.
  const toServer = (c, photos, l) => ({ crop: c.crop, cause: c.cause, lossAt: c.date.ms, areaAcres: c.area.acres,
    areaSaid: `${c.area.n} ${c.area.unit}`, damagePct: c.damage.pct, village: c.village, photos, lang: l });
  async function post(body) {
    const r = await fetch('/api/chat-reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw Object.assign(new Error('send failed'), { status: r.status });
    return (await r.json()).ref;
  }
  async function flushPending() {
    const pending = store.get(K.pending, []); if (!pending.length || !navigator.onLine) return;
    const left = [];
    for (const item of pending) { try { await post(item.body); } catch (e) { if (e.status !== 400) left.push(item); } }
    store.set(K.pending, left);
  }
  async function submit() {
    const body = toServer(S.claim, S.photos, lang);
    let ref = null;
    if (navigator.onLine) { try { ref = await post(body); } catch { ref = null; } }
    if (!ref) { ref = newRef(); const q = store.get(K.pending, []); q.push({ ref, body }); store.set(K.pending, q); }
    const reports = store.get(K.reports, []); reports.push({ ref, claim: S.claim, photos: S.photos, lang, sentAt: Date.now() }); store.set(K.reports, reports);
    const wrap = document.createElement('div');
    const p = document.createElement('p'); p.textContent = t('submitted', { ref: '' }).replace(/[\s.।]+$/, '');
    const r = document.createElement('p'); r.className = 'ref'; r.textContent = ref;
    wrap.append(p, r); bubble('bot', wrap);
    const h = hoursLeft();
    S.stage = 'done'; store.del(K.draft);
    chips(menuChips());
    await turn([t('submitted', { ref: spell(ref) }), h > 0 ? t('hoursLeft', { h }) : t('deadlinePassed')]);
  }

  // ---------- rejected claims (dummy data) ----------
  const REJECTED = [
    { id: 'PMFBY-DEMO-1041', crop: 'wheat', reason: 'blurry', shots: ['close', 'wide'], lossDate: Date.now() - 9 * DAY },
    { id: 'PMFBY-DEMO-1042', crop: 'paddy', reason: 'field', shots: ['wide', 'mark'], lossDate: Date.now() - 14 * DAY },
    { id: 'PMFBY-DEMO-1043', crop: 'cotton', reason: 'dark', shots: ['wide', 'close'], lossDate: Date.now() - 6 * DAY },
    { id: 'PMFBY-DEMO-1044', crop: 'mustard', reason: 'late', shots: [], lossDate: Date.now() - 11 * DAY },
  ];
  function startRejected() {
    S.stage = 'rej-pick'; save();
    const line = t('rejList'); bot(line);
    const sent = store.get(K.rejected, {});
    const list = document.createElement('div'); list.className = 'claims';
    for (const c of REJECTED) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'claim-btn';
      const ic = document.createElement('span'); ic.className = 'ic'; ic.textContent = lex.cropIcons[c.crop]; ic.setAttribute('aria-hidden', 'true');
      const tx = document.createElement('span');
      const nm = document.createElement('strong'); nm.textContent = t('crop_' + c.crop);
      const sm = document.createElement('small'); sm.textContent = `${fmtDate(c.lossDate)} · ${c.id}`;
      const tag = document.createElement('span'); tag.className = 'tag' + (sent[c.id] ? ' sent' : ''); tag.textContent = sent[c.id] ? `${t('sentTitle')} · ${sent[c.id].ref}` : t('rejected');
      tx.append(nm, sm, tag); b.append(ic, tx);
      b.addEventListener('click', () => { me(t('crop_' + c.crop)); openRejected(c); });
      list.append(b);
    }
    const wrap = document.createElement('div'); const p = document.createElement('p'); p.textContent = line; wrap.append(p, list);
    log.lastElementChild.remove(); bubble('bot', wrap);
    chips(REJECTED.map(c => ({ label: t('crop_' + c.crop), icon: lex.cropIcons[c.crop], run: () => openRejected(c) })), { pictures: true });
    return turn(line);
  }
  function openRejected(c) {
    clearChips(); S.rejId = c.id; save();
    const sent = store.get(K.rejected, {})[c.id];
    const why = `${t('reasonLabel')}: ${t('r_' + c.reason)}`;
    bot(why);
    if (sent) { const line = `${t('sentTitle')} · ${sent.ref}. ${t('reviewNote')}`; bot(line); chips(menuChips()); return turn([why, line], { listenAfter: false }); }
    if (c.reason === 'late') { S.stage = 'late-reason'; const ask = t('lateAsk'); bot(ask); return turn([why, ask]); }
    S.stage = 'rej-photo';
    const offer = t('rejPhotoOffer'); bot(offer);
    yesNo(() => rejPhotos(c), () => { S.stage = 'menu'; chips(menuChips()); });
    return turn([why, offer]);
  }
  async function rejPhotos(c) {
    stopListening(); clearChips();
    const photos = await window.SmartCamera.capture({ shots: c.shots, t, say: (x, o) => say(x, o) });
    if (!photos) { S.stage = 'rej-photo'; const offer = t('rejPhotoOffer'); bot(offer); yesNo(() => rejPhotos(c), () => chips(menuChips())); return turn(offer); }
    showPhotos(photos);
    S.stage = 'rej-send'; save();
    const line = t('rejSendAsk'); bot(line);
    yesNo(() => sendRejected(c, 'photos'), () => { S.stage = 'menu'; chips(menuChips()); });
    return turn(line);
  }
  async function sendRejected(c, kind) {
    const ref = newRef(); const all = store.get(K.rejected, {}); all[c.id] = { ref, kind, at: Date.now() }; store.set(K.rejected, all);
    const wrap = document.createElement('div'); const r = document.createElement('p'); r.className = 'ref'; r.textContent = ref;
    const n = document.createElement('p'); n.textContent = t('reviewNote'); wrap.append(r, n); bubble('bot', wrap);
    S.stage = 'menu'; save(); chips(menuChips());
    await turn([kind === 'appeal' ? t('appealSent', { ref: spell(ref) }) : t('refSpeak', { ref: spell(ref) }), t('reviewNote')]);
  }
  function appeal(c, reason) {
    const body = t('appealBody', { crop: t('crop_' + c.crop), date: fmtDate(c.lossDate), reason: reason.replace(/[.।]+$/, ''), id: c.id });
    const wrap = document.createElement('div'); const h = document.createElement('strong'); h.textContent = t('appealTitle');
    const p = document.createElement('p'); p.className = 'letter'; p.textContent = body; wrap.append(h, p); bubble('bot', wrap);
    S.stage = 'late-confirm'; S.appealReason = reason; save();
    const ask = t('sendAsk'); bot(ask);
    yesNo(() => sendRejected(c, 'appeal'), () => { S.stage = 'late-reason'; const a = t('lateAsk'); bot(a); turn(a); });
    return turn([body, ask]);
  }

  // ---------- understanding each answer ----------
  async function input(text, { confidence = 0, typed = false } = {}) {
    text = String(text || '').trim(); if (!text) return;
    me(text); clearChips(); waiting = false; silences = 0;
    // Noise: low recognition confidence -> never guess, ask to repeat.
    if (!typed && confidence > 0 && confidence < 0.45) {
      S.fails++; save(); const line = S.fails >= 2 ? `${t('notSure')} ${S.field === 'village' ? t('typeHere') : t('pickBelow')}` : t('notSure');
      bot(line); if (S.fails >= 2) pictures(S.field); return turn(line);
    }
    // Mixed language: if he speaks in another script, reply in that language from now on.
    const spoken = U.scriptLang(text, lex);
    if (spoken && spoken !== lang && !(spoken === 'hi' && lang === 'mr')) setLang(spoken, { quiet: true });
    // Short commands work anywhere.
    const words = U.tokens(text).length, cmd = words <= 3 ? U.intent(text, lex) : null;
    if (cmd === 'stop') { hush(); stopListening(); return; }
    if (cmd === 'repeat') { bot(lastBotText); return turn(lastBotText); }
    if (cmd === 'help') return help();

    const yn = U.answer(text, lex);
    switch (S.stage) {
      case 'menu': case 'done': {
        if (U.intent(text, lex) === 'rejected') return startRejected();
        const found = U.parse(text, { lex, lang });
        if (Object.keys(found).length) { S = { ...fresh(), stage: 'collect' }; spokeDeadline = false; apply(found); card(); return next(); }
        return notUnderstood();
      }
      case 'collect': {
        const found = U.parse(text, { lex, lang, field: S.field });
        if (found[S.field] != null || (S.field === 'area' && S.pendingArea == null && found.area)) {
          const only = Object.fromEntries(Object.entries(found).filter(([f]) => f === S.field || S.claim[f] == null));
          apply(only); S.fails = 0; return next();
        }
        return notUnderstood();
      }
      case 'convert': case 'confirm': case 'photos': case 'rej-photo': case 'rej-send': case 'late-confirm': {
        // A new value instead of yes/no ("no, 3 acre") fixes just that field.
        if (S.stage === 'confirm') {
          const found = U.parse(text, { lex, lang });
          if (Object.keys(found).length && yn !== 'yes') { apply(found); bot(t('fixed')); return next(); }
        }
        if (S.stage === 'photos') { if (yn === 'no') { S.photos = 0; return next(); } return takePhotos(); }
        if (yn === 'yes') return S.onYes?.();
        if (yn === 'no') return S.onNo?.();
        return notUnderstood(true);
      }
      case 'fix': {
        const f = U.fieldNamed(text, lex);
        if (f) { S.claim[f] = null; S.fails = 0; return next(); }
        const found = U.parse(text, { lex, lang });
        if (Object.keys(found).length) { apply(found); bot(t('fixed')); return next(); }
        return notUnderstood();
      }
      case 'rej-pick': {
        const crop = U.parse(text, { lex, lang }).crop;
        const n = U.tokens(text).map(x => Number(x) || lex.numbers[x]).find(Boolean);
        const c = REJECTED.find(r => r.crop === crop) || REJECTED[(n || 0) - 1];
        if (c) return openRejected(c);
        return notUnderstood();
      }
      case 'late-reason': {
        const c = REJECTED.find(r => r.id === S.rejId);
        if (words < 2) return notUnderstood();
        return appeal(c, text);
      }
    }
    return notUnderstood();
  }
  function notUnderstood(yesNoQuestion = false) {
    S.fails++; save();
    let line = t('notSure');
    if (S.fails >= 2) { line += ' ' + (S.field === 'village' ? t('typeHere') : t('pickBelow')); if (yesNoQuestion) yesNo(S.onYes, S.onNo); else pictures(S.field); }
    else if (S.field) line = t('simple_' + S.field);
    if (yesNoQuestion) yesNo(S.onYes, S.onNo);
    bot(line); return turn(line);
  }

  // ---------- language switching ----------
  function setLang(id, { quiet = false } = {}) {
    lang = id; safe(() => localStorage.setItem(K.lang, id)); translateStatic(); noVoiceShown = false; renderDeadline();
    if (!quiet && started) { // re-ask the current question in the new language
      if (S.stage === 'collect' && S.field) askField(S.field);
      else if (S.stage === 'confirm') readback();
      else { const line = t('greet'); bot(line); chips(menuChips()); turn(line); }
    }
  }
  function openLangSheet() {
    const grid = $('lang-grid'); grid.replaceChildren();
    for (const [id, name] of Object.entries(L.names)) {
      const b = document.createElement('button'); b.type = 'button'; b.lang = id; b.textContent = name; b.setAttribute('aria-pressed', String(id === lang));
      b.addEventListener('click', () => { $('lang-sheet').close(); setLang(id); });
      grid.append(b);
    }
    $('lang-sheet').showModal();
  }

  // ---------- network ----------
  function net() {
    const off = !navigator.onLine; $('offline').hidden = !off; $('offline').textContent = off ? '📵 ' + t('offline') : '';
    if (off) save();
  }
  window.addEventListener('offline', net);
  window.addEventListener('online', () => { net(); bot(t('backOnline'), { speak: false }); flushPending(); });

  // ---------- wiring ----------
  function syncHands() { $('hands').setAttribute('aria-pressed', String(handsFree)); store.set(K.hands, handsFree); }
  $('hands').addEventListener('click', () => { handsFree = !handsFree; syncHands(); if (!handsFree) stopListening(); });
  $('mic').addEventListener('click', () => { waiting = true; silences = 0; listen(); });
  $('composer').addEventListener('submit', e => { e.preventDefault(); const v = $('text').value; $('text').value = ''; stopListening(); input(v, { typed: true }); });
  $('lang').addEventListener('click', openLangSheet);
  $('start-lang').addEventListener('click', openLangSheet);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { hush(); stopListening(); } });

  let started = false;
  async function start() {
    started = true; $('start').hidden = true; $('mic').focus();
    net(); syncHands();
    const draft = S.stage !== 'menu' && S.stage !== 'done' && S.savedAt && Date.now() - S.savedAt < 7 * DAY;
    if (location.hash === '#rejected') { S = fresh(); return startRejected(); }
    if (draft && ['collect', 'convert', 'photos', 'confirm', 'fix'].includes(S.stage)) {
      const line = t('resume'); bot(line); await say(line); card(); spokeDeadline = false; return next();
    }
    S = fresh(); save();
    chips(menuChips());
    bot(t('greet')); bot(t('greet2'));
    return turn([t('greet'), t('greet2')]);
  }
  $('start-btn').addEventListener('click', start);
  flushPending();
  translateStatic(); syncHands(); renderDeadline();
  $('start-btn').focus();
})();
