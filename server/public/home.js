'use strict';
document.getElementById('language').addEventListener('click',()=>window.BimaSathiI18n?.setLanguage(window.BimaSathiI18n.language==='hi'?'en':'hi'));
window.BimaSathiVoice?.init('/api/welcome/voice').catch(()=>{});
