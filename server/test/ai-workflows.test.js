'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {Pool}=require('pg');
const {migrate,transaction}=require('../db');
const ws=require('../workspace');
const flow=require('../ai-workflows');
const {acceptWebhook,processMessage}=require('../service');
const {createApp}=require('../index');
const {issueToken,hash}=require('../access');
const {deliverOutgoing}=require('../outgoing');

test('WhatsApp delivery resumes after an audio-send failure without repeating text or speech generation',async t=>{
    const directory=await fs.mkdtemp(path.join(os.tmpdir(),'bms-outgoing-test-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
    const job={id:7,recipient:'919999000001',body:'Synthetic reply',language:'en',speech_requested:true,attempts:1};
    const pool={query:async(sql,args)=>{
        if(sql.includes('speech_path=$2'))job.speech_path=args[1];
        if(sql.includes('media_id=$2'))job.media_id=args[1];
        if(sql.includes('text_message_id=$2'))job.text_message_id=args[1];
        if(sql.includes("status='sent'"))job.status='sent';return {rows:[]};
    }};
    let textSends=0,audioSends=0,synthesis=0,uploads=0;
    const deps={synthesize:async()=>{synthesis++;return Buffer.from('ID3-synthetic');},uploadAudio:async()=>{uploads++;return '444';},graph:async(config,resource,{body})=>{
        if(body.type==='text'){textSends++;return {messages:[{id:'text-receipt'}]};}
        if(++audioSends===1)throw Object.assign(new Error('Transient synthetic failure'),{code:'META_503'});
        return {messages:[{id:'audio-receipt'}]};
    }};
    await assert.rejects(deliverOutgoing(pool,{dataDir:directory,phoneId:'123'},job,deps),{code:'META_503'});
    await deliverOutgoing(pool,{dataDir:directory,phoneId:'123'},job,deps);
    assert.equal(textSends,1);assert.equal(audioSends,2);assert.equal(synthesis,1);assert.equal(uploads,1);assert.equal(job.status,'sent');
});

test('AI candidates preserve originals, require scoped acceptance, reject stale context, and work across authenticated HTTP and WhatsApp', {skip:process.env.RUN_DB_TESTS!=='1'},async t=>{
    const schema=`bms_test_${randomUUID().replace(/-/g,'')}`;assert.match(schema,/^bms_test_[a-f0-9]+$/);
    const admin=new Pool({connectionString:process.env.DATABASE_URL});await admin.query(`CREATE SCHEMA ${schema}`);
    const pool=new Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${schema}`});
    t.after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});await migrate(pool);
    const directory=await fs.mkdtemp(path.join(os.tmpdir(),'bms-ai-test-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
    const owner={kind:'farmer',id:'919999000011'},other={kind:'farmer',id:'919999000012'};
    const made=await transaction(pool,c=>ws.makeCase(c,owner,{name:'Synthetic farmer'})),id=made.id;
    await transaction(pool,c=>ws.makeCase(c,other,{name:'Other synthetic farmer'}));
    const config={phoneId:'123',graphVersion:'v27.0',operatorPassword:'synthetic-long-password-for-tests',dataDir:directory,
        publicUrl:'',secureCookies:false,voiceEnabled:true,speechOutputEnabled:true,aiEnabled:true,sarvamKey:'synthetic-only',sarvamChatModel:'sarvam-105b'};
    const result={reply:'Check wheat.',command:'',navigation:'',fields:{crop:'Wheat'},quotes:{crop:'wheat'},citations:[],uncertainties:[]};
    let c=await ws.getCase(pool,id);
    const s=await transaction(pool,client=>flow.proposeAI(client,owner,config,{caseId:id,text:'My wheat was damaged.',result,snapshotVersion:c.version}));
    assert.deepEqual((await ws.getCase(pool,id)).fields,{});
    await assert.rejects(transaction(pool,client=>flow.acceptAI(client,other,s.id)),/unavailable/);
    await transaction(pool,client=>flow.acceptAI(client,owner,s.id));
    c=await ws.getCase(pool,id);assert.equal(c.fields.crop,'Wheat');assert.equal(c.fields.story,'My wheat was damaged.');assert.equal(c.fields.confirmedAt,null);
    assert.equal((await pool.query('SELECT source_type,confirmed_at FROM case_fields WHERE case_id=$1 AND key=\'crop\'',[id])).rows[0].source_type,'ai_candidate');
    const stale=await transaction(pool,client=>flow.proposeAI(client,owner,config,{caseId:id,text:'wheat',result,snapshotVersion:c.version}));
    await pool.query('UPDATE cases SET version=version+1 WHERE id=$1',[id]);
    await assert.rejects(transaction(pool,client=>flow.acceptAI(client,owner,stale.id)),/expired|changed/);
    await assert.rejects(transaction(pool,client=>flow.proposeAI(client,owner,config,{caseId:id,text:'wheat',result,snapshotVersion:c.version})),/changed/);
    // The same WhatsApp pathway stages candidates; accepting never confirms them.
    await pool.query("UPDATE farmers SET bot_active_until=now()+interval '24 hours',active_case_id=$2 WHERE phone=$1",[owner.id,id]);
    let seq=0;
    async function send(text,plan){const job={id:`ai-test-${++seq}`,sender:owner.id,phoneId:'123',type:'text',text};await acceptWebhook(pool,{messages:[job],statuses:[]},config);const row=(await pool.query('SELECT * FROM inbox WHERE id=$1',[job.id])).rows[0];await processMessage(pool,row,text,undefined,'',config,plan);return (await pool.query('SELECT * FROM outbox WHERE source_id=$1',[job.id])).rows[0];}
    await send('BIMASATHI');await send('LANGUAGE en');
    c=await ws.getCase(pool,id);
    const reply=await send('My village is Synthetic Hamlet.',{caseId:id,version:c.version,text:'My village is Synthetic Hamlet.',result:{...result,fields:{village:'Synthetic Hamlet'},quotes:{village:'Synthetic Hamlet'}}});
    assert.match(reply.body,/ACCEPT AI/);assert.equal(reply.speech_requested,true);assert.equal((await ws.getCase(pool,id)).fields.village,undefined);
    await send('ACCEPT AI');c=await ws.getCase(pool,id);assert.equal(c.fields.village,'Synthetic Hamlet');assert.equal(c.fields.confirmedAt,null);
    // Live HTTP routes use synthetic provider responses and isolated DB records.
    const originalFetch=global.fetch;global.fetch=async(url,options)=>{
        if(String(url)==='https://api.sarvam.ai/v1/chat/completions')return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({...result,command:'NONE',navigation:'NONE',fields:[{key:'crop',value:'Wheat',quote:'wheat'}]})}}]}));
        if(String(url).includes('googleapis.com'))throw new Error('No Google request is permitted in the Sarvam runtime.');
        if(String(url).startsWith('https://api.sarvam.ai/text-to-speech'))return new Response(JSON.stringify({audios:[Buffer.from('ID3-synthetic').toString('base64')]}));
        return originalFetch(url,options);
    };t.after(()=>{global.fetch=originalFetch;});
    const server=createApp(pool,config).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
    const base=`http://127.0.0.1:${server.address().port}`;
    const token=await issueToken(pool,c,'portal',`farmer:${owner.id}`,null,60),cookie=`bms_farmer=${token}`;
    const headers={cookie,'Content-Type':'application/json'};
    assert.equal((await fetch(`${base}/api/voice/capabilities`)).status,401);
    assert.equal((await fetch(`${base}/api/voice/capabilities`,{headers:{cookie}})).status,200);
    const aiResponse=await fetch(`${base}/api/cases/${id}/assistant`,{method:'POST',headers,body:JSON.stringify({text:'My wheat was damaged.',language:'en'})});assert.equal(aiResponse.status,200);
    const staged=await aiResponse.json();assert.equal(staged.fields.crop,'Wheat');assert.equal(staged.requiresConfirmation,true);
    const audio=await fetch(`${base}/api/voice/speak`,{method:'POST',headers,body:JSON.stringify({text:'Synthetic readback',language:'en'})});assert.equal(audio.status,200);assert.match(audio.headers.get('content-type'),/audio\/mpeg/);
    const capture=await issueToken(pool,c,'capture',`farmer:${owner.id}`,null,30);
    assert.equal((await fetch(`${base}/api/capture/${capture}/voice/capabilities`)).status,200);
    await pool.query('UPDATE access_tokens SET revoked_at=now() WHERE token_hash=$1',[hash(capture)]);
    assert.ok((await fetch(`${base}/api/capture/${capture}/voice/capabilities`)).status>=400);
});
