'use strict';
// Floating "speak to navigate" button for every page that is not the chat.
// Say: "baat karo" (talk) -> chat, "claim reject" -> rejected claims, "operator", "home",
// "padh ke sunao" (read page) or "peeche" (back). Shortcut: Alt+M. No API key needed.
(() => {
  if (!window.BIMA_LANG || !window.BimaUnderstand) return;
  const L = window.BIMA_LANG, U = window.BimaUnderstand, lex = L.lexicon;
  const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
  const lang = () => { const l = safe(() => localStorage.getItem('bimasathi-language'), null); return L.text[l] ? l : 'hi'; };
  const t = k => L.text[lang()][k] ?? L.text.en[k];
  const code = () => L.speechCodes[lang()];
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/voice-nav.css'; document.head.append(css);
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'vnav'; btn.setAttribute('aria-keyshortcuts', 'Alt+M');
  btn.innerHTML = '<span aria-hidden="true">🎤</span><span class="vnav-label"></span>';
  const tip = document.createElement('p'); tip.className = 'vnav-tip'; tip.setAttribute('role', 'status'); tip.setAttribute('aria-live', 'polite'); tip.hidden = true;
  document.body.append(tip, btn);
  const label = () => { btn.querySelector('.vnav-label').textContent = t('micLabel'); btn.setAttribute('aria-label', `${t('micLabel')} — ${t('navHelp')}`); };
  label();

  function say(text) {
    return new Promise(resolve => {
      const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
      const v = voices.find(x => x.lang.toLowerCase().startsWith(code().slice(0, 2)));
      tip.textContent = text; tip.hidden = false;
      if (!v) return (window.BimaVoice ? window.BimaVoice.speak(text, lang()) : Promise.resolve()).then(() => resolve());
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text); u.voice = v; u.lang = v.lang; u.rate = 0.92;
      u.onend = u.onerror = resolve; speechSynthesis.speak(u);
      setTimeout(resolve, 2000 + text.length * 110);
    });
  }
  function readPage() {
    const main = document.querySelector('main') || document.body;
    const text = (main.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
    return say(text);
  }
  function go(text) {
    if (U.intent(text, lex) === 'rejected') return location.assign('/chat.html#rejected');
    switch (U.navTarget(text, lex)) {
      case 'chat': return location.assign('/chat.html');
      case 'home': return location.assign('/');
      case 'operator': return location.assign('/operator.html');
      case 'desk': return location.assign('/desk.html');
      case 'back': return history.back();
      case 'read': return readPage();
      default: return say(t('navHelp'));
    }
  }
  async function listen() {
    if (!Recognition) { return say(t('micUnsupported')); }
    await say(t('navListening'));
    const rec = new Recognition(); rec.lang = code(); rec.interimResults = false;
    btn.classList.add('on');
    rec.onresult = e => go(e.results[0][0].transcript);
    rec.onerror = () => {};
    rec.onend = () => btn.classList.remove('on');
    safe(() => rec.start());
  }
  btn.addEventListener('click', listen);
  document.addEventListener('keydown', e => { if (e.altKey && (e.key === 'm' || e.key === 'M')) { e.preventDefault(); listen(); } });
  window.addEventListener('storage', label);
})();
