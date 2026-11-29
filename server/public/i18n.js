'use strict';
(()=>{
    const normalize=value=>String(value||'').replace(/\s+/g,' ').trim();
    const stored=(()=>{try{return localStorage.getItem('bimasathi-language');}catch{return null;}})();
    const translatedCache=new Map();
    let selected=stored || (document.documentElement.lang==='hi'?'hi':'en'),manifest={languages:[],aliases:{},languageAliases:{}},dictionary={},english={},generation=0,scheduled=false;
    const records=new WeakMap(),attributes=new WeakMap();
    const raw='script,style,code,kbd,pre,textarea,[data-i18n-raw],#user-name,#case-label,#voice-transcript,.link-text,.document-text';
    function canonical(value){const text=normalize(value);return manifest.aliases[text] || text;}
    function text(value){const source=canonical(value);return dictionary[source] || english[source] || value;}
    function translate(value){const source=canonical(value);if(dictionary[source])return dictionary[source];
        return String(value).split(/(\s*[·:\n|]\s*|\b\d+(?:\.\d+)?[.)]?\s*)/u).map(part=>dictionary[canonical(part)] || part).join('');}
    async function localize(value,route='/api/voice',{signal}={}){
        const source=String(value||'');if(!source)return source;
        const exact=text(source);if(exact!==source||selected==='en'&& !/[\u0900-\u0dff]/u.test(source))return exact;
        const key=selected+'|'+source;if(translatedCache.has(key))return translatedCache.get(key);
        const response=await fetch(route+'/localize',{method:'POST',headers:{'Content-Type':'application/json','X-Bimasathi-Actor':document.body.dataset.mode || ''},body:JSON.stringify({text:source,language:selected}),signal});
        const data=await response.json();if(!response.ok)throw new Error(data.error||'Translation unavailable.');translatedCache.set(key,data.text);return data.text;
    }
    function apply(root=document.body){
        if(!root)return;scheduled=false;
        for(const element of root.querySelectorAll('[data-localize]')){
            if(element.dataset.localized===selected)continue;
            const source=element.dataset.sourceText||element.textContent;element.dataset.sourceText=source;element.dataset.localized=selected;
            const id=selected;localize(source,element.dataset.localizeRoute||'/api/voice').then(value=>{if(element.isConnected&&id===selected)element.textContent=value;}).catch(()=>{if(id===selected){element.dataset.localized='failed';element.textContent=text('Translation unavailable. Open the original or try again.');}});
        }
        const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node;
        while((node=walker.nextNode())){
            if(!node.parentElement||node.parentElement.closest(raw)||!normalize(node.nodeValue))continue;
            let record=records.get(node);if(!record||node.nodeValue!==record.last)record={source:node.nodeValue,last:node.nodeValue};
            const rendered=translate(record.source);if(node.nodeValue!==rendered)node.nodeValue=rendered;record.last=rendered;records.set(node,record);
        }
        for(const element of root.querySelectorAll('[placeholder],[aria-label],[title],[alt]')){
            if(element.closest('[data-i18n-raw],code,pre'))continue;
            const values=attributes.get(element)||{};
            for(const key of ['placeholder','aria-label','title','alt'])if(element.hasAttribute(key)){
                const current=element.getAttribute(key);let record=values[key];if(!record||record.last!==current)record={source:current,last:current};
                const rendered=translate(record.source);if(current!==rendered)element.setAttribute(key,rendered);record.last=rendered;values[key]=record;
            }attributes.set(element,values);
        }
    }
    function schedule(){if(scheduled)return;scheduled=true;requestAnimationFrame(()=>apply());}
    async function setLanguage(id,{persist=true,emit=true,userSelected=persist}={}){
        if(!manifest.languages.some(l=>l.id===id))return false;
        const current=++generation;
        const response=await fetch(`/locales/${id}.json`);if(!response.ok)throw new Error('Language translation is unavailable.');const result=await response.json();
        if(current!==generation)return false;dictionary=result;selected=id;document.documentElement.lang=id;
        if(persist)try{localStorage.setItem('bimasathi-language',id);}catch{}
        const selector=document.getElementById('site-language');if(selector)selector.value=id;
        apply();if(emit)window.dispatchEvent(new CustomEvent('bimasathi:language',{detail:{language:id,userSelected}}));return true;
    }
    function resolveLanguageCommand(value){const shared=window.BimaLanguage?.resolve(value);if(shared)return shared;if(String(value).trim().toLowerCase()==='hi')return;const input=normalize(value).normalize('NFC').toLowerCase().replace(/[.!?।॥]+$/u,'');
        for(const item of manifest.languages)for(const name of [item.id,item.english.toLowerCase(),item.name,...(manifest.languageAliases[item.id]||[])]){
            if(input===name)return item.id;
            if(input.includes(name)&&input.length<100&&/(?:language|speak|talk|switch|change|use |भाषा|बोल|बात|करो|करें|বাংল|বল|कथा|कथ|मराठीत|मला|பேச|மொழி|మాట్లా|భాష|ಮಾತನಾ|ಭಾಷೆ|സംസാരി|ഭാഷ|બોલ|ભાષા|ਬੋਲ|ਭਾਸ਼ਾ|କୁହ|ଭାଷା)/u.test(input))return item.id;
        }
    }
    window.addEventListener('bimasathi:language',event=>{if(event.detail.language!==selected)setLanguage(event.detail.language,{persist:false,emit:false}).catch(()=>{});});
    const ready=(async()=>{
        const [m,en]=await Promise.all([fetch('/locales/manifest.json'),fetch('/locales/en.json')]);if(!m.ok||!en.ok)return;
        manifest=await m.json();english=await en.json();if(!manifest.languages.some(l=>l.id===selected))selected='en';
        const widget=document.createElement('label');widget.className='site-language';widget.innerHTML='<span>Select a language</span><select id="site-language" aria-label="Select a language"></select>';
        const select=widget.querySelector('select');for(const l of manifest.languages){const option=document.createElement('option');option.value=l.id;option.textContent=l.name;option.dataset.i18nRaw='true';select.append(option);}document.body.prepend(widget);
        select.addEventListener('change',()=>setLanguage(select.value).catch(()=>{}));await setLanguage(selected,{persist:false});
        new MutationObserver(schedule).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['placeholder','aria-label','title','alt']});
        window.dispatchEvent(new CustomEvent('bimasathi:i18n-ready'));
    })();
    window.BimaSathiI18n={ready,text,translate,localize,setLanguage,resolveLanguageCommand,apply,canonical,get hasPreference(){try{return Boolean(localStorage.getItem('bimasathi-language'));}catch{return false;}},get language(){return selected;},get languages(){return manifest.languages;},get manifest(){return manifest;}};
})();
