'use strict';
// BimaSathi chat. Follows the project doc's voice flow:
// greet -> farmer speaks freely -> fill 6 fields -> ask only missing ones, one at a time ->
// guided evidence -> explicit readback -> durable server receipt, with a verified deadline only.
// Rejected claims (photo fix or late-reporting appeal) live inside the same chat.
// Words come from lang.js/flow-copy.js. Speech uses server-side Sarvam.
(() => {
  // Existing quick reports and appeal links keep their offline workflow.
  const quick=new URLSearchParams(location.search).get('quick')==='1';
  let savedQuick=false;
  try{savedQuick=Boolean(localStorage.getItem('bimasathi-chat-draft') || localStorage.getItem('bimasathi-chat-pending'));}catch{}
  if(!quick&&!location.hash&&!savedQuick){location.replace('/claim.html');return;}
  const L = window.BIMA_LANG, U = window.BimaUnderstand, lex = L.lexicon;
  const $ = id => document.getElementById(id);
  const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
  const store = {
    get: (k, fb) => safe(() => JSON.parse(localStorage.getItem(k)) ?? fb, fb),
    set: (k, v) => safe(() => {localStorage.setItem(k, JSON.stringify(v));return true;},false),
    del: k => safe(() => localStorage.removeItem(k)),
  };
  const K = { lang: 'bimasathi-language', hands: 'bimasathi-handsfree', draft: 'bimasathi-chat-draft', reports: 'bimasathi-chat-reports', pending: 'bimasathi-chat-pending', rejected: 'bimasathi-camera-claims' };
  const FIELDS = ['crop', 'cause', 'date', 'area', 'damage', 'village'];
  const FIELD_ICON = { crop: '🌾', cause: '⛈️', date: '📅', area: '📐', damage: '💔', village: '🏡' };
  const HOUR = 3600000, DAY = 24 * HOUR;
  let turnId=0, saving=false, sessionReady=false;

  // ---------- language ----------
  function defaultLang() {
    const saved = safe(() => localStorage.getItem(K.lang), null);
    if (L.text[saved]) return saved;
    const shared = window.BimaLanguage?.value;
    return L.text[shared] ? shared : 'hi';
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
  let noVoiceShown=false,lastBotText='';
  let speaking = false;
  const hush = () => { turnId++; window.BimaVoice?.stop(); };
  async function say(text) {
    speaking=true;setStatus();
    try { const ok=await window.BimaVoice.speak(text,lang);$('voice-note').hidden=ok;
      if(!ok)$('voice-note').textContent=t('noVoice');
    } finally {speaking=false;setStatus();}
  }

  // ---------- listening (speech-to-text) ----------
  const Recognition = window.BimaVoice?.Recognition;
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
      // We cancelled listening ourselves (e.g. to speak): nothing went wrong, say nothing.
      if (e.error === 'aborted') return;
      handsFree = false; syncHands(); waiting=false;
      // Nothing is being saved here, so never show the saving-failed line for a mic hiccup.
      const blocked = ['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error);
      bot(blocked ? t('micUnsupported') : t('notHeard'), { speak: false });
    };
    rec.onend = () => {
      listening = false; setStatus();
      if (final) { $('text').value = ''; silences = 0; input(final, { confidence: conf }); }
      else onSilence();
    };
    listening = true; setStatus();
    safe(() => rec.start(), null);
  }
  function stopListening() { if(rec){rec.onend=null;rec.abort();rec=null;}listening=false;setStatus(); }

  // After the bot finishes talking, start listening by itself (hands-free).
  let waiting = false;
  async function turn(lines, { listenAfter = true } = {}) {
    const id=++turnId;
    for (const line of [].concat(lines)) {if(id!==turnId)return;await say(line);}
    if(id!==turnId)return;
    waiting = listenAfter;
    if (listenAfter && handsFree && Recognition && !document.querySelector('.sc') && document.visibilityState === 'visible') listen();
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
    // The chip tray shrinks the conversation; keep the latest message in view.
    const log = $('log'); requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; });
  }
  const clearChips = () => $('chips').replaceChildren();

  // ---------- the claim being built (saved as a draft on the phone) ----------
  let S = fresh();
  function fresh() { return { draftId:crypto.randomUUID(), requestId:crypto.randomUUID(), stage: 'menu', claim: {}, field: null, fails: 0, pendingArea: null, photos: 0, photosAsked: false, rejId: null }; }
  const save = () => {if(!store.set(K.draft,{...S,savedAt:Date.now()})){$('offline').hidden=false;$('offline').textContent=t('needsAttention');}};

  const label = {
    crop: c => L.text[lang]['crop_'+c.crop] || c.crop,
    cause: c => L.text[lang]['cause_'+c.cause] || c.cause,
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

  // ---------- Verified-rule deadline, when one has been recorded ----------
  let spokeDeadline = false;
  // Verified rule when the case has one; otherwise an ESTIMATE from the 72-hour PMFBY rule, counted from the
  // start of the loss day when the time is unknown (the cautious end), and always labelled as an estimate.
  const estimated = () => !S.verifiedDeadline && S.claim.date?.ms != null;
  function hoursLeft() {
    if (S.verifiedDeadline) return Math.floor((new Date(S.verifiedDeadline).getTime()-Date.now()) / HOUR);
    return S.claim.date?.ms != null ? Math.floor((S.claim.date.ms + 72 * HOUR - Date.now()) / HOUR) : null;
  }
  function renderDeadline() {
    const h = hoursLeft(), bar = $('deadline');
    if (h === null || S.stage === 'menu' && !S.claim.date) { bar.hidden = true; return; }
    bar.hidden = false; bar.classList.toggle('urgent', h < 24);
    const est = estimated();
    bar.replaceChildren(h > 0 ? `⏳ ${est ? '~' : ''}${t('hoursShort', { h })}` : t(est ? 'deadlinePassed' : 'deadlineUnknown'));
    if (est) { const note = document.createElement('small'); note.className = 'deadline-note'; note.textContent = t('deadlineUnknown'); bar.append(note); }
  }
  setInterval(renderDeadline, 60000);

  // ---------- applying what was understood ----------
  function apply(found) {
    window.BimaChat.supersede(S.requestId).catch(()=>{});S.requestId=crypto.randomUUID();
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
    if (S.claim.date && !spokeDeadline && hoursLeft()!==null) {
      spokeDeadline = true; const h = hoursLeft();
      const line = (h > 0 ? t('hoursLeft', { h }) : t('deadlinePassed')) + (estimated() ? ' ' + t('deadlineUnknown') : ''); bot(line); await say(line);
    }
    if (S.pendingArea) {
      S.stage = 'convert';
      const a = S.pendingArea;
      if(a.needsUnit){ S.pendingArea=null;bot(t('unitNeeded'));return askField('area'); }
      const line = t('convertConfirm', { n: a.n, unit: t('u_' + a.unit) || a.unit, acres: a.acres });
      bot(line); yesNo(() => { S.claim.area = { ...S.pendingArea, unit: S.pendingArea.unit }; S.pendingArea = null; next(); }, () => { S.pendingArea = null; S.claim.area = null; askField('area'); });
      return turn(line);
    }
    const missing = FIELDS.find(f => S.claim[f] == null);
    if(S.editField){const field=S.editField;S.editField=null;return askField(field);}
    if (missing) return askField(missing);
    if (!S.photosAsked || S.stage==='photos') {
      S.stage = 'photos'; S.photosAsked = true; save();
      const line = t('photoAsk'); bot(line);
      chips([{ label: '📷 ' + t('photoBtn'), run: takePhotos }, { label: t('photoSkip'), run: () => { S.stage='collect';next(); } }]);
      return turn(line);
    }
    return readback();
  }
  function askField(f) {
    S.stage = 'collect'; S.field = f; save();
    const line = S.fails ? t('simple_' + f) : t('ask_' + f);
    bot(line); pictures(f);
    const saveButton=document.createElement('button');saveButton.type='button';saveButton.className='chip';saveButton.textContent=t('saveDraft');saveButton.addEventListener('click',()=>submit(false));$('chips').append(saveButton);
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
    chips(FIELDS.map(f => ({ label: t('f_' + f), icon: FIELD_ICON[f], run: () => { S.editField=f;S.fails=0;next(); } })), { pictures: true });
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
    chips(opts || [], { pictures: true });
  }
  const menuChips = () => [
    { label: t('menuReport'), icon: '🌾', run: () => { const caseId=Object.values(S.claim).some(v=>v!=null)?null:S.caseId,version=S.version;S = fresh();S.caseId=caseId;S.version=version;S.stage = 'collect'; spokeDeadline = false; next(); } },
    { label: t('menuRejected'), icon: '📄', run: startRejected },
    { label: t('menuHelp'), icon: '❓', run: help },
    { label:t('saveDraft'),icon:'💾',run:()=>submit(false) },
    { label:t('proofs'),icon:'📎',run:addProof },
    { label:t('continueDraft'),icon:'📂',run:resumeSaved },
    { label:t('retry'),icon:'↻',run:()=>window.BimaChat.flush() },
  ];
  function help() { const line = t('help'); bot(line); chips(menuChips()); return turn(line); }

  // ---------- photos ----------
  async function takePhotos() {
    stopListening(); clearChips();
    const photos = await window.SmartCamera.capture({ shots: ['wide', 'close'], t, say: (txt, o) => say(txt, o) });
    if (!photos) { const line = t('photoAsk'); bot(line); chips([{ label: '📷 ' + t('photoBtn'), run: takePhotos }, { label: t('photoSkip'), run: () => {S.stage='collect';next();} }]); return turn(line); }
    try { const kept=await window.BimaChat.savePhotos(S.draftId,photos);S.photos=kept.length; } catch {bot(t('needsAttention'));return turn(t('needsAttention'),{listenAfter:false});}
    showPhotos(photos); S.stage='collect';save();
    const line = t('photoDone'); bot(line); await say(line);
    return next();
  }
  function showPhotos(photos) {
    for (const p of photos) {
      const box = document.createElement('div');
      const img = document.createElement('img'); img.src = p.url; img.alt = t('shot_' + p.kind);
      const cap = document.createElement('p');
      cap.textContent = `${t('shot_' + p.kind)} · ${p.origin==='gallery'?t('pickFile'):t('takenAt', { time: new Date(p.at).toLocaleTimeString(code(), { hour: 'numeric', minute: '2-digit' }) })}${p.place ? ' · 📍' : ''}`;
      box.append(img, cap); bubble('me photo-msg', box);
    }
  }

  // ---------- durable case and attachment delivery ----------
  const spell = ref => String(ref).split('').join(' ');
  function toServer(confirmed) {
    const c=S.claim, d=c.date && new Date(c.date.ms);
    return {requestId:S.requestId,draftId:S.draftId,caseId:S.caseId || undefined,version:S.version,confirmed,
      crop:c.crop,cause:c.cause,village:c.village,lossAt:c.date?.ms,
      lossDate:d?`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`:undefined,
      areaAcres:c.area?.acres,areaSaid:c.area?`${c.area.n} ${c.area.unit}`:undefined,damagePct:c.damage?.pct,photos:S.photos,lang,story:S.story};
  }
  async function flushPending(){ return window.BimaChat.flush(); }
  async function submit(confirmed=true){
    if(saving)return;saving=true;stopListening();hush();clearChips();
    try{
      if(!sessionReady)await bindSession();
      const body=toServer(confirmed),result=await window.BimaChat.send(body,S.draftId);
      if(result.caseId){S.caseId=result.caseId;S.received=true;if(result.version)S.version=result.version;}
      if(result.state==='received'){
        S.stage='done';store.del(K.draft);const line=t('received',{ref:result.caseId});if(firstReceipt(body.requestId))bot(line);receiptActions(result.caseId);await turn(line,{listenAfter:false});
      }else{save();const key=result.state==='attachments_pending'?'attachmentsPending':result.state==='needs_attention'?'needsAttention':'queued';const line=t(key,{ref:result.caseId || ''});bot(line);chips([{label:t('retry'),run:async()=>{await flushPending();await resumeSaved();}},{label:t('menuHelp'),run:help}]);await turn(line,{listenAfter:false});}
    }catch{save();bot(t('needsAttention'));await turn(t('needsAttention'),{listenAfter:false});}
    finally{saving=false;}
  }
  function receiptActions(id){chips([{label:t('openCase'),run:()=>location.assign('/farmer.html?case='+encodeURIComponent(id))},{label:t('connectWhatsApp'),run:()=>connectCase(id)},{label:t('proofs'),run:addProof},...menuChips().filter(c=>c.label!==t('proofs'))]);}
  async function connectCase(id){try{const result=await window.BimaChat.request(`/api/chat-reports/${id}/connect`,{});if(result.url){const a=document.createElement('a');a.href=result.url;a.textContent=t('connectWhatsApp');bubble('bot',a);await turn(t('connectWhatsApp'),{listenAfter:false});}else receiptActions(id);}catch{bot(t('needsAttention'));}}
  async function addProof(){
    const purposes=['crop_photo','identity','crop_proof','land_record','policy','receipt'];
    const names={crop_photo:'Crop photograph',identity:'Identity proof',crop_proof:'Crop proof',land_record:'Land record',policy:'Policy',receipt:'Receipt'};
    const labels=window.BimaSathiI18n;
    chips(purposes.map(purpose=>({label:labels?.text(names[purpose]) || t('proof_'+purpose),run:()=>{
      const input=document.createElement('input');input.type='file';input.accept='image/jpeg,image/png,image/webp,application/pdf';input.hidden=true;document.body.append(input);
      input.addEventListener('change',async()=>{const file=input.files[0];input.remove();if(!file)return;try{await window.BimaChat.savePhotos(S.draftId,[{blob:file,kind:'document',purpose,origin:'gallery',at:Date.now()}]);S.photos=(await window.BimaChat.photos(S.draftId)).length;S.stage='collect';save();bot(t('photoDone'));if(S.received){const result=await window.BimaChat.sendAttachments(S.caseId,S.draftId);bot(t(result.state==='received'?'received':'attachmentsPending',{ref:S.caseId}));receiptActions(S.caseId);}else await next();}catch{bot(t('needsAttention'));}});input.click();
    }})));
    await turn(t('proofs'),{listenAfter:false});
  }
  async function startRejected(){
    stopListening();S.stage='menu';save();
    try{const {cases}=await window.BimaChat.request('/api/chat-reports');const rejected=cases.filter(c=>c.status==='Rejected');
      // No rejected case on this phone yet: never a dead end. Offer the menu (add the rejection letter as proof, report, help).
      if(!rejected.length){bot(t('noCases'));chips(menuChips().filter(c=>c.run!==startRejected));return turn(t('noCases'),{listenAfter:false});}
      chips(rejected.map(c=>({label:`${c.id} · ${c.fields.crop || ''}`,run:()=>location.assign('/farmer.html?case='+encodeURIComponent(c.id)+'&tab=appeals')})));
    }catch{bot(t('needsAttention'));}
  }
  function fromCase(bundle){const c=bundle.claim,f=c.fields;const crop=U.parse(String(f.crop || ''),{lex,lang}).crop || f.crop;return {...fresh(),caseId:c.id,version:c.version,verifiedDeadline:f.reportingRule?.deadline,stage:'collect',claim:{crop,cause:f.peril,date:f.lossDate?{ms:new Date(f.lossDate+'T12:00:00').getTime()}:null,area:f.area?{n:f.area.value,unit:f.area.unit==='hectares'?'hectare':'acre',acres:f.area.value*(f.area.unit==='hectares'?2.4710538147:1)}:null,damage:f.damagePercent?{pct:f.damagePercent}:null,village:f.village},story:f.story,photos:bundle.evidence.filter(e=>!e.withdrawn_at).length,photosAsked:bundle.evidence.some(e=>!e.withdrawn_at)};}
  async function bindSession(){
    const session=await window.BimaChat.init();
    const base='bimasathi-chat-'+session.owner;
    K.draft=base+'-draft';K.reports=base+'-reports';K.pending=base+'-pending';
    const draft=store.get(K.draft,null);if(draft)S=draft;
    else if(session.caseId&&!session.offline){const bundle=await window.BimaChat.request('/api/chat-reports/'+session.caseId);S=Object.keys(bundle.claim.fields).length?fromCase(bundle):{...fresh(),caseId:bundle.claim.id,version:bundle.claim.version};}
    else S=fresh();
    if(session.language)setLang(session.language,{quiet:true,persist:false});
    sessionReady=true;return session;
  }
  async function resumeSaved(){
    try{const {cases}=await window.BimaChat.request('/api/chat-reports');if(!cases.length){bot(t('noCases'));return;}
      chips(cases.map(c=>({label:`${c.id} · ${c.fields.crop || ''}`,run:async()=>{const bundle=await window.BimaChat.request('/api/chat-reports/'+c.id);S=fromCase(bundle);save();card();next();}})));
      return turn(t('continueDraft'),{listenAfter:false});
    }catch{bot(t('needsAttention'));}
  }
  async function interpret(text){
    try{const result=await window.BimaChat.request('/api/chat/understand',{text,language:lang,caseId:S.caseId});
      if(result.command==='REPEAT')return turn(lastBotText);
      if(result.command==='MENU'){S.stage='menu';save();chips(menuChips());return turn(t('greet2'));}
      if(result.command==='CASES')return resumeSaved();
      if(result.command==='CAPTURE')return takePhotos();
      const tabs={STATUS:'overview',CHECKLIST:'overview',TASKS:'tasks',SURVEY:'survey',PAYMENT:'payment',PERMISSIONS:'permissions',PACK:'documents'};
      if(tabs[result.command]&&S.caseId)return location.assign('/farmer.html?case='+encodeURIComponent(S.caseId)+'&tab='+tabs[result.command]);
      if(result.command?.startsWith('UPLOAD '))return addProof();
      if(result.command==='HUMAN'||['PORTAL','EVIDENCE','DOCUMENTS','PROOFS','APPEAL'].includes(result.command)){if(S.caseId)return location.assign('/farmer.html?case='+encodeURIComponent(S.caseId));}
      if(result.command==='FORM'){S.stage='collect';return next();}
      const f=result.fields || {}, found={};
      if(f.crop)found.crop=U.parse(f.crop,{lex,lang}).crop || f.crop;
      if(f.peril)found.cause=U.parse(f.peril,{lex,lang}).cause || f.peril;
      if(f.village)found.village=f.village;
      if(f.lossDate)found.date={ms:new Date(f.lossDate+'T12:00:00').getTime()};
      if(f.area)found.area={n:f.area.value,unit:f.area.unit==='hectares'?'hectare':'acre',acres:f.area.value*(f.area.unit==='hectares'?2.4710538147:1),confirm:f.area.unit==='hectares'};
      if(f.damagePercent)found.damage={pct:f.damagePercent};
      for(const key of Object.keys(found))if(found[key]==null)delete found[key];
      if(Object.keys(found).length){if(['menu','done'].includes(S.stage))S.stage='collect';apply(found);bot(t('gotIt'));return next();}
      if(result.reply){bot(result.reply);return turn(result.reply);}
    }catch{/* Reviewed local prompts remain usable without the model. */}
    return notUnderstood();
  }

  // ---------- understanding each answer ----------
  async function input(text, { confidence = 0, typed = false } = {}) {
    text = String(text || '').trim(); if (!text || saving) return;
    stopListening();hush();
    const chosen=window.BimaLanguage.resolve(text);if(chosen){setLang(chosen);return;}
    if(S.stage==='language')return chooseLanguage();
    me(text); clearChips(); waiting = false; silences = 0;
    // Noise: low recognition confidence -> never guess, ask to repeat.
    if (!typed && confidence > 0 && confidence < 0.45) {
      S.fails++; save(); const line = S.fails >= 2 ? `${t('notSure')} ${S.field === 'village' ? t('typeHere') : t('pickBelow')}` : t('notSure');
      bot(line); if (S.fails >= 2) pictures(S.field); return turn(line);
    }
    // Mixed language: if he speaks in another script, reply in that language from now on.
    // Input can code-switch. Only an explicit choice changes the reply language.
    // Short commands work anywhere.
    const words = U.tokens(text).length;let cmd = U.intent(text, lex);if(text===t('menuReport'))cmd='report';
    if(/^(?:slower|speak slowly|धीरे बोलो|धीरे बोलें)$/iu.test(text)||text===t('slow')){window.BimaVoice.setSpeed(.75);return turn(lastBotText);}
    if(/^(?:save draft|ड्राफ्ट सुरक्षित करें)$/iu.test(text)||text===t('saveDraft'))return submit(false);
    if(/^(?:retry|फिर भेजो)$/iu.test(text)||text===t('retry'))return flushPending();
    if(/^(?:human|talk to (?:a )?person|इंसान से बात)$/iu.test(text))return S.caseId?location.assign('/farmer.html?case='+encodeURIComponent(S.caseId)+'&tab=permissions'):help();
    if(/^(?:add proof|upload (?:proof|document)|प्रमाण जोड़ो)$/iu.test(text)||text===t('proofs'))return addProof();
    if(/^(?:back|go back|वापस|पीछे)$/iu.test(text)||words<=4&&U.navTarget(text,lex)==='back'){if(S.stage==='confirm')return askWhatsWrong();if(S.stage==='collect'&&S.field){const index=FIELDS.indexOf(S.field);return askField(FIELDS[Math.max(0,index-1)]);}S.stage='menu';save();chips(menuChips());return;}
    if(cmd==='report'){S={...fresh(),stage:'collect'};return next();}
    if(U.unknown(text)){const line=S.field==='area'?t('unitNeeded'):t('notSure');bot(line);chips([{label:t('saveDraft'),run:()=>submit(false)},{label:t('menuHelp'),run:help}]);return turn(line,{listenAfter:false});}
    if (cmd === 'stop') { hush(); stopListening(); return; }
    if (cmd === 'repeat') { bot(lastBotText); return turn(lastBotText); }
    if (cmd === 'help') return help();

    const yn = U.answer(text, lex);
    switch (S.stage) {
      case 'menu': case 'done': {
        if (U.intent(text, lex) === 'rejected') return startRejected();
        const found = U.parse(text, { lex, lang });
        if (Object.keys(found).length) { S = { ...fresh(), stage: 'collect',story:text };  spokeDeadline = false; apply(found); card(); return next(); }
        return interpret(text);
      }
      case 'collect': {
        const named=U.fieldNamed(text,lex);
        const found = U.parse(text, { lex, lang, field: S.field });
        // A full sentence ("hail on my wheat, 2 acres, half gone, village Rampur") fills every field it names,
        // even when one of them is called out by name. Never keep one field and drop the rest.
        const fillsCurrent = found[S.field] != null || (S.field === 'area' && S.pendingArea == null && found.area);
        if (fillsCurrent || Object.keys(found).length > 1) {
          const only = Object.fromEntries(Object.entries(found).filter(([f]) => f === S.field || f === named || S.claim[f] == null));
          if (Object.keys(only).length) { apply(only); S.fails = 0; return next(); }
        }
        if(named&&named!==S.field){if(found[named]){apply({[named]:found[named]});return next();}return askField(named);}
        return interpret(text);
      }
      case 'convert': case 'confirm': case 'photos': case 'rej-photo': case 'rej-send': case 'late-confirm': {
        // A new value instead of yes/no ("no, 3 acre") fixes just that field.
        if (S.stage === 'confirm') {
          const named=U.fieldNamed(text,lex);if(named && /(?:change|edit|correct|बदल|सुधार)/iu.test(text)){const parsed=U.parse(text,{lex,lang,field:named});if(parsed[named]){apply({[named]:parsed[named]});return next();}return askField(named);}
          const found = U.parse(text, { lex, lang });
          if (Object.keys(found).length) { apply(found); bot(t('fixed')); return next(); }
        }
        if (S.stage === 'photos') { if (yn === 'no') { S.stage='collect';return next(); } if(yn==='yes')return takePhotos();return notUnderstood(true); }
        if (yn === 'yes') return S.onYes?.();
        if (yn === 'no') return S.onNo?.();
        return notUnderstood(true);
      }
      case 'fix': {
        const f = U.fieldNamed(text, lex);
        if (f) { S.editField=f;S.fails=0;return next(); }
        const found = U.parse(text, { lex, lang });
        if (Object.keys(found).length) { apply(found); bot(t('fixed')); return next(); }
        return notUnderstood();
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
  function setLang(id, { quiet = false, persist=true } = {}) {
    if(!L.text[id])return;stopListening();hush();window.BimaLanguage.set(id,{persist:true,emit:false});
    if(sessionReady&&persist)window.BimaChat.request('/api/chat/language',{language:id}).catch(()=>{});
    if(S.stage==='language')S.stage='menu';
    lang = id; if(persist)safe(() => localStorage.setItem(K.lang, id)); translateStatic(); noVoiceShown = false; renderDeadline();
    if (!quiet && started) { // re-ask the current question in the new language
      if (S.stage === 'collect' && S.field) askField(S.field);
      else if (S.stage === 'confirm') readback();
      else if(['photos','convert'].includes(S.stage))next();
      else if(S.stage==='fix')askWhatsWrong();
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
    try{await bindSession();}catch{bot(t('needsAttention'));return;}
    started = true; $('start').hidden = true; $('mic').focus();
    net(); syncHands();
    const draft = S.stage !== 'menu' && S.stage !== 'done' && S.savedAt && Date.now() - S.savedAt < 7 * DAY;
    if (location.hash === '#rejected') { S = fresh(); return startRejected(); }
    if (draft && ['collect', 'convert', 'photos', 'confirm', 'fix'].includes(S.stage)) {
      const line = t('resume'); bot(line); await say(line); card(); spokeDeadline = false; return next();
    }
    save();
    if(!window.BimaLanguage.hasPreference){bot(t('greet'));await say(t('greet'));return chooseLanguage();}
    chips(menuChips());
    bot(t('greet')); bot(t('greet2'));
    return turn([t('greet'), t('greet2')]);
  }
  $('start-btn').addEventListener('click', start);
  window.addEventListener('bimasathi:language',e=>{if(e.detail.language!==lang)setLang(e.detail.language,{persist:false});});
  // The direct save and the background queue can both report the same receipt: announce it once.
  const announced=new Set();function firstReceipt(id){if(!id)return true;if(announced.has(id))return false;announced.add(id);return true;}
  window.addEventListener('bimasathi:receipt',e=>{if(e.detail.state==='received'){const line=t('received',{ref:e.detail.caseId});if(firstReceipt(e.detail.requestId))bot(line);if(e.detail.requestId===S.requestId){S.caseId=e.detail.caseId;S.received=true;S.stage='done';store.del(K.draft);receiptActions(e.detail.caseId);}}});
  function chooseLanguage(){S.stage='language';chips(Object.entries(L.names).map(([id,name])=>({label:name,run:()=>setLang(id)})));bot(t('languagePrompt'));return turn(t('languagePrompt'));}
  translateStatic(); syncHands(); renderDeadline();
  $('start-btn').focus();
})();
