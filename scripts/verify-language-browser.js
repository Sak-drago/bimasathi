'use strict';
const {chromium}=require('@playwright/test'),fs=require('node:fs/promises'),path=require('node:path');
const {LANGUAGES}=require('../server/languages');
async function main(){
 const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']});
 const base=process.argv[2]||'http://localhost:3110',folder=path.resolve(__dirname,'../.tools/browser-check');await fs.mkdir(folder,{recursive:true});
 const context=await browser.newContext({viewport:{width:1440,height:1080}});await context.addInitScript(()=>(localStorage.setItem('bimasathi-language','en'),sessionStorage.setItem('bimasathi-welcomed','true')));
 const page=await context.newPage(),errors=[],calls=[],coverage=[],missing=new Set();let failTranslation=false;page.on('pageerror',e=>errors.push(e.message));
 const claim={id:'CLM-1234ABCD',farmer_phone:'919999000061',display_name:'Synthetic farmer',language:'en',status:'Draft',step:'review',version:1,fields:{story:'ORIGINAL FARMER ACCOUNT',crop:'ORIGINAL CROP',village:'ORIGINAL VILLAGE',lossDate:'2026-11-27',area:{value:1.5,unit:'acres'},policy:null},preferences:{},updated_at:new Date().toISOString()};
 const metadata={purpose:'crop_proof',view:'document',filename:'Synthetic crop record',notes:[],reviewState:'unreviewed'};
 const bundle={claim,fields:[],evidence:[{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',mime_type:'application/pdf',metadata,analysis:{flags:[]},created_at:new Date().toISOString(),sha256:'f'.repeat(64)},{id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',mime_type:'application/octet-stream',restricted:true,metadata:{purpose:'identity'},analysis:{flags:[]},created_at:new Date().toISOString()}],tasks:[],events:[],documents:[],consents:[],audit:[],flags:[],auditIntegrity:true,checklist:'Review crop, loss date, area and policy with the farmer.',summary:{nextAction:'Review details and verify the applicable official reporting route.',stale:true,submitted:false,acknowledged:false}};
 const caps={transcription:true,speechOutput:true,ai:true,languages:LANGUAGES};
 await page.route('**/api/**',async route=>{
  const req=route.request(),url=new URL(req.url()),p=url.pathname;calls.push({path:p,body:req.postData()});const answer=json=>route.fulfill({json});
  if(p.endsWith('/capabilities'))return answer(caps);
  if(p.endsWith('/localize')){if(failTranslation)return route.fulfill({status:502,json:{error:'Synthetic translation outage'}});const {language}=req.postDataJSON();return answer({text:LANGUAGES.find(l=>l.id===language).name+' · 1.5 · 2026-11-27',language});}
  if(p.endsWith('/speak')){const wav=Buffer.alloc(3244);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(3200,40);return route.fulfill({contentType:'audio/wav',body:wav});}
  if(p.endsWith('/language'))return answer({ok:true});
  if(p==='/api/portal/session')return answer({caseId:claim.id});
  if(p==='/api/me')return answer({actor:{kind:'operator',id:'synthetic-operator',name:'Synthetic operator',role:'admin'},integrations:caps});
  if(p==='/api/cases')return answer({cases:[claim]});
  if(p===`/api/cases/${claim.id}`)return answer(bundle);
  if(p.endsWith('/preview'))return answer({id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',caseId:claim.id,summary:'Review 1.5 acres on 2026-11-27.'});
  if(p.endsWith('/confirm'))return answer({ok:true,caseId:claim.id});
  if(p.startsWith('/api/capture/'))return answer({caseId:claim.id,views:['wide','close','boundary']});
  if(p.startsWith('/api/shared-document/'))return answer({document:{case_id:claim.id,title:'Synthetic draft',revision:1,state:'draft',content:'ORIGINAL DOCUMENT CONTENT'}});
  throw Error('Unexpected browser API '+p);
 });
 async function audit(label){
  const result=await page.evaluate(()=>{const i=window.BimaSathiI18n,m=i.manifest,known=[],unknown=[];const walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;while((n=walk.nextNode())){const e=n.parentElement;if(e.closest('script,style,code,pre,textarea,[data-i18n-raw],.document-text,.link-text,#user-name,#case-label,#voice-transcript,[data-localize]')||e.getClientRects().length===0)continue;const s=n.nodeValue.replace(/\s+/g,' ').trim();if(!/^[A-Za-z]/.test(s)||!/\s/.test(s)||/ORIGINAL|Synthetic|CLM-|http|BimaSathi|PDF|JPEG|Ctrl|WhatsApp|OTP|GMT/.test(s))continue;if(i.text(s)!==s)known.push(s);else if(!m.languages.some(l=>l.english===s))unknown.push(s);}return {known:[...new Set(known)],unknown:[...new Set(unknown)]};});
  result.known=result.known.filter(s=>!/[\u0900-\u0dff]/u.test(s));result.unknown=result.unknown.filter(s=>!/[\u0900-\u0dff]/u.test(s));
  if(result.known.length)throw Error(label+' untranslated known labels: '+result.known.slice(0,5).join(' | '));result.unknown.forEach(s=>missing.add(s));
 }
 try{
  await page.goto(base+'/farmer.html#'+'a'.repeat(64),{waitUntil:'networkidle'});await page.locator('.case-tabs').waitFor();await page.evaluate(()=>window.BimaSathiI18n.ready);
  await page.locator('[data-action="tab"][data-id="intake"]').click();await page.locator('#intake-form input[name="crop"]').fill('UNSAVED ORIGINAL CROP');
  for(const lang of LANGUAGES){await page.evaluate(name=>window.BimaSathiVoice.execute(name),lang.name);await page.waitForFunction(id=>document.documentElement.lang===id,lang.id);if(await page.locator('#intake-form input[name="crop"]').inputValue()!=='UNSAVED ORIGINAL CROP')throw Error('Language switch destroyed unsaved form for '+lang.id);if(await page.locator('#site-language').inputValue()!==lang.id)throw Error('Language selector not synchronized');}
  await page.evaluate(()=>window.BimaSathiI18n.setLanguage('en'));await page.locator('[data-action="confirm-fields"]').click();await page.locator('#review-dialog[open]').waitFor();
  const beforeFailure=calls.filter(c=>c.path.endsWith('/confirm')).length;failTranslation=true;await page.evaluate(()=>window.BimaSathiVoice.execute('தமிழ்'));await page.waitForFunction(()=>document.getElementById('toast').textContent==='Synthetic translation outage');
  if(!await page.locator('#review-confirm').isDisabled())throw Error('Confirmation remained enabled after translation failed');if(calls.filter(c=>c.path.endsWith('/confirm')).length!==beforeFailure)throw Error('Failed translation committed an action');
  failTranslation=false;await page.evaluate(()=>window.BimaSathiVoice.execute('English'));await page.waitForFunction(()=>!document.getElementById('review-confirm').disabled);await page.locator('#review-cancel').click();
  for(const lang of LANGUAGES){await page.evaluate(id=>window.BimaSathiI18n.setLanguage(id),lang.id);
   for(const tab of ['overview','assistant','intake','evidence','documents','tasks','timeline','survey','payment','appeals','permissions','audit']){
    await page.locator(`[data-action="tab"][data-id="${tab}"]`).click();await page.evaluate(()=>window.BimaSathiI18n.apply());if(lang.id!=='en')await audit(lang.id+'/'+tab);
    if(tab==='evidence'){if(await page.locator('img[src*="bbbbbbbb"]').count())throw Error('Restricted ID thumbnail leaked');if(await page.locator('select[name="purpose"] option').count()!==7)throw Error('Proof categories incomplete');}
    if(tab==='assistant'){if(await page.locator('#assistant-evidence option[value="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]').count())throw Error('Restricted ID was offered to AI');}
   }
   await page.locator('[data-action="tab"][data-id="permissions"]').click();await page.locator('[data-action="new-consent"]').click();if(await page.locator('input[name="scope_identity"]').isChecked())throw Error('ID consent enabled by default');await page.locator('#form-dialog form[method="dialog"] button').click();
   await page.locator('[data-action="tab"][data-id="intake"]').click();await page.locator('[data-action="confirm-fields"]').click();await page.locator('#review-dialog[open]').waitFor();await page.evaluate(()=>window.BimaSathiVoice.execute(window.BimaSathiI18n.text('Confirm action')));await page.locator('#review-dialog').waitFor({state:'hidden'});
   coverage.push({language:lang.id,tabs:12,voiceLanguageSelection:true,unsavedFormPreserved:true,spokenConfirmation:true});
  }
  for(const pageName of ['index.html','operator.html','capture.html','document.html']){
   await page.goto(base+'/'+pageName+(['capture.html','document.html'].includes(pageName)?'#'+'a'.repeat(64):''),{waitUntil:'networkidle'});await page.evaluate(()=>window.BimaSathiI18n.ready);
   for(const lang of LANGUAGES){await page.evaluate(id=>window.BimaSathiI18n.setLanguage(id),lang.id);await page.evaluate(()=>window.BimaSathiI18n.apply());if(lang.id!=='en')await audit(lang.id+'/'+pageName);}
   await page.setViewportSize({width:390,height:844});if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+3))throw Error(pageName+' overflows on mobile');await page.screenshot({path:path.join(folder,'language-'+pageName+'.png'),fullPage:true});await page.setViewportSize({width:1440,height:1080});
  }
  if(errors.length)throw Error(errors.join('; '));await fs.writeFile(path.join(folder,'untranslated-labels.json'),JSON.stringify([...missing].sort(),null,2));await fs.writeFile(path.join(folder,'language-browser-results.json'),JSON.stringify({ok:true,coverage,otherPages:4,unknownEnglishLabels:[...missing],scope:'Real Chrome with synthetic browser API fixtures; no live farmer case writes or provider calls.'},null,2));console.log(JSON.stringify({ok:true,languages:coverage.length,tabLanguageCombinations:132,otherPageLanguageCombinations:44,unknownEnglishLabels:missing.size,errors:errors.length}));
 }finally{await browser.close();}
}
main().catch(e=>{console.error('Language browser QA failed:',e.message);process.exitCode=1;});
