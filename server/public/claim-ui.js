'use strict';
(() => {
  const $=id=>document.getElementById(id), languages=window.BimaLanguage;
  const stages={insurer:'Insurer',profile:'Farmer details',details:'Claim details',proofs:'Supporting files',review:'Review details',download:'Download PDF'};
  const insurers={sbi:'SBI General',icici_lombard:'ICICI Lombard'};
  const aliases={'Speak':'बोलें / Speak','Read aloud':'सुनें / Read page','Stop audio':'आवाज़ रोकें / Stop audio','Choose a language':'Choose an offered language.',
    'Continue':'Continue'};
  let session, step, language=languages.value, dictionary={}, prefsReady=false, busy=false, revision=0, recorder, file, fileId, fileKind, audioVersion=0;
  let caseId=new URLSearchParams(location.search).get('case') || '';
  const locale=()=>window.BIMA_LANG.text[language] || window.BIMA_LANG.text.en;
  const copy=text=>dictionary[text] || dictionary[aliases[text]] || text;
  const status=(text,error=false)=>{$('step-status').textContent=text;$('step-status').classList.toggle('error',error);};

  async function api(url,{body={},headers={},raw=false}={}){
    const response=await fetch(url,{method:'POST',headers:raw?headers:{'Content-Type':'application/json',...headers},body:raw?body:JSON.stringify(body)});
    const data=await response.json().catch(()=>({}));
    if(response.status===409 && data.stage)return data;
    if(!response.ok)throw new Error(data.error || copy('The request could not be completed. Please try again.'));
    return data;
  }
  function syncLanguage(){
    document.documentElement.lang=language;
    for(const item of document.querySelectorAll('[data-copy]'))item.textContent=copy(item.dataset.copy);
    $('claim-language').textContent=languages.names[language];
    $('step-answer').placeholder=locale().typeHere || copy('Type your answer');
    languageButtons($('claim-language-options'));
  }
  async function readDictionary(id){
    const requested=id;
    let next={};
    if(id!=='en')try{
      const [general,claim]=await Promise.all([`/locales/${id}.json`,'/claim-locales.json'].map(url=>fetch(url).then(response=>response.ok?response.json():{}).catch(()=>({}))));
      next={...general,...claim[id]};
    }catch{}
    if(requested===language){dictionary=next;syncLanguage();}
  }
  function button(text,listener,className='button secondary'){
    const node=document.createElement('button');
    node.type='button';node.className=className;node.textContent=text;
    node.addEventListener('click',listener);
    return node;
  }
  function languageButtons(container){
    container.replaceChildren(...Object.entries(languages.names).map(([id,name])=>{
      const node=button(name,()=>chooseLanguage(id));node.lang=id;node.setAttribute('aria-pressed',String(id===language&&prefsReady));return node;
    }));
  }
  function welcome(){
    $('step-title').textContent=copy('Welcome to BimaSathi');
    $('step-text').textContent=locale().greet+' '+locale().chooseLang;
    languageButtons($('step-choices'));$('step-choices').className='step-choices language-grid';
    $('answer-label').textContent=copy('Language');
  }
  async function chooseLanguage(id){
    if(busy)return;
    stopAudio();language=id;languages.set(id);prefsReady=true;
    if($('claim-language-dialog').open)$('claim-language-dialog').close();
    await readDictionary(id);
    if(!session)return;
    try {
      await api('/api/chat/language',{body:{language:id}});
      await advance('',{speak:true});
    } catch(e){status(e.message,true);}
  }
  function disable(value){
    busy=value;
    $('step-panel')?.setAttribute('aria-busy',String(value));
    for(const node of document.querySelectorAll('#step-choices button,#step-answer,#step-submit,#step-upload,[data-claim-mic],#claim-language,#new-claim,#start-new-claim,#claim-connect'))node.disabled=value;
  }
  function showFile(selected,kind){
    file=selected;fileKind=kind;fileId=file?crypto.randomUUID():null;
    $('file-name').hidden=!file;$('file-name').textContent=file?.name || '';
    $('step-upload').hidden=!file;
    if(!file){$('claim-file').value='';$('claim-camera').value='';}
  }
  function render(result,{read=false}={}){
    const sameUpload=step?.caseId===result.caseId&&step.revision===result.revision&&step.uploadPurpose===result.uploadPurpose;
    stopAudio();step=result;caseId=result.caseId;
    const current=++revision;
    const title=stages[result.stage];
    $('case-actions').hidden=false;$('claim-ref').textContent=result.caseId;
    $('step-insurer').hidden=!result.template;$('step-insurer').textContent=insurers[result.template] || '';
    $('step-title').textContent=copy(title);$('step-text').textContent=result.body;
    $('step-choices').className='step-choices';
    const controls=result.choices.filter(item=>!['CLAIM REPEAT'].includes(item.id));
    $('step-choices').replaceChildren(...controls.map((item,index)=>{
      const main=result.stage==='insurer'||item.id.startsWith('CLAIM CONFIRM')||item.id.startsWith('CLAIM PROFILE')||item.id==='CLAIM REVIEW'||(item.id==='CLAIM NEXT'&&index===0);
      return button(item.title,()=>advance(item.id,{speak:true}),`button ${main?'primary':'secondary'}`);
    }));
    const order=Object.keys(stages),offset=order.indexOf(result.stage);
    for(const item of $('claim-progress').children){
      const at=order.indexOf(item.dataset.stage);item.classList.toggle('done',at<offset);item.classList.toggle('current',at===offset);
      if(at===offset)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current');
    }
    $('answer-label').textContent=copy('Your answer');
    $('step-answer').inputMode=result.answer?.kind==='number'?'decimal':'text';
    $('step-file').hidden=!result.uploadPurpose;if(!sameUpload)showFile(null);
    $('claim-file').accept=result.uploadPurpose==='crop_photo'?'image/jpeg,image/png,image/webp':'image/jpeg,image/png,image/webp,application/pdf';
    $('step-download').hidden=!result.documentUrl;
    if(result.documentUrl)$('step-download').href=result.documentUrl;
    $('step-form').classList.toggle('voice-only',Boolean(result.documentUrl));
    for(const id of ['answer-label','step-answer','step-submit'])$(id).hidden=Boolean(result.documentUrl);
    $('claim-connect').hidden=!session.owner.startsWith('web-') || !session.businessNumber;
    $('claim-connect-link').hidden=true;
    if(result.stale)status(copy('This draft changed. Review the current step before continuing.'),true);
    const ready=language==='en'?Promise.resolve(result.body):api('/api/chat/claim-localize',{body:{text:result.body,language}}).then(d=>d.text).catch(()=>result.body);
    ready.then(text=>{
      if(current!==revision)return;
      $('step-text').textContent=text;
      if(read&&!recorder)readAloud();
    });
  }
  async function advance(text,{speak=false,newCase=false,voice=false}={}){
    if(busy||!session)return;
    revision++;disable(true);stopAudio();status(copy('Opening your claim…'));
    try{
      const result=await api('/api/chat/claim-form',{body:{caseId:caseId || session.caseId,text,revision:step?.revision,newCase,voice}});
      status('');render(result,{read:speak});
      if(!result.stale)$('step-answer').value='';
      if(newCase&&!result.stale){history.replaceState(null,'',location.pathname);$('new-claim-dialog').close();}
    }catch(e){status(e.message,true);}
    finally{disable(false);}
  }
  function stopAudio(){audioVersion++;window.BimaVoice.stop();$('step-stop').hidden=true;}
  async function readAloud(){
    const text=$('step-text').textContent;
    if(!text||recorder)return;
    const playing=++audioVersion;$('step-stop').hidden=false;
    const ok=await window.BimaVoice.speak(text,language,session?{endpoint:'/api/voice/speak',limit:2300}:{});
    if(playing!==audioVersion)return;
    if(!ok)status(copy('Spoken reply unavailable. Please try again.'),true);
    $('step-stop').hidden=true;
  }
  async function command(text,voice=false){
    const phrase=text.toLowerCase().trim().replace(/[.!?।]+$/u,'');
    const selected=languages.resolve(text);
    if(selected&&(!step||$('claim-language-dialog').open||/^(?:language|speak|switch|change|talk|भाषा)/iu.test(phrase)))return chooseLanguage(selected);
    if($('new-claim-dialog').open){
      if(/^(start new claim|confirm new claim)$/u.test(phrase))return advance('',{newCase:true,speak:true});
      if(/^(cancel|back|वापस)$/u.test(phrase))return $('new-claim-dialog').close();
      return status(copy('Say Start new claim to confirm.'),true);
    }
    if(/^(read aloud|read page|repeat question|repeat|सुनाओ|दोबारा)$/u.test(phrase))return readAloud();
    if(/^(stop audio|stop speaking|आवाज़ बंद)$/u.test(phrase))return stopAudio();
    if(/^(slower|speak slowly|धीरे बोलो)$/u.test(phrase)){window.BimaVoice.setSpeed(.75);return readAloud();}
    if(/^(change language|choose a language|language|भाषा बदलें)$/u.test(phrase))return $('claim-language-dialog').showModal();
    if(/^(continue (?:this case )?on whatsapp|व्हाट्सऐप पर जारी रखें)$/u.test(phrase)&&!$('claim-connect').hidden)return $('claim-connect').click();
    if(/^(open whatsapp|व्हाट्सऐप खोलें)$/u.test(phrase)&&!$('claim-connect-link').hidden)return $('claim-connect-link').click();
    if(/^(new case|new claim|start a new claim)$/u.test(phrase)&&step)return $('new-claim-dialog').showModal();
    if(/^(download pdf|download claim form)$/u.test(phrase)&&step?.documentUrl)return $('step-download').click();
    if(/^(upload file|send file|फाइल भेजें)$/u.test(phrase)&&file)return upload();
    if(/^(choose file|take photo|फोटो लें)$/u.test(phrase)&&step?.uploadPurpose)return $(/photo|फोटो/u.test(phrase)?'claim-camera':'claim-file').click();
    if(!step)return status(copy('Choose a language first.'),true);
    const direct=step.choices.find(choice=>choice.title.toLowerCase()===phrase);
    return advance(direct?.id || text,{speak:true,voice});
  }
  function listen(){
    if(busy)return;
    if(recorder){recorder.stop();return;}
    stopAudio();
    const active=new window.BimaVoice.Recognition();recorder=active;active.lang=language;
    const updateMic=recording=>{for(const mic of document.querySelectorAll('[data-claim-mic]')){
      mic.textContent=copy(recording?'Finish speaking':'Speak');mic.setAttribute('aria-pressed',String(recording));
    }};
    updateMic(true);
    status(copy('Listening; press Finish speaking when done.'));
    active.onresult=event=>{
      const text=event.results[0][0].transcript;recorder=null;
      $('step-transcript').textContent=`${copy('You said')}: ${text}`;$('step-transcript').hidden=false;
      command(text,true);
    };
    active.onerror=()=>status(locale().notHeard,true);
    active.onend=()=>{if(recorder===active)recorder=null;updateMic(false);};
    active.start();
  }
  async function upload(){
    if(!file||!step?.uploadPurpose||busy)return;
    if(file.size>25*1024*1024)return status(copy('Choose a JPEG, PNG, WebP or PDF under 25 MB.'),true);
    disable(true);status(copy('Uploading…'));
    try{
      const query=new URLSearchParams({flow:'claim',requestId:fileId,revision:step.revision,purpose:step.uploadPurpose,filename:file.name,origin:fileKind});
      const result=await api(`/api/chat-reports/${caseId}/evidence?${query}`,{body:file,raw:true,headers:{'Content-Type':file.type||'application/octet-stream'}});
      render(result.step,{read:true});status(copy('File received and saved.'));
    }catch(e){status(e.message,true);}
    finally{disable(false);}
  }
  $('claim-language').onclick=()=>{$('claim-language-dialog').showModal();};
  $('step-listen').onclick=readAloud;$('step-stop').onclick=stopAudio;
  for(const mic of document.querySelectorAll('[data-claim-mic]'))mic.onclick=listen;
  $('new-claim').onclick=()=>$('new-claim-dialog').showModal();
  $('start-new-claim').onclick=()=>advance('',{newCase:true,speak:true});
  $('step-form').onsubmit=event=>{event.preventDefault();const text=$('step-answer').value.trim();if(text)command(text);};
  $('claim-file').onchange=event=>showFile(event.target.files[0],'file');
  $('claim-camera').onchange=event=>showFile(event.target.files[0],'camera');
  $('choose-file').onclick=()=>$('claim-file').click();
  $('take-photo').onclick=()=>$('claim-camera').click();
  $('step-upload').onclick=upload;
  $('claim-connect').onclick=async()=>{
    try {
      const result=await api(`/api/chat-reports/${caseId}/connect`);
      if(result.url){const link=$('claim-connect-link');link.href=result.url;link.hidden=false;link.focus();}
    }catch(e){status(e.message,true);}
  };
  document.addEventListener('keydown',event=>{
    if(event.altKey&&event.key.toLowerCase()==='m'&&!document.querySelector('dialog[open]')){event.preventDefault();listen();}
  });
  (async()=>{
    try{
      session=await api('/api/chat/session');
      language=session.language || languages.value;
      prefsReady=Boolean(session.language || languages.hasPreference);
      languages.set(language,{persist:prefsReady});
      await readDictionary(language);
      if(prefsReady){
        if(!session.language)await api('/api/chat/language',{body:{language}});
        await advance('');
      }else welcome();
    }catch(e){await readDictionary(language);welcome();status(e.message,true);}
  })();
})();
