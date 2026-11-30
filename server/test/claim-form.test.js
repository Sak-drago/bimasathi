'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const { randomUUID }=require('node:crypto');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const { fields,parseField,parseDate }=require('../forms/fields');
const { renderClaimForm }=require('../forms/render');
const { PDFDocument }=require('../forms/pdf-lib');
const { parseQuiet }=require('../chat-preferences');

test('quiet hours parse a full spoken range and reject ambiguous or partial answers',()=>{
    for(const phrase of ['8 PM to 8 AM','eight PM until eight AM','QUIET 20 8','20:00 to 08:00','रात ८ से सुबह ८ तक']){
        assert.deepEqual(parseQuiet(phrase),{quietStart:20,quietEnd:8},phrase);
    }
    for(const phrase of ['8','8 to 8','24 to 8','8 pm tomorrow','8:30 to 8 am'])assert.equal(parseQuiet(phrase),undefined,phrase);
});

test('insurer field rules preserve spoken dates, decimal areas and conditional questions',()=>{
    const date=new Date('2026-11-29T12:00:00+05:30');
    assert.equal(parseDate('27th November 2026','loss_date',date),'2026-11-27');
    assert.equal(parseDate('27th November2026','loss_date',date),'2026-11-27');
    assert.equal(parseDate('twenty seventh November twenty twenty five','loss_date',date),'2025-11-27');
    assert.equal(parseDate('November the twenty seventh two thousand and twenty five','loss_date',date),'2025-11-27');
    assert.equal(parseDate('२७ नवंबर २०२६','loss_date',date),'2026-11-27');
    assert.equal(parseDate('November 27, 2026','loss_date',date),'2026-11-27');
    assert.equal(parseDate('30 February 2026','loss_date',date),null);
    assert.equal(parseDate('yesterday','loss_date',date),null);
    assert.equal(parseDate('12 December 2026','proposed_harvest_date',date),'2026-12-12');
    const field=fields('sbi').find(f=>f.key==='insured_area_hectare');
    assert.deepEqual(parseField(field,'१.५ एकड़'),{value:1.5,unit:'acres'});
    assert.deepEqual(parseField(field,'one point five acres'),{value:1.5,unit:'acres'});
    assert.equal(parseField(field,'1.5 bighas'),null);
    assert.equal(fields('sbi').some(f=>f.key==='harvesting_date'),false);
    assert.equal(fields('sbi',{loss_cause_primary:'post_harvest'}).some(f=>f.key==='harvesting_date'),true);
    assert.equal(fields('icici_lombard',{harvested:'no',pep_declaration:'no'}).some(f=>f.key==='pep_details'),false);
    assert.equal(fields('icici_lombard',{harvested:'yes',pep_declaration:'yes'}).some(f=>f.key==='pep_details'),true);
});

test('both source PDFs are used and SBI has editable private fields',async()=>{
    for(const template of ['sbi','icici_lombard']){
        const bytes=await renderClaimForm(template,{farmer_name:'Sample Farmer',policy_number:'SAMPLE-01'},'CLM-12345678');
        const source=await PDFDocument.load(await fs.readFile(path.join(__dirname,'../forms',template+'.pdf')));
        const pdf=await PDFDocument.load(bytes);
        assert.deepEqual(pdf.getPages().map(p=>p.getSize()),source.getPages().map(p=>p.getSize()));
        assert.deepEqual(pdf.getForm().getFields().map(f=>f.getName()),template==='sbi'?['aadhaar_number','bank_account_number']:[]);
    }
});

test('WhatsApp insurer flow gates review and download, reuses profile and serves template PDFs',{skip:process.env.RUN_DB_TESTS!=='1'},async t=>{
    const { Pool }=require('pg');
    const { migrate,claimJob }=require('../db');
    const { acceptWebhook,processMessage }=require('../service');
    const { createApp }=require('../index');
    const { getForm,revisionFor }=require('../claim-form');
    const { prepareVoice }=require('../whatsapp-voice');
    const schema='claim_test_'+randomUUID().replace(/-/g,'');
    const admin=new Pool({connectionString:process.env.DATABASE_URL});
    await admin.query('CREATE SCHEMA '+schema);
    const pool=new Pool({connectionString:process.env.DATABASE_URL,options:'-c search_path='+schema});
    const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'bms-claim-test-'));
    let server;
    t.after(async()=>{
        if(server)await new Promise(resolve=>server.close(resolve));
        await pool.end();
        await admin.query('DROP SCHEMA '+schema+' CASCADE');
        await admin.end();
        await fs.rm(dataDir,{recursive:true,force:true});
    });
    await migrate(pool);
    const config={phoneId:'123',businessNumber:'918882726993',dataDir,sendEnabled:false,secureCookies:false};
    server=createApp(pool,config).listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    config.publicUrl='https://test.invalid';
    const base='http://127.0.0.1:'+server.address().port;
    const sender='919999000066';
    const image=await require('sharp')({create:{width:100,height:100,channels:3,background:'#369331'}}).png().toBuffer();
    let sequence=0;
    async function chat(text, type='audio', file, phone=sender, plan, interpret){
        const message={id:'form-'+(++sequence),sender:phone,type,phoneId:config.phoneId,text:type==='audio'?undefined:text};
        await acceptWebhook(pool,{messages:[message],statuses:[]},config);
        const job=await claimJob(pool,'inbox');
        assert.ok(job);
        const voicePlan=interpret?await prepareVoice(pool,{aiEnabled:true,sarvamKey:'test'},job,text,async (url,request)=>{
            const input=JSON.parse(request.body);
            assert.equal(input.model,'sarvam-105b');
            const context=JSON.parse(input.messages[1].content);
            const result=await interpret(context);
            return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({
                value:'',quote:context.transcript,...result,
            })}}]}));
        }):undefined;
        await processMessage(pool,job,text,file,'',config,plan,voicePlan);
        return (await pool.query('SELECT * FROM outbox WHERE source_id=$1',[message.id])).rows[0];
    }
    function wireId(message,id){
        const {interactive,actionRevision}=message.payload;
        const wire=require('../interactive').payload(interactive,message.body,'en',actionRevision);
        const ids=wire.type==='button'?wire.action.buttons.map(b=>b.reply.id):wire.action.sections.flatMap(section=>section.rows.map(row=>row.id));
        const found=ids.find(value=>value===id||value.endsWith(' '+id));
        assert.ok(found,`Missing ${id}: ${JSON.stringify(ids)}`);
        return found;
    }
    const tap=(message,id)=>chat(wireId(message,id),'interactive');
    const voice=(text,interpret,plan)=>chat(text,'audio',null,sender,plan,interpret);
    const choose=(stage,title)=>(context)=>{
        assert.equal(context.stage,stage);
        const choice=context.actions.find(item=>item.label===title);
        assert.ok(choice,`Missing ${title} in ${JSON.stringify(context.actions)}`);
        return {intent:choice.id};
    };
    const answers={
        farmer_name:'My name is Sample Farmer',father_name_or_spouse_name:'Sample Parent',gender:'female',farmer_address:'42 Sample Road, Rampur',
        bank_name:'Example Bank',bank_branch_location:'Rampur Branch',ifsc_code:'ABCD0123456',account_type:'savings account',has_crop_loan_or_kcc:'no',
        insured_field_admin_area:'Rampur Block, North District, Example Gram Panchayat',insured_area_hectare:'2 hectares',
        crop_name:'Wheat',loss_date:'27th November 2025',village:'Rampur',affected_area:'1.5 acres',loss_cause_primary:'hailstorm',
        loss_event_summary:'Hail damaged the standing crop',place:'Rampur',form_sign_date:'28 November 2025',
        mailing_village:'Rampur',mailing_tehsil:'Rampur Tehsil',mailing_district:'North District',mailing_state:'Rajasthan',mailing_pin_code:'302001',
        policy_number:'SAMPLE-1103',crop_season_year:'Rabi 2025',sowing_date:'1 November 2025',crop_stage:'Standing crop',
        harvested:'no',proposed_harvest_date:'2 December 2025',total_land_hectare:'3 hectares',total_land_insured_hectare:'2 hectares',
        loanee_status:'non-loanee',survey_or_khasara_or_udyan_no:'Plot 42',notified_area_name:'Rampur',
        sum_insured_rupees:'₹ 20,000',premium_paid_rupees:'600 rupees',premium_deduction_or_cover_note_date:'2 November 2025',
        pep_declaration:'no',
    };
    async function finishFields(caseId, copyAddress=false){
        for(let i=0;i<55;i++){
            const form=await getForm(pool,caseId);
            if(form.profileReview&&!form.profileApproved){
                assert.match((await chat('Please save my farmer details and continue.')).body,/Farmer details saved/);
                continue;
            }
            const field=fields(form.template,form.values).find(f=>form.values[f.key]==null&&!form.skipped.includes(f.key));
            if(!field)return;
            const val=copyAddress&&field.key.startsWith('land_')?'same as mailing address':answers[field.key] || (!field.required?'skip':null);
            assert.ok(val,`Missing fixture for ${field.key}`);
            const response=await chat(val);
            assert.doesNotMatch(response.body,/I could not use|complete the matching|No draft/i,field.key);
            const now=await getForm(pool,caseId);
            assert.ok(now.values[field.key]!=null || now.skipped.includes(field.key),`${field.key}: ${response.body}`);
        }
        assert.fail('Field loop did not finish');
    }
    async function review(caseId){
        let response=await chat('review form');
        assert.match(response.body,/Review 1\//);
        for(let i=0;i<10;i++){
            const confirm=response.payload.interactive.buttons.find(b=>b.id.startsWith('CLAIM CONFIRM'));
            if(confirm)return confirm.id;
            response=await chat('next review page');
        }
        assert.fail(`No confirmation after reviewing ${caseId}`);
    }
    async function download(response){
        const token=response.body.match(/document\.html#([a-f0-9]{64})/iu)?.[1];
        assert.ok(token,response.body);
        const pdf=await fetch(base+`/api/shared-document/${token}?pdf=true`);
        assert.equal(pdf.status,200);
        assert.match(pdf.headers.get('content-type'),/^application\/pdf/);
        assert.match(pdf.headers.get('content-disposition'),/claim_form-DRAFT\.pdf/);
        const bytes=Buffer.from(await pdf.arrayBuffer());
        assert.equal((await PDFDocument.load(bytes)).getPageCount(),2);
        const json=await (await fetch(base+`/api/shared-document/${token}`)).json();
        assert.match(json.document.content,/Sample Farmer/);
        assert.match(json.document.content,/1.5 acres/);
        assert.match(json.document.content,/2 hectares/);
        return {bytes,doc:json.document};
    }
    await chat('BIMASATHI','text');
    const firstMenu=await voice('Can we speak in English?',choose('choose a language','English / English'));
    assert.deepEqual(firstMenu.payload.interactive.rows.slice(0,2).map(row=>row.title),['New claim','Continue claim']);
    const start=await voice('Let me keep working on my insurance application',choose('Main menu','Continue the current claim'));
    assert.deepEqual(start.payload.interactive.buttons.slice(0,2).map(b=>b.title),['SBI General','ICICI Lombard']);
    const selected=await voice('It is the one from State Bank',choose('insurer selection','SBI General'));
    assert.match(selected.body,/Farmer name/);
    assert.match((await chat('download the claim form')).body,/Complete your details/);
    assert.match((await chat('photos and proof')).body,/unlock the proof step/);
    const case1=selected.case_id;
    const firstClaim=await require('../workspace').getCase(pool,case1);
    const naturalStory='The wheat on my farmland was laid flat by a storm. The field is in Rampur.';
    assert.equal(require('../guided-input').formStory(naturalStory,'en'),null);
    const proposed=await chat(naturalStory,'audio',null,sender,{
        caseId:case1,version:firstClaim.version,formRevision:revisionFor(firstClaim,await getForm(pool,case1)),
        result:{modelUsed:'sarvam-105b',fields:{village:'Rampur',crop:'wheat',district:'Jaipur'},quotes:{village:'Rampur',crop:'wheat',district:'Rampur'}}
    });
    assert.match(proposed.body,/Field village: Rampur/);
    assert.doesNotMatch(proposed.body,/Jaipur/);
    const voiceStory='My name is Sample Farmer. On 27th November, 2025, hail damaged 1.5 acres of wheat in Rampur village, Jaipur district, Rajasthan.';
    const uncertain=await voice('Where is the document?',context=>{
        assert.equal(context.field.name,'Farmer name');
        return {intent:'answer_field',value:'Where is the document'};
    });
    assert.match(uncertain.body,/couldn’t match.*current step/);
    assert.equal((await getForm(pool,case1)).values.farmer_name,undefined);
    const savedStory=await voice(voiceStory,context=>{
        assert.equal(context.stage,'farmer details');
        assert.equal(context.field.name,'Farmer name');
        assert.equal(context.acceptsLossStory,true);
        return {intent:'extract_loss_story'};
    });
    assert.match(savedStory.body,/Farmer name: Sample Farmer\n/);
    assert.match(savedStory.body,/Father or spouse name/);
    const captured=(await getForm(pool,case1)).values;
    assert.deepEqual([captured.farmer_name,captured.crop_name,captured.loss_date,captured.affected_area,captured.village,captured.land_district,captured.land_state],
        ['Sample Farmer','wheat','2025-11-27',{value:1.5,unit:'acres'},'Rampur','Jaipur','Rajasthan']);
    // Existing drafts may contain a complete transcript in the name field and
    // a legacy menu pause. The next voice note repairs the name in that case.
    await pool.query("UPDATE claim_forms SET state=jsonb_set(jsonb_set(state,'{paused}','true'),'{values,farmer_name}',to_jsonb($2::text)) WHERE case_id=$1",[case1,voiceStory]);
    assert.match((await chat(voiceStory)).body,/Farmer name: Sample Farmer\n/);
    const otherTasks=await voice('Please take me back to the beginning',choose('farmer details','Main menu'));
    assert.match(otherTasks.body,/^Main menu/);
    assert.doesNotMatch(otherTasks.body,/Father or spouse name/);
    assert.equal(otherTasks.payload.interactive.button,'Main menu');
    assert.deepEqual(otherTasks.payload.interactive.rows.slice(0,2).map(row=>row.title),['New claim','Continue claim']);
    const secondary=await tap(otherTasks,'MENU 2');assert.equal(secondary.payload.interactive.button,'More actions');
    const settings=await tap(secondary,'MENU 3');assert.equal(settings.payload.interactive.button,'More settings');
    assert.equal((await tap(settings,'MENU 2')).payload.interactive.button,'More actions');
    assert.match((await tap(otherTasks,'CONTINUE CLAIM')).body,/Father or spouse name/);
    const staleVoice=await voice('Please use Sample Parent',async context=>{
        await pool.query("UPDATE cases SET chat_state=chat_state || $2::jsonb WHERE id=$1",[case1,{voiceTestRevision:true}]);
        assert.equal(context.field.name,'Father or spouse name');
        return {intent:'answer_field',value:'Sample Parent',quote:'Sample Parent'};
    });
    assert.match(staleVoice.body,/conversation moved/);
    assert.equal((await getForm(pool,case1)).values.father_name_or_spouse_name,undefined);
    const answered=await voice('Family member is Sample Parent',context=>{
        assert.equal(context.field.name,'Father or spouse name');
        assert.doesNotMatch(JSON.stringify(context),/Sample Farmer|SAMPLE-1103/);
        return {intent:'answer_field',value:'Sample Parent',quote:'Sample Parent'};
    });
    assert.match(answered.body,/Saved Father or spouse name: Sample Parent/);
    const category=await chat('repeat question');
    const savedCategory=await tap(category,'CLAIM SKIP social_category');
    assert.match(savedCategory.body,/Gender/);
    assert.match((await tap(category,'CLAIM SKIP social_category')).body,/earlier step[\s\S]+Gender/);
    assert.match((await chat('reminders on')).body,/Reminders: on/);
    assert.match((await chat('weather on')).body,/Reminders: on[\s\S]+Weather updates: on/);
    assert.match((await chat('quiet hours')).body,/both different times/);
    assert.match((await chat('Hi')).body,/times were unclear/i,'An open quiet-hours question does not reset to onboarding');
    assert.match((await voice('Please stay quiet from 9 PM to 7 AM',c=>{
        assert.equal(c.stage,'quiet hours');
        return {intent:'answer_field',value:'21 to 7',quote:'9 PM to 7 AM'};
    })).body,/Quiet hours saved[\s\S]+Reminders: on[\s\S]+Weather updates: on[\s\S]+21:00 to 07:00/);
    assert.match((await chat('repeat question')).body,/Gender/);
    await finishFields(case1);
    assert.match((await chat('review form')).body,/Add at least one crop/);
    await chat('identity proof');
    assert.match((await chat(undefined,'image',{buffer:image,mimeType:'image/png'})).body,/Saved Identity proof/);
    const proof=await chat('photos and proof');
    assert.deepEqual(proof.payload.interactive.rows.slice(0,2).map(r=>r.title),['Crop photos','Crop proof']);
    assert.equal(proof.payload.interactive.rows.some(r=>r.title==='Identity proof'),false);
    const uploadPrompt=await voice('I want to send a picture of the damaged plants',choose('choose proof type','Crop photos'));
    assert.match(uploadPrompt.body,/Send the file for Crop photos/);
    assert.match((await chat(undefined,'document',{buffer:Buffer.from('%PDF-'),mimeType:'application/pdf'})).body,/Crop photos must be images/);
    assert.match((await chat(undefined,'image',{buffer:image,mimeType:'image/png'})).body,/Saved Crop photograph/);
    const firstReview=await voice('Read the completed form back to me',choose('choose proof type','Review claim form'));
    const page2=await voice('Keep reading the next section',choose('claim review','Next review page'));
    assert.match(page2.body,/Review 2\//);
    assert.match((await tap(firstReview,'CLAIM NEXT')).body,/earlier step[\s\S]+Review 2\//);
    assert.match((await tap(page2,'CLAIM BACK')).body,/Review 1\//);
    const reviewMenu=await tap(await chat('repeat question'),'CLAIM PROOFS');
    assert.equal(reviewMenu.payload.interactive.prompt,'Choose proof type');
    const oldConfirm=await review(case1);
    assert.match((await chat('change crop name to Barley')).body,/Saved Crop Name: Barley/i);
    const newConfirm=await review(case1);
    assert.notEqual(oldConfirm,newConfirm);
    const stale=await chat(oldConfirm,'text');assert.match(stale.body,/Review/);assert.doesNotMatch(stale.body,/is ready/);
    const refused=await voice('I do not confirm the claim form',choose('claim review','Confirm claim form'));
    assert.match(refused.body,/couldn’t match/);
    assert.equal((await getForm(pool,case1)).documentId,undefined);
    const ready=await voice('I confirm the claim form',choose('claim review','Confirm claim form'));
    const sbi=await download(ready);
    const pack=await tap(ready,'PREPARATION PACK');
    assert.match(pack.body,/Draft prepared/);
    assert.match(pack.body,/document\.html#/);
    assert.match(sbi.doc.content,/Barley/);
    assert.equal((await PDFDocument.load(sbi.bytes)).getForm().getFields().length,2);
    const fresh=await download(await voice('Send me the PDF so I can keep it',choose('claim form ready','Download claim form')));
    assert.equal(fresh.doc.id,sbi.doc.id,'A repeat download refreshes the link for the same version');
    const newClaimMenu=await chat('main menu');
    const one=await tap(newClaimMenu,'NEW');
    assert.notEqual(one.case_id,case1);
    assert.match(one.body,/Choose the insurer/);
    const duplicateNew=await tap(newClaimMenu,'NEW');
    assert.equal(duplicateNew.case_id,one.case_id,'Repeating an old New claim tap does not create a third case');
    assert.match(duplicateNew.body,/earlier step/);
    assert.equal((await getForm(pool,case1)).values.crop_name,'Barley','New claim preserves the previous form');
    await chat('ICICI Lombard');
    const case2=one.case_id,second=await getForm(pool,case2);
    assert.equal(second.values.farmer_name,'Sample Farmer');
    assert.equal(second.values.mailing_address,answers.farmer_address);
    assert.equal(second.values.crop_name,undefined);
    assert.equal(second.values.loss_date,undefined);
    await finishFields(case2,true);
    assert.match((await chat('photos and proof')).body,/existing identity proof/);
    assert.match((await chat('download claim form')).body,/Add at least one crop/);
    await chat('option one');await chat(undefined,'image',{buffer:image,mimeType:'image/png'});
    await review(case2);
    const icici=await download(await chat('confirm claim form'));
    assert.match(icici.doc.title,/ICICI Lombard/);
    assert.match(icici.doc.content,/SAMPLE-1103/);
    assert.equal((await PDFDocument.load(icici.bytes)).getForm().getFields().length,0);
    await pool.query("UPDATE cases SET status='Closed' WHERE id=$1",[case2]);
    const closedMenu=await chat('MENU','text');
    assert.deepEqual(closedMenu.payload.interactive.rows.slice(0,2).map(row=>row.title),['New claim','Continue claim']);
    const continueFromClosed=await tap(closedMenu,'CONTINUE CLAIM');
    assert.ok(continueFromClosed.payload.interactive.rows.some(row=>row.id===`OPEN ${case1}`));
    const plainLanguageNew=await chat('I want to start a new claim.');
    assert.notEqual(plainLanguageNew.case_id,case2);
    assert.match(plainLanguageNew.body,/Choose the insurer/);
    await chat('BIMASATHI','text',null,'919999000067');await chat('English','audio',null,'919999000067');
    const outsider=await chat('SBI General','audio',null,'919999000067');
    assert.equal((await getForm(pool,outsider.case_id)).values.farmer_name,undefined);
    assert.equal((await pool.query("SELECT count(*) FROM evidence WHERE metadata->>'purpose'='identity'")).rows[0].count,'1');

    const sessionResponse=await fetch(base+'/api/chat/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    const web=await sessionResponse.json();
    const cookie=sessionResponse.headers.get('set-cookie').split(';')[0];
    const webPost=(route,body)=>fetch(base+route,{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});
    await webPost('/api/chat/language',{language:'en'});
    let step;
    async function browserTurn(text='',expected=step?.revision,newCase=false){
        const response=await webPost('/api/chat/claim-form',{caseId:step?.caseId || web.caseId,text,revision:expected,newCase});
        step=await response.json();assert.ok(step.stage,JSON.stringify(step));return response.status;
    }
    await browserTurn();assert.equal(step.stage,'insurer');
    await browserTurn('choose SBI General');assert.equal(step.stage,'profile');
    assert.equal(await browserTurn('Sample Farmer','stale'),409);
    assert.equal((await getForm(pool,web.caseId)).values.farmer_name,undefined);
    assert.equal(await browserTurn('My name is Sample Farmer'),200);
    for(let remaining=55;remaining&&step.stage!=='proofs';remaining--){
        const saved=await getForm(pool,web.caseId);
        const field=fields('sbi',saved.values).find(f=>f.key===step.answer?.key);
        const answer=field&&((field.key==='mobile_number'?'9999000068':answers[field.key])||(!field.required?'skip':null));
        const approval=step.choices.find(choice=>choice.id.startsWith('CLAIM PROFILE '));
        assert.ok(answer || approval,JSON.stringify(step));
        assert.equal(await browserTurn(approval?.id || answer),200);
    }
    assert.equal(step.stage,'proofs');
    await browserTurn('CLAIM REVIEW');assert.equal(step.stage,'proofs');
    await browserTurn('CLAIM PROOF crop_photo');
    const query=new URLSearchParams({requestId:randomUUID(),flow:'claim',purpose:'crop_photo',revision:step.revision});
    const upload=()=>fetch(base+`/api/chat-reports/${web.caseId}/evidence?${query}`,{method:'POST',headers:{cookie,'Content-Type':'image/png'},body:image});
    const evidence=await upload();assert.equal(evidence.status,201);
    step=(await evidence.json()).step;
    assert.equal((await (await upload()).json()).replayed,true);
    await browserTurn('review form');assert.equal(step.stage,'review');
    while(step.choices.some(choice=>choice.id==='CLAIM NEXT'))await browserTurn('next review page');
    await browserTurn(step.choices.find(choice=>choice.id.startsWith('CLAIM CONFIRM ')).id);
    assert.equal(step.stage,'download');
    assert.equal((await fetch(base+step.documentUrl)).status,401);
    const downloaded=await fetch(base+step.documentUrl,{headers:{cookie}});
    assert.equal(downloaded.status,200);
    assert.equal((await PDFDocument.load(Buffer.from(await downloaded.arrayBuffer()))).getPageCount(),2);
    const connect=(await (await webPost(`/api/chat-reports/${web.caseId}/connect`,{})).json()).url;
    const linked='919999000068';
    await chat(new URL(connect).searchParams.get('text'),'text',null,linked);
    await chat('English','audio',null,linked);
    const resumed=await chat('FORM','text',null,linked);
    assert.equal(resumed.case_id,web.caseId);
    assert.match(resumed.body,/is ready/);
    await browserTurn();assert.equal(step.stage,'download');
    assert.equal((await pool.query('SELECT count(*) FROM cases WHERE farmer_phone=$1',[linked])).rows[0].count,'1');
    assert.equal((await pool.query('SELECT farmer_phone FROM cases WHERE id=$1',[web.caseId])).rows[0].farmer_phone,linked);
    const previous=step.caseId;
    await browserTurn('',step.revision,true);
    assert.notEqual(step.caseId,previous);
    assert.equal(step.stage,'insurer');
});
