'use strict';
(()=>{
    const titles={en:'Welcome to BimaSathi',hi:'बीमासाथी में आपका स्वागत है',bn:'BimaSathi-তে স্বাগতম',gu:'BimaSathiમાં આપનું સ્વાગત છે',kn:'BimaSathiಗೆ ಸ್ವಾಗತ',mr:'BimaSathi मध्ये आपले स्वागत आहे',pa:'BimaSathi ਵਿੱਚ ਤੁਹਾਡਾ ਸੁਆਗਤ ਹੈ',ta:'BimaSathi உங்களை வரவேற்கிறது',te:'BimaSathiకి స్వాగతం',ml:'BimaSathiയിലേക്ക് സ്വാഗതം',od:'BimaSathiକୁ ସ୍ୱାଗତ'};
    const next={en:'Continue',hi:'आगे बढ़ें',bn:'এগিয়ে যান',gu:'આગળ વધો',kn:'ಮುಂದುವರಿಸಿ',mr:'पुढे चला',pa:'ਅੱਗੇ ਵਧੋ',ta:'தொடரவும்',te:'కొనసాగించండి',ml:'തുടരുക',od:'ଆଗକୁ ବଢ଼ନ୍ତୁ'};
    let dialog,select;
    function close(){try{sessionStorage.setItem('bimasathi-welcomed','true');}catch{}if(dialog?.open)dialog.close();}
    function update(){if(!dialog)return;const id=window.BimaSathiI18n.language;dialog.querySelector('h2').textContent=titles[id]||titles.en;dialog.querySelector('#welcome-continue').textContent=next[id]||next.en;if(window.BimaSathiI18n.hasPreference)select.value=id;}
    async function proceed(){if(!select?.value){select?.focus();return;}await window.BimaSathiI18n.setLanguage(select.value);close();}
    window.addEventListener('bimasathi:language',event=>{update();if(dialog?.open&&event.detail.userSelected)close();});
    window.BimaSathiWelcome={continue:proceed};
    window.BimaSathiI18n.ready.then(()=>{
        let seen=false;try{seen=sessionStorage.getItem('bimasathi-welcomed')==='true';}catch{}if(seen)return;
        dialog=document.createElement('dialog');dialog.id='welcome-dialog';dialog.setAttribute('aria-labelledby','welcome-title');
        dialog.innerHTML='<h2 id="welcome-title" data-i18n-raw></h2><p>From the first account of crop loss to the next official step, keep your details, evidence and support together.</p><p>A saved draft is separate from an official report.</p><label>Select a language<select id="welcome-language" required></select></label><div class="dialog-actions"><button type="button" class="primary" id="welcome-continue" data-i18n-raw></button></div>';
        select=dialog.querySelector('select');const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent=window.BimaSathiI18n.text('Select a language');select.append(placeholder);
        for(const language of window.BimaSathiI18n.languages){const option=document.createElement('option');option.value=language.id;option.textContent=language.name;option.dataset.i18nRaw='true';select.append(option);}
        select.addEventListener('change',()=>window.BimaSathiI18n.setLanguage(select.value));dialog.querySelector('#welcome-continue').addEventListener('click',proceed);
        dialog.addEventListener('cancel',event=>{if(!window.BimaSathiI18n.hasPreference)event.preventDefault();else close();});document.body.append(dialog);update();dialog.showModal();window.BimaSathiI18n.apply(dialog);
        if(document.querySelector('.voice-dock')?.hidden)window.BimaSathiVoice?.init('/api/welcome/voice').catch(()=>{});
    }).catch(()=>{});
})();
