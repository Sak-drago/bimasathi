'use strict';
// Microphone capture only. Recognition and synthesis are server-side Sarvam calls.
// No browser speech-recognition/synthesis service or third-party key enters the page.
(()=>{
    let base='/api/voice',ready=false,recording=false,recorder,stream,timer,player,url,lastText='',lastTarget,parts=[],busy=false,abort;
    let languages=[],lang=window.BimaSathiI18n?.language || (document.documentElement.lang==='hi'?'hi':'en');
    let speechGeneration=0,choices=[];
    const bar=document.createElement('section');bar.className='voice-dock';bar.hidden=true;bar.setAttribute('aria-label','Voice assistance / आवाज़ से सहायता');
    const store={get(k){try{return localStorage.getItem(k);}catch{return null;}},set(k,v){try{localStorage.setItem(k,v);}catch{}}};
    bar.innerHTML='<div class="voice-head"><button type="button" id="voice-toggle" class="voice-toggle" aria-expanded="false" aria-controls="voice-panel"><svg class="ui-icon" aria-hidden="true" focusable="false"><use href="/ui-icons.svg#mic"></use></svg> <span>आवाज़ / Voice</span><span class="voice-wave" aria-hidden="true"><i></i><i></i><i></i></span></button><button type="button" id="voice-quick-stop" class="voice-quick-stop" hidden><span>रोकें / Stop</span></button></div><div id="voice-panel" class="voice-panel" hidden><div class="voice-tools"><button type="button" id="voice-record" class="primary">बोलें / Speak</button><button type="button" id="voice-read">सुनें / Read page</button><button type="button" id="voice-stop">आवाज़ रोकें / Stop audio</button><label class="voice-language-label">भाषा / Language<select id="voice-language" aria-label="Spoken language"></select></label><label class="voice-auto"><input type="checkbox" id="voice-autoread"> पॉप-अप पढ़कर सुनाएँ / Read pop-ups aloud</label></div><p id="voice-status" role="status" aria-live="polite">आवाज़ क्लाउड सेवा से समझी जाती है। / Voice uses an online service.</p><p id="voice-transcript" hidden></p></div>';
    document.body.append(bar);
    const el=id=>bar.querySelector('#'+id),status=text=>{el('voice-status').textContent=text;};
    function setOpen(open,{remember=true}={}){el('voice-panel').hidden=!open;el('voice-toggle').setAttribute('aria-expanded',String(open));bar.classList.toggle('open',open);if(remember)store.set('bimasathi-voice-open',open?'1':'0');}
    function setBusy(value){busy=value;bar.classList.toggle('speaking',value);el('voice-quick-stop').hidden=!value||!el('voice-panel').hidden;}
    setOpen(store.get('bimasathi-voice-open')==='1',{remember:false});el('voice-autoread').checked=store.get('bimasathi-voice-autoread')==='1';
    el('voice-toggle').addEventListener('click',()=>{setOpen(el('voice-panel').hidden);setBusy(busy);});
    el('voice-quick-stop').addEventListener('click',()=>stopAudio());
    el('voice-autoread').addEventListener('change',()=>store.set('bimasathi-voice-autoread',el('voice-autoread').checked?'1':'0'));
    bar.addEventListener('keydown',e=>{if(e.key==='Escape'&&!el('voice-panel').hidden){e.stopPropagation();setOpen(false);el('voice-toggle').focus();}});
    function stopAudio(){speechGeneration++;window.BimaVoice?.stop();abort?.abort();if(player){player.pause();player=null;}if(url){URL.revokeObjectURL(url);url=null;}setBusy(false);}
    function visible(node){return node && !node.disabled && !node.closest('[hidden]') && node.getClientRects().length>0;}
    function root(){return ['dialog[open]','#tab-content','#capture-workspace','#auth','main'].map(selector=>document.querySelector(selector)).find(visible) || document.body;}
    function spokenEmail(text){
        const value=String(text).toLowerCase().trim().replace(/[.!?।]+$/u,'')
            .replace(/^(?:(?:my )?email(?: address)?(?: is| to)?|set email to|मेरा ईमेल(?: है)?)\s+/iu,'')
            .replace(/\s+(?:at the rate|at sign|at|एट द रेट|एट)\s+/giu,'@')
            .replace(/\s+(?:dot|डॉट)\s+/giu,'.').replace(/\s+(?:underscore|अंडरस्कोर)\s+/giu,'_')
            .replace(/\s+(?:hyphen|dash|डैश)\s+/giu,'-').replace(/\s+(?:plus|प्लस)\s+/giu,'+')
            .replace(/\s*([.@_+\-])\s*/gu,'$1');
        return /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u.test(value)?value:null;
    }
    function fieldValue(n){
        if(n.type==='checkbox'||n.type==='radio')return n.checked?(window.BimaSathiI18n?.text('Yes')||'Yes'):'';
        if(n.tagName==='SELECT')return n.value?n.selectedOptions[0]?.textContent?.trim()||'':'';
        return String(n.value||'').trim();
    }
    function readable(){const original=root(),node=original.cloneNode(true);
        // Speak each typed value right where its label is ("Farmer name: Ramesh"), once. Empty fields just say their label.
        const selector='input:not([type=password]):not([type=hidden]):not([type=file]),textarea,select';
        const live=[...original.querySelectorAll(selector)],copies=[...node.querySelectorAll(selector)];
        copies.forEach((copy,i)=>{const source=live[i],value=source&&visible(source)&&!source.closest('[data-sensitive]')?fieldValue(source):'';
            const host=copy.closest('label');
            if(!value){copy.remove();return;}
            if(host){copy.remove();host.append(`: ${value}`);}else copy.replaceWith(`${source?label(source):''}: ${value}`);});
        for(const sensitive of node.querySelectorAll('[data-sensitive],.voice-dock,script,style,[aria-hidden="true"],[hidden],select,option'))sensitive.remove();
        // A detached clone has no layout, so innerText glues blocks together ("caseInternational number").
        // Add a pause after each block-level item so speech reads them as separate sentences.
        for(const block of node.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,label,button,a,summary,dt,dd,tr,td,th,div,section,article,legend,small,strong,span.pill'))block.append('\n');
        const text=(node.textContent || '').split('\n').map(line=>line.replace(/\s+/g,' ').trim()).filter(line=>/[\p{L}\p{N}]/u.test(line)).join('.\n').replace(/([.!?।:])\./gu,'$1');
        return text.replace(/\n{3,}/g,'\n\n').trim();}
    function release(){if(timer)clearTimeout(timer);if(stream)for(const track of stream.getTracks())track.stop();stream=null;recording=false;el('voice-record').textContent='बोलें / Speak';}
    async function json(route,body){const response=await fetch(`${base}/${route}`,{method:'POST',headers:{'Content-Type':'application/json','X-Bimasathi-Actor':document.body.dataset.mode || ''},body:JSON.stringify(body)});const data=await response.json().catch(()=>({error:'Request unavailable.'}));if(!response.ok)throw new Error(data.error);return data;}
    async function speak(text=readable(),repeat=false){
        if(!ready||!text)return;stopAudio();autoModal=null;lastText=text;setBusy(true);const version=speechGeneration;abort=new AbortController();status('आवाज़ तैयार हो रही है… / Preparing speech…');
        try{for(const part of window.BimaVoice.chunks(text,10000)){
            const translated=window.BimaSathiI18n?await window.BimaSathiI18n.localize(part,base,{signal:abort.signal}):part;
            if(version!==speechGeneration)return;
            const ok=await window.BimaVoice.speak(translated,lang,{endpoint:base+'/speak',translate:false,limit:base==='/api/welcome/voice'?480:2300});
            if(version!==speechGeneration)return;
            if(!ok){status('Spoken reply unavailable. Your details are unchanged.');return;}
        }status('फिर बोलने के लिए बोलें दबाएँ। / Press Speak for the next instruction.');
        }catch(error){if(error.name!=='AbortError')status(error.message);}finally{if(version===speechGeneration)setBusy(false);}
    }
    function normalized(text){return String(text).normalize('NFC').toLowerCase().replace(/[.!?।॥,:]/gu,' ').replace(/\s+/g,' ').trim();}
    function baseLabel(node){return node.getAttribute('aria-label') || node.labels?.[0]?.childNodes[0]?.textContent?.trim() || node.labels?.[0]?.textContent?.trim() || node.textContent?.trim() || node.getAttribute('placeholder') || node.name || '';}
    function label(node){const raw=baseLabel(node);const row=node.closest('.row-card,.evidence-card,article,tr');const context=row?.querySelector('h3,strong,summary,code')?.textContent?.trim();return context && context!==raw?raw+' · '+context:raw;}
    function controls(){
        const modal=document.querySelector('dialog[open]'),selector='button,a[href],input:not([type=password]):not([type=file]):not([type=hidden]),textarea,select';
        const groups=modal?[modal]:[...document.querySelectorAll('nav,.heading-actions,.topbar'),root()];
        return [...new Set(groups.flatMap(g=>[...g.querySelectorAll(selector)]))].filter(n=>visible(n)&&!n.closest('.voice-dock')&&!['review-confirm','logout'].includes(n.id)).slice(0,100);
    }
    function openCaseTab(text){
        const command=normalized(text)
            .replace(/^(?:please\s+)?(?:open|show|go to|navigate to|take me to|switch to)\s+(?:the\s+)?/u,'')
            .replace(/\s+(?:tab|section|page)$/u,'').trim();
        const aliases={
            overview:['overview','case overview'],assistant:['assistant','talk to bimasathi'],intake:['intake','intake and review','review'],
            evidence:['evidence','proof','proofs','uploaded evidence'],documents:['documents','document'],tasks:['tasks','task'],
            timeline:['timeline','history'],survey:['survey'],payment:['payment','payments'],appeals:['appeals','appeal','grievance'],
            permissions:['permissions','permission','access'],audit:['audit','audit history','work record'],
        };
        const tabs=[...document.querySelectorAll('.case-tabs [data-action="tab"][data-id]')].filter(visible);
        const target=tabs.find(tab=>normalized(baseLabel(tab))===command||normalized(tab.dataset.id)===command||aliases[tab.dataset.id]?.includes(command));
        if(!target)return false;
        target.click();status(`Opened ${baseLabel(target)}.`);return true;
    }
    function setValue(node,value){
        if(!visible(node)||node.type==='password'||node.type==='file'||node.type==='hidden')throw new Error('Choose an editable field.');
        if(node.type==='checkbox'){node.checked=/^(yes|true|on|हाँ|हां|चालू)$/iu.test(value)||normalized(value)===normalized(window.BimaSathiI18n?.text('Yes'));}
        else if(node.tagName==='SELECT'){const option=[...node.options].find(o=>normalized(o.textContent)===normalized(value)||normalized(o.value)===normalized(value));if(!option)throw new Error('Please say one of the offered choices.');node.value=option.value;}
        else {const previous=node.value;node.value=value;if(value&&(!node.value||(node.type==='email'&&!node.checkValidity()))){node.value=previous;throw new Error(node.type==='email'?'Please say a valid email address, including the domain.':'Please give an unambiguous date or number.');}}
        node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));node.focus();status('जानकारी भरी है। सुरक्षित करने से पहले जाँचें। / Filled; review before saving.');
    }
    async function execute(text){
        let value=normalized(text);
        const tokens=window.BimaUnderstand?.tokens(text) || [value];
        const number=Number(window.BimaUnderstand?.norm(text) || value) || (tokens.length===1?window.BIMA_LANG?.lexicon.numbers[tokens[0]]:undefined);
        if(choices.length&&Number.isInteger(number)&&number>0&&number<=choices.length){const node=choices[number-1];choices=[];if(!visible(node)||!node.isConnected)throw new Error('The page changed; please repeat.');if(['INPUT','TEXTAREA','SELECT'].includes(node.tagName)){lastTarget=node;node.focus();return speak(label(node));}node.click();return;}
        choices=[];
        if(/^(?:slower|speak slowly|धीरे बोलो|धीरे बोलें)$/u.test(value)){window.BimaVoice.setSpeed(.75);return speak(lastText || readable());}
        if(window.BimaSathiCapture && /^(?:take photo|capture|next view|send photo|फोटो लो|फोटो लें|अगली फोटो|फोटो भेजो)$/u.test(value))return window.BimaSathiCapture.command(text);
        for(const command of ['Confirm action','Read page','Stop audio','Back','Repeat','Next field','Previous field','Submit form','Clear field'])if(normalized(window.BimaSathiI18n?.text(command))===value){value=command.toLowerCase();break;}el('voice-transcript').hidden=false;el('voice-transcript').textContent=`आपने कहा / You said: ${text}`;
        const selectedLanguage=window.BimaSathiI18n?.resolveLanguageCommand(text);
        if(selectedLanguage){await window.BimaSathiI18n.setLanguage(selectedLanguage);status(window.BimaSathiI18n.text('Language changed'));return;}
        if(document.getElementById('welcome-dialog')?.open&&/^(continue|start|begin|let us begin|आगे बढ़ें|शुरू करें)$/u.test(value)){await window.BimaSathiWelcome.continue();return;}
        if(/^(repeat|repeat that|दोबारा|फिर से|फिर से बोलो|दोबारा बोलो)$/u.test(value))return speak(lastText || readable(),true);
        if(/^(read|read page|read this|read it|पढ़ो|सुनाओ|पढ़कर सुनाओ|यह पढ़ो)$/u.test(value))return speak();
        if(/^(stop audio|stop speaking|चुप|आवाज़ बंद|आवाज बंद)$/u.test(value)){stopAudio();return;}
        if(/^(cancel|go back|back|रद्द|वापस|नहीं)$/u.test(value)){const modal=document.querySelector('dialog[open]');if(modal)modal.close();else history.back();return;}
        if(/^(confirm|confirm action|yes confirm|हाँ मंजूर है|हां मंजूर है|पुष्टि करें)$/u.test(value)){
            const modal=document.querySelector('dialog[open]');const target=modal?.querySelector('#review-confirm,[data-action="ai-accept"]');
            if(!target||!visible(target))throw new Error('पहले प्रस्ताव खोलकर सुनें। / Open and review a proposal first.');target.click();return;
        }
        const fields=controls().filter(n=>['INPUT','TEXTAREA','SELECT'].includes(n.tagName));
        if(/^(next field|previous field|अगला सवाल|अगला खाना|पिछला खाना)$/u.test(value)){
            const previous=/previous|पिछला/u.test(value);const index=fields.indexOf(lastTarget || document.activeElement);const next=fields[(index+(previous?-1:1)+fields.length)%fields.length];
            if(next){lastTarget=next;next.focus();await speak(label(next));}return;
        }
        if(/^(submit form|save form|फॉर्म भेजो|फार्म भेजो|फॉर्म सुरक्षित करो)$/u.test(value)){
            const form=document.querySelector('dialog[open] form.workspace-form')||lastTarget?.closest('form')||root().querySelector('form');if(!form)throw new Error('पहले जानकारी भरें। / Fill a form first.');
            const submit=form.querySelector('button[type="submit"],input[type="submit"]');if(submit)form.requestSubmit(submit);else form.requestSubmit();return;
        }
        if(/^(clear field|साफ करो|खाली करो)$/u.test(value)&&lastTarget){setValue(lastTarget,'');return;}
        if(openCaseTab(text))return;
        const nodes=controls();const exact=nodes.filter(n=>normalized(label(n))===value||normalized(baseLabel(n))===value);
        if(exact.length===1){const n=exact[0];if(['INPUT','TEXTAREA','SELECT'].includes(n.tagName)){lastTarget=n;n.focus();if(n.type==='email'&&base==='/api/welcome/voice')status('The email field is selected. Say your complete email address.');else await speak(label(n));}else if(!['review-confirm','logout'].includes(n.id))n.click();return;}
        if(exact.length>1){choices=exact.slice(0,10);status('Please identify which item: '+choices.map((n,i)=>`${i+1}. ${label(n)}`).join('; '));return speak(el('voice-status').textContent);}
        const emails=nodes.filter(node=>node.type==='email');
        const emailTarget=emails.find(node=>node===lastTarget) ||
            (emails.length===1 && (spokenEmail(text)||/^(?:my email|email address|set email|मेरा ईमेल)/iu.test(text))?emails[0]:null);
        if(emailTarget){
            const supplied=spokenEmail(text);
            if(supplied){setValue(emailTarget,supplied);return;}
            if(/@|\bat\b|\bdot\b|एट|डॉट/u.test(text))throw new Error('Please say the complete email address, including the domain.');
        }
        // Long narrative dictation stays verbatim; shorter utterances use the
        // visible-control interpreter so a command is not written into a field.
        if(text.length>2000&&lastTarget?.isConnected&&visible(lastTarget)&&lastTarget.tagName==='TEXTAREA'){setValue(lastTarget,lastTarget.value?lastTarget.value+'\n'+text:text);return;}
        if(window.BimaSathiCommands && /^(?:open clm-|मेरा क्लेम दिखाओ$)/u.test(value))return window.BimaSathiCommands.execute(text);
        const refs=new Map();nodes.forEach((n,i)=>refs.set(`c${i}`,n));
        const fingerprint=nodes.map(n=>label(n)).join('|');
        const result=await json('interpret',{text,lang,focusedId:[...refs].find(([,node])=>node===lastTarget)?.[0],controls:[...refs].map(([id,n])=>({id,label:label(n),kind:n.tagName==='INPUT'?`input:${n.type}`:n.tagName.toLowerCase(),options:n.tagName==='SELECT'?[...n.options].map(o=>o.textContent):[]}))});
        if(fingerprint!==controls().map(n=>label(n)).join('|'))throw new Error('पृष्ठ बदल गया है। फिर बोलें। / The page changed; please repeat.');
        if(result.action==='read')return speak();
        const node=refs.get(result.id);
        if(node&&visible(node)){
            if(result.action==='focus'){lastTarget=node;node.focus();return speak(label(node));}
            if(result.action==='set'&&['INPUT','TEXTAREA','SELECT'].includes(node.tagName)){
                if(node.type==='email'){const supplied=spokenEmail(text);if(!supplied)throw new Error('Please say the complete email address, including the domain.');lastTarget=node;setValue(node,supplied);return;}
                if(['TEXTAREA','INPUT'].includes(node.tagName)&&!['date','datetime-local','number','checkbox'].includes(node.type)&&!String(text).includes(result.value))throw new Error('Please repeat the exact value.');
                const append=node===lastTarget&&node.tagName==='TEXTAREA'&&node.value;lastTarget=node;setValue(node,append?node.value+'\n'+result.value:result.value);return;
            }
            if(result.action==='click'&&['BUTTON','A'].includes(node.tagName)&&!['review-confirm','logout'].includes(node.id)){node.click();return;}
        }
        if(lastTarget?.isConnected&&visible(lastTarget)&&['INPUT','TEXTAREA','SELECT'].includes(lastTarget.tagName))throw new Error('Try a short instruction or Read page.');
        if(window.BimaSathiAssistant)return window.BimaSathiAssistant.ask(text);
        throw new Error('कृपया छोटा आदेश दें, जैसे अगला सवाल या पढ़कर सुनाओ। / Try a short instruction or Read page.');
    }
    async function toggleRecording(){
        if(recording){recorder.stop();return;}
        if(lastTarget?.type==='password'&&visible(lastTarget)){
            status('Type the password directly. Select another field to use voice.');return;
        }
        stopAudio();lastTarget=lastTarget?.isConnected?lastTarget:null;
        recorder=new window.BimaVoice.Recognition();recorder.endpoint=base+'/transcribe';recorder.lang=lang;
        recorder.onstart=()=>{recording=true;if(el('voice-panel').hidden)setOpen(true,{remember:false});el('voice-record').textContent='Finish speaking';status('Listening; press Finish speaking when done.');};
        recorder.onresult=event=>{const text=event.results[0][0].transcript;status('Recording understood.');execute(text).catch(error=>status(error.message));};
        recorder.onerror=()=>status('Recording could not be understood. Please try again.');
        recorder.onend=()=>{recording=false;el('voice-record').textContent='Speak';};
        await recorder.start();
    }
    document.addEventListener('focusin',event=>{if(!event.target.closest('.voice-dock')&&['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName))lastTarget=event.target;});
    el('voice-record').addEventListener('click',()=>toggleRecording().catch(error=>{release();status(error.message);}));
    el('voice-read').addEventListener('click',()=>speak());el('voice-stop').addEventListener('click',stopAudio);
    el('voice-language').addEventListener('change',async()=>{const id=el('voice-language').value;if(window.BimaSathiI18n)await window.BimaSathiI18n.setLanguage(id);else window.dispatchEvent(new CustomEvent('bimasathi:language',{detail:{language:id}}));});
    window.addEventListener('bimasathi:language',event=>{lang=event.detail.language;document.documentElement.lang=lang;if(languages.some(l=>l.id===lang))el('voice-language').value=lang;
        if(base==='/api/voice'&&ready&&event.detail.userSelected)json('language',{language:lang}).catch(error=>status(error.message));});
    window.addEventListener('pagehide',()=>{if(recording)recorder.abort();release();stopAudio();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden){if(recording){recorder.abort();}release();stopAudio();}});
    let autoModal=null,autoTimer=null;
    function autoRead(modal){
        clearTimeout(autoTimer);
        // Wait for the pop-up's text (and its translation) to settle, then read what is there now.
        autoTimer=setTimeout(()=>{if(!modal.open||document.querySelector('dialog[open]')!==modal||recording||!el('voice-autoread').checked)return;
            speak(readable());autoModal=modal;},350);
    }
    function stopAutoRead(modal){clearTimeout(autoTimer);if(autoModal&&(!modal||autoModal===modal)){autoModal=null;stopAudio();}}
    const observer=new MutationObserver(mutations=>{const modal=document.querySelector('dialog[open]');
        // showModal makes the rest of the document inert. Move the voice controls
        // into its top layer so a farmer can still record a spoken confirmation.
        if(modal&&bar.parentElement!==modal)modal.append(bar);
        else if(!modal&&bar.parentElement!==document.body)document.body.append(bar);
        // A closed pop-up goes quiet at once.
        for(const m of mutations)if(m.target.tagName==='DIALOG'&&!m.target.open){stopAutoRead(m.target);delete m.target.dataset.voiceRead;}
        if(!modal)clearTimeout(autoTimer);
        if(modal&&modal.dataset.voiceRead!=='true'){modal.dataset.voiceRead='true';if(el('voice-autoread').checked)autoRead(modal);}
    });observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
    // Typing in a pop-up means the person has taken over; stop reading it to them.
    document.addEventListener('input',event=>{if(autoModal&&autoModal.contains(event.target)&&!event.target.closest('.voice-dock'))stopAutoRead(autoModal);},true);
    // Esc silences speech anywhere (a pop-up's own Esc still closes it, which also silences it).
    document.addEventListener('keydown',event=>{if(event.key==='Escape'&&busy&&!document.querySelector('dialog[open]'))stopAudio();});
    let initVersion=0;
    async function init(route='/api/voice',preferred){
        const version=++initVersion;const response=await fetch(`${route}/capabilities`);if(version!==initVersion)return;base=route;if(!response.ok)return;const c=await response.json();ready=c.transcription||c.speechOutput;bar.hidden=!ready;languages=c.languages;
        if(window.BimaSathiI18n){await window.BimaSathiI18n.ready;if(preferred&&!window.BimaSathiI18n.hasPreference)await window.BimaSathiI18n.setLanguage(preferred,{persist:false,userSelected:false});lang=window.BimaSathiI18n.language;}else if(languages.some(l=>l.id===preferred))lang=preferred;
        el('voice-language').replaceChildren(...languages.map(l=>{const o=document.createElement('option');o.value=l.id;o.textContent=l.name;o.dataset.i18nRaw='true';return o;}));el('voice-language').value=lang;
        el('voice-record').disabled=!c.transcription;el('voice-read').disabled=!c.speechOutput;
        for(const button of document.querySelectorAll('.voice-pending')){button.disabled=!c.transcription;const label=c.transcription?'Speak / बोलें':'Voice input off: key not set (SARVAM_API_KEY)';button.title=label;button.setAttribute('aria-label',label);if(!button.dataset.voiceWired){button.dataset.voiceWired='true';button.addEventListener('click',()=>toggleRecording().catch(error=>status(error.message)));}}
    }
    window.BimaSathiVoice={init,speak,execute,get language(){return lang;},set language(value){if(languages.some(l=>l.id===value)){lang=value;el('voice-language').value=value;}}};
    window.addEventListener('bimasathi:ready',event=>init('/api/voice',event.detail?.language).catch(()=>{}));
    // Public pages, including sign-in, expose language selection by voice. Private
    // case/camera pages replace this route after their session/token is validated.
    if(document.body.dataset.mode==='operator'||document.body.dataset.mode==='farmer')init('/api/welcome/voice').catch(()=>{});
})();
