'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {randomUUID,createHash}=require('node:crypto');
const U=require('../public/understand'),{languageCommand}=require('../languages'),{guidedInput}=require('../guided-input');
async function browserLex(){const box={window:{}};vm.runInNewContext(await fs.readFile(path.join(__dirname,'../public/lang.js'),'utf8'),box);return box.window.BIMA_LANG.lexicon;}
test('spoken material facts keep decimals, explicit units and unknowns; negation cannot select the rejected crop',async()=>{
 const lex=await browserLex(),parse=text=>U.parse(text,{lex,lang:'en',now:new Date('2026-11-29T12:00:00+05:30').getTime()});
 assert.equal(parse('1.5 acre').area.acres,1.5);assert.equal(parse('1.25 hectare').area.n,1.25);
 assert.equal(parse('१.५ एकड़').area.acres,1.5);assert.equal(parse('2 acres').area.acres,2);
 for(const lang of ['en','hi','bn','gu']){const a=U.parse('2 bigha',{lex,lang}).area;assert.equal(a.acres,null);assert.equal(a.needsUnit,true);}
 assert.equal(U.parse('3',{lex,field:'area'}).area,undefined);
 assert.equal(parse('not wheat, cotton').crop,'cotton');
 assert.equal(U.parse('I do not know',{lex,field:'village'}).village,undefined);
 assert.equal(U.parse('talk to someone',{lex,field:'village'}).village,undefined);
 assert.equal(guidedInput('talk to someone',{step:'village',chat_state:{flow:'intake'}},'en').needsAI,true);
 assert.equal(parse('2026-11-27').date.exactDate,true);assert.equal(parse('2026-02-30').date,undefined);assert.equal(parse('5 tarikh').date,undefined);
 assert.equal(U.intent('report crop loss',lex),'report');assert.equal(languageCommand('Hi'),undefined);assert.equal(languageCommand('LANGUAGE hi').id,'hi');
 assert.notEqual(U.answer('yes but I have another question',lex),'yes');
 assert.equal(U.parse('change village to New Rampur',{lex,field:'village'}).village,'New Rampur');
 const claim={step:'review',chat_state:{flow:'intake'},fields:{area:{value:1,unit:'acres'}}};
 assert.equal(guidedInput('yes 3 acre',claim,'en').text,'AREA 3 acres');
 assert.equal(guidedInput('how do I find my policy?',{...claim,step:'village'},'en').needsAI,true);
 assert.match(guidedInput('I do not know',{...claim,step:'village'},'en').reply,/unknown/);
 const {caseFields}=require('../web-cases');assert.deepEqual(caseFields({area_acres:1.25*2.4710538147,area_said:'1.25 hectare'}).area,{value:1.25,unit:'hectares'});
 assert.throws(()=>caseFields({area_acres:5,area_said:'1.25 hectare'}),/disagree/);
});

test('audio cancellation settles playback, cancels stale network results and does not truncate long sentences',async()=>{
 const audio=[],sent=[];let resolveFetch;
 class Audio {constructor(){audio.push(this);}play(){return Promise.resolve();}pause(){this.paused=true;}}
 const window={addEventListener(){}},document={addEventListener(){},body:{dataset:{}}},URL={createObjectURL:()=> 'blob:test',revokeObjectURL(){}};
 const box={window,document,Audio,URL,AbortController,CustomEvent:class{},setTimeout,clearTimeout,fetch:async(url,opts)=>{
   if(url==='/api/demo-info')return {json:async()=>({serverVoice:true})};sent.push(JSON.parse(opts.body).text);return new Promise(resolve=>{resolveFetch=()=>resolve({ok:true,blob:async()=>({})});});
 }};
 vm.runInNewContext(await fs.readFile(path.join(__dirname,'../public/server-voice.js'),'utf8'),box);
 const V=window.BimaVoice,original='x'.repeat(1400);assert.equal(V.chunks(original).join(''),original);
 const late=V.speak('old','en');await new Promise(r=>setImmediate(r));V.stop();resolveFetch();assert.equal(await late,true);assert.equal(audio.length,0);
 const pending=V.speak('new','en');await new Promise(r=>setImmediate(r));resolveFetch();await new Promise(r=>setImmediate(r));assert.equal(audio.length,1);V.stop();
 assert.equal(await Promise.race([pending,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Playback hung')),100))]),true);assert.equal(audio[0].paused,true);
});

test('canonical web cases retain original evidence, reject cross-owner access, replay retries, and continue on WhatsApp',{skip:process.env.RUN_DB_TESTS!=='1'},async t=>{
 const {Pool}=require('pg'),sharp=require('sharp'),{migrate,transaction,claimJob}=require('../db'),ws=require('../workspace'),{hash}=require('../access');
 const {createApp}=require('../index'),{acceptWebhook,processMessage}=require('../service');
 const schema='bms_test_'+randomUUID().replace(/-/g,''),admin=new Pool({connectionString:process.env.DATABASE_URL});await admin.query('CREATE SCHEMA '+schema);
 const pool=new Pool({connectionString:process.env.DATABASE_URL,options:'-c search_path='+schema});await migrate(pool);await migrate(pool);
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'bms-flow-'));
 t.after(async()=>{await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();await fs.rm(dataDir,{recursive:true,force:true});});
 const config={dataDir,phoneId:'123',businessNumber:'918882726993',operatorPassword:'synthetic-test-password-only',secureCookies:false,publicUrl:'',speechOutputEnabled:false};
 const server=createApp(pool,config).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 async function api(route,body,cookie){return fetch(base+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(cookie?{cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});}
 const sessionResponse=await api('/api/chat/session',{});assert.equal(sessionResponse.status,200);const cookie=sessionResponse.headers.get('set-cookie').split(';')[0],session=await sessionResponse.json();
 assert.match(session.owner,/^web-/);const bundle=await (await api('/api/chat-reports/'+session.caseId,undefined,cookie)).json();
 const body={requestId:randomUUID(),draftId:randomUUID(),caseId:session.caseId,version:bundle.claim.version,confirmed:true,crop:'wheat',cause:'hail',village:'Synthetic Village',lossDate:'2026-11-27',areaAcres:1.5,damagePct:50,lang:'en',photos:2};
 assert.equal((await api('/api/chat-reports',body)).status,401);
 const first=await api('/api/chat-reports',body,cookie);assert.equal(first.status,201,JSON.stringify(await first.clone().json()));const receipt=await first.json();assert.equal(receipt.caseId,session.caseId);
 const replay=await (await api('/api/chat-reports',body,cookie)).json();assert.equal(replay.replayed,true);
 assert.equal((await pool.query('SELECT count(*) FROM cases')).rows[0].count,'1');
 assert.equal((await pool.query('SELECT count(*) FROM voice_reports')).rows[0].count,'0');
 assert.equal((await api('/api/chat-reports',{...body,areaAcres:5},cookie)).status,409);
 assert.equal((await api('/api/chat-reports',{...body,requestId:randomUUID(),caseId:undefined,areaAcres:3},cookie)).status,409,'A lost receipt plus an edited draft must not create another case.');
 assert.equal((await pool.query('SELECT count(*) FROM cases')).rows[0].count,'1');
 const image=await sharp({create:{width:80,height:80,channels:3,background:'#1a8844'}}).png().toBuffer(),uploadId=randomUUID();
 const upload=()=>fetch(`${base}/api/chat-reports/${receipt.caseId}/evidence?requestId=${uploadId}&purpose=identity`,{method:'POST',headers:{cookie,'Content-Type':'image/png'},body:image});
 const saved=await (await upload()).json();assert.ok(saved.id);assert.equal((await (await upload()).json()).id,saved.id);
 const evidence=(await pool.query('SELECT * FROM evidence')).rows;assert.equal(evidence.length,1);assert.equal(evidence[0].metadata.purpose,'identity');assert.equal(evidence[0].sha256,createHash('sha256').update(image).digest('hex'));assert.deepEqual(await fs.readFile(path.join(dataDir,evidence[0].relative_path)),image);
 const second=await api('/api/chat/session',{}),otherCookie=second.headers.get('set-cookie').split(';')[0];assert.equal((await api('/api/chat-reports/'+receipt.caseId,undefined,otherCookie)).status,403);
 assert.equal((await api('/api/cases/'+receipt.caseId,undefined,cookie)).status,200);
 const linked=await (await api('/api/chat-reports/'+receipt.caseId+'/connect',{},cookie)).json(),command=new URL(linked.url).searchParams.get('text');
 let seq=0;const sender='919999000089';
 async function chat(text){const m={id:'flow-'+(++seq),phoneId:'123',sender,type:'text',text};await acceptWebhook(pool,{messages:[m],statuses:[]},config);const job=await claimJob(pool,'inbox');assert.ok(job);await processMessage(pool,job,text,undefined,'',config);return (await pool.query('SELECT body FROM outbox WHERE source_id=$1',[m.id])).rows[0].body;}
 await chat('BIMASATHI');await chat('LANGUAGE en');await chat(command);
 const claim=await ws.getCase(pool,receipt.caseId);assert.equal(claim.farmer_phone,sender);assert.equal(claim.fields.area.value,1.5);assert.ok(claim.fields.confirmedAt);
 assert.equal((await pool.query('SELECT active_case_id FROM farmers WHERE phone=$1',[sender])).rows[0].active_case_id,receipt.caseId);
 assert.equal((await api('/api/chat-reports/'+receipt.caseId,undefined,cookie)).status,200);
 await chat('Tamil');await chat('Hi');assert.equal((await pool.query('SELECT language FROM farmers WHERE phone=$1',[sender])).rows[0].language,'ta');
 assert.match(await chat(command),/expired|connected|invalid/i);
 // Operator access still requires farmer consent, and readonly cannot create reports.
 await pool.query("INSERT INTO operators(id,name,email,organization,role,password_hash,verified) VALUES('reader','Reader','reader@test.invalid','Test','readonly','unused',true)");
 const token='a'.repeat(64);await pool.query("INSERT INTO operator_sessions(token_hash,operator_id,expires_at) VALUES($1,'reader',now()+interval '1 hour')",[hash(token)]);const opCookie='bms_session='+token;
 assert.deepEqual((await (await api('/api/desk/reports',undefined,opCookie)).json()).reports,[]);
 const mixed=opCookie+'; '+cookie;
 assert.equal((await fetch(base+'/api/cases/'+receipt.caseId,{headers:{cookie:mixed,'X-Bimasathi-Actor':'farmer'}})).status,200,'Farmer forms retain their own identity when an operator cookie is also present.');
 assert.equal((await fetch(base+'/api/evidence/'+saved.id+'?actor=farmer',{headers:{cookie:mixed}})).status,200);
 assert.equal((await fetch(base+'/api/evidence/'+saved.id+'?actor=operator',{headers:{cookie:mixed}})).status,403);
 assert.equal((await api('/api/desk/reports',{...body,phone:'9999000089'},opCookie)).status,403);
 await transaction(pool,async client=>{const claim=await ws.getCase(client,receipt.caseId,true),actor={kind:'farmer',id:sender};const c=await ws.apply(client,actor,claim,'consent',{kind:'operator',grantee:'reader',scopes:['read'],days:1});await ws.apply(client,actor,await ws.getCase(client,receipt.caseId,true),'consent_decide',{id:c.consentId,state:'approved'});});
 const reports=(await (await api('/api/desk/reports',undefined,opCookie)).json()).reports;assert.equal(reports.length,1);assert.equal(reports[0].caseId,receipt.caseId);assert.equal(reports[0].hoursEstimated,true,'Without a verified rule the desk shows a labelled 72-hour estimate (product decision 2026-11-29).');
 await pool.query("INSERT INTO operators(id,name,email,organization,role,password_hash,verified) VALUES('writer','Writer','writer@test.invalid','Test','operator','unused',true)");
 const writerToken='b'.repeat(64);await pool.query("INSERT INTO operator_sessions(token_hash,operator_id,expires_at) VALUES($1,'writer',now()+interval '1 hour')",[hash(writerToken)]);const writerCookie='bms_session='+writerToken;
 const registrationBody={...body,requestId:randomUUID(),draftId:undefined,caseId:undefined,confirmed:false,phone:'9999000090',lossAt:new Date('2026-11-27T12:00:00+05:30').getTime()};
 const registration=await api('/api/desk/reports',registrationBody,writerCookie);assert.equal(registration.status,201);assert.equal((await registration.json()).pendingConsent,true);
 assert.equal((await api('/api/desk/reports',registrationBody,writerCookie)).status,201,'Lost operator receipts replay without duplicating registration.');
 assert.deepEqual((await (await api('/api/desk/reports',undefined,writerCookie)).json()).reports,[],'Registration never silently grants operator access.');
});

test('long WhatsApp replies checkpoint every text part before speech, and resume a failed part',async t=>{
 const {deliverOutgoing}=require('../outgoing');const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'bms-text-parts-'));t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
 const body='word '.repeat(1900),job={id:99,recipient:'919999000000',body,language:'en',speech_requested:true,attempts:1};
 const sent=[],order=[];let fail=true;
 const pool={query:async(sql,args)=>{if(sql.includes('text_parts=$3')){job.text_message_id=args[1];job.text_parts=JSON.parse(args[2]);}if(sql.includes('media_id=$2'))job.media_id=args[1];return {rows:[]};}};
 const dependencies={graph:async(config,url,options)=>{const message=options.body;if(message.type==='text'){if(sent.length===1&&fail){fail=false;throw new Error('Temporary connection failure');}sent.push(message.text.body);order.push('text');}else order.push('audio');return {messages:[{id:'receipt-'+order.length}]};},synthesize:async()=>{order.push('synthesis');return Buffer.from('synthetic-mp3');},uploadAudio:async()=> 'media'};
 await assert.rejects(deliverOutgoing(pool,{dataDir,phoneId:'123'},job,dependencies),/Temporary/);
 assert.equal(job.text_parts.length,1);assert.equal(order.includes('synthesis'),false);
 await deliverOutgoing(pool,{dataDir,phoneId:'123'},job,dependencies);
 assert.equal(sent.join(''),body);assert.ok(sent.every(p=>p.length<=4096));assert.equal(order.indexOf('synthesis'),sent.length);assert.equal(order.at(-1),'audio');
});
