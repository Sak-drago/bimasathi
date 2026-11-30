'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {Pool}=require('pg');
const sharp=require('sharp');
const {migrate,transaction,claimJob}=require('../db');
const ws=require('../workspace');
const {passwordHash,validPassword,authorize,issueToken,resolveToken}=require('../access');
const {contradictions}=require('../validation');
const {buildDocument,renderPdf}=require('../reports');
const {inspect,saveEvidence}=require('../files');
const {quietHours,prepareBatch,approveBatch,scheduleTasks}=require('../followups');
const {acceptWebhook,processMessage}=require('../service');
const {createApp}=require('../index');

test('material contradictions, scoped password verification and overnight quiet hours',()=>{
    assert.equal(contradictions({sowingDate:'2026-11-26',lossDate:'2026-11-25'}).length,1);
    assert.equal(contradictions({area:{value:3,unit:'acres'},insuredArea:{value:1,unit:'hectares'}}).length,1);
    assert.equal(contradictions({area:{value:1,unit:'acres'},insuredArea:{value:1,unit:'hectares'}}).length,0);
    const encoded=passwordHash('synthetic-secure-password');assert.equal(validPassword('synthetic-secure-password',encoded),true);assert.equal(validPassword('wrong',encoded),false);
    assert.equal(quietHours({quietStart:20,quietEnd:8},new Date('2026-11-28T17:00:00Z')),true);
    assert.equal(quietHours({quietStart:20,quietEnd:8},new Date('2026-11-28T07:00:00Z')),false);
});
test('unconfirmed fields are omitted from formal drafts and image flags never assert eligibility',async()=>{
    const b={claim:{id:'CLM-TEST',status:'Draft',fields:{crop:'PRIVATE-UNCONFIRMED-CROP',area:{value:8,unit:'acres'}}},evidence:[],events:[],tasks:[],checklist:'Pending readback'};
    const draft=buildDocument('pack',b);assert.doesNotMatch(draft.content,/PRIVATE-UNCONFIRMED-CROP/);assert.match(draft.content,/Unconfirmed/);
    assert.throws(()=>buildDocument('appeal',b),/actual rejection/);
    const image=await sharp({create:{width:100,height:100,channels:3,background:'#050505'}}).png().toBuffer();const result=await inspect(image,'image/png');
    assert.ok(result.flags.some(f=>/dark/.test(f)));assert.match(result.assessment,/not been assessed/);
    await assert.rejects(inspect(image,'image/jpeg'),/do not match/);
});

test('complete cross-channel workspace: confirmations, consent, drafts, official proof, tasks, capture and role enforcement',{skip:process.env.RUN_DB_TESTS!=='1'},async t=>{
    const schema=`bms_test_${randomUUID().replace(/-/g,'')}`;
    const admin=new Pool({connectionString:process.env.DATABASE_URL});await admin.query(`CREATE SCHEMA ${schema}`);
    const pool=new Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${schema}`});
    const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'bimasathi-workspace-test-'));
    t.after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();if(path.basename(dataDir).startsWith('bimasathi-workspace-test-'))await fs.rm(dataDir,{recursive:true,force:true});});
    await migrate(pool);await migrate(pool);
    const farmer={kind:'farmer',id:'919999000011'};const helper={kind:'farmer',id:'919999000012'};
    const staff={kind:'operator',id:'staff-test',role:'operator',verified:true};const supervisor={kind:'operator',id:'supervisor-test',role:'supervisor',verified:true};const root={kind:'operator',id:'root-test',role:'admin',verified:true};
    for(const op of [staff,supervisor,root])await pool.query('INSERT INTO operators(id,name,email,organization,role,password_hash,verified) VALUES($1,$1,$2,\'Synthetic organization\',$3,$4,true)',[op.id,`${op.id}@example.invalid`,op.role,passwordHash('synthetic-test-password')]);
    const made=await transaction(pool,c=>ws.makeCase(c,farmer,{name:'Synthetic farmer'}));const id=made.id;
    const config={phoneId:'123',dataDir,publicUrl:'https://example.invalid',operatorPassword:'synthetic-admin-password-long',appSecret:'synthetic',verifyToken:'synthetic',secureCookies:false,sendEnabled:false};
    async function act(actor,action,payload){const p=await transaction(pool,c=>ws.preview(c,actor,id,action,payload));return ws.commit(pool,actor,p.id);}
    await assert.rejects(ws.bundle(pool,root,id),/not assigned or consented/);
    const rootConsent=await act(farmer,'consent',{kind:'operator',grantee:root.id,scopes:['read','edit','evidence','tasks','documents','manage'],days:7});
    await act(farmer,'consent_decide',{id:rootConsent.consentId,state:'approved'});
    // Farmer-only changes are refused at preview, so no review dialog promises a save that confirm would reject.
    await assert.rejects(transaction(pool,c=>ws.preview(c,root,id,'preferences',{weather:true})),/farmer must approve/);
    await assert.rejects(ws.bundle(pool,helper,id),/not assigned or consented/);
    await assert.rejects(ws.bundle(pool,staff,id),/not assigned or consented/);
    const c=await ws.getCase(pool,id);
    await assert.rejects(authorize(pool,{...staff,verified:false},c),/verification/);
    const consent=await act(farmer,'consent',{kind:'helper',grantee:helper.id,scopes:['read','edit','evidence','tasks','documents'],days:7});
    await assert.rejects(ws.bundle(pool,helper,id),/not assigned or consented/);
    await act(farmer,'consent_decide',{id:consent.consentId,state:'approved'});assert.equal((await ws.bundle(pool,helper,id)).claim.id,id);
    await act(helper,'edit',{fields:{crop:'Wheat',village:'Synthetic village',state:'Test State',season:'Rabi 2026',scheme:'Test Scheme',peril:'Rain',stage:'Standing crop',lossDate:'2026-11-26',area:{value:1.5,unit:'acres'},policy:null},source:'Helper account'});
    await assert.rejects(act(helper,'confirm',{}),/farmer must approve/);
    await act(farmer,'confirm',{});
    assert.ok((await ws.getCase(pool,id)).fields.confirmedAt);
    // A fully applicable rule creates a sourced task; mismatches never apply.
    const ruleId=randomUUID();await pool.query(`INSERT INTO field_rules(id,title,scheme,state,season,crop,peril,stage,hours,route,source_url,source_passage,effective_from,effective_to,verified_by)
        VALUES($1,'Synthetic rule','Test Scheme','Test State','Rabi 2026','Wheat','Rain','Standing crop',24,'Synthetic authorized reporting route','https://example.invalid/rule','Synthetic passage; not a real scheme rule','2026-01-01','2026-12-31',$2)`,[ruleId,supervisor.id]);
    await act(root,'rule_apply',{id:ruleId});assert.ok((await ws.getCase(pool,id)).fields.reportingRule.deadline);
    const intimation=(await pool.query("SELECT id FROM case_tasks WHERE case_id=$1 AND kind='intimation'",[id])).rows[0];await act(farmer,'task_update',{id:intimation.id,state:'done'});
    const claim=await ws.getCase(pool,id);
    const image=await sharp({create:{width:600,height:600,channels:3,background:'#587f35'}}).png().toBuffer();
    const evidence=await transaction(pool,c=>saveEvidence(c,config,claim,helper,image,'image/png',{filename:'Synthetic field.png',view:'wide'}));
    await act(helper,'evidence_note',{id:evidence.id,text:'Farmer reported waterlogging; not an assessor determination.',view:'wide'});
    const duplicate=await transaction(pool,c=>saveEvidence(c,config,claim,helper,image,'image/png',{view:'wide'}));assert.equal(duplicate.analysis.duplicateOf,evidence.id);
    await act(helper,'document_review',{id:evidence.id,kind:'query',passage:'Synthetic query asks for a readable land record.',legible:true,requirements:[{name:'Readable land record',kind:'land_record',source:'Synthetic query; authorized land-record office'}]});
    const missingTask=(await pool.query("SELECT id FROM case_tasks WHERE case_id=$1 AND title='Obtain Readable land record'",[id])).rows[0];assert.ok(missingTask);await act(farmer,'task_update',{id:missingTask.id,state:'done'});
    const generated=await act(farmer,'document',{kind:'pack'});
    const doc=(await pool.query('SELECT * FROM case_documents WHERE id=$1',[generated.documentId])).rows[0];assert.match(doc.content,/Wheat/);assert.match(doc.content,/NOT SUBMITTED/);
    const pdf=await renderPdf(doc);assert.equal(pdf.toString('ascii',0,5),'%PDF-');assert.ok(pdf.length>1000);
    await act(farmer,'document_approve',{id:doc.id});await act(farmer,'share_approve',{id:doc.id,recipient:'Authorized synthetic insurer channel'});
    await assert.rejects(act(helper,'event',{kind:'submission',verified:true,source:'Synthetic receipt',sourceAt:'2026-11-27',description:'Synthetic submission',proofId:evidence.id,reference:'SYNTHETIC-REF'}),/supervisor/);
    await act(root,'event',{kind:'submission',verified:true,source:'Synthetic receipt',sourceAt:'2026-11-27',description:'Synthetic official-source transmission',proofId:evidence.id,reference:'SYNTHETIC-REF'});
    assert.equal((await ws.getCase(pool,id)).status,'Submitted');
    await act(root,'event',{kind:'acknowledgement',verified:true,source:'Synthetic acknowledgement',sourceAt:'2026-11-27T01:00:00Z',description:'Synthetic official-source acknowledgement',proofId:evidence.id,reference:'SYNTHETIC-ACK'});
    assert.equal((await ws.getCase(pool,id)).status,'Acknowledged');
    const appointment=await act(root,'event',{kind:'survey_scheduled',verified:true,source:'Synthetic survey notice',sourceAt:'2026-11-27',description:'Appointment sourced from notice',proofId:evidence.id,appointmentAt:'2026-12-01T10:00:00+05:30'});
    assert.equal((await ws.getCase(pool,id)).status,'Survey pending');
    await act(root,'event',{kind:'payment_issue',verified:false,source:'Farmer report',sourceAt:'2026-11-27',description:'No deposit seen; verify the notice and bank receipt.'});
    await act(farmer,'document',{kind:'appeal',reason:'Actual synthetic query reason: readable parcel record requested',resolution:'Please clarify the missing parcel record.'});
    const task=await act(helper,'task',{title:'Provide the readable parcel record',kind:'document',basis:'Synthetic query passage',dueAt:new Date(Date.now()-3600000).toISOString()});
    await act(helper,'task_update',{id:task.taskId,state:'snooze',dueAt:new Date(Date.now()+3600000).toISOString()});
    await act(helper,'task_update',{id:task.taskId,state:'done'});assert.equal((await pool.query('SELECT state FROM case_tasks WHERE id=$1',[task.taskId])).rows[0].state,'done');
    const before=(await ws.bundle(pool,farmer,id));assert.equal(before.auditIntegrity,true);
    const token=await transaction(pool,c=>issueToken(c,claim,'capture',`farmer:${helper.id}`));assert.ok(await resolveToken(pool,token,'capture'));
    await act(farmer,'consent_decide',{id:consent.consentId,state:'revoked'});await assert.rejects(ws.bundle(pool,helper,id),/not assigned or consented/);await assert.rejects(resolveToken(pool,token,'capture'),/expired/);
    // Read-only and stale previews cannot write.
    const readonly={...root,role:'readonly'};await assert.rejects(act(readonly,'note',{text:'Must not be saved'}),/read-only/);
    const preview=await transaction(pool,c=>ws.preview(c,farmer,id,'note',{text:'Stale proposal'}));await act(farmer,'note',{text:'Newer action'});await assert.rejects(ws.commit(pool,farmer,preview.id),/changed after your preview/);
    // Owner closure is a clear request, without inventing a verified decision.
    await act(farmer,'close',{reason:'Farmer explicitly requests assistance closure'});assert.equal((await ws.getCase(pool,id)).status,'Closed');
    await act(farmer,'reopen',{reason:'New evidence became available'});assert.equal((await ws.getCase(pool,id)).status,'Draft');
    await act(farmer,'feedback',{rating:4,text:'Synthetic feedback'});
    // HTTP proves role/session boundaries and private camera access.
    const server=createApp(pool,config).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
    const base=`http://127.0.0.1:${server.address().port}`;
    const login=await fetch(`${base}/api/session`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:config.operatorPassword})});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(`${base}/api/cases/${id}`)).status,401);
    assert.equal((await fetch(`${base}/api/cases/${id}`,{headers:{cookie}})).status,403);
    const bootstrapConsent=await act(farmer,'consent',{kind:'operator',grantee:'local-administrator',scopes:['read'],days:7});await act(farmer,'consent_decide',{id:bootstrapConsent.consentId,state:'approved'});
    assert.equal((await fetch(`${base}/api/cases/${id}`,{headers:{cookie}})).status,200);
    assert.equal((await fetch(`${base}/api/capture/${token}`)).status,401);
    const ownToken=await transaction(pool,c=>issueToken(c,claim,'capture',`farmer:${farmer.id}`));
    assert.equal((await fetch(`${base}/api/capture/${ownToken}`)).status,200);
    const upload=await fetch(`${base}/api/capture/${ownToken}?view=close`,{method:'POST',headers:{'Content-Type':'image/png'},body:image});assert.equal(upload.status,201);
    const capturedAt=new Date().toISOString(),photoRequest=randomUUID();
    const guided=(view='boundary')=>fetch(`${base}/api/cases/${id}/evidence?`+new URLSearchParams({purpose:'crop_photo',view,requestId:photoRequest,camera:'true',capturedAt}),{
        method:'POST',headers:{cookie,'Content-Type':'image/png'},body:image
    });
    assert.equal((await guided()).status,403,'Read permission alone cannot add photos');
    const guidedConsent=await act(farmer,'consent',{kind:'operator',grantee:'local-administrator',scopes:['evidence'],days:7});
    await act(farmer,'consent_decide',{id:guidedConsent.consentId,state:'approved'});
    const photoResponse=await guided();assert.equal(photoResponse.status,201);const photo=await photoResponse.json();
    assert.equal(photo.metadata.view,'boundary');assert.equal(photo.metadata.deviceCapture,true);
    assert.equal(photo.metadata.reportedCaptureTime,capturedAt);
    assert.deepEqual(await (await guided()).json(),{id:photo.id,replayed:true});
    assert.equal((await guided('wide')).status,409);
    const identity=await(await fetch(`${base}/api/me`,{headers:{cookie}})).json();assert.equal(identity.integrations.ai,false);assert.equal(identity.integrations.wispr,false);
    // WhatsApp can use the same document and task records.
    let seq=0;
    async function chat(text){const message={id:`workspace-chat-${++seq}`,sender:farmer.id,phoneId:'123',displayName:'Synthetic farmer',text,type:'text',timestamp:String(Math.floor(Date.now()/1000))};await acceptWebhook(pool,{messages:[message],statuses:[]},config);const job=await claimJob(pool,'inbox');await processMessage(pool,job,text,null,'',config);return(await pool.query('SELECT body FROM outbox WHERE source_id=$1',[job.id])).rows[0].body;}
    await chat('BIMASATHI');await chat('English');await pool.query('UPDATE farmers SET active_case_id=$2,language=\'en\' WHERE phone=$1',[farmer.id,id]);
    assert.match(await chat('MENU'),/Choose an action/);assert.match(await chat('TASKS'),/No open tasks/);assert.match(await chat('PACK'),/NOT been submitted/);
    assert.match(await chat('PAYMENT'),/deposit/);assert.match(await chat('PORTAL'),/farmer\.html#/);
    assert.match(await chat('APPEAL'),/actual rejection/);assert.match(await chat('TASKS'),/No open tasks/);assert.match(await chat('An actual query asked for a clearer record'),/correction or review/);assert.match(await chat('Please reconsider after reviewing the attached record'),/NOT been submitted/);
    assert.equal((await ws.bundle(pool,farmer,id)).auditIntegrity,true);
    // Hash verification detects edits to the recorded audit body.
    const last=(await pool.query('SELECT id,details FROM audit_events WHERE case_id=$1 AND entry_hash IS NOT NULL ORDER BY id DESC LIMIT 1',[id])).rows[0];
    await pool.query('UPDATE audit_events SET details=$2 WHERE id=$1',[last.id,{tampered:true}]);assert.equal((await ws.bundle(pool,farmer,id)).auditIntegrity,false);
    await pool.query('UPDATE audit_events SET details=$2 WHERE id=$1',[last.id,last.details]);assert.equal((await ws.bundle(pool,farmer,id)).auditIntegrity,true);
    // Follow-up previews recheck completion, opt-in and the service window.
    const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
    await act(farmer,'preferences',{reminders:true,weather:true,quietStart:(hour+1)%24,quietEnd:(hour+2)%24});
    const followup=await act(root,'task',{title:'Synthetic follow-up',basis:'Synthetic notice',dueAt:new Date(Date.now()-1000).toISOString()});
    const batch=await transaction(pool,c=>prepareBatch(c,root,{caseIds:[id],kind:'reminder'}));assert.equal(batch.eligible,1);
    await act(farmer,'task_update',{id:followup.taskId,state:'done'});
    const approved=await approveBatch(pool,root,batch.id);assert.equal(approved.queued,0);assert.equal(approved.excluded.length,1);
    await act(root,'task',{title:'Synthetic scheduled reminder',basis:'Explicit synthetic task due time',dueAt:new Date(Date.now()-1000).toISOString()});
    await scheduleTasks(pool);await scheduleTasks(pool);
    assert.equal((await pool.query("SELECT id FROM outbox WHERE payload->>'notification'='true'")).rowCount,1);
    const incidentId=randomUUID();await pool.query("INSERT INTO incidents(id,title,region,event_date,source_url,description,created_by) VALUES($1,'Synthetic rainfall','Synthetic village','2026-11-26','https://example.invalid/event','Synthetic source, not actual weather','operator:root-test')",[incidentId]);
    const weather=await transaction(pool,c=>prepareBatch(c,root,{caseIds:[id],kind:'weather',incidentId}));assert.equal(weather.eligible,1);
    await pool.query("UPDATE incidents SET region='Unrelated region' WHERE id=$1",[incidentId]);
    const unrelated=await transaction(pool,c=>prepareBatch(c,root,{caseIds:[id],kind:'weather',incidentId}));assert.equal(unrelated.eligible,0);assert.match(unrelated.items[0].exclusion,/region/);
    assert.equal((await pool.query('SELECT id FROM cases')).rowCount,1);
    await chat('STOP');
    const paused=await transaction(pool,c=>prepareBatch(c,root,{caseIds:[id],kind:'reminder'}));assert.equal(paused.eligible,0);
});
