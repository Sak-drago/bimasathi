'use strict';
const {chromium}=require('@playwright/test');
const fs=require('node:fs/promises');
const path=require('node:path');
const {configuration}=require('../server/config');
async function main(){
    const config=configuration();
    const folder=path.resolve(__dirname,'../.tools/browser-check');await fs.mkdir(folder,{recursive:true});
    const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
    try{
        const context=await browser.newContext({viewport:{width:1440,height:1080}});const page=await context.newPage();const errors=[];
        // UI fixtures stay inside this isolated browser. No synthetic case or
        // consent is inserted into the live database to obtain a screenshot.
        const claim={id:'CLM-FEED0001',display_name:'Demonstration farmer',farmer_phone:'919999000099',status:'Draft',step:'review',version:1,language:'hi',updated_at:new Date().toISOString(),preferences:{reminders:false,quietStart:20,quietEnd:8},fields:{crop:'Wheat',village:'Demonstration village',story:'Synthetic browser preview: rainfall affected the field. Facts await farmer confirmation.',lossDate:'2026-11-26',area:{value:1.5,unit:'acres'},policy:null}};
        const fixture={claim,fields:[],evidence:[],tasks:[],events:[],documents:[],consents:[],audit:[],flags:[],auditIntegrity:true,checklist:'Review crop, loss date, area and policy with the farmer.',summary:{nextAction:'Confirm material facts and check the official reporting route.',lastSource:null,lastOfficialUpdate:null,stale:true,submitted:false,acknowledged:false}};
        await page.route('**/api/cases**',async route=>{const url=new URL(route.request().url());if(route.request().method()==='GET'&&url.pathname==='/api/cases')return route.fulfill({json:{cases:[claim]}});if(route.request().method()==='GET'&&url.pathname===`/api/cases/${claim.id}`)return route.fulfill({json:fixture});return route.continue();});
        page.on('pageerror',error=>errors.push(error.message));
        page.on('console',message=>{if(message.type()==='error'&&/Content Security Policy|Refused to/u.test(message.text()))errors.push(message.text());});
        await page.goto('http://localhost:3100/',{waitUntil:'networkidle'});
        await page.screenshot({path:path.join(folder,'landing-desktop.png'),fullPage:true});
        await page.goto('http://localhost:3100/operator.html',{waitUntil:'networkidle'});
        await page.locator('#login-form input[name="password"]').fill(config.operatorPassword);
        await page.locator('#login-form button[type="submit"]').click();await page.locator('#app').waitFor({state:'visible'});
        await page.locator('.case-card').first().waitFor({state:'visible'});
        await page.locator('.case-tabs').waitFor({state:'visible'});
        for(const tab of ['intake','evidence','documents','tasks','timeline','survey','payment','appeals','permissions','audit','overview']){
            await page.locator(`[data-action="tab"][data-id="${tab}"]`).click();await page.locator('#tab-content').waitFor({state:'visible'});
        }
        await page.screenshot({path:path.join(folder,'operator-desktop.png'),fullPage:true});
        for(const view of ['analytics','incidents','rules','operators','settings','cases']){await page.locator(`[data-view="${view}"]`).click();await page.waitForLoadState('networkidle');}
        await page.keyboard.press('Control+k');if(!(await page.locator('#command').evaluate(el=>el===document.activeElement)))throw new Error('Command shortcut did not focus the command bar');
        await page.locator('#command').fill('go to evidence');await page.locator('#command-form button[type="submit"]').click();await page.locator('[data-action="tab"][data-id="evidence"].active').waitFor();
        await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(folder,'operator-mobile.png'),fullPage:true});
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+2);if(overflow)throw new Error('Mobile workspace overflows the viewport');
        await page.goto('http://localhost:3100/',{waitUntil:'networkidle'});await page.screenshot({path:path.join(folder,'landing-mobile.png'),fullPage:true});
        // Farmer and camera flows are checked with private-link responses scoped
        // to this browser fixture, without minting live farmer credentials.
        const privateToken='a'.repeat(64);
        await page.route('**/api/portal/session',route=>route.fulfill({json:{ok:true,caseId:claim.id}}));
        await page.route('**/api/me',route=>route.fulfill({json:{actor:{kind:'farmer',id:claim.farmer_phone},integrations:{wispr:false,ai:false}}}));
        await page.goto(`http://localhost:3100/farmer.html#${privateToken}`,{waitUntil:'networkidle'});await page.locator('#app').waitFor({state:'visible'});
        for(const tab of ['intake','documents','permissions','overview'])await page.locator(`[data-action="tab"][data-id="${tab}"]`).click();
        await page.screenshot({path:path.join(folder,'farmer-mobile.png'),fullPage:true});
        await page.route('**/api/capture/**',async route=>{if(route.request().method()!=='GET')throw new Error('Browser QA must not upload to a live case');return route.fulfill({json:{caseId:claim.id,expiresAt:new Date(Date.now()+1800000).toISOString(),views:['wide','close','boundary']}});});
        await page.goto(`http://localhost:3100/capture.html#${privateToken}`,{waitUntil:'networkidle'});await page.locator('#capture-workspace').waitFor({state:'visible'});
        const image=await require('sharp')({create:{width:600,height:600,channels:3,background:'#6b914d'}}).png().toBuffer();
        await page.locator('#photo-file').setInputFiles({name:'Synthetic field.png',mimeType:'image/png',buffer:image});await page.locator('#upload').waitFor({state:'visible'});
        await page.locator('#keep-offline').check();await page.locator('#save-offline').click();await page.getByText('wide · saved locally, NOT RECEIVED',{exact:true}).waitFor();
        await page.screenshot({path:path.join(folder,'capture-mobile.png'),fullPage:true});
        await page.getByRole('button',{name:'डिवाइस से हटाएँ / Remove local copy'}).click();
        if(errors.length)throw new Error(`Browser reported ${errors.length} runtime/CSP error(s): ${errors[0]}`);
        console.log(JSON.stringify({ok:true,caseData:'Browser-only synthetic fixture; real authorization is tested in the isolated PostgreSQL suite',checks:['desktop landing','operator login','11 case sections','6 navigation views','command navigation','keyboard shortcut','390px mobile layout','farmer private portal','camera file preview','opt-in local unsent queue and deletion'],screenshots:folder}));
    }finally{await browser.close();}
}
main().catch(error=>{console.error('Browser verification failed:',error.message);process.exitCode=1;});
