'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Pool}=require('pg'),sharp=require('sharp');
const {LANGUAGES,languageCommand,detectTextLanguage}=require('../languages');
const {payload,interaction}=require('../interactive');
const {needsAI,prepareIncomingAI}=require('../incoming-ai');
const {deliverOutgoing}=require('../outgoing');
const {migrate,transaction,claimJob}=require('../db');
const {acceptWebhook,processMessage}=require('../service');
const {saveEvidence}=require('../files');
const {authorizeEvidence,automaticReadingAllowed}=require('../evidence-policy');
const {buildDocument}=require('../reports');
const ws=require('../workspace');
const {issueToken}=require('../access');
const {createApp}=require('../index');

test('all 11 explicit language choices and script detection preserve the agreed language set',()=>{
 const examples={hi:'मेरी फसल बारिश में खराब हुई',en:'My wheat crop was damaged',bn:'বৃষ্টিতে আমার ধান ফসল নষ্ট হয়েছে',gu:'વરસાદથી મારા ખેતરમાં પાકને નુકસાન થયું',kn:'ಮಳೆಯಿಂದ ನನ್ನ ಹೊಲದ ಬೆಳೆ ಹಾಳಾಗಿದೆ',mr:'माझ्या शेतात पिकाचे नुकसान झाले आहे',pa:'ਮੀਂਹ ਨਾਲ ਮੇਰੀ ਫਸਲ ਖਰਾਬ ਹੋ ਗਈ',ta:'மழையால் எனது வயலில் பயிர் சேதம் ஏற்பட்டது',te:'వర్షం వల్ల నా పొలంలో పంట దెబ్బతింది',ml:'മഴയിൽ എന്റെ കൃഷി നശിച്ചു പോയി',od:'ବର୍ଷାରେ ମୋର ଫସଲ ନଷ୍ଟ ହୋଇଗଲା'};
 for(const lang of LANGUAGES){assert.equal(languageCommand(lang.name)?.id,lang.id);assert.equal(languageCommand('Please speak '+lang.english)?.id,lang.id);assert.equal(detectTextLanguage(examples[lang.id]),lang.id);assert.equal(needsAI('LANGUAGE '+lang.id),false);}
 assert.equal(detectTextLanguage('1.5 acres'),undefined);assert.equal(languageCommand('The Marathi policy says to change the crop after harvest and continue with the next question in the form'),undefined);
 assert.equal(detectTextLanguage('meri fasal barish se kharab ho gayi'),'hi');
 assert.equal(needsAI('LANGUAGES 2'),false);
});

test('generic crop words across languages cannot become a specific crop fact',()=>{
 const {field}=require('../validation'),{validateResult}=require('../ai');
 for(const value of ['crop','फसल','পাক','પાક','ಬೆಳೆ','ಹೊಲದ ಬೆಳೆ','पिकाचे','ਫਸਲ','பயிர்','పంట','കൃഷി','ଫସଲ']){
   assert.throws(()=>field('crop',value),/name the crop/);
   const result=validateResult({reply:'Which crop?',command:'',navigation:'',fields:[{key:'crop',value:'Wheat',quote:value}],citations:[],uncertainties:[]},value);assert.equal(result.fields.crop,undefined);
 }
 assert.equal(field('crop','गेहूँ'),'गेहूँ');assert.equal(field('crop','Wheat'),'Wheat');
});

test('regional digits, area units, unknown policy answers and short confirmations work without AI',()=>{
 const {parseArea,normalizeDate}=require('../conversation'),{unknownPolicy}=require('../locale-values'),{command}=require('../commands');
 for(const unit of ['acres','एकड़','একর','એકર','ಎಕರೆ','एकर','ਏਕੜ','ஏக்கர்','ఎకరాలు','ഏക്കർ','ଏକର'])assert.deepEqual(parseArea('1.5 '+unit),{value:1.5,unit:'acres'});
 for(const value of ['૧.૫ એકર','೧.೫ ಎಕರೆ','୧.୫ ଏକର','১.৫ একর'])assert.deepEqual(parseArea(value),{value:1.5,unit:'acres'});
 for(const word of ['UNKNOWN','नहीं पता','জানি না','ખબર નથી','ಗೊತ್ತಿಲ್ಲ','माहित नाही','ਪਤਾ ਨਹੀਂ','தெரியாது','తెలియదు','അറിയില്ല','ଜଣା ନାହିଁ'])assert.equal(unknownPolicy(word),true);
 for(const value of ['yes','हाँ','হ্যাঁ','હા','ಹೌದು','होय','ਹਾਂ','ஆம்','అవును','അതെ','ହଁ']){assert.equal(command(value),'confirm');assert.equal(command(value+' but this area may be wrong'),null);}
 assert.equal(normalizeDate('૨૦૨૬-૧૧-૨૭'),'2026-11-27');assert.equal(parseArea('2 bigha'),null);assert.equal(parseArea('half the crop'),null);
});

test('AI cannot convert a quoted local unit or invent a date from relative words',()=>{
 const {validateResult}=require('../ai');
 const check=(key,value,quote)=>validateResult({reply:'Please clarify.',command:'',navigation:'',fields:[{key,value,quote}],citations:[],uncertainties:[]},quote).fields;
 assert.equal(check('area','1.5 acres','2 bigha').area,undefined);assert.equal(check('area','3 acres','1.5 acres').area,undefined);assert.equal(check('area','1.5 hectares','1.5 acres').area,undefined);
 assert.equal(check('lossDate','2026-11-27','yesterday').lossDate,undefined);assert.equal(check('lossDate','2026-11-26','2026-11-27').lossDate,undefined);
 assert.deepEqual(check('area','1.5 acres','affected 1.5 acres of wheat').area,{value:1.5,unit:'acres'});assert.equal(check('lossDate','2026-11-27','2026-11-27').lossDate,'2026-11-27');
});

test('native WhatsApp lists paginate all languages, use stable IDs and obey Graph payload limits',async()=>{
 const claim={id:'CLM-12345678',farmer_phone:'owner',step:'story'},actor={id:'owner',kind:'farmer'};
 const pages=await Promise.all(['LANGUAGES','LANGUAGES 2'].map(input=>interaction(null,{actor,claim,input})));
 assert.equal(pages[0].rows.length,10);assert.equal(pages[1].rows.length,3);
 assert.equal(new Set(pages.flatMap(p=>p.rows.filter(r=>r.id.startsWith('LANGUAGE ')).map(r=>r.id))).size,11);
 for(const language of LANGUAGES)for(const item of [...pages,await interaction(null,{actor,claim,input:'MENU'}),await interaction(null,{actor,claim,input:'MENU 2'}),await interaction(null,{actor,claim,input:'PROOFS'}),await interaction(null,{actor,claim,input:'anything'})]){
   const p=payload(item,'Synthetic response',language.id);assert.ok(p.body.text.length<=1024);
   if(p.type==='list'){assert.ok(p.action.button.length<=20);assert.ok(p.action.sections[0].rows.length<=10);for(const row of p.action.sections[0].rows){assert.ok(row.title.length<=24);assert.ok(row.title.length>0);assert.ok(row.id.length<=200);}}
   else for(const b of p.action.buttons)assert.ok(b.reply.title.length<=20);
 }
 const helperMenu=await interaction(null,{actor:{id:'helper'},claim,input:'MENU'});assert.equal(helperMenu.rows.some(r=>r.id==='PORTAL'),false);
});

test('interactive delivery survives audio failure without repeating a native menu or long text',async t=>{
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'bms-menu-test-'));t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
 for(const length of [70,1500]){
  const job={id:length,recipient:'919999000001',body:'x'.repeat(length),language:'en',speech_requested:true,attempts:1,payload:{interactive:{kind:'buttons',prompt:'Your next step',buttons:[{id:'FORM',title:'Fill details'}]}}};
  const sent=[],pool={query:async(sql,args)=>{for(const key of ['text_message_id','interactive_message_id','media_id','speech_path'])if(sql.includes(key+'=$2'))job[key]=args[1];return {rows:[]};}};let failed=false;
  const deps={synthesize:async()=>Buffer.from('synthetic MP3'),uploadAudio:async()=>'media-id',graph:async(c,r,{body})=>{sent.push(body.type);if(body.type==='audio'&&!failed){failed=true;throw Object.assign(new Error('temporary'),{code:'META_503'});}return {messages:[{id:'receipt-'+sent.length}]};}};
  await assert.rejects(deliverOutgoing(pool,{dataDir,phoneId:'1'},job,deps),{code:'META_503'});await deliverOutgoing(pool,{dataDir,phoneId:'1'},job,deps);
  assert.equal(sent.filter(x=>x==='interactive').length,1);assert.equal(sent.filter(x=>x==='text').length,length>1024?1:0);assert.equal(sent.filter(x=>x==='audio').length,2);
 }
});

test('full guided WhatsApp form, confirmations, evidence classification and separate ID consent',{skip:process.env.RUN_DB_TESTS!=='1'},async t=>{
 const schema='bms_test_'+randomUUID().replace(/-/g,'');const admin=new Pool({connectionString:process.env.DATABASE_URL});await admin.query('CREATE SCHEMA '+schema);
 const pool=new Pool({connectionString:process.env.DATABASE_URL,options:'-c search_path='+schema});
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'bms-journey-test-'));
 t.after(async()=>{await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();await fs.rm(dataDir,{recursive:true,force:true});});await migrate(pool);
 const owner={kind:'farmer',id:'919999000071'},helper={kind:'farmer',id:'919999000072'};
 const config={dataDir,phoneId:'123',publicUrl:'https://example.invalid',operatorPassword:'synthetic-long-password-for-qa',appSecret:'synthetic',verifyToken:'synthetic',secureCookies:false,aiEnabled:true,sarvamKey:'synthetic-do-not-call',speechOutputEnabled:false};let seq=0;
 async function chat(text,media){const m={id:'journey-'+(++seq),sender:owner.id,phoneId:'123',text,type:media?'image':'text',displayName:'Synthetic farmer'};await acceptWebhook(pool,{messages:[m],statuses:[]},config);const job=await claimJob(pool,'inbox');await processMessage(pool,job,text,media,'',config);return(await pool.query('SELECT * FROM outbox WHERE source_id=$1',[m.id])).rows[0];}
 await chat('BIMASATHI');await chat('English');
 for(const command of ['MENU','MENU 2','MENU 3','DOCUMENTS','LANGUAGES','LANGUAGES 2']){const out=await chat(command);assert.ok(out.payload.interactive);assert.deepEqual((await pool.query('SELECT fields FROM cases WHERE farmer_phone=$1',[owner.id])).rows[0].fields,{});}
 let reply=await chat('FORM');assert.match(reply.body,/Describe your crop loss/);
 let id=(await pool.query('SELECT active_case_id FROM farmers WHERE phone=$1',[owner.id])).rows[0].active_case_id;
 for(const text of ['Rain affected the field yesterday.','Wheat','Synthetic village, Test district'])await chat(text);
 assert.match((await chat('yesterday')).body,/YYYY-MM-DD|date/i);assert.equal((await ws.getCase(pool,id)).fields.lossDate,undefined);
 await chat('2026-11-27');assert.match((await chat('2 bigha')).body,/acres|hectares/);assert.equal((await ws.getCase(pool,id)).fields.area,undefined);
 await chat('1.5 acres');await chat('UNKNOWN');let c=await ws.getCase(pool,id);assert.equal(c.step,'review');assert.equal(c.fields.policy,null);assert.equal(c.fields.confirmedAt,null);
 const job={id:'not-persisted',sender:owner.id,payload:{type:'text'}};assert.equal(await prepareIncomingAI(pool,config,job,'Wheat crop damaged'),undefined);
 reply=await chat('REVIEW');const button=reply.payload.interactive.buttons.find(b=>b.id.startsWith('APPROVE ACTION '));assert.ok(button);
 await transaction(pool,db=>ws.apply(db,owner,c,'edit',{fields:{crop:'Maize'},source:'Synthetic correction'}));assert.match((await chat(button.id)).body,/changed|fresh|expired/i);assert.equal((await ws.getCase(pool,id)).fields.confirmedAt,null);
 reply=await chat('REVIEW');await chat(reply.payload.interactive.buttons[0].id);assert.ok((await ws.getCase(pool,id)).fields.confirmedAt);
 reply=await chat('EDIT');assert.ok(reply.payload.interactive.rows.some(r=>r.id==='EDIT area'));
 await chat('EDIT area');await chat('2 acres');c=await ws.getCase(pool,id);assert.equal(c.step,'review');assert.equal(c.fields.area.value,2);assert.equal(c.fields.confirmedAt,null);
 reply=await chat('REVIEW');await chat(reply.payload.interactive.buttons[0].id);assert.ok((await ws.getCase(pool,id)).fields.confirmedAt);
 await chat('EDIT policy');await chat('SYNTHETIC-POLICY-123');c=await ws.getCase(pool,id);assert.equal(c.step,'review');assert.equal(c.fields.policy,'SYNTHETIC-POLICY-123');assert.equal(c.fields.confirmedAt,null);
 reply=await chat('REVIEW');await chat(reply.payload.interactive.buttons[0].id);assert.ok((await ws.getCase(pool,id)).fields.confirmedAt);
 await chat('PROOFS');await chat('UPLOAD identity');const image=await sharp({create:{width:80,height:80,channels:3,background:'#050505'}}).png().toBuffer();reply=await chat('',{buffer:image,mimeType:'image/png'});assert.ok(reply.payload.interactive.rows.some(r=>/identity/.test(r.id)));
 const file=(await pool.query('SELECT * FROM evidence WHERE case_id=$1',[id])).rows[0];assert.equal(file.metadata.purpose,'identity');assert.equal(file.metadata.extractedText,'');assert.equal(automaticReadingAllowed(file),false);assert.deepEqual(await fs.readFile(path.join(dataDir,file.relative_path)),image);assert.equal(file.sha256,createHash('sha256').update(image).digest('hex'));
 const act=async(actor,action,payload)=>transaction(pool,async db=>ws.apply(db,actor,await ws.getCase(db,id,true),action,payload));
 const access=await act(owner,'consent',{kind:'helper',grantee:helper.id,scopes:['read','edit','evidence','documents'],days:2});await act(owner,'consent_decide',{id:access.consentId,state:'approved'});
 c=await ws.getCase(pool,id);await assert.rejects(authorizeEvidence(pool,helper,c,file),/permission|access|scope|consent/i);
 await act(owner,'evidence_note',{id:file.id,text:'PRIVATE-ID-SOURCE'});let b=await ws.bundle(pool,helper,id);assert.equal(b.evidence[0].restricted,true);assert.doesNotMatch(JSON.stringify(b),/PRIVATE-ID-SOURCE/);assert.equal(b.auditIntegrity,true);
 await assert.rejects(act(helper,'evidence_classify',{id:file.id,purpose:'crop_proof'}),/permission|access|scope|consent/i);
 await assert.rejects(act(owner,'evidence_classify',{id:file.id,purpose:'crop_proof'}),/restricted classification/i);
 assert.doesNotMatch(buildDocument('evidence',await ws.bundle(pool,owner,id)).content,/PRIVATE-ID-SOURCE/);
 const expanded=await act(owner,'consent',{kind:'helper',grantee:helper.id,scopes:['read','evidence','documents','identity'],days:2});await act(owner,'consent_decide',{id:expanded.consentId,state:'approved'});
 await authorizeEvidence(pool,helper,await ws.getCase(pool,id),file);assert.equal((await ws.bundle(pool,helper,id)).evidence[0].metadata.notes[0].text,'PRIVATE-ID-SOURCE');await act(owner,'consent_decide',{id:expanded.consentId,state:'revoked'});await assert.rejects(authorizeEvidence(pool,helper,await ws.getCase(pool,id),file));
 await chat('UPLOAD crop_proof');await chat('',{buffer:image,mimeType:'image/png'});const second=(await pool.query('SELECT * FROM evidence WHERE case_id=$1 ORDER BY created_at,id',[id])).rows[1];assert.equal(second.metadata.purpose,'crop_proof');assert.ok(second.analysis.duplicateOf);assert.ok(second.analysis.flags.some(f=>/dark/.test(f)));assert.equal(automaticReadingAllowed(second),true);
 await act(owner,'document_review',{id:second.id,kind:'crop_proof',page:'1',passage:'Synthetic crop record',legible:true,fields:{},requirements:[]});assert.equal((await ws.bundle(pool,owner,id)).evidence[1].metadata.reviewState,'human_reviewed');
 const other=await transaction(pool,db=>ws.makeCase(db,helper,{name:'Other synthetic farmer'}));assert.notEqual(other.id,id);assert.match((await chat('OPEN '+other.id)).body,/not available/);
 const server=createApp(pool,config).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));const base='http://127.0.0.1:'+server.address().port;
 async function cookie(actor){const token=await issueToken(pool,await ws.getCase(pool,id),'portal','farmer:'+actor.id);const response=await fetch(base+'/api/portal/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});assert.equal(response.status,200);return response.headers.get('set-cookie').split(';')[0];}
 const ownCookie=await cookie(owner),helperCookie=await cookie(helper);
 const original=await fetch(base+'/api/evidence/'+file.id,{headers:{cookie:ownCookie}});assert.equal(original.status,200);assert.deepEqual(Buffer.from(await original.arrayBuffer()),image);
 assert.equal((await fetch(base+'/api/evidence/'+file.id,{headers:{cookie:helperCookie}})).status,403);
 const deniedAI=await fetch(base+'/api/cases/'+id+'/assistant',{method:'POST',headers:{cookie:ownCookie,'Content-Type':'application/json'},body:JSON.stringify({text:'Read this ID',evidenceId:file.id,language:'en'})});assert.equal(deniedAI.status,400);
 const before=(await pool.query('SELECT count(*) FROM evidence')).rows[0].count;
 assert.equal((await fetch(base+'/api/cases/'+id+'/evidence?purpose=identity',{method:'POST',headers:{cookie:helperCookie,'Content-Type':'image/png'},body:image})).status,403);
 assert.equal((await fetch(base+'/api/cases/'+id+'/evidence?purpose=crop_photo',{method:'POST',headers:{cookie:ownCookie,'Content-Type':'image/jpeg'},body:image})).status,400);
 assert.equal((await pool.query('SELECT count(*) FROM evidence')).rows[0].count,before);
});
