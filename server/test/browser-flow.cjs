'use strict';
// Isolated browser integration checks. No worker, live database, Meta or paid provider calls.
const {chromium}=require('@playwright/test'),express=require('express'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const app=express();app.use(express.json());
 const state={language:null,reports:new Map(),uploads:new Map(),failReports:false,failUpload:0,transcript:'Tamil',voice:false,spoken:[],delayTranslate:false};
 const caseId='CLM-AABBCCDD';const bundle=()=>({claim:{id:caseId,version:1,fields:{},language:state.language || 'en'},evidence:[]});
 app.get('/api/demo-info',(q,r)=>r.json({serverVoice:state.voice}));
 app.get('/voice-fixture.html',(q,r)=>r.type('html').send('<!doctype html><html lang="en"><head><meta charset="utf-8"><script src="/language-state.js" defer></script><script src="/server-voice.js" defer></script><script src="/i18n.js" defer></script><script src="/voice-ui.js" defer></script></head><body data-mode="operator"><nav class="case-tabs"><button id="evidence-tab">Evidence</button></nav><main id="tab-content"><label>Village<input value="Synthetic Village"></label><article><h3>File One</h3><button id="withdraw-one">Withdraw</button></article><article><h3>File Two</h3><button id="withdraw-two">Withdraw</button></article><section data-sensitive="true">PRIVATE-ID-SOURCE-DO-NOT-SEND</section></main></body></html>'));
 app.get('/api/welcome/voice/capabilities',(q,r)=>r.json({transcription:true,speechOutput:true,languages:require('../languages').LANGUAGES}));
 app.post('/api/welcome/voice/interpret',(q,r)=>r.json({action:'click',id:'c0',value:''}));
 app.post('/api/welcome/voice/localize',(q,r)=>{if(state.delayTranslate)setTimeout(()=>r.json({text:q.body.text}),250);else r.json({text:q.body.text});});
 app.post('/api/welcome/voice/speak',(q,r)=>{state.spoken.push(q.body.text);r.type('audio/mpeg').send('synthetic-mp3');});
 app.post('/api/chat/session',(q,r)=>r.json({owner:'web-browser-test',caseId,language:state.language}));
 app.post('/api/chat/language',(q,r)=>{state.language=q.body.language;r.json({language:state.language});});
 app.get('/api/chat-reports/:id',(q,r)=>r.json(bundle()));
 app.get('/api/chat-reports',(q,r)=>r.json({cases:[]}));
 app.post('/api/chat/understand',(q,r)=>r.status(503).json({error:'Model disabled in browser QA'}));
 app.post('/api/chat-reports',(q,r)=>{if(state.failReports)return r.status(503).json({error:'Offline simulation'});state.reports.set(q.body.requestId,q.body);r.status(201).json({caseId,ref:caseId,state:'received'});});
 app.post('/api/chat-reports/:id/evidence',express.raw({type:()=>true,limit:'25mb'}),(q,r)=>{if(state.failUpload-->0)return r.status(503).json({error:'Upload interrupted'});state.uploads.set(q.query.requestId,q.body);r.json({id:q.query.requestId});});
 app.post('/api/farmer-transcribe',express.raw({type:()=>true}),(q,r)=>r.json({text:state.transcript,language:'ta'}));
 app.get('/api/desk/reports',(q,r)=>r.json({reports:[]}));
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
  await page.goto(base+'/chat.html');await page.locator('#start-btn').click();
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
  await page.getByRole('button',{name:'📷 '+await text('photoBtn'),exact:true}).click();state.failUpload=1;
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
  await page.evaluate(()=>window.BimaLanguage.set('en'));state.voice=true;
  await context.addInitScript(()=>{window.Audio=class{play(){queueMicrotask(()=>this.onended?.());return Promise.resolve();}pause(){}};});
  await page.goto(base+'/voice-fixture.html');await page.waitForFunction(()=>document.querySelector('#voice-language')?.options.length===11);
  await page.evaluate(()=>{for(const id of ['evidence-tab','withdraw-one','withdraw-two'])document.getElementById(id).addEventListener('click',()=>document.getElementById(id).dataset.clicked='true');});
  await page.evaluate(()=>window.BimaSathiVoice.execute('open evidence tab'));assert.equal(await page.locator('#evidence-tab').getAttribute('data-clicked'),'true');
  await page.evaluate(()=>window.BimaSathiVoice.execute('Withdraw'));assert.equal(await page.locator('#withdraw-one').getAttribute('data-clicked'),null);
  await page.evaluate(()=>window.BimaSathiVoice.execute('2'));assert.equal(await page.locator('#withdraw-two').getAttribute('data-clicked'),'true');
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
  assert.deepEqual(errors,[]);console.log('PASS browser: private navigation, ambiguous-control choice, sensitive read-aloud filtering and cancellation during translation');
  console.log('PASS browser: folded voice helper, no unprompted pop-up speech, clean opt-in reading, one voice for rapid pop-ups, in-place values, ordered gapless pieces, picked language kept');
  await context.close();
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
