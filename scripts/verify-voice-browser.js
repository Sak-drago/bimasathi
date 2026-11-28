'use strict';
const {chromium}=require('@playwright/test');
const fs=require('node:fs/promises');
const path=require('node:path');
function audio(){const b=Buffer.alloc(3244);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(3200,40);return b;}
async function main(){
    const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']});
    const folder=path.resolve(__dirname,'../.tools/browser-check');await fs.mkdir(folder,{recursive:true});
    try{
        const context=await browser.newContext({viewport:{width:1440,height:1080},permissions:['microphone']});const page=await context.newPage();const errors=[],calls=[];
        await context.addInitScript(()=>(localStorage.setItem('bimasathi-language','en'),sessionStorage.setItem('bimasathi-welcomed','true')));
        page.on('pageerror',error=>errors.push(error.message));
        page.on('console',message=>{if(message.type()==='error'&&/Content Security Policy|Refused to/u.test(message.text()))errors.push(message.text());});
        const claim={id:'CLM-FEED0002',farmer_phone:'919999000098',display_name:'Synthetic voice farmer',status:'Draft',step:'review',version:1,language:'en',updated_at:new Date().toISOString(),preferences:{},fields:{story:'Synthetic wheat story',crop:'Wheat',village:'Synthetic village',lossDate:'2026-11-27',area:{value:1.5,unit:'acres'},policy:null}};
        const bundle={claim,fields:[],evidence:[],tasks:[],events:[],documents:[],consents:[],audit:[],flags:[],auditIntegrity:true,checklist:'Review the original facts.',summary:{nextAction:'Confirm the original details.',stale:true,submitted:false,acknowledged:false}};
        const {LANGUAGES}=require('../server/languages');const capabilities={transcription:true,speechOutput:true,ai:true,languages:LANGUAGES,models:{reasoning:'synthetic-model'}};
        await page.route('**/api/**',async route=>{
            const request=route.request(),url=new URL(request.url());calls.push({path:url.pathname,method:request.method()});
            const answer=value=>route.fulfill({json:value});
            if(url.pathname.endsWith('/capabilities'))return answer(capabilities);
            if(url.pathname.endsWith('/speak'))return route.fulfill({contentType:'audio/wav',body:audio()});
            if(url.pathname.endsWith('/transcribe'))return answer({text:'read page',language:'en'});
            if(url.pathname.endsWith('/localize'))return answer({text:request.postDataJSON().text,language:request.postDataJSON().language});
            if(url.pathname.endsWith('/interpret')){
                const body=request.postDataJSON();if(body.focusedId&&!/^(?:go|open|show) /i.test(body.text))return answer({action:'set',id:body.focusedId,value:body.text});const target=body.controls.find(c=>c.label==='Evidence'||c.label==='सबूत');
                return answer(target?{action:'click',id:target.id,value:''}:{action:'NONE',id:'',value:''});
            }
            if(url.pathname==='/api/portal/session')return answer({ok:true,caseId:claim.id});
            if(url.pathname==='/api/me')return answer({actor:{kind:'farmer',id:claim.farmer_phone},integrations:capabilities});
            if(url.pathname==='/api/cases')return answer({cases:[claim]});
            if(url.pathname===`/api/cases/${claim.id}`)return answer(bundle);
            if(url.pathname===`/api/cases/${claim.id}/assistant`)return answer({id:'11111111-1111-4111-8111-111111111111',caseId:claim.id,reply:'Synthetic answer: compare the original wheat account.',fields:{crop:'Wheat'},quotes:{crop:'wheat'},citations:[],uncertainties:[],requiresConfirmation:true});
            if(url.pathname.endsWith('/preview'))return answer({id:'22222222-2222-4222-8222-222222222222',caseId:claim.id,action:'confirm',summary:'Synthetic review: 1.5 acres, wheat. This is not official submission.'});
            if(url.pathname.endsWith('/confirm')||url.pathname.endsWith('/accept'))return answer({ok:true,caseId:claim.id});
            if(url.pathname==='/api/commands')return answer({type:'navigate',target:'evidence'});
            if(url.pathname==='/api/voice/language')return answer({language:request.postDataJSON().language});
            if(url.pathname.startsWith('/api/capture/'))return answer({caseId:claim.id,expiresAt:new Date(Date.now()+1800000).toISOString()});
            if(url.pathname.startsWith('/api/shared-document/'))return answer({document:{case_id:claim.id,title:'Synthetic draft',revision:1,state:'draft',content:'Synthetic document. This draft is not official submission.'}});
            throw new Error(`Unmocked browser API: ${request.method()} ${url.pathname}`);
        });
        const base=process.argv[2] || 'http://localhost:3100';
        await page.goto(base+'/',{waitUntil:'networkidle'});await page.locator('.voice-dock').waitFor({state:'visible'});
        await page.goto(base+'/farmer.html#'+'a'.repeat(64),{waitUntil:'networkidle'});await page.locator('.case-tabs').waitFor();await page.locator('.voice-dock').waitFor({state:'visible'});
        if(await page.locator('#voice-language option').count()!==11)throw new Error('Offered language set is incomplete.');
        await page.locator('[data-action="tab"][data-id="assistant"]').click();await page.locator('#assistant-text').focus();
        await page.evaluate(()=>window.BimaSathiVoice.execute('My wheat was damaged.'));
        if(await page.locator('#assistant-text').inputValue()!=='My wheat was damaged.')throw new Error('Dictation did not fill the focused field.');
        await page.evaluate(()=>window.BimaSathiVoice.execute('submit form'));await page.getByText('Synthetic answer: compare the original wheat account.',{exact:true}).waitFor();
        if(calls.some(c=>c.path.endsWith('/accept')))throw new Error('AI suggestions were accepted without explicit review.');
        await page.locator('#command').focus();await page.evaluate(()=>window.BimaSathiVoice.execute('go to evidence'));
        await page.locator('[data-action="tab"][data-id="evidence"].active').waitFor();
        await page.locator('[data-action="tab"][data-id="intake"]').click();
        await page.locator('[data-action="confirm-fields"]').click();await page.locator('#review-dialog[open] .voice-dock').waitFor({state:'visible'});
        if(calls.some(c=>c.path.endsWith('/confirm')))throw new Error('Review committed before confirmation.');
        await page.evaluate(()=>window.BimaSathiVoice.execute('confirm action'));await page.locator('#review-dialog').waitFor({state:'hidden'});
        if(!calls.some(c=>c.path.endsWith('/confirm')))throw new Error('Spoken confirmation did not use the review endpoint.');
        await page.locator('#command').focus();await page.locator('#voice-record').click();
        await page.locator('#voice-record').filter({hasText:'Finish speaking'}).waitFor();
        await page.locator('#voice-record').click();await page.getByText('आपने कहा / You said: read page',{exact:true}).waitFor();
        if(!calls.some(c=>c.path.endsWith('/transcribe')))throw new Error('Microphone did not reach the transcription route.');
        await page.setViewportSize({width:390,height:844});
        await page.screenshot({path:path.join(folder,'voice-farmer-mobile.png'),fullPage:true});
        if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2))throw new Error('Mobile voice dock overflows.');
        await page.goto(base+'/capture.html#'+'b'.repeat(64),{waitUntil:'networkidle'});await page.locator('.voice-dock').waitFor({state:'visible'});
        await page.locator('#voice-read').click();
        await page.goto(base+'/document.html#'+'c'.repeat(64),{waitUntil:'networkidle'});await page.locator('.voice-dock').waitFor({state:'visible'});await page.locator('#voice-read').click();
        if(errors.length)throw new Error(errors.join('; '));
        console.log(JSON.stringify({ok:true,checks:['landing voice','11 offered languages','focused-field dictation','spoken form submission','AI suggestions await acceptance','spoken navigation','voice controls inside modal top layer','explicit spoken confirmation','real browser microphone capture to mocked transcription','390px mobile layout','scoped camera voice','scoped document read-aloud'],data:'Browser-only synthetic fixtures; no live case writes, provider calls or WhatsApp messages',screenshots:folder}));
    }finally{await browser.close();}
}
main().catch(error=>{console.error('Voice browser check failed:',error.message);process.exitCode=1;});
