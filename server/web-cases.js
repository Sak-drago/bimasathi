'use strict';
const express=require('express');
const {randomBytes,createHash}=require('node:crypto');
const {transaction}=require('./db');
const {resolveToken,issueToken,authorize,actorId}=require('./access');
const {cookie}=require('./sessions');
const ws=require('./workspace');
const {saveEvidence}=require('./files');
const {fail}=require('./validation');
const {language}=require('./languages');
const claimForms=require('./claim-form');
const uuid=value=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value || '');
const digest=value=>createHash('sha256').update(value).digest('hex');
async function browserActor(client,req) {
    const record=await resolveToken(client,cookie(req,'bms_farmer'),'portal');
    const principal=record.principal.match(/^farmer:(.+)$/);if(!principal)throw fail('Open your private farmer session.',401);
    return {kind:'farmer',id:principal[1]};
}
function caseFields(report) {
    const fields={};
    if(report.crop)fields.crop=report.crop;if(report.village)fields.village=report.village;
    if(report.lossDate)fields.lossDate=report.lossDate;
    else if(report.loss_at)fields.lossDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(report.loss_at);
    if(report.area_acres){fields.area={value:report.area_acres,unit:'acres'};if(report.area_said){const literal=require('./conversation').parseArea(report.area_said);if(!literal)throw fail('Please give a verified unit: acres or hectares.');const acres=literal.value*(literal.unit==='hectares'?2.4710538147:1);if(Math.abs(acres-report.area_acres)>.00001)throw fail('Area and unit disagree. Please review them.');fields.area=literal;}}
    if(report.cause)fields.peril=report.cause;if(report.damage_pct)fields.damagePercent=report.damage_pct;
    if(report.farmer_name)fields.farmerName=report.farmer_name;
    if(report.story)fields.story=report.story;
    return fields;
}
async function recordCase(client,actor,input,report) {
    if(!uuid(input.requestId))throw fail('A stable request ID is required.');
    if(input.draftId&&!uuid(input.draftId))throw fail('Invalid draft ID.');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[input.draftId || input.requestId]);
    const fingerprint=digest(JSON.stringify({report,confirmed:input.confirmed===true,caseId:input.caseId || null,draftId:input.draftId || null}));
    const old=(await client.query('SELECT * FROM web_case_requests WHERE request_id=$1',[input.requestId])).rows[0];
    if(old) {const claim=await ws.getCase(client,old.case_id);const ownRegistration=actor.kind==='operator'&&old.principal===actorId(actor)&&!input.caseId;if(!ownRegistration)await authorize(client,actor,claim,'edit');if(old.payload_hash!==fingerprint)throw fail('This request changed. Review it and use a new request ID.',409);return {ref:claim.id,caseId:claim.id,state:'received',replayed:true,confirmed:ownRegistration?false:Boolean(claim.fields.confirmedAt),pendingConsent:ownRegistration};}
    const draft=input.draftId?(await client.query('SELECT * FROM web_case_drafts WHERE draft_id=$1',[input.draftId])).rows[0]:null;
    if(draft && (draft.principal!==actorId(actor) || input.caseId && draft.case_id!==input.caseId))throw fail('This draft is not available in this session.',403);
    let id=input.caseId || draft?.case_id;
    const operatorRegistration=!id && actor.kind==='operator';
    if(operatorRegistration && input.confirmed)throw fail('Only the farmer can confirm material facts.',403);
    if(!id)id=(await ws.makeCase(client,actor,{phone:report.phone ? `91${report.phone}` : undefined,name:report.farmer_name || 'Farmer',newCase:true,initialFields:operatorRegistration?caseFields(report):{}})).id;
    let claim=await ws.getCase(client,id,true);
    if(!operatorRegistration)await authorize(client,actor,claim,'edit');
    if((input.caseId || draft) && Number(input.version)!==claim.version)throw fail('The case changed. Refresh and review before saving.',409);
    const fields=caseFields(report);
    if(Object.keys(fields).length&&!operatorRegistration)await ws.apply(client,actor,claim,'edit',{fields,source:'Farmer/operator reviewed browser form'});
    claim=await ws.getCase(client,id,true);
    if(input.confirmed===true){await ws.apply(client,actor,claim,'confirm',{});}
    await client.query('INSERT INTO web_case_requests(request_id,principal,case_id,payload_hash) VALUES($1,$2,$3,$4)',[input.requestId,actorId(actor),id,fingerprint]);
    if(input.draftId&&!draft)await client.query('INSERT INTO web_case_drafts(draft_id,principal,case_id) VALUES($1,$2,$3)',[input.draftId,actorId(actor),id]);
    await client.query('UPDATE farmers SET active_case_id=$2 WHERE phone=$1',[claim.farmer_phone,id]);
    return {ref:id,caseId:id,state:'received',confirmed:input.confirmed===true,pendingConsent:operatorRegistration,version:(await ws.getCase(client,id)).version};
}
function installWebCases(app,pool,config,{validate}) {
    const limited=require('./intelligence-api').makeLimiter();const starts=new Map();
    app.post('/api/chat/session',async(req,res)=>{
        let result;
        try { const actor=await browserActor(pool,req);const farmer=(await pool.query('SELECT language,language_selected,active_case_id FROM farmers WHERE phone=$1',[actor.id])).rows[0];result={owner:actor.id,language:farmer.language_selected?farmer.language:null,caseId:farmer.active_case_id}; }
        catch(error) {
            if(error.status!==401)throw error;
            const now=Date.now(),key=req.socket.remoteAddress,list=(starts.get(key)||[]).filter(t=>now-t<3600000);if(list.length>=40)throw fail('Please wait before starting another browser session.',429);list.push(now);starts.set(key,list);
            result=await transaction(pool,async client=>{
                const actor={kind:'farmer',id:`web-${randomBytes(16).toString('hex')}`};
                const id=(await ws.makeCase(client,actor,{})).id;const claim=await ws.getCase(client,id);
                await client.query('UPDATE farmers SET active_case_id=$2 WHERE phone=$1',[actor.id,id]);
                const token=await issueToken(client,claim,'portal',actorId(actor),null,30*24*60);
                res.cookie('bms_farmer',token,{httpOnly:true,sameSite:'strict',secure:config.secureCookies,maxAge:30*86400000,path:'/'});
                return {owner:actor.id,caseId:id,language:null};
            });
        }
        res.json({...result,businessNumber:config.businessNumber});
    });
    app.get('/api/chat-reports',async(req,res)=>{const actor=await browserActor(pool,req);const cases=await ws.allowedCases(pool,actor);res.json({cases});});
    app.post('/api/chat/language',async(req,res)=>{const actor=await browserActor(pool,req);const selected=language(req.body.language);if(!selected)throw fail('Choose a supported language.');await pool.query('UPDATE farmers SET language=$2,language_selected=true WHERE phone=$1',[actor.id,selected.id]);res.json({language:selected.id});});
    // Browser and WhatsApp share the same claim state machine and case lock.
    app.post('/api/chat/claim-form',async(req,res)=>{
        const actor=await browserActor(pool,req);
        let text=String(req.body.text || '').trim();
        if(text.length>2000)throw fail('Keep each answer under 2,000 characters.');
        if(text&&req.body.voice===true&&config.aiEnabled&&config.sarvamKey){
            const id=req.body.caseId || (await pool.query('SELECT active_case_id FROM farmers WHERE phone=$1',[actor.id])).rows[0]?.active_case_id;
            ws.owner(actor,await ws.getCase(pool,id));
            text=await limited(actorId(actor),()=>claimForms.interpretVoice(pool,config,{caseId:id,sender:actor.id,payload:{type:'audio'}},text)).catch(()=>text);
        }
        const result=await transaction(pool,async client=>{
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[actor.id]);
            const farmer=(await client.query('SELECT * FROM farmers WHERE phone=$1 FOR UPDATE',[actor.id])).rows[0];
            const id=req.body.caseId || farmer.active_case_id;
            let claim=await ws.getCase(client,id,true);
            ws.owner(actor,claim);
            if(req.body.newCase===true){
                const form=await claimForms.getForm(client,claim.id);
                if(req.body.revision!==claimForms.revisionFor(claim,form)||farmer.active_case_id!==claim.id){
                    const active=await ws.getCase(client,farmer.active_case_id,true);
                    return {...await claimForms.browserStep(client,{actor,claim:active,farmer,config}),stale:true};
                }
                claim=await ws.getCase(client,(await ws.makeCase(client,actor,{newCase:true})).id,true);
                await client.query('UPDATE farmers SET active_case_id=$2 WHERE phone=$1',[actor.id,claim.id]);
            }
            return claimForms.browserStep(client,{actor,claim,farmer,text,expected:req.body.revision,config});
        });
        res.status(result.stale?409:200).set('Cache-Control','private, no-store').json(result);
    });
    app.post('/api/chat/claim-localize',async(req,res)=>{
        const actor=await browserActor(pool,req);
        const selected=language(req.body.language);
        if(!selected)throw fail('Choose a supported language.');
        if(!config.aiEnabled || !config.sarvamKey)throw require('./integrations').keyNotSet('Prompt translation',['SARVAM_API_KEY','AI_ENABLED=true']);
        const text=require('./validation').text(req.body.text,'Claim prompt',6000);
        const translated=await limited(actorId(actor),()=>require('./ai').localizeClaimPrompt(config,text,selected.id));
        res.set('Cache-Control','private, no-store').json({text:translated});
    });
    app.post('/api/chat/understand',async(req,res)=>{
        const actor=await browserActor(pool,req);const text=require('./validation').text(req.body.text,'Message',6000);
        const selected=language(req.body.language);if(!selected)throw fail('Choose a supported language.');
        // Keyless demo: the chat's local understanding handles this; say "not configured", not a server crash.
        if(!config.aiEnabled||!config.sarvamKey?.trim())return res.status(503).json({error:'Language model is not configured.',code:'MODEL_DISABLED'});
        let fields={};if(req.body.caseId){const claim=await ws.getCase(pool,req.body.caseId);await authorize(pool,actor,claim);fields=claim.fields;}
        const result=await limited(actorId(actor),()=>require('./ai').assist(config,{text,lang:selected.id,context:{surface:'Farmer browser chat. Propose literal fields only; final readback confirms them.',fields}}));
        res.json(result);
    });
    app.get('/api/chat-reports/:id',async(req,res)=>{const actor=await browserActor(pool,req);res.json(await ws.bundle(pool,actor,req.params.id));});
    app.post('/api/chat-reports',async(req,res)=>{
        const actor=await browserActor(pool,req),report=validate(req.body);
        res.status(201).json(await transaction(pool,client=>recordCase(client,actor,req.body,report)));
    });
    app.post('/api/chat-reports/:id/evidence',express.raw({type:()=>true,limit:'25mb'}),async(req,res)=>{
        const actor=await browserActor(pool,req),requestId=req.query.requestId;
        if(!uuid(requestId))throw fail('An upload request ID is required.');
        const hash=digest(req.body);
        const result=await transaction(pool,async client=>{
            if(req.query.flow==='claim')await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[actor.id]);
            const claim=await ws.getCase(client,req.params.id,true);await authorize(client,actor,claim,'evidence');
            let form,farmer;
            if(req.query.flow==='claim'){
                ws.owner(actor,claim);
                form=await claimForms.getForm(client,claim.id);
                farmer=(await client.query('SELECT * FROM farmers WHERE phone=$1',[actor.id])).rows[0];
            }
            const old=(await client.query('SELECT * FROM web_evidence_requests WHERE request_id=$1',[requestId])).rows[0];
            if(old){if(old.case_id!==claim.id||old.payload_hash!==hash)throw fail('Upload changed; choose the file again.',409);return {id:old.evidence_id,replayed:true,
                ...(farmer?{step:await claimForms.browserStep(client,{actor,claim,farmer,config})}:{})};}
            if(farmer){
                const upload=await claimForms.uploadContext(client,claim,actor);
                if(!upload?.uploadPurpose||upload.uploadPurpose!==req.query.purpose||req.query.revision!==claimForms.revisionFor(claim,form))throw fail('The claim step changed. Select the file type again before uploading.',409);
                if(upload.uploadPurpose==='crop_photo'&&!req.get('content-type')?.startsWith('image/'))throw fail('Crop photos must be images. Choose Crop proof to upload a PDF.');
            }
            const saved=await saveEvidence(client,config,claim,actor,req.body,req.get('content-type')?.split(';')[0],{filename:req.query.filename || 'Farmer upload',purpose:req.query.purpose,view:req.query.view || 'other',deviceCapture:req.query.origin==='camera',capturedAt:req.query.origin==='camera'?req.query.capturedAt:null});
            await client.query('INSERT INTO web_evidence_requests VALUES($1,$2,$3,$4,now())',[requestId,claim.id,saved.id,hash]);
            const step=farmer?await claimForms.browserStep(client,{actor,claim,farmer,config,response:await claimForms.proofSaved(client,claim,form,req.query.purpose)}):undefined;
            return {id:saved.id,metadata:saved.metadata,analysis:saved.analysis,step};
        });res.status(201).json(result);
    });
    app.post('/api/chat-reports/:id/connect',async(req,res)=>{
        const actor=await browserActor(pool,req);const claim=await ws.getCase(pool,req.params.id);ws.owner(actor,claim);
        if(!actor.id.startsWith('web-'))return res.json({connected:true,caseId:claim.id});
        const token=await issueToken(pool,claim,'connect',actorId(actor),null,30);
        res.json({url:`https://wa.me/${String(config.businessNumber).replace(/\D/g,'')}?text=${encodeURIComponent(`CONNECT ${token}`)}`,expiresInMinutes:30});
    });
}
async function connectWhatsApp(client,sender,token) {
    const record=await resolveToken(client,token,'connect');
    const claim=await ws.getCase(client,record.case_id,true);
    if(!/^web-[a-f0-9]{32}$/.test(claim.farmer_phone)||record.principal!==`farmer:${claim.farmer_phone}`)throw fail('This draft is already connected or the link expired.',409);
    const previous=claim.farmer_phone;
    await client.query('UPDATE cases SET farmer_phone=$2,version=version+1,updated_at=now() WHERE id=$1',[claim.id,sender]);
    await client.query(`UPDATE claim_forms SET state=jsonb_set(state,'{finalVersion}',to_jsonb($2::integer)) WHERE case_id=$1
        AND state ? 'documentId' AND state->>'finalVersion'=$3::text`,[claim.id,claim.version+1,claim.version]);
    await client.query('UPDATE access_tokens SET principal=$2 WHERE case_id=$1 AND principal=$3',[claim.id,`farmer:${sender}`,`farmer:${previous}`]);
    await client.query('UPDATE web_case_drafts SET principal=$2 WHERE case_id=$1 AND principal=$3',[claim.id,`farmer:${sender}`,`farmer:${previous}`]);
    await client.query("UPDATE access_tokens SET revoked_at=now() WHERE case_id=$1 AND purpose='connect'",[claim.id]);
    await client.query(`UPDATE farmers p SET active_case_id=$2,claim_profile=w.claim_profile || p.claim_profile,
        language=CASE WHEN p.language_selected THEN p.language ELSE w.language END,
        language_selected=(p.language_selected OR w.language_selected)
        FROM farmers w WHERE p.phone=$1 AND w.phone=$3`,[sender,claim.id,previous]);
    await ws.audit(client,claim,{kind:'farmer',id:sender},'browser_connected',{previous:'Browser draft',caseId:claim.id});
    return ws.getCase(client,claim.id,true);
}
module.exports={installWebCases,browserActor,caseFields,recordCase,connectWhatsApp};
