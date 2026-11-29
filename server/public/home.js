'use strict';
// Home page: every word comes from lang.js, in the language the visitor picks (shared with the chat).
(() => {
  const L = window.BIMA_LANG;
  const $ = id => document.getElementById(id);
  const KEY = 'bimasathi-language';
  const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
  function initial() {
    const saved = safe(() => localStorage.getItem(KEY), null);
    if (L.text[saved]) return saved;
    for (const l of navigator.languages || []) { const b = l.slice(0, 2) === 'or' ? 'od' : l.slice(0, 2); if (L.text[b]) return b; }
    return 'hi';
  }
  let lang = initial();
  const t = (k, v = {}) => (L.text[lang][k] ?? L.text.en[k] ?? '').replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '');

  function langButtons(box) {
    box.replaceChildren();
    for (const [id, name] of Object.entries(L.names)) {
      const b = document.createElement('button'); b.type = 'button'; b.lang = id; b.textContent = name;
      b.setAttribute('aria-pressed', String(id === lang));
      b.addEventListener('click', () => { set(id); if ($('lang-sheet').open) $('lang-sheet').close(); });
      box.append(b);
    }
  }
  function render() {
    document.documentElement.lang = lang;
    for (const n of document.querySelectorAll('[data-t]')) { const v = t(n.dataset.t); if (v) n.textContent = v; }
    $('lang-name').textContent = L.names[lang];
    $('mock-hours').textContent = t('hoursShort', { h: 64 });
    $('mock-area').textContent = `2 ${t('u_acre')}`;
    langButtons($('lang-list')); langButtons($('sheet-list'));
  }
  function set(id) {lang=id;window.BimaLanguage.set(id);render();}
  window.addEventListener('bimasathi:language',e=>{lang=e.detail.language;render();});
  $('lang-btn').addEventListener('click', () => $('lang-sheet').showModal());
  render();
})();
