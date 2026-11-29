'use strict';
(() => {
  const names={hi:'हिन्दी',en:'English',bn:'বাংলা',gu:'ગુજરાતી',kn:'ಕನ್ನಡ',mr:'मराठी',pa:'ਪੰਜਾਬੀ',ta:'தமிழ்',te:'తెలుగు',ml:'മലയാളം',od:'ଓଡ଼ିଆ'};
  const english={hi:'Hindi',en:'English',bn:'Bengali',gu:'Gujarati',kn:'Kannada',mr:'Marathi',pa:'Punjabi',ta:'Tamil',te:'Telugu',ml:'Malayalam',od:'Odia'};
  const aliases={hi:['हिंदी','हिन्दी'],en:['अंग्रेजी','अंग्रेज़ी'],mr:['मराठीत'],bn:['বাংলায়'],gu:['ગુજરાતીમાં'],kn:['ಕನ್ನಡದಲ್ಲಿ'],pa:['ਪੰਜਾਬੀ ਵਿੱਚ'],ta:['தமிழில்'],te:['తెలుగులో'],ml:['മലയാളത്തിൽ'],od:['oriya','ଓଡ଼ିଆରେ']};
  const key='bimasathi-language';let current;
  const hindiNames={en:'अंग्रेजी',bn:'बंगाली',gu:'गुजराती',kn:'कन्नड़',mr:'मराठी',pa:'पंजाबी',ta:'तमिल',te:'तेलुगु',ml:'मलयालम',od:'ओड़िया'};
  for(const [id,name] of Object.entries(hindiNames))(aliases[id] ||= []).push(name);
  try{current=localStorage.getItem(key);}catch{}
  function resolve(text){const value=String(text || '').normalize('NFC').toLowerCase().trim().replace(/[.!?।॥]+$/u,'');
    if(value==='hi')return null;
    for(const id of Object.keys(names))for(const name of [names[id],english[id],...(aliases[id]||[])]){
      const n=name.toLowerCase();if(value===n)return id;
      if(value.length<100&&value.includes(n)&&/(?:language|speak|talk|switch|change|use |भाषा|बोल|भाषेत|मराठीत|বাংল|বল|பேச|மொழி|మాట్లా|భాష|ಮಾತನಾ|ಭಾಷೆ|സംസാരി|ഭാഷ|બોલ|ભાષા|ਬੋਲ|ਭਾਸ਼ਾ|କୁହ|ଭାଷା)/u.test(value))return id;
    }
    const code=value.match(/^(?:language|भाषा)\s+([a-z]{2})(?:-in)?$/u)?.[1];return names[code]?code:null;
  }
  function set(id,{persist=true,emit=true}={}){if(!names[id])return false;current=id;document.documentElement.lang=id;if(persist)try{localStorage.setItem(key,id);}catch{}
    if(emit)window.dispatchEvent(new CustomEvent('bimasathi:language',{detail:{language:id,userSelected:persist}}));return true;}
  // One first-visit guess for every page (home, chat, mic): the browser's language if we speak it, else Hindi.
  function guess(){for(const l of navigator.languages||[]){const b=l.slice(0,2)==='or'?'od':l.slice(0,2);if(names[b])return b;}return 'hi';}
  window.BimaLanguage={names,english,resolve,set,guess,get value(){return names[current]?current:guess();},get hasPreference(){return Boolean(names[current]);}};
  window.addEventListener('bimasathi:language',e=>{if(names[e.detail.language]){current=e.detail.language;try{if(e.detail.userSelected)localStorage.setItem(key,current);}catch{}}});
  window.addEventListener('storage',e=>{if(e.key===key&&names[e.newValue])set(e.newValue,{persist:false});});
  if('serviceWorker' in navigator)window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});
})();
