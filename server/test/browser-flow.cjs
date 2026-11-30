'use strict';
// Isolated browser integration checks. No worker, live database, Meta or paid provider calls.
const {chromium}=require('@playwright/test'),express=require('express'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const app=express();app.use(express.json());
 const state={language:null,reports:new Map(),uploads:new Map(),failReports:false,failUpload:0,transcript:'Tamil',voice:false,spoken:[],delayTranslate:false};
 const caseId='CLM-AABBCCDD';const bundle=()=>({claim:{id:caseId,version:1,fields:{},language:state.language || 'en'},evidence:[]});
 app.get('/api/demo-info',(q,r)=>r.json({serverVoice:state.voice}));
 app.get('/voice-fixture.html',(q,r)=>r.type('html').send('<!doctype html><html lang="en"><head><meta charset="utf-8"><script src="/language-state.js" defer></script><script src="/server-voice.js" defer></script><script src="/i18n.js" defer></script><script src="/voice-ui.js" defer></script></head><body data-mode="operator"><nav class="case-tabs"><button id="evidence-tab" data-action="tab" data-id="evidence">Evidence</button></nav><main id="tab-content"><label>Village<input value="Synthetic Village"></label><article><h3>File One</h3><button id="withdraw-one">Withdraw</button></article><article><h3>File Two</h3><button id="withdraw-two">Withdraw</button></article><section data-sensitive="true">PRIVATE-ID-SOURCE-DO-NOT-SEND</section></main></body></html>'));
 app.get('/login-fixture.html',(q,r)=>r.type('html').send('<!doctype html><html lang="en"><head><meta charset="utf-8"><script src="/language-state.js" defer></script><script src="/server-voice.js" defer></script><script src="/voice-ui.js" defer></script></head><body data-mode="operator"><section id="auth"><form><label>Email<input type="email" name="email"></label><label>Password<input type="password"></label></form></section><main hidden><button>Hidden control</button></main></body></html>'));
 app.get('/api/welcome/voice/capabilities',(q,r)=>r.json({transcription:true,speechOutput:true,languages:require('../languages').LANGUAGES}));
 app.post('/api/welcome/voice/interpret',(q,r)=>r.json({action:'click',id:'c0',value:''}));
 app.post('/api/welcome/voice/localize',(q,r)=>{if(state.delayTranslate)setTimeout(()=>r.json({text:q.body.text}),250);else r.json({text:q.body.text});});
 app.post('/api/welcome/voice/speak',(q,r)=>{state.spoken.push(q.body.text);r.type('audio/mpeg').send('synthetic-mp3');});
 app.post('/api/chat/session',(q,r)=>r.json({owner:'web-browser-test',caseId,language:state.language}));
 app.post('/api/chat/language',(q,r)=>{state.language=q.body.language;r.json({language:state.language});});
 app.post('/api/voice/speak',(q,r)=>{state.spoken.push(q.body.text);r.type('audio/mpeg').send('synthetic-mp3');});
 app.post('/api/chat/claim-form',(q,r)=>{
  const input=q.body.text;
  if(input==='CLAIM TEMPLATE sbi')state.formStage='profile';
  if(input==='My name is Sample Farmer')state.formStage='details';
  if(input==='27 November 2025')state.formStage='proofs';
  if(input==='CLAIM PROOF crop_photo')state.formStage='upload';
  if(input==='CLAIM REVIEW')state.formStage='review';
  if(input==='CLAIM CONFIRM approved')state.formStage='download';
  const current=state.formStage || 'insurer';
  const fixtures={
   insurer:{body:'Choose your insurer.',choices:[{id:'CLAIM TEMPLATE sbi',title:'SBI General'}]},
   profile:{body:'Farmer name',answer:{key:'farmer_name',label:'Farmer name',kind:'text'}},
   details:{body:'Date of loss',answer:{key:'loss_date',label:'Date of loss',kind:'date'}},
   proofs:{body:'Choose a supporting file.',choices:[{id:'CLAIM PROOF crop_photo',title:'Crop photos'}]},
   upload:{body:'Send the selected crop photo.',uploadPurpose:'crop_photo'},
   review:{body:'Review Sample Farmer, loss date 27 November 2025.',choices:[{id:'CLAIM CONFIRM approved',title:'Confirm claim form'}]},
   download:{body:'Your draft is ready.',documentUrl:'/api/documents/sample/pdf?actor=farmer'},
  };
  r.json({caseId,revision:'fixture-'+current,choices:[],stage:current==='upload'?'proofs':current,template:current==='insurer'?null:'sbi',...fixtures[current]});
 });
 app.post('/api/chat/claim-localize',(q,r)=>r.json({text:q.body.text}));
 app.get('/api/chat-reports/:id',(q,r)=>r.json(bundle()));
 app.get('/api/chat-reports',(q,r)=>r.json({cases:[]}));
 app.post('/api/chat/understand',(q,r)=>r.status(503).json({error:'Model disabled in browser QA'}));
 app.post('/api/chat-reports',(q,r)=>{if(state.failReports)return r.status(503).json({error:'Offline simulation'});state.reports.set(q.body.requestId,q.body);r.status(201).json({caseId,ref:caseId,state:'received'});});
 app.post('/api/chat-reports/:id/evidence',express.raw({type:()=>true,limit:'25mb'}),(q,r)=>{if(state.failUpload-->0)return r.status(503).json({error:'Upload interrupted'});state.uploads.set(q.query.requestId,q.body);
   if(q.query.flow==='claim')return r.json({id:q.query.requestId,step:{caseId,revision:'fixture-saved',stage:'proofs',template:'sbi',body:'Crop photo saved.',choices:[{id:'CLAIM REVIEW',title:'Review form'}]}});
   r.json({id:q.query.requestId});});
 app.post('/api/farmer-transcribe',express.raw({type:()=>true}),(q,r)=>r.json({text:state.transcript,language:'ta'}));
 app.get('/api/desk/reports',(q,r)=>r.json({reports:[]}));
 const operator={kind:'operator',id:'qa',name:'QA operator',role:'operator'};
 const claim={id:caseId,fields:{farmerName:'Sample Farmer'},status:'Draft',updated_at:new Date().toISOString()};
 const cameraUploads=[];
 let failCloseUpload=true;
 app.get('/api/me',(q,r)=>r.json({actor:operator}));
 app.get('/api/cases',(q,r)=>r.json({cases:[claim]}));
 app.get('/api/cases/'+caseId,(q,r)=>r.json({claim,evidence:[],events:[],tasks:[],flags:[],summary:{},consents:[
  {kind:'operator',state:'approved',expires_at:new Date(Date.now()+60000).toISOString(),scopes:['read','evidence']},
 ]}));
 app.get('/api/voice/capabilities',(q,r)=>r.json({transcription:true,speechOutput:true,languages:require('../languages').LANGUAGES}));
 app.post('/api/voice/localize',(q,r)=>r.json({text:q.body.text}));
 app.post('/api/cases/'+caseId+'/evidence',express.raw({type:()=>true}),(q,r)=>{
  cameraUploads.push({query:q.query,body:q.body});
  if(q.query.view==='close'&&failCloseUpload){failCloseUpload=false;return r.status(503).json({error:'Synthetic interruption'});}
  r.status(201).json({id:q.query.requestId});
 });
 // Retired pages stay available here to exercise legacy draft and upload recovery.
 app.use(express.static(path.join(__dirname,'fixtures/legacy-browser')));
 app.use(express.static(path.join(__dirname,'../public')));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_PATH}:{})});
 const errors=[];
 try{
  const context=await browser.newContext();await context.addInitScript(()=>{localStorage.setItem('bimasathi-handsfree','false');});
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));const base='http://127.0.0.1:'+server.address().port;
  const text=key=>page.evaluate(key=>window.BIMA_LANG.text[document.documentElement.lang][key],key);
  const clickKey=async key=>page.getByRole('button',{name:await text(key),exact:true}).click();
  const say=async message=>{await page.locator('#text').fill(message);await page.locator('#composer').evaluate(f=>f.requestSubmit());await page.waitForTimeout(70);};
  await page.goto(base+'/chat.html?quick=1');await page.locator('#start-btn').click();
  await page.getByRole('button',{name:'English',exact:true}).click();
  await clickKey('menuReport');
  for(const message of ['wheat','hail','2026-11-27','1.5 acres','50%','Synthetic Village'])await say(message);
  await clickKey('photoSkip');
  await say('yes 3 acres');assert.equal(state.reports.size,0,'A correction cannot submit the previous facts.');
  assert.match(await page.locator('#log').innerText(),/3 acres/);
  await say('yes');await page.waitForFunction(()=>document.querySelector('#log').innerText.includes('CLM-AABBCCDD'));
  assert.equal(state.reports.size,1);assert.equal([...state.reports.values()][0].areaAcres,3);
  assert.match(await page.locator('#log').innerText(),/not an official submission/);
  console.log('PASS browser: introduction, language choice, full form, decimal correction and truthful receipt');
  await clickKey('menuReport');
  for(const message of ['wheat','rain','2026-11-27','1.5 acre','50%','Synthetic Village'])await say(message);
  // Exercise the actual IndexedDB Blob persistence and upload adapter, with camera hardware mocked.
  await page.evaluate(()=>{window.SmartCamera.capture=async()=>[{kind:'wide',origin:'camera',at:Date.now(),blob:new Blob(['synthetic-photo'],{type:'image/png'}),url:'blob:synthetic'}];});
  await clickKey('photoBtn');state.failUpload=1;
  await say('yes');await page.waitForFunction(()=>document.querySelector('#log').innerText.includes('Attachments are waiting'));
  assert.equal(state.uploads.size,0);assert.equal(state.reports.size,2);
  await page.reload();await page.locator('#start-btn').click();await say('retry');
  await page.waitForFunction(()=>document.querySelector('#log').innerText.includes('not an official submission'));
  assert.equal(state.uploads.size,1);assert.equal(state.reports.size,2);
  console.log('PASS browser: interrupted upload, persisted original Blob, reload and duplicate-safe retry');
  await clickKey('menuReport');for(const message of ['wheat','rain','2026-11-27','2 acres','50%','Synthetic Village'])await say(message);
  await clickKey('photoSkip');state.failReports=true;await say('yes');await page.waitForFunction(()=>document.querySelector('#log').innerText.includes('Waiting to send.'));
  const size=state.reports.size;state.failReports=false;await say('retry');await page.waitForTimeout(100);assert.equal(state.reports.size,size+1);
  console.log('PASS browser: failed report stays queued and retries without a false success');
  // Regression (/qa 2026-11-29): tapping Report then saying everything at once must fill all fields,
  // not keep only the field that was named ("village") and ask for the crop again.
  const receipts=()=>page.locator('#log .msg',{hasText:'not an official submission'}).count();const receiptsBefore=await receipts();
  await clickKey('menuReport');await say('yesterday hail destroyed my wheat, 2 acres, about half gone, village Synthetic');
  await page.waitForFunction(()=>document.querySelector('#chips').innerText.includes('Skip'));
  assert.doesNotMatch(await page.locator('#log .msg').last().innerText(),/Which crop/);
  await clickKey('photoSkip');await say('yes');await page.waitForFunction(n=>document.querySelector('#log').innerText.split('not an official submission').length-1>n,receiptsBefore);
  await page.waitForTimeout(300);assert.equal(await receipts(),receiptsBefore+1,'Each receipt is announced once.');
  console.log('PASS browser: one-sentence report after tapping Report, single receipt');
  await clickKey('menuReport');await say('wheat');await say('hail');
  await page.evaluate(()=>navigator.serviceWorker.ready);await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);await page.reload();await page.locator('#start-btn').click();
  for(const message of ['2026-11-27','1.5 acres','50%','Synthetic Village'])await say(message);
  await clickKey('photoSkip');await say('yes');await page.waitForFunction(()=>document.querySelector('#log').innerText.includes('Waiting to send.'));
  const beforeReconnect=state.reports.size;await context.setOffline(false);await page.waitForFunction(()=>document.querySelector('#log').innerText.includes('not an official submission'));
  assert.equal(state.reports.size,beforeReconnect+1);
  console.log('PASS browser: offline reload, resumed draft, queued save and online synchronization');
  // Real recorder controller with synthetic microphone hardware; no browser ASR service.
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>({getTracks:()=>[{stop(){}}]})},configurable:true});
    window.AudioContext=class{constructor(){throw new Error('Use manual finish in QA');}};
    window.MediaRecorder=class{static isTypeSupported(){return true;}constructor(){this.mimeType='audio/webm';this.state='inactive';}start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['audio'],{type:this.mimeType})});this.onstop?.();}};
  });
  await page.locator('#mic').click();await page.waitForTimeout(50);await page.locator('#mic').click();await page.waitForFunction(()=>document.documentElement.lang==='ta');
  assert.equal(state.language,'ta');await page.reload();await page.locator('#start-btn').click();assert.equal(await page.locator('html').getAttribute('lang'),'ta');
  console.log('PASS browser: Sarvam microphone route, spoken language switch and remembered preference');
  await page.goto(base+'/desk.html');assert.equal(await page.locator('[data-lang]').count(),11);
  for(const id of ['hi','en','bn','gu','kn','mr','pa','ta','te','ml','od']){await page.locator(`[data-lang="${id}"]`).click();assert.equal(await page.locator('html').getAttribute('lang'),id);if(id!=='en')assert.notEqual(await page.locator('[data-t="desk_fCrop"]').innerText(),'Crop');}
  console.log('PASS browser: all 11 desk language controls and translated crop labels');
  await page.locator('[data-lang="en"]').click();
  await page.locator('[name="farmerName"]').fill('Sample Farmer');
  await page.locator('[name="phone"]').fill('9999000066');
  await page.locator('[name="village"]').fill('Rampur');
  await page.locator('#clear').click();
  assert.equal(await page.locator('[name="village"]').inputValue(),'');
  assert.equal(await page.locator('[name="farmerName"]').inputValue(),'Sample Farmer');
  assert.equal(await page.locator('[name="phone"]').inputValue(),'9999000066');
  console.log('PASS browser: Clear field preserves all other desk entries');
  await page.evaluate(()=>window.BimaLanguage.set('en'));state.voice=true;
  await context.addInitScript(()=>{window.Audio=class{play(){queueMicrotask(()=>this.onended?.());return Promise.resolve();}pause(){}};});
  await page.goto(base+'/voice-fixture.html');await page.waitForFunction(()=>document.querySelector('#voice-language')?.options.length===11);
  await page.evaluate(()=>{for(const id of ['evidence-tab','withdraw-one','withdraw-two'])document.getElementById(id).addEventListener('click',()=>document.getElementById(id).dataset.clicked=String(Number(document.getElementById(id).dataset.clicked||0)+1));});
  await page.evaluate(()=>window.BimaSathiVoice.execute('Evidence'));assert.equal(await page.locator('#evidence-tab').getAttribute('data-clicked'),'1');
  await page.evaluate(()=>window.BimaSathiVoice.execute('open evidence tab'));assert.equal(await page.locator('#evidence-tab').getAttribute('data-clicked'),'2');
  await page.evaluate(()=>window.BimaSathiVoice.execute('show proofs'));assert.equal(await page.locator('#evidence-tab').getAttribute('data-clicked'),'3');
  await page.evaluate(()=>window.BimaSathiVoice.execute('Withdraw'));assert.equal(await page.locator('#withdraw-one').getAttribute('data-clicked'),null);
  await page.evaluate(()=>window.BimaSathiVoice.execute('2'));assert.equal(await page.locator('#withdraw-two').getAttribute('data-clicked'),'1');
  await page.evaluate(()=>window.BimaSathiVoice.speak());assert.ok(state.spoken.length);assert.ok(state.spoken.every(text=>!text.includes('PRIVATE-ID-SOURCE')));
  await page.evaluate(()=>window.BimaSathiI18n.setLanguage('ta'));state.delayTranslate=true;const speechCount=state.spoken.length;
  const request=page.waitForRequest(r=>r.url().endsWith('/localize'));await page.evaluate(()=>{window.pendingSpeech=window.BimaSathiVoice.speak('A cancellation example that needs translation.');});await request;
  // The helper starts folded; while audio plays a Stop button stays reachable in the corner.
  assert.equal(await page.locator('#voice-panel').isHidden(),true,'Voice helper starts folded.');
  await page.locator('#voice-quick-stop').click();await page.evaluate(()=>window.pendingSpeech);await page.waitForTimeout(300);assert.equal(state.spoken.length,speechCount);
  state.delayTranslate=false;await page.evaluate(()=>window.BimaSathiI18n.setLanguage('en'));
  // Opening a pop-up never starts speech by itself unless the person opted in.
  let before=state.spoken.length;await page.evaluate(()=>{const d=document.createElement('dialog');d.id='qa-dialog';d.innerHTML='<button aria-label="Close">×</button><label>Farmer name<input name="name"></label><label><input type="checkbox" name="newCase">Separate case</label>';document.body.append(d);d.showModal();});
  await page.waitForTimeout(300);assert.equal(state.spoken.length,before,'A pop-up must not be read aloud unasked.');
  await page.evaluate(()=>document.getElementById('qa-dialog').close());
  await page.locator('#voice-toggle').click();await page.locator('#voice-autoread').check();await page.locator('#voice-toggle').click();
  await page.evaluate(()=>document.getElementById('qa-dialog').showModal());await page.waitForTimeout(700);
  assert.equal(state.spoken.length,before+1);const read=state.spoken.at(-1);
  assert.ok(!read.includes('×')&&!read.includes('newCase')&&/Farmer name\.\s*Separate case/.test(read),'Opted-in read is clean: '+read);
  await page.evaluate(()=>document.getElementById('qa-dialog').close());
  // Smooth: pop-ups opened in quick succession give one voice, for the newest pop-up only. Nothing queues.
  before=state.spoken.length;await page.evaluate(()=>{const b=document.createElement('dialog');b.id='qa-second';b.innerHTML='<h2>Second pop-up</h2>';document.body.append(b);
    const a=document.getElementById('qa-dialog');a.showModal();setTimeout(()=>{a.close();b.showModal();},80);});
  await page.waitForTimeout(900);assert.deepEqual(state.spoken.slice(before),['Second pop-up'],'Only the newest pop-up is read, once.');
  await page.evaluate(()=>document.getElementById('qa-second').close());
  // A typed value is read in place, once ("Farmer name: Ramesh"), not again in a list at the end.
  before=state.spoken.length;await page.evaluate(()=>{const d=document.getElementById('qa-dialog');d.querySelector('[name=name]').value='Ramesh';d.showModal();});
  await page.waitForTimeout(700);const withValue=state.spoken.slice(before).join(' ');
  assert.match(withValue,/Farmer name: Ramesh/);assert.equal(withValue.split('Farmer name').length-1,1,'Label read once: '+withValue);
  await page.evaluate(()=>document.getElementById('qa-dialog').close());
  await page.locator('#voice-toggle').click();await page.locator('#voice-autoread').uncheck();await page.locator('#voice-toggle').click();
  // Long text plays in order while the next piece downloads ahead.
  before=state.spoken.length;const long=Array.from({length:4},(_,i)=>`Sentence ${i+1} `+'word '.repeat(70).trim()+'.').join(' ');
  await page.evaluate(text=>window.BimaSathiVoice.speak(text),long);
  assert.ok(state.spoken.length-before>=2,'Long text is split into pieces.');assert.equal(state.spoken.slice(before).join(' '),long);
  // A language the person picked survives the sign-in signal that carries the server's language.
  await page.evaluate(()=>window.BimaSathiI18n.setLanguage('ta'));await page.evaluate(()=>window.dispatchEvent(new CustomEvent('bimasathi:ready',{detail:{language:'hi'}})));
  await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>localStorage.getItem('bimasathi-language')),'ta');assert.equal(await page.locator('html').getAttribute('lang'),'ta');
  await page.goto(base+'/login-fixture.html');
  await page.waitForFunction(()=>document.querySelector('#voice-language')?.options.length===11);
  await page.evaluate(()=>window.BimaSathiVoice.execute('Email'));
  await page.evaluate(()=>window.BimaSathiVoice.execute('farmer dot demo at example dot com'));
  assert.equal(await page.locator('input[type=email]').inputValue(),'farmer.demo@example.com');
  await assert.rejects(page.evaluate(()=>window.BimaSathiVoice.execute('farmer at example dot')),/complete email/);
  assert.equal(await page.locator('input[type=email]').inputValue(),'farmer.demo@example.com');
  console.log('PASS browser: signed-out spoken email is normalized and incomplete replacements preserve the valid email');

  state.language='en';
  await page.setViewportSize({width:1440,height:900});
  await page.goto(base+'/');
  assert.equal(await page.locator('#talk').getAttribute('href'),'/claim.html');
  await page.waitForFunction(()=>document.documentElement.lang==='ta');
  const preview=page.locator('.phone-log');
  assert.ok(await preview.evaluate(el=>el.scrollHeight>el.clientHeight),'Example messages overflow inside the phone');
  await preview.focus();
  await page.keyboard.press('End');
  await page.waitForFunction(()=>document.querySelector('.phone-log').scrollTop>0);
  await preview.evaluate(el=>{el.scrollTop=0;});
  console.log('PASS browser: landing phone preview scrolls by keyboard');
  assert.ok(await page.locator('.hero-summary h1').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Tamil headline fits its desktop column');
  await page.setViewportSize({width:360,height:800});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Localized home fits a narrow screen');
  await page.setViewportSize({width:1440,height:900});
  if(process.env.CLAIM_QA_SCREENSHOTS)await page.screenshot({path:path.join(process.env.CLAIM_QA_SCREENSHOTS,'home-desktop.png'),fullPage:true});
  await page.locator('#talk').click();
  await page.getByRole('button',{name:'SBI General',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#step-text').textContent==='Farmer name');
  if(process.env.CLAIM_QA_SCREENSHOTS)await page.screenshot({path:path.join(process.env.CLAIM_QA_SCREENSHOTS,'claim-desktop.png'),fullPage:true});
  const answer=async text=>{await page.locator('#step-answer').fill(text);await page.locator('#step-submit').click();};
  await answer('My name is Sample Farmer');await page.waitForFunction(()=>document.querySelector('#step-text').textContent==='Date of loss');
  await answer('27 November 2025');await page.getByRole('button',{name:'Crop photos',exact:true}).click();
  await page.locator('#step-file').waitFor({state:'visible'});
  await page.locator('#claim-file').setInputFiles({name:'crop.png',mimeType:'image/png',buffer:Buffer.from('synthetic image file')});
  await page.locator('#step-upload').click();
  await page.getByRole('button',{name:'Review form',exact:true}).click();
  assert.equal(await page.locator('#step-download').isHidden(),true);
  await page.getByRole('button',{name:'Confirm claim form',exact:true}).click();
  await page.locator('#step-download').waitFor({state:'visible'});
  assert.match(await page.locator('#step-download').getAttribute('href'),/\/pdf\?actor=farmer$/);
  await page.setViewportSize({width:360,height:800});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Claim workspace fits a narrow screen');
  if(process.env.CLAIM_QA_SCREENSHOTS)await page.screenshot({path:path.join(process.env.CLAIM_QA_SCREENSHOTS,'claim-mobile.png'),fullPage:true});
  console.log('PASS browser: home opens insurer flow, supporting files unlock review, and confirmation reveals the PDF on mobile');
  await page.evaluate(()=>{localStorage.setItem('bimasathi-language','en');sessionStorage.setItem('bimasathi-welcomed','true');});
  await page.goto(base+'/operator.html');
  await page.locator('[data-action=tab][data-id=evidence]').waitFor({state:'visible'});
  await page.evaluate(()=>window.BimaSathiVoice.execute('open evidence tab'));
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;
      const ctx=canvas.getContext('2d');
      for(let y=0;y<480;y+=16)for(let x=0;x<640;x+=16){
        ctx.fillStyle=((x+y)/16)%2?'#888':'#ccc';ctx.fillRect(x,y,16,16);
      }
      const stream=canvas.captureStream(10);
      window.qaCameraTrack=stream.getVideoTracks()[0];
      window.qaCameraTimer=setInterval(()=>window.qaCameraTrack.requestFrame(),100);
      return stream;
    }}});
  });
  await page.evaluate(()=>window.BimaSathiVoice.execute('Open guided camera'));
  const camera=page.locator('dialog.sc-review');
  await camera.locator('.sc-accept').waitFor({state:'visible'});
  assert.match(await camera.locator('.sc-head strong').innerText(),/Whole field/);
  await page.evaluate(()=>window.BimaSathiVoice.execute('Keep photo'));
  await camera.locator('.sc-accept').waitFor({state:'visible'});
  await camera.locator('.sc-accept').click();
  await camera.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>{clearInterval(window.qaCameraTimer);return window.qaCameraTrack.readyState;}),'ended');
  assert.equal(await page.locator('.guided-previews img').count(),2);
  assert.equal(cameraUploads.length,0,'Reviewed photos still require an explicit upload');
  await page.locator('#camera-upload').click();
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Remaining photos'));
  assert.equal(await page.locator('.guided-previews img').count(),1);
  await page.locator('#camera-upload').click();
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Photos saved'));
  assert.deepEqual(cameraUploads.map(u=>u.query.view),['wide','close','close']);
  assert.equal(cameraUploads[1].query.requestId,cameraUploads[2].query.requestId);
  assert.ok(cameraUploads.every(u=>u.query.camera==='true'&&u.query.capturedAt&&u.body.length));
  assert.ok(await page.evaluate(()=>document.querySelector('.voice-dock').parentElement===document.body));
  await page.evaluate(()=>Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{throw new Error('Permission denied');}}}));
  await page.locator('#camera-views').selectOption('boundary');
  await page.locator('[data-action=camera-start]').click();
  await camera.locator('.sc-err').waitFor({state:'visible'});
  const image=await require('sharp')({create:{width:640,height:480,channels:3,background:'#777'}}).png().toBuffer();
  await camera.locator('input[type=file]').setInputFiles({name:'field.png',mimeType:'image/png',buffer:image});
  await camera.locator('.sc-accept').click();
  await Promise.all([page.waitForResponse(r=>r.url().includes('/evidence?')&&r.status()===201),page.locator('#camera-upload').click()]);
  assert.equal(cameraUploads.at(-1).query.view,'boundary');
  assert.equal(cameraUploads.at(-1).query.capturedAt,undefined);
  assert.equal(cameraUploads.at(-1).query.camera,undefined);
  assert.deepEqual(cameraUploads.at(-1).body,image);
  console.log('PASS browser: guided camera auto-capture, spoken review, retry, denied-camera fallback and original gallery bytes');
  assert.deepEqual(errors,[]);console.log('PASS browser: private navigation, ambiguous-control choice, sensitive read-aloud filtering and cancellation during translation');
  console.log('PASS browser: folded voice helper, no unprompted pop-up speech, clean opt-in reading, one voice for rapid pop-ups, in-place values, ordered gapless pieces, picked language kept');
  await context.close();
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
