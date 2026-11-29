'use strict';
// Operator voice desk. The operator says one line ("Ramesh, 98765 43210, Sitapur, kal ole, 2 acre
// gehun, aadha") and the form fills itself; then "save". Queue on the right, most urgent first.
// Same rule-based understanding as the farmer chat (understand.js): no key, never guesses.
(() => {
  const L = window.BIMA_LANG, U = window.BimaUnderstand, lex = L.lexicon;
  const $ = id => document.getElementById(id);
  const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
  const LANG_KEY = 'bimasathi-language';
  let lang=window.BimaLanguage.value;let requestId=crypto.randomUUID();
  const t = (k, v = {}) => (L.text[lang][k] ?? L.text.en[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '');
  const code = () => L.speechCodes[lang];
  const form = $('report');
  const F = name => form.elements[name];
  const FIELDS = ['farmerName', 'phone', 'crop', 'cause', 'lossAt', 'areaAcres', 'damagePct', 'village'];
  const LABEL = { farmerName: 'desk_fName', phone: 'desk_fPhone', crop: 'desk_fCrop', cause: 'desk_fCause', lossAt: 'desk_fDate', areaAcres: 'desk_fArea', damagePct: 'desk_fDamage', village: 'desk_fVillage' };
  let selectedField;

  // ---------- words on screen ----------
  function fillSelect(sel, keys, prefix) {
    const keep = sel.value; sel.replaceChildren(new Option(t('desk_choose'), ''));
    for (const k of keys) sel.append(new Option(`${(prefix === 'crop_' ? lex.cropIcons : lex.causeIcons)[k] || ''} ${t(prefix + k)}`, k));
    sel.value = keep;
  }
  function translate() {
    document.documentElement.lang = lang;
    for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t);
    for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
    $('say').placeholder = t('desk_hint');
    fillSelect(F('crop'), Object.keys(lex.crops), 'crop_'); fillSelect(F('cause'), Object.keys(lex.causes), 'cause_');
    render();
  }

  // ---------- speech ----------
  const say=text=>window.BimaVoice.speak(text,lang);
  const hush = () => { window.speechSynthesis?.cancel(); window.BimaVoice?.stop(); };
  const Recognition = window.BimaVoice?.Recognition;
  let rec = null;
  function listen() {
    if (!Recognition) { status(t('micUnsupported'), true); $('say').focus(); return; }
    if (rec) { rec.stop(); return; }
    hush();
    rec = new Recognition(); rec.lang = code(); rec.interimResults = true; rec.continuous = false;
    let final = '';
    rec.onresult = e => { const r = e.results[e.results.length - 1]; $('say').value = r[0].transcript; if (r.isFinal) final = r[0].transcript; };
    rec.onend = () => { rec = null; $('mic').classList.remove('on'); $('mic').setAttribute('aria-pressed', 'false'); $('mic-label').textContent = t('desk_mic'); if (final.trim()) { $('say').value = ''; heard(final); } };
    rec.onerror = () => {status(t('notHeard'),true);};
    $('mic').classList.add('on'); $('mic').setAttribute('aria-pressed', 'true'); $('mic-label').textContent = t('desk_listening');
    safe(() => rec.start());
  }
  function status(text, warn = false) { $('status').textContent = text; $('status').classList.toggle('warn', warn); }

  // ---------- one spoken line -> form ----------
  const pad = n => String(n).padStart(2, '0');
  const toLocalInput = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  function set(name, value) {
    const el = F(name); el.value = value; el.classList.remove('filled'); void el.offsetWidth; el.classList.add('filled');
  }
  function missing() { return FIELDS.filter(n => !F(n).value); }
  async function heard(text) {
    $('heard').hidden = false; $('heard').textContent = `“${text}”`;
    const chosen=window.BimaLanguage.resolve(text);if(chosen){window.BimaLanguage.set(chosen);return;}
    if(/^(?:slower|speak slowly|धीरे बोलो)$/iu.test(text)){window.BimaVoice.setSpeed(.75);return readList();}
    const toks = U.tokens(text);
    if(text===t('desk_save'))return save();if(text===t('desk_clear'))return clearField();if(text===t('desk_readList'))return readList();
    const namedClear=text.match(/^(?:clear|empty)\s+(.+?)[.!?]?$/iu);
    if(namedClear){
      const name=FIELDS.find(key=>[t(LABEL[key]),L.text.en[LABEL[key]],key].some(label=>label?.toLowerCase()===namedClear[1].toLowerCase()));
      if(name || /^(?:field|this field)$/iu.test(namedClear[1]))return clearField(name);
    }
    const has = words => toks.some(tok => words.some(w => tok === w || (!/^[\x00-\x7F]+$/.test(w) && tok.startsWith(w))));
    if (toks.length <= 3 && has(lex.saveWords)) return save();
    if (toks.length <= 3 && has(lex.clearWords)) return clearField();
    if (toks.length <= 4 && U.navTarget(text, lex) === 'read') return readList();
    if (toks.length <= 3 && U.answer(text, lex) === 'yes' && !missing().some(n => ['crop', 'lossAt', 'village'].includes(n))) return save();

    const p = U.parse(text, { lex, lang }), who = U.parsePerson(text, lex);
    let n = 0;
    if (who.name) { set('farmerName', who.name); n++; }
    if (who.phone) { set('phone', who.phone); n++; }
    if (p.crop) { set('crop', p.crop); n++; }
    if (p.cause) { set('cause', p.cause); n++; }
    if (p.date) { set('lossAt', toLocalInput(p.date.ms)); n++; }
    if (p.damage) { set('damagePct', p.damage.pct); n++; }
    if (p.village) { set('village', p.village); n++; }
    let note = '';
    if (p.area && p.area.acres!==null) {
      set('areaAcres', p.area.acres); n++;
      form.dataset.areaSaid = `${p.area.n} ${p.area.unit}`;
      if (p.area.unit !== 'acre') note = t('desk_convert', { n: p.area.n, unit: t('u_' + p.area.unit), acres: p.area.acres });
    }
    if(p.area?.needsUnit){note=t('unitNeeded');}
    $('area-note').hidden = !note; $('area-note').textContent = note;
    if (!n) { status(t('desk_notUnderstood'), true); return say(t('desk_notUnderstood')); }
    const miss = missing();
    const line = [t('desk_filled', { n: FIELDS.length - miss.length, m: FIELDS.length }), note,
      miss.length ? t('desk_missing', { list: miss.map(x => t(LABEL[x])).join(', ') }) : t('desk_allFilled')].filter(Boolean).join(' ');
    status(line, miss.length > 0);
    await say(line);
  }

  // ---------- save / clear ----------
  async function save() {
    const v = Object.fromEntries(FIELDS.map(n => [n, F(n).value.trim()]));
    if (!v.phone || !v.crop || !v.lossAt || !v.village) { status(t('desk_needMore'), true); return say(t('desk_needMore')); }
    const body = {
      requestId,farmerName: v.farmerName || null, phone: v.phone || null, crop: v.crop, cause: v.cause || null, village: v.village,
      lossAt: new Date(v.lossAt).getTime(), areaAcres: v.areaAcres ? Number(v.areaAcres) : null,
      damagePct: v.damagePct ? Number(v.damagePct) : null, areaSaid: form.dataset.areaSaid || null, lang,
    };
    try {
      const r = await fetch('/api/desk/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || r.status);
      resetAfterSave(); justAdded = d.ref;
      const line = t(d.pendingConsent?'consentPending':'received', { ref: d.ref }); status(line);
      await load();
      return say(line);
    } catch (e) { const line = t('desk_saveFailed', { why: e.message }); status(line, true); return say(line); }
  }
  function resetAfterSave() {
    requestId=crypto.randomUUID();form.reset(); delete form.dataset.areaSaid; $('area-note').hidden = true; $('heard').hidden = true;
    for (const el of form.querySelectorAll('.filled')) el.classList.remove('filled');
    selectedField=undefined;
  }
  function clearField(name=selectedField) {
    if(!FIELDS.includes(name)){
      status(lang==='hi'?'खाली करने के लिए पहले कोई फ़ील्ड चुनें।':'Select a field to clear.',true);
      F(FIELDS[0]).focus();
      return;
    }
    const field=F(name);
    field.value='';field.classList.remove('filled');
    if(name==='areaAcres'){delete form.dataset.areaSaid;$('area-note').hidden=true;}
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.focus();status(`${t(LABEL[name])} · ${t('desk_clear')}`);
  }

  // ---------- queue ----------
  let reports = [], justAdded = null;
  const leftText = r => r.hoursLeft == null ? t('deadlineUnknown') : r.hoursLeft < 0 ? t('desk_passed') : t('desk_hours', { h: r.hoursLeft });
  function render() {
    const list = $('list'); list.replaceChildren();
    if (!reports.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = t('desk_empty'); list.append(li); return; }
    for (const r of reports) {
      const li = document.createElement('li'); li.className = 'item' + (r.ref === justAdded ? ' new' : '');
      const left = document.createElement('div');
      left.className = 'left ' + (r.hoursLeft == null || r.hoursLeft < 0 ? 'passed' : r.hoursLeft < 24 ? 'urgent' : r.hoursLeft < 48 ? 'soon' : '');
      if (r.hoursLeft != null && r.hoursLeft >= 0) { const b = document.createElement('b'); b.textContent = (r.hoursEstimated ? '~' : '') + r.hoursLeft; if (r.hoursEstimated) left.title = t('deadlineUnknown'); const s = document.createElement('small'); s.textContent = t('desk_hours', { h: '' }).trim(); left.append(b, s); }
      else { const s = document.createElement('small'); s.textContent = leftText(r); left.append(s); }
      const body = document.createElement('div');
      const h = document.createElement('h3'); h.textContent = `${r.farmerName || t('desk_viaChat')} · ${r.village || '—'}`;
      const p = document.createElement('p');
      const bits = [r.crop && `${lex.cropIcons[r.crop] || ''} ${(L.text[lang]['crop_'+r.crop] || r.crop)}`, r.cause && (L.text[lang]['cause_'+r.cause] || r.cause),
        r.areaAcres != null && `${r.areaAcres} ${t('u_acre')}${r.areaSaid && !/acre/.test(r.areaSaid) ? ` (${r.areaSaid.replace(/[a-z]+$/, u => L.text[lang]['u_' + u] || u)})` : ''}`, r.damagePct != null && `${r.damagePct}%`,
        // Date-only losses arrive as midnight: show the day, not a made-up '12:00 am'.
        r.lossAt && new Date(r.lossAt).toLocaleString(code(), /T00:00(:00)?/.test(r.lossAt) ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })].filter(Boolean);
      p.textContent = bits.join(' · ');
      const tags = document.createElement('div'); tags.className = 'tags';
      for (const [cls, text] of [[r.source, t('desk_src_' + r.source)], ['', r.ref], ['', r.phone], ['', r.photos ? t('desk_photos', { n: r.photos }) : '']]) {
        if (!text) continue; const s = document.createElement('span'); s.className = 'tag ' + cls; s.textContent = text; tags.append(s);
      }
      body.append(h, p, tags); li.append(left, body);
      const open=document.createElement('a');open.href='/operator.html?case='+encodeURIComponent(r.ref);open.textContent=t('openCase');open.className='open-case';body.append(open);
      li.setAttribute('aria-label', `${leftText(r)}. ${h.textContent}. ${p.textContent}`);
      list.append(li);
    }
  }
  async function load() {
    const r = await fetch('/api/desk/reports').catch(() => null);
    if (!r) return;
    if (r.status === 401 || r.status === 403) { $('desk').hidden = true; $('signin').hidden = false; return false; }
    if (!r.ok) return;
    $('signin').hidden = true; $('desk').hidden = false;
    reports = (await r.json()).reports; render(); return true;
  }
  async function readList() {
    const open = reports.filter(r => r.hoursLeft != null && r.hoursLeft >= 0).slice(0, 3);
    const lines = [t('desk_listIntro', { n: reports.length })].concat(open.map(r => t('desk_listItem', {
      name: r.farmerName || t('desk_viaChat'), village: r.village || '', crop: r.crop ? (L.text[lang]['crop_'+r.crop] || r.crop) : '', left: t('desk_hoursSpoken', { h: r.hoursLeft }) })));
    status(lines.join(' '));
    for (const line of lines) await say(line);
  }

  // ---------- wiring ----------
  $('mic').addEventListener('click', listen);
  $('say-form').addEventListener('submit', e => { e.preventDefault(); const v = $('say').value.trim(); if (v) { $('say').value = ''; heard(v); } });
  form.addEventListener('submit', e => { e.preventDefault(); save(); });
  $('clear').addEventListener('click', () => clearField());
  form.addEventListener('focusin',event=>{if(FIELDS.includes(event.target.name))selectedField=event.target.name;});
  $('read').addEventListener('click', readList);
  $('refresh').addEventListener('click', load);
  const switcher=document.querySelector('.lang-switch');switcher.replaceChildren();
  for(const [id,name] of Object.entries(L.names)){const b=document.createElement('button');b.type='button';b.dataset.lang=id;b.lang=id;b.textContent=name;b.addEventListener('click',()=>window.BimaLanguage.set(id));switcher.append(b);}
  window.addEventListener('bimasathi:language',e=>{lang=e.detail.language;hush();rec?.abort();translate();});
  form.addEventListener('input',()=>{requestId=crypto.randomUUID();});

  document.addEventListener('keydown', e => { if (e.altKey && (e.key === 'm' || e.key === 'M')) { e.preventDefault(); listen(); } if (e.key === 'Escape') { hush(); rec?.abort(); } });
  setInterval(load, 30000);
  translate();
  load().then(ok => { if (ok === false) say(t('desk_signIn')); });
})();
