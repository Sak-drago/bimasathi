'use strict';
// Rejected-claim helper + smart photo camera. All words come from camera-lang.js.
// Voice uses the browser's own speech engine, so no API key is needed.
(() => {
  const L = window.CAMERA_LANG;
  const $ = id => document.getElementById(id);
  const STORE = 'bimasathi-camera-claims';
  const LANG_KEY = 'bimasathi-language'; // shared with the rest of the site

  // ---------- Demo claims (dummy data only) ----------
  const day = 86400000;
  const CLAIMS = [
    { id: 'PMFBY-DEMO-1041', crop: 'wheat', icon: '🌾', reason: 'blurry', shots: ['close', 'wide'], lossDate: Date.now() - 9 * day },
    { id: 'PMFBY-DEMO-1042', crop: 'paddy', icon: '🌱', reason: 'field', shots: ['wide', 'mark'], lossDate: Date.now() - 14 * day },
    { id: 'PMFBY-DEMO-1043', crop: 'cotton', icon: '☁️', reason: 'dark', shots: ['wide', 'close'], lossDate: Date.now() - 6 * day },
    { id: 'PMFBY-DEMO-1044', crop: 'mustard', icon: '🌼', reason: 'late', shots: [], lossDate: Date.now() - 11 * day },
  ];

  // ---------- Small helpers ----------
  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
  let lang = safe(() => localStorage.getItem(LANG_KEY), null);
  if (!L.text[lang]) lang = null;
  const t = (key, vars = {}) => {
    const s = (L.text[lang || 'hi'][key] ?? L.text.en[key] ?? key);
    return s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  };
  const code = () => L.speechCodes[lang || 'hi'];
  const saved = () => safe(() => JSON.parse(localStorage.getItem(STORE)) || {}, {});
  const save = (id, value) => { const all = saved(); all[id] = value; safe(() => localStorage.setItem(STORE, JSON.stringify(all))); };
  const fmtDate = ms => safe(() => new Intl.DateTimeFormat(code(), { day: 'numeric', month: 'long' }).format(ms), new Date(ms).toDateString());
  const fmtTime = ms => safe(() => new Intl.DateTimeFormat(code(), { hour: 'numeric', minute: '2-digit' }).format(ms), new Date(ms).toLocaleTimeString());
  const pad = n => String(n).padStart(2, '0');
  const newRef = () => { const d = new Date(); return 'BS' + String(d.getFullYear()).slice(2) + pad(d.getMonth() + 1) + pad(d.getDate()) + Math.floor(1000 + Math.random() * 9000); };
  const spellRef = ref => ref.split('').join(' ');

  // ---------- Speech out ----------
  let voices = [];
  const loadVoices = () => { voices = window.speechSynthesis ? speechSynthesis.getVoices() : []; };
  if (window.speechSynthesis) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
  function pickVoice() {
    const c = code().toLowerCase(), base = c.split('-')[0];
    return voices.find(v => v.lang.toLowerCase().replace('_', '-') === c) || voices.find(v => v.lang.toLowerCase().startsWith(base));
  }
  function say(text, { interrupt = true } = {}) {
    if (!window.speechSynthesis || !text) return;
    const voice = pickVoice();
    if (!voice) { $('voice-note').textContent = t('noVoice'); $('voice-note').hidden = false; return; }
    $('voice-note').hidden = true;
    if (interrupt) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice; u.lang = voice.lang; u.rate = 0.92;
    speechSynthesis.speak(u);
  }

  // ---------- Screens ----------
  const screens = ['lang', 'claims', 'reason', 'camera', 'review', 'late', 'done'];
  let current = null, history = [];
  function show(name, { push = true } = {}) {
    if (current && current !== name && push) history.push(current);
    if (current === 'camera' && name !== 'camera') stopCamera();
    current = name;
    for (const s of screens) $('s-' + s).hidden = s !== name;
    $('back').hidden = name === 'claims' || (name === 'lang' && !lang) || history.length === 0;
    window.scrollTo(0, 0);
  }
  function back() {
    speechSynthesis?.cancel();
    const prev = history.pop() || 'claims';
    show(prev, { push: false });
    if (prev === 'claims') renderClaims(false);
  }
  function translateStatic() {
    document.documentElement.lang = lang || 'hi';
    for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  }

  // ---------- 1. Language ----------
  function renderLang() {
    const grid = $('lang-grid'); grid.replaceChildren();
    for (const [id, name] of Object.entries(L.names)) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = name; b.lang = id; b.setAttribute('aria-pressed', String(id === lang));
      b.addEventListener('click', () => {
        lang = id; safe(() => localStorage.setItem(LANG_KEY, id));
        translateStatic(); history = []; show('claims', { push: false }); renderClaims(true);
      });
      grid.append(b);
    }
    show('lang');
  }

  // ---------- 2. Claims ----------
  let active = null;
  function renderClaims(speak) {
    const list = $('claim-list'); list.replaceChildren();
    const status = saved();
    for (const c of CLAIMS) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'claim' + (status[c.id] ? ' sent' : '');
      const icon = document.createElement('span'); icon.className = 'crop-icon'; icon.textContent = c.icon; icon.setAttribute('aria-hidden', 'true');
      const body = document.createElement('span');
      const name = document.createElement('strong'); name.textContent = t('crop_' + c.crop);
      const meta = document.createElement('small'); meta.textContent = `${fmtDate(c.lossDate)} · ${c.id}`;
      const tag = document.createElement('span'); tag.className = 'tag bad';
      tag.textContent = status[c.id] ? `${t('sentTitle')} · ${status[c.id].ref}` : t('rejected');
      body.append(name, meta, tag); b.append(icon, body);
      b.addEventListener('click', () => openReason(c));
      list.append(b);
    }
    show('claims', { push: false }); history = [];
    if (speak) say(t('greeting'));
  }

  // ---------- 3. Why rejected ----------
  function openReason(c) {
    active = c;
    $('reason-crop').textContent = `${t('crop_' + c.crop)} · ${fmtDate(c.lossDate)} · ${c.id}`;
    $('reason-text').textContent = t('r_' + c.reason);
    const list = $('shot-list'); list.replaceChildren();
    c.shots.forEach((s, i) => {
      const li = document.createElement('li');
      const n = document.createElement('span'); n.className = 'n'; n.textContent = String(i + 1);
      const txt = document.createElement('span'); txt.textContent = t('shot_' + s);
      const tip = document.createElement('small'); tip.textContent = t('tip_' + s); txt.append(tip);
      li.append(n, txt); list.append(li);
    });
    $('reason-shots').hidden = c.shots.length === 0;
    $('reason-go').textContent = c.reason === 'late' ? t('fixLate') : t('fixPhotos');
    show('reason');
    say(`${t('reasonLabel')}. ${t('r_' + c.reason)} ${c.reason === 'late' ? t('fixLate') : t('fixPhotos')}.`);
  }
  $('reason-hear').addEventListener('click', () => say(t('r_' + active.reason)));
  $('reason-go').addEventListener('click', () => active.reason === 'late' ? openLate() : openCamera());

  // ---------- 4. Smart camera ----------
  // Checks run ~4 times a second on a small copy of the frame. We never edit the
  // photo itself: changing evidence could look like tampering. We only help take it well.
  const LIMITS = { dark: 55, bright: 215, glare: 0.12, sharp: 18, shake: 9, tilt: 12, down: 40 };
  const AUTO_FRAMES = 6; // about 1.5 seconds of "all good" before auto capture
  let stream = null, track = null, loop = null, prevGray = null, goodRun = 0, shotIndex = 0, photos = [];
  let orient = null, lastSpoken = '', lastSpokenAt = 0, paused = false, torchOn = false, place = null;

  function onOrient(e) { if (e.beta != null) orient = { beta: e.beta, gamma: e.gamma }; }
  async function askMotionPermission() {
    // iPhones ask for permission; other phones just send the events.
    const D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === 'function') await safe(() => D.requestPermission(), null);
    window.addEventListener('deviceorientation', onOrient);
  }
  function getPlace() {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(p => { place = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }; }, () => {}, { enableHighAccuracy: true, timeout: 15000 });
  }

  // single = retaking one photo from the review screen, then go straight back there.
  let single = false;
  async function openCamera(startAt = 0, keep = []) {
    photos = keep; shotIndex = startAt; single = keep.length > 0; show('camera');
    if (!single) place = null;
    $('cam-fallback').hidden = true; $('frozen').hidden = true; $('retake').hidden = true;
    renderShot();
    await askMotionPermission(); getPlace();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
      track = stream.getVideoTracks()[0];
      const caps = safe(() => track.getCapabilities(), {}) || {};
      if (caps.focusMode?.includes('continuous')) safe(() => track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }));
      $('torch').hidden = !caps.torch;
      $('video').srcObject = stream; await $('video').play();
      paused = false; prevGray = null; loop = setInterval(analyse, 250);
    } catch {
      $('cam-error').textContent = t('camDenied'); $('cam-fallback').hidden = false;
      $('shutter').disabled = true; say(t('camDenied'));
    }
  }
  function stopCamera() {
    clearInterval(loop); loop = null;
    if (stream) for (const tr of stream.getTracks()) tr.stop();
    stream = null; track = null; torchOn = false;
    window.removeEventListener('deviceorientation', onOrient);
  }
  function renderShot() {
    const shots = active.shots, s = shots[shotIndex];
    $('shot-name').textContent = `${shotIndex + 1}/${shots.length} · ${t('shot_' + s)}`;
    $('shot-tip').textContent = t('tip_' + s);
    const dots = $('shot-dots'); dots.replaceChildren();
    shots.forEach((_, i) => { const d = document.createElement('span'); d.className = i < shotIndex ? 'done' : i === shotIndex ? 'now' : ''; dots.append(d); });
    $('shutter').disabled = false; goodRun = 0; lastSpoken = '';
    say(`${t('shot_' + s)}. ${t('tip_' + s)}`);
  }

  // Measures one small frame: brightness, glare, sharpness, shake.
  function measure(source, w, h) {
    const c = $('work'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h);
    let sum = 0, hot = 0;
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      gray[j] = y; sum += y; if (y > 250) hot++;
    }
    // Sharpness = variance of the Laplacian (edges). Blurry pictures have weak edges.
    let lapSum = 0, lapSq = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, v = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      lapSum += v; lapSq += v * v; n++;
    }
    const mean = lapSum / n;
    let motion = 0;
    if (prevGray && prevGray.length === gray.length) { let d = 0; for (let i = 0; i < gray.length; i += 3) d += Math.abs(gray[i] - prevGray[i]); motion = d / (gray.length / 3); }
    prevGray = gray;
    return { light: sum / gray.length, glare: hot / gray.length, sharp: lapSq / n - mean * mean, motion };
  }

  function tiltState() {
    if (!orient) return { level: true, down: false, roll: 0 };
    const angle = safe(() => screen.orientation.angle, window.orientation || 0) || 0;
    const roll = angle === 0 || angle === 180 ? orient.gamma : orient.beta;
    const kind = active.shots[shotIndex];
    const down = (angle === 0 || angle === 180) && kind !== 'close' && orient.beta < LIMITS.down;
    return { level: Math.abs(roll) <= LIMITS.tilt, down, roll };
  }

  function analyse() {
    const v = $('video');
    if (paused || !v.videoWidth) return;
    const m = measure(v, 240, 180), tilt = tiltState();
    const checks = {
      light: m.light >= LIMITS.dark && m.light <= LIMITS.bright && m.glare <= LIMITS.glare,
      sharp: m.sharp >= LIMITS.sharp,
      steady: m.motion <= LIMITS.shake,
      level: tilt.level && !tilt.down,
    };
    for (const [k, ok] of Object.entries(checks)) $('ck-' + k).className = ok ? 'ok' : 'no';
    $('horizon').style.transform = `rotate(${-(tilt.roll || 0)}deg)`;
    $('horizon').classList.toggle('ok', checks.level);

    // One instruction at a time, most important first.
    const problem = m.light < LIMITS.dark ? 'g_dark' : m.glare > LIMITS.glare ? 'g_glare' : m.light > LIMITS.bright ? 'g_bright'
      : !checks.steady ? 'g_shake' : tilt.down ? 'g_down' : !tilt.level ? 'g_tilt' : !checks.sharp ? 'g_blur' : null;
    const allGood = !problem;
    goodRun = allGood ? goodRun + 1 : 0;
    $('guide').textContent = t(problem || 'g_good');
    $('guide').classList.toggle('good', allGood);
    $('shutter').classList.toggle('ready', allGood);
    const now = Date.now(), key = problem || 'g_good';
    if (key !== lastSpoken && now - lastSpokenAt > 2500 && !speechSynthesis?.speaking) { say(t(key), { interrupt: false }); lastSpoken = key; lastSpokenAt = now; }
    if (goodRun >= AUTO_FRAMES) capture();
  }

  async function capture() {
    const v = $('video');
    if (paused || !v.videoWidth) return;
    paused = true; goodRun = 0;
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
    keepPhoto(blob, 'camera');
  }

  function keepPhoto(blob, origin) {
    const url = URL.createObjectURL(blob);
    photos[shotIndex] = { kind: active.shots[shotIndex], url, blob, at: Date.now(), place, origin };
    $('frozen').src = url; $('frozen').hidden = false; $('retake').hidden = false; $('shutter').disabled = true;
    const last = single || shotIndex === active.shots.length - 1;
    const line = last ? t('taken') : `${t('taken')} ${t('nextShot', { shot: t('shot_' + active.shots[shotIndex + 1]) })}`;
    $('guide').textContent = line; $('guide').classList.add('good'); say(line);
    clearTimeout(keepPhoto.timer);
    keepPhoto.timer = setTimeout(() => { // auto-advance: no tap needed, "Take again" stays possible
      $('frozen').hidden = true; $('retake').hidden = true;
      if (last || single) { stopCamera(); renderReview(); } else { shotIndex++; paused = false; renderShot(); }
    }, 3200);
  }
  $('retake').addEventListener('click', () => {
    clearTimeout(keepPhoto.timer); $('frozen').hidden = true; $('retake').hidden = true;
    photos[shotIndex] = undefined; paused = false; renderShot();
  });
  $('shutter').addEventListener('click', capture);
  $('torch').addEventListener('click', async () => {
    torchOn = !torchOn;
    await safe(() => track.applyConstraints({ advanced: [{ torch: torchOn }] }), null);
  });

  // Photo from gallery: same checks, then the farmer hears what is wrong (if anything).
  $('file').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    const img = await safe(() => createImageBitmap(file), null);
    if (img) {
      prevGray = null;
      const m = measure(img, 240, 180);
      const problem = m.light < LIMITS.dark ? 'g_dark' : m.glare > LIMITS.glare ? 'g_glare' : m.light > LIMITS.bright ? 'g_bright' : m.sharp < LIMITS.sharp ? 'g_blur' : null;
      if (problem) { $('guide').textContent = t(problem); $('guide').classList.remove('good'); say(t(problem)); return; }
    }
    keepPhoto(file, 'gallery');
  });

  // ---------- 5. Review + resubmit ----------
  function renderReview() {
    const grid = $('photo-grid'); grid.replaceChildren();
    photos.forEach((p, i) => {
      if (!p) return;
      const card = document.createElement('article'); card.className = 'photo';
      const img = document.createElement('img'); img.src = p.url; img.alt = t('shot_' + p.kind);
      const info = document.createElement('div');
      const name = document.createElement('strong'); name.textContent = `${i + 1}. ${t('shot_' + p.kind)}`;
      const when = document.createElement('small'); when.textContent = t('takenAt', { time: fmtTime(p.at) });
      const where = document.createElement('small');
      where.textContent = p.place ? `📍 ${t('locYes')} (${p.place.lat.toFixed(4)}, ${p.place.lon.toFixed(4)})` : t('locNo');
      const again = document.createElement('button'); again.type = 'button'; again.className = 'soft-btn'; again.textContent = '↺ ' + t('retake');
      again.addEventListener('click', () => retakeOne(i));
      info.append(name, when, where, again); card.append(img, info); grid.append(card);
    });
    show('review');
    say(t('allDone'));
  }
  function retakeOne(i) { const keep = photos.slice(); keep[i] = undefined; openCamera(i, keep); }
  $('resubmit').addEventListener('click', () => {
    const ref = newRef();
    save(active.id, { ref, kind: 'photos', at: Date.now() });
    finish(t('sentTitle'), ref, t('refSpeak', { ref: spellRef(ref) }), t('reviewNote'));
  });

  // ---------- 6. Late reporting: speak the reason, get an appeal ----------
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, mode = 'reason';
  function openLate() {
    $('late-crop').textContent = `${t('crop_' + active.crop)} · ${fmtDate(active.lossDate)} · ${active.id}`;
    $('appeal').hidden = true; $('heard').textContent = ''; $('late-text').value = '';
    $('late-text').hidden = Boolean(Recognition);
    if (!Recognition) { $('heard').textContent = t('micUnsupported'); }
    mode = 'reason'; show('late'); say(t('lateIntro'));
  }
  function listen() {
    if (!Recognition) { $('late-text').hidden = false; $('late-text').focus(); return; }
    speechSynthesis?.cancel();
    rec = new Recognition(); rec.lang = code(); rec.interimResults = false; rec.maxAlternatives = 1;
    $('mic').classList.add('listening'); $('mic-label').textContent = t('listening');
    let got = false;
    rec.onresult = e => { got = true; handleSpeech(e.results[0][0].transcript.trim()); };
    rec.onerror = () => {};
    rec.onend = () => {
      $('mic').classList.remove('listening'); $('mic-label').textContent = t('speak');
      if (!got) { $('heard').textContent = t('notHeard'); say(t('notHeard')); }
    };
    rec.start();
  }
  function isYes(text) {
    const words = L.yesWords[lang || 'hi'].concat(L.yesWords.en);
    const s = text.toLowerCase();
    return words.some(w => s.includes(w));
  }
  function handleSpeech(text) {
    $('heard').textContent = t('heard', { text });
    if (mode === 'confirm') { if (isYes(text)) sendAppeal(); else { mode = 'reason'; say(t('lateIntro')); } return; }
    buildAppeal(text);
  }
  function buildAppeal(reason) {
    const body = t('appealBody', { crop: t('crop_' + active.crop), date: fmtDate(active.lossDate), reason: reason.replace(/[.।]+$/, ''), id: active.id });
    $('appeal-body').textContent = body; $('appeal').hidden = false; mode = 'confirm';
    say(`${body} ${t('sendAsk')}`);
  }
  function sendAppeal() {
    const ref = newRef();
    save(active.id, { ref, kind: 'appeal', at: Date.now() });
    finish(t('appealTitle'), ref, t('appealSent', { ref: spellRef(ref) }), t('reviewNote'));
  }
  $('mic').addEventListener('click', listen);
  $('late-text').addEventListener('change', e => e.target.value.trim() && buildAppeal(e.target.value.trim()));
  $('appeal-send').addEventListener('click', sendAppeal);
  $('appeal-change').addEventListener('click', () => { $('appeal').hidden = true; mode = 'reason'; listen(); });

  // ---------- 7. Done ----------
  function finish(title, ref, spoken, note) {
    $('done-title').textContent = title; $('done-ref').textContent = ref; $('done-note').textContent = note;
    history = []; show('done', { push: false }); say(`${spoken} ${note}`);
  }
  $('done-home').addEventListener('click', () => renderClaims(false));

  // ---------- Start ----------
  $('back').addEventListener('click', back);
  $('lang-btn').addEventListener('click', renderLang);
  translateStatic();
  if (lang) renderClaims(false); else renderLang();
})();
