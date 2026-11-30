'use strict';
(() => {
  const $=id=>document.getElementById(id), L=window.BIMA_LANG, shared=window.BimaLanguage;
  let version=0;
  async function render(){
    const run=++version, lang=shared.value;
    document.documentElement.lang=lang;
    for(const item of document.querySelectorAll('[data-t]'))item.textContent=L.text[lang][item.dataset.t] || L.text.en[item.dataset.t] || item.textContent;
    $('lang-name').textContent=L.names[lang];
    const demoDate=$('phone-loss-date');
    demoDate.textContent=new Intl.DateTimeFormat(lang==='od'?'or-IN':L.speechCodes[lang],{dateStyle:'medium',timeZone:'UTC'}).format(new Date(demoDate.dateTime));
    $('sheet-list').replaceChildren(...Object.entries(L.names).map(([id,name])=>{
      const button=document.createElement('button');
      button.type='button';button.className='button secondary';button.lang=id;button.textContent=name;
      button.setAttribute('aria-pressed',String(lang===id));
      button.onclick=()=>{shared.set(id);$('lang-sheet').close();};
      return button;
    }));
    let local={};
    if(lang!=='en')try{local=(await (await fetch('/claim-locales.json')).json())[lang] || {};}catch{}
    if(run===version)for(const item of document.querySelectorAll('[data-copy]'))item.textContent=local[item.dataset.copy] || item.dataset.copy;
  }
  window.addEventListener('bimasathi:language',render);
  $('lang-btn').onclick=()=>$('lang-sheet').showModal();
  render();
})();
