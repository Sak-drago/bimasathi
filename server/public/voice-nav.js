'use strict';
// Floating "speak to navigate" button for every page that is not the chat.
// Say: "baat karo" (talk) -> chat, "claim reject" -> rejected claims, "operator", "home",
// "padh ke sunao" (read page) or "peeche" (back). Shortcut: Alt+M. No API key needed.
(() => {
  if (!window.BIMA_LANG || !window.BimaUnderstand) return;
  const L = window.BIMA_LANG, U = window.BimaUnderstand, lex = L.lexicon;
  const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
  const lang = () => { const l = window.BimaLanguage?.value ?? safe(() => localStorage.getItem('bimasathi-language'), null); return L.text[l] ? l : 'hi'; };
  const t = k => L.text[lang()][k] ?? L.text.en[k];
  const code = () => L.speechCodes[lang()];
  const Recognition = window.BimaVoice?.Recognition;

  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/voice-nav.css'; document.head.append(css);
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'vnav'; btn.setAttribute('aria-keyshortcuts', 'Alt+M');
  btn.innerHTML = '<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="/ui-icons.svg#mic"></use></svg><span class="vnav-label"></span>';
  const tip = document.createElement('p'); tip.className = 'vnav-tip'; tip.setAttribute('role', 'status'); tip.setAttribute('aria-live', 'polite'); tip.hidden = true;
  document.body.append(tip, btn);
  const label = () => { btn.querySelector('.vnav-label').textContent = t('micLabel'); btn.setAttribute('aria-label', `${t('micLabel')} — ${t('navHelp')}`); };
  label();

  const say=text=>{tip.textContent=text;tip.hidden=false;return window.BimaVoice.speak(text,lang());};
  function readPage() {
    const main = document.querySelector('main') || document.body;
    const text = (main.innerText || '').replace(/\s+/g, ' ').trim();
    return say(text);
  }
  function go(text) {
    const selected=window.BimaLanguage.resolve(text);if(selected){window.BimaLanguage.set(selected);return say(t('greet'));}
    if (U.intent(text, lex) === 'rejected') return location.assign('/chat.html#rejected');
    switch (U.navTarget(text, lex)) {
      case 'chat': return location.assign('/claim.html');
      case 'home': return location.assign('/');
      case 'operator': return location.assign('/operator.html');
      case 'desk': return location.assign('/desk.html');
      case 'back': return history.back();
      case 'read': return readPage();
      default: return say(t('navHelp'));
    }
  }
  let active;
  async function listen() {
    if (!Recognition) { return say(t('micUnsupported')); }
    if(active){active.stop();return;}
    tip.textContent=t('navListening');tip.hidden=false;
    const rec = new Recognition(); rec.lang = code(); rec.interimResults = false;
    active=rec;btn.querySelector('.vnav-label').textContent=lang()==='hi'?'बोलना पूरा':'Finish speaking';btn.setAttribute('aria-pressed','true');
    btn.classList.add('on');
    rec.onresult = e => go(e.results[0][0].transcript);
    rec.onerror = () => {btn.classList.remove('on');say(t('notHeard'));};
    rec.onend = () => {active=null;btn.classList.remove('on');btn.setAttribute('aria-pressed','false');label();};
    safe(() => rec.start());
  }
  btn.addEventListener('click', listen);
  document.addEventListener('keydown', e => { if (e.altKey && (e.key === 'm' || e.key === 'M')) { e.preventDefault(); listen(); } });
  window.addEventListener('storage', label);window.addEventListener('bimasathi:language',label);
})();
