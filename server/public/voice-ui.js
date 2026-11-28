'use strict';
// Microphone capture only. Recognition and synthesis are server-side Sarvam calls.
// No browser speech-recognition/synthesis service or third-party key enters the page.
(()=>{
    let base='/api/voice',ready=false,recording=false,recorder,stream,timer,player,url,lastText='',lastTarget,parts=[],busy=false,abort;
    let languages=[],lang=window.BimaSathiI18n?.language || (document.documentElement.lang==='hi'?'hi':'en');
    const bar=document.createElement('section');bar.className='voice-dock';bar.hidden=true;bar.setAttribute('aria-label','Voice assistance / आवाज़ से सहायता');
    bar.innerHTML='<div class="voice-tools"><button type="button" id="voice-record" class="primary">बोलें / Speak</button><button type="button" id="voice-read">सुनें / Read page</button><button type="button" id="voice-stop">आवाज़ रोकें / Stop audio</button><label class="voice-language-label">भाषा / Language<select id="voice-language" aria-label="Spoken language"></select></label></div><p id="voice-status" role="status" aria-live="polite">आवाज़ क्लाउड सेवा से समझी जाती है। / Voice uses an online service.</p><p id="voice-transcript" hidden></p>';
    document.body.append(bar);
    const el=id=>document.getElementById(id),status=text=>{el('voice-status').textContent=text;};
    function stopAudio(){abort?.abort();if(player){player.pause();player=null;}if(url){URL.revokeObjectURL(url);url=null;}busy=false;}
    function visible(node){return node && !node.disabled && !node.closest('[hidden]') && node.getClientRects().length>0;}
    function root(){return document.querySelector('dialog[open]') || document.querySelector('#tab-content') || document.querySelector('#capture-workspace') || document.querySelector('main') || document.body;}
    function readable(){const node=root();let text=node.innerText || '';if(node.contains(bar))text=text.replace(bar.innerText,'');
        const fields=[...node.querySelectorAll('input:not([type=password]):not([type=hidden]):not([type=file]),textarea,select')].filter(n=>visible(n)&&!n.closest('.voice-dock'));
        if(fields.length)text+='\n'+fields.map(n=>`${label(n)}: ${n.type==='checkbox'?(n.checked?'Yes':'No'):n.tagName==='SELECT'?n.selectedOptions[0]?.textContent:n.value || 'Not recorded'}`).join('\n');
        return text.replace(/\n{3,}/g,'\n\n').slice(0,11000).trim();}
    function release(){if(timer)clearTimeout(timer);if(stream)for(const track of stream.getTracks())track.stop();stream=null;recording=false;el('voice-record').textContent='बोलें / Speak';}
    async function json(route,body){const response=await fetch(`${base}/${route}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await response.json().catch(()=>({error:'Request unavailable.'}));if(!response.ok)throw new Error(data.error);return data;}
    async function speak(text=readable(),repeat=false){
        if(!ready||!text)return;stopAudio();lastText=text;busy=true;abort=new AbortController();status('आवाज़ तैयार हो रही है… / Preparing speech…');
        try{
            // Other language selections read the same case/UI content through
            // a fact-preserving translation, never by switching the farmer to English.
            const translate=true;
            const response=await fetch(`${base}/speak`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,language:lang,translate}),signal:abort.signal});
            if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error.error || 'Spoken reply unavailable.');}
            url=URL.createObjectURL(await response.blob());player=new Audio(url);player.onended=()=>{status('फिर बोलने के लिए बोलें दबाएँ। / Press Speak for the next instruction.');busy=false;};
            await player.play();status(repeat?'दोबारा सुनें / Repeating':'सुन रहे हैं / Playing');
        }catch(error){if(error.name!=='AbortError')status(error.message);busy=false;}
    }
    function normalized(text){return String(text).normalize('NFC').toLowerCase().replace(/[.!?।॥,:]/gu,' ').replace(/\s+/g,' ').trim();}
    function label(node){return node.getAttribute('aria-label') || node.labels?.[0]?.childNodes[0]?.textContent?.trim() || node.textContent?.trim() || node.getAttribute('placeholder') || node.name || '';}
    function controls(){const scope=document.querySelector('dialog[open]') || document;return [...scope.querySelectorAll('button,a[href],input:not([type=password]):not([type=file]):not([type=hidden]),textarea,select')].filter(n=>visible(n)&&!n.closest('.voice-dock')&&!['review-confirm','logout'].includes(n.id)).slice(0,100);}
    function setValue(node,value){
        if(!visible(node)||node.type==='password'||node.type==='file'||node.type==='hidden')throw new Error('Choose an editable field.');
        if(node.type==='checkbox'){node.checked=/^(yes|true|on|हाँ|हां|चालू)$/iu.test(value)||normalized(value)===normalized(window.BimaSathiI18n?.text('Yes'));}
        else if(node.tagName==='SELECT'){const option=[...node.options].find(o=>normalized(o.textContent)===normalized(value)||normalized(o.value)===normalized(value));if(!option)throw new Error('Please say one of the offered choices.');node.value=option.value;}
        else {const previous=node.value;node.value=value;if(value&&!node.value){node.value=previous;throw new Error('Please give an unambiguous date or number. / सही तारीख या संख्या बताइए।');}}
        node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));node.focus();status('जानकारी भरी है। सुरक्षित करने से पहले जाँचें। / Filled; review before saving.');
    }
    async function execute(text){
        let value=normalized(text);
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
            const previous=/previous|पिछला/u.test(value);const index=fields.indexOf(lastTarget);const next=fields[(index+(previous?-1:1)+fields.length)%fields.length];
            if(next){lastTarget=next;next.focus();await speak(label(next));}return;
        }
        if(/^(submit form|save form|फॉर्म भेजो|फार्म भेजो|फॉर्म सुरक्षित करो)$/u.test(value)){
            const form=document.querySelector('dialog[open] form.workspace-form')||lastTarget?.closest('form')||root().querySelector('form');if(!form)throw new Error('पहले जानकारी भरें। / Fill a form first.');
            const submit=form.querySelector('button[type="submit"],input[type="submit"]');if(submit)form.requestSubmit(submit);else form.requestSubmit();return;
        }
        if(/^(clear field|साफ करो|खाली करो)$/u.test(value)&&lastTarget){setValue(lastTarget,'');return;}
        const nodes=controls();const exact=nodes.filter(n=>normalized(label(n))===value);
        if(exact.length===1){const n=exact[0];if(['INPUT','TEXTAREA','SELECT'].includes(n.tagName)){lastTarget=n;n.focus();await speak(label(n));}else if(!['review-confirm','logout'].includes(n.id))n.click();return;}
        // Long narrative dictation stays verbatim; shorter utterances use the
        // visible-control interpreter so a command is not written into a field.
        if(text.length>2000&&lastTarget?.isConnected&&visible(lastTarget)&&lastTarget.tagName==='TEXTAREA'){setValue(lastTarget,lastTarget.value?lastTarget.value+'\n'+text:text);return;}
        if(window.BimaSathiCommands && /^(?:open |show |go to |change |मेरा |सबूत|दस्तावेज़|क्या बाकी|अनुमति|शिकायत)/u.test(value))return window.BimaSathiCommands.execute(text);
        const refs=new Map();nodes.forEach((n,i)=>refs.set(`c${i}`,n));
        const fingerprint=nodes.map(n=>label(n)).join('|');
        const result=await json('interpret',{text,lang,focusedId:[...refs].find(([,node])=>node===lastTarget)?.[0],controls:[...refs].map(([id,n])=>({id,label:label(n),kind:n.tagName==='INPUT'?`input:${n.type}`:n.tagName.toLowerCase(),options:n.tagName==='SELECT'?[...n.options].map(o=>o.textContent):[]}))});
        if(fingerprint!==controls().map(n=>label(n)).join('|'))throw new Error('पृष्ठ बदल गया है। फिर बोलें। / The page changed; please repeat.');
        if(result.action==='read')return speak();
        const node=refs.get(result.id);
        if(node&&visible(node)){
            if(result.action==='focus'){lastTarget=node;node.focus();return speak(label(node));}
            if(result.action==='set'&&['INPUT','TEXTAREA','SELECT'].includes(node.tagName)){
                if(['TEXTAREA','INPUT'].includes(node.tagName)&&!['date','datetime-local','number','checkbox'].includes(node.type)&&!String(text).includes(result.value))throw new Error('Please repeat an exact date or number.');
                const append=node===lastTarget&&node.tagName==='TEXTAREA'&&node.value;lastTarget=node;setValue(node,append?node.value+'\n'+result.value:result.value);return;
            }
            if(result.action==='click'&&['BUTTON','A'].includes(node.tagName)&&!['review-confirm','logout'].includes(node.id)){node.click();return;}
        }
        if(lastTarget?.isConnected&&visible(lastTarget)&&['INPUT','TEXTAREA','SELECT'].includes(lastTarget.tagName))throw new Error('Try a short instruction or Read page.');
        if(window.BimaSathiAssistant)return window.BimaSathiAssistant.ask(text);
        throw new Error('कृपया छोटा आदेश दें, जैसे अगला सवाल या पढ़कर सुनाओ। / Try a short instruction or Read page.');
    }
    async function toggleRecording(){
        if(recording){recorder.stop();release();return;}
        if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error('Microphone unavailable. Use HTTPS and allow microphone access.');
        stopAudio();lastTarget=lastTarget?.isConnected?lastTarget:null;
        stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
        const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
        recorder=new MediaRecorder(stream,type?{mimeType:type}:{});parts=[];
        recorder.ondataavailable=event=>{if(event.data.size)parts.push(event.data);};
        recorder.onstop=async()=>{
            release();el('voice-record').disabled=true;status('आपकी आवाज़ समझ रहे हैं… / Understanding your recording…');
            try{
                const blob=new Blob(parts,{type:recorder.mimeType});
                if(blob.size>25*1024*1024)throw new Error('Recording too large. Please record a shorter message.');
                const response=await fetch(`${base}/transcribe?language=${encodeURIComponent(lang)}`,{method:'POST',headers:{'Content-Type':blob.type || 'application/octet-stream'},body:blob});
                const data=await response.json();if(!response.ok)throw new Error(data.error);if(typeof data.text!=='string'||!data.text.trim())throw new Error('No speech was understood. Please try again or type.');status('आवाज़ समझी गई। / Recording understood.');await execute(data.text);
            }catch(error){status(error.message);}finally{el('voice-record').disabled=false;}
        };
        recorder.onerror=()=>{release();status('Recording failed. Please try again.');};
        recording=true;recorder.start(1000);el('voice-record').textContent='बोलना पूरा / Finish speaking';status('सुन रहे हैं। बोलकर Finish speaking दबाएँ। / Listening; press Finish speaking when done.');timer=setTimeout(()=>{if(recording){recorder.stop();release();}},170000);
    }
    document.addEventListener('focusin',event=>{if(!event.target.closest('.voice-dock')&&['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName))lastTarget=event.target;});
    el('voice-record').addEventListener('click',()=>toggleRecording().catch(error=>{release();status(error.message);}));
    el('voice-read').addEventListener('click',()=>speak());el('voice-stop').addEventListener('click',stopAudio);
    el('voice-language').addEventListener('change',async()=>{const id=el('voice-language').value;if(window.BimaSathiI18n)await window.BimaSathiI18n.setLanguage(id);else window.dispatchEvent(new CustomEvent('bimasathi:language',{detail:{language:id}}));});
    window.addEventListener('bimasathi:language',event=>{lang=event.detail.language;document.documentElement.lang=lang;if(languages.some(l=>l.id===lang))el('voice-language').value=lang;
        if(base==='/api/voice'&&ready)json('language',{language:lang}).catch(error=>status(error.message));});
    window.addEventListener('pagehide',()=>{if(recording)recorder.onstop=null;release();stopAudio();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden){if(recording){recorder.onstop=null;recorder.stop();}release();stopAudio();}});
    const observer=new MutationObserver(()=>{const modal=document.querySelector('dialog[open]');
        // showModal makes the rest of the document inert. Move the voice controls
        // into its top layer so a farmer can still record a spoken confirmation.
        if(modal&&bar.parentElement!==modal)modal.append(bar);
        else if(!modal&&bar.parentElement!==document.body)document.body.append(bar);
        if(modal&&modal.dataset.voiceRead!=='true'){modal.dataset.voiceRead='true';speak(readable());}
        for(const closed of document.querySelectorAll('dialog:not([open])'))delete closed.dataset.voiceRead;
    });observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
    let initVersion=0;
    async function init(route='/api/voice',preferred){
        const version=++initVersion;const response=await fetch(`${route}/capabilities`);if(version!==initVersion)return;base=route;if(!response.ok)return;const c=await response.json();ready=c.transcription||c.speechOutput;bar.hidden=!ready;languages=c.languages;
        if(window.BimaSathiI18n){await window.BimaSathiI18n.ready;lang=window.BimaSathiI18n.language;}else if(languages.some(l=>l.id===preferred))lang=preferred;
        el('voice-language').replaceChildren(...languages.map(l=>{const o=document.createElement('option');o.value=l.id;o.textContent=l.name;o.dataset.i18nRaw='true';return o;}));el('voice-language').value=lang;
        el('voice-record').disabled=!c.transcription;el('voice-read').disabled=!c.speechOutput;if(route==='/api/voice'&&ready)json('language',{language:lang}).catch(()=>{});
        for(const button of document.querySelectorAll('.voice-pending')){button.disabled=!c.transcription;button.title='Speak / बोलें';button.setAttribute('aria-label','Speak / बोलें');if(!button.dataset.voiceWired){button.dataset.voiceWired='true';button.addEventListener('click',()=>toggleRecording().catch(error=>status(error.message)));}}
    }
    window.BimaSathiVoice={init,speak,execute,get language(){return lang;},set language(value){if(languages.some(l=>l.id===value)){lang=value;el('voice-language').value=value;}}};
    window.addEventListener('bimasathi:ready',event=>init('/api/voice',event.detail?.language).catch(()=>{}));
    // Public pages, including sign-in, expose language selection by voice. Private
    // case/camera pages replace this route after their session/token is validated.
    if(document.body.dataset.mode==='operator'||document.body.dataset.mode==='farmer')init('/api/welcome/voice').catch(()=>{});
})();
