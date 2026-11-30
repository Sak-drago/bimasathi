'use strict';
// Guided field photography. Usage:
//   const photos = await SmartCamera.capture({ shots: ['wide','close'], t, say });
// Returns [{kind, blob, url, at, place, origin}] or null if the farmer closed it.
// It checks light, glare, sharpness, shake and tilt ~4x a second, speaks ONE fix at a time,
// and takes the photo by itself when everything is good. It never edits the photo:
// changed evidence could look like tampering. It only helps take a better one.
(() => {
  const LIMITS = { dark: 55, bright: 215, glare: 0.12, sharp: 18, shake: 9, tilt: 12, down: 40 };
  const AUTO_FRAMES = 6;      // ~1.5 s of all-good frames before auto capture
  const ADVANCE_MS = 3200;    // time to hear "photo is clear" before the next shot
  const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }

  function capture({ shots, t, say, review = false }) {
    return new Promise(resolve => {
      const box = el(review ? 'dialog' : 'div', review ? 'sc sc-review' : 'sc');
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', t('photoBtn'));
      const vf = el('div', 'sc-view');
      const video = el('video'); video.autoplay = true; video.playsInline = true; video.muted = true; video.setAttribute('aria-hidden', 'true');
      const frozen = el('img'); frozen.alt = ''; frozen.hidden = true;
      const frame = el('div', 'sc-frame'); const horizon = el('div', 'sc-horizon'); frame.append(horizon);
      const head = el('div', 'sc-head'); const dots = el('div', 'sc-dots'); const name = el('strong'); const tip = el('p');
      const close = el('button', 'sc-close', '✕'); close.type = 'button'; close.setAttribute('aria-label', t('back'));
      head.append(dots, name, tip);
      const guide = el('p', 'sc-guide'); guide.setAttribute('role', 'status'); guide.setAttribute('aria-live', 'assertive');
      vf.append(video, frozen, frame, head, close, guide);
      const checks = el('ul', 'sc-checks'); checks.setAttribute('aria-label', 'checks');
      const ck = {}; for (const k of ['light', 'sharp', 'steady', 'level']) { ck[k] = el('li', '', t('c_' + k)); checks.append(ck[k]); }
      const actions = el('div', 'sc-actions');
      const torch = el('button', 'sc-soft', t('torch')); torch.type = 'button'; torch.hidden = true;
      const shutter = el('button', 'sc-shutter'); shutter.type = 'button'; shutter.setAttribute('aria-label', t('capture'));
      const retake = el('button', 'sc-soft', t('retake')); retake.type = 'button'; retake.hidden = true;
      const accept = el('button', 'sc-soft sc-accept', t('keepPhoto')); accept.type = 'button'; accept.hidden = true;
      const voice=el('button','sc-soft');voice.type='button';voice.setAttribute('aria-label',t('micLabel'));
      voice.innerHTML='<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="/ui-icons.svg#mic"></use></svg>';
      actions.append(torch, shutter, retake);
      actions.append(review ? accept : voice);
      // Our own translated button instead of the browser's English "Choose file".
      const pick = el('label', 'sc-pick'); const file = el('input'); file.type = 'file'; file.accept = 'image/jpeg,image/png,image/webp';
      pick.append(el('span', '', t('pickFile')), file);
      const err = el('p', 'sc-err'); err.hidden = true;
      const work = el('canvas'); work.hidden = true;
      box.append(vf, checks, actions, err, pick, work);
      const lastFocus = document.activeElement;
      document.body.append(box); document.body.classList.add('sc-open');
      if(review){box.dataset.voiceRead='true';box.showModal();}
      close.focus();

      // ---------- state ----------
      let stream = null, track = null, loop = null, timer = null, prevGray = null, goodRun = 0, idx = 0, paused = false;
      let orient = null, lastSpoken = '', lastSpokenAt = 0, torchOn = false, place = null, done = false,recognition=null;
      const photos = [];
      const onOrient = e => { if (e.beta != null) orient = { beta: e.beta, gamma: e.gamma }; };

      function finish(result) {
        if (done) return; done = true;
        if(!result)for(const photo of photos)if(photo)URL.revokeObjectURL(photo.url);
        recognition?.abort();window.BimaVoice?.stop();
        clearInterval(loop); clearTimeout(timer);   // no timer survives closing (QA bug #4)
        if (stream) for (const tr of stream.getTracks()) tr.stop();
        window.removeEventListener('deviceorientation', onOrient);
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('pagehide', onDismiss);
        if(box.open)box.close();
        box.remove(); document.body.classList.remove('sc-open');
        lastFocus?.focus?.();
        resolve(result);
      }
      const onDismiss = () => finish(null);
      const onKey = e => { if (e.key === 'Escape') finish(null); if ((e.key === ' ' || e.key === 'Enter') && document.activeElement === shutter) { e.preventDefault(); snap(); } };
      document.addEventListener('keydown', onKey);
      window.addEventListener('pagehide', onDismiss);
      box.addEventListener('close',onDismiss);
      close.addEventListener('click', () => finish(null));

      function speak(key, { force = false } = {}) {
        const now = Date.now();
        if (window.BimaVoice?.recording || !force && (key === lastSpoken || now - lastSpokenAt < 2500)) return;
        lastSpoken = key; lastSpokenAt = now; say(t(key), { interrupt: force });
      }
      function showShot() {
        const s = shots[idx];
        name.textContent = `${idx + 1}/${shots.length} · ${t('shot_' + s)}`; tip.textContent = t('tip_' + s);
        dots.replaceChildren(...shots.map((_, i) => el('span', i < idx ? 'done' : i === idx ? 'now' : '')));
        frozen.hidden = true; retake.hidden = true; accept.hidden = true; file.disabled=false;
        shutter.disabled = !stream; goodRun = 0; paused = false; lastSpoken = ''; prevGray=null; err.hidden=true;
        say(`${t('shot_' + s)}. ${t('tip_' + s)}`);
      }

      // ---------- measuring ----------
      function measure(source, w, h) {
        work.width = w; work.height = h;
        const ctx = work.getContext('2d', { willReadFrequently: true }); ctx.drawImage(source, 0, 0, w, h);
        const px = ctx.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h);
        let sum = 0, hot = 0;
        for (let i = 0, j = 0; i < px.length; i += 4, j++) { const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; gray[j] = y; sum += y; if (y > 250) hot++; }
        let ls = 0, lq = 0, n = 0; // sharpness = variance of the Laplacian (edge strength)
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, v = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w]; ls += v; lq += v * v; n++; }
        let motion = 0;
        if (prevGray && prevGray.length === gray.length) { let d = 0; for (let i = 0; i < gray.length; i += 3) d += Math.abs(gray[i] - prevGray[i]); motion = d / (gray.length / 3); }
        prevGray = gray;
        return { light: sum / gray.length, glare: hot / gray.length, sharp: lq / n - (ls / n) ** 2, motion };
      }
      const problemOf = (m, tilt) => m.light < LIMITS.dark ? 'g_dark' : m.glare > LIMITS.glare ? 'g_glare' : m.light > LIMITS.bright ? 'g_bright'
        : (tilt && m.motion > LIMITS.shake) ? 'g_shake' : tilt?.down ? 'g_down' : (tilt && !tilt.level) ? 'g_tilt' : m.sharp < LIMITS.sharp ? 'g_blur' : null;
      function tiltState() {
        if (!orient) return { level: true, down: false, roll: 0 };
        const angle = safe(() => screen.orientation.angle, 0) || 0, upright = angle === 0 || angle === 180;
        const roll = upright ? orient.gamma : orient.beta;
        return { level: Math.abs(roll) <= LIMITS.tilt, down: upright && shots[idx] !== 'close' && orient.beta < LIMITS.down, roll };
      }
      function tick() {
        if (paused || !video.videoWidth) return;
        const m = measure(video, 240, 180), tilt = tiltState(), p = problemOf(m, tilt);
        const ok = { light: m.light >= LIMITS.dark && m.light <= LIMITS.bright && m.glare <= LIMITS.glare, sharp: m.sharp >= LIMITS.sharp, steady: m.motion <= LIMITS.shake, level: tilt.level && !tilt.down };
        for (const k in ok) ck[k].className = ok[k] ? 'ok' : 'no';
        horizon.style.transform = `rotate(${-(tilt.roll || 0)}deg)`; horizon.classList.toggle('ok', ok.level);
        guide.textContent = t(p || 'g_good'); guide.classList.toggle('good', !p); shutter.classList.toggle('ready', !p);
        if(p || !review)speak(p || 'g_good');
        goodRun = p || window.BimaVoice?.recording ? 0 : goodRun + 1;
        if (goodRun >= AUTO_FRAMES) snap();
      }

      // ---------- taking / keeping ----------
      async function snap() {
        if (done || paused || !video.videoWidth) return;
        paused = true; goodRun = 0;
        const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight; c.getContext('2d').drawImage(video, 0, 0);
        keep(await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92)), 'camera');
      }
      function advance() {
        if (idx === shots.length - 1) finish(photos.slice());
        else { idx++; showShot(); }
      }
      function keep(blob, origin, warning) {
        if(done)return;
        if(!blob){paused=false;err.textContent=t('camDenied');err.hidden=false;return;}
        paused = true;
        if(photos[idx]?.url)URL.revokeObjectURL(photos[idx].url);
        const url = URL.createObjectURL(blob);
        photos[idx] = { kind: shots[idx], blob, url, at: Date.now(), place:origin==='camera'?place:null, origin };
        frozen.src = url; frozen.hidden = false; retake.hidden = false; shutter.disabled = true;
        if(review){
          accept.hidden=false;file.disabled=true;err.hidden=true;
          guide.textContent=t(warning || 'reviewPhoto');guide.classList.toggle('good', !warning);
          say(guide.textContent);return;
        }
        const last = idx === shots.length - 1;
        const line = last ? t('taken') : `${t('taken')} ${t('nextShot', { shot: t('shot_' + shots[idx + 1]) })}`;
        guide.textContent = line; guide.classList.add('good'); say(line);
        clearTimeout(timer);
        timer = setTimeout(advance, ADVANCE_MS);
      }
      accept.addEventListener('click',advance);
      retake.addEventListener('click', () => { clearTimeout(timer);if(photos[idx]?.url)URL.revokeObjectURL(photos[idx].url);photos[idx] = undefined; showShot(); });
      voice.addEventListener('click',()=>{
        if(recognition){recognition.stop();return;}
        recognition=new window.BimaVoice.Recognition();voice.setAttribute('aria-pressed','true');
        recognition.onresult=event=>{
          const text=event.results[0][0].transcript.trim().replace(/[.!?।॥]+$/u,'').toLowerCase();
          if([t('capture').toLowerCase(),'take photo','capture','फोटो लो','फोटो लें'].includes(text))snap();
          else if([t('retake').toLowerCase(),'retake','take again','दोबारा लें'].includes(text))retake.click();
          else if([t('back').toLowerCase(),'back','cancel','वापस'].includes(text))finish(null);
          else {guide.textContent=t('capture')+' / '+t('retake')+' / '+t('back');say(guide.textContent);}
        };
        recognition.onerror=()=>{err.textContent=t('notHeard');err.hidden=false;};
        recognition.onend=()=>{recognition=null;voice.setAttribute('aria-pressed','false');};recognition.start();
      });
      shutter.addEventListener('click', snap);
      torch.addEventListener('click', () => { torchOn = !torchOn; safe(() => track.applyConstraints({ advanced: [{ torch: torchOn }] })); torch.setAttribute('aria-pressed', String(torchOn)); });
      // Gallery photo: pause the live loop so it cannot overwrite the result (QA bug #5).
      file.addEventListener('change', async () => {
        const f = file.files[0]; file.value = ''; if (!f) return;
        paused = true; clearTimeout(timer);
        let img;try{img=await createImageBitmap(f);}catch{err.textContent=t('camDenied');err.hidden=false;paused=!stream;return;}
        prevGray = null;
        const p = problemOf(measure(img, 240, 180), null);img.close?.();
        if(review){keep(f,'gallery',p);return;}
        if(p){guide.textContent=t(p);guide.classList.remove('good');say(t(p));paused=!stream;return;}
        keep(f, 'gallery');
      });

      // ---------- start ----------
      (async () => {
        const D = window.DeviceOrientationEvent;
        if (D && typeof D.requestPermission === 'function') {try{await D.requestPermission();}catch{/* Orientation is optional. */}}
        if(done)return;
        window.addEventListener('deviceorientation', onOrient);
        // Location is not collected implicitly. Imported images have unknown capture provenance.
        showShot();
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
          if (done) { for (const tr of stream.getTracks()) tr.stop(); return; }
          track = stream.getVideoTracks()[0];
          const caps = safe(() => track.getCapabilities(), {}) || {};
          if (caps.focusMode?.includes('continuous')) safe(() => track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }));
          torch.hidden = !caps.torch;
          video.srcObject = stream; await video.play();
          if(done)return;
          shutter.disabled = paused;
          loop = setInterval(tick, 250);
        } catch {
          if(done)return;
          stream?.getTracks().forEach(tr=>tr.stop());stream=null;
          if(review && photos[idx])return;
          err.textContent = t('camDenied'); err.hidden = false; shutter.disabled = true; paused = true; say(t('camDenied'));
        }
      })();
    });
  }
  window.SmartCamera = { capture };
})();
