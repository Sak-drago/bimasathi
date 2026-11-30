'use strict';
const express=require('express');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {transaction}=require('./db');
const ws=require('./workspace');
const {authorize,actorId,newOperator,resolveToken}=require('./access');
const {saveEvidence}=require('./files');
const {renderPdf}=require('./reports');
const {prepareBatch,approveBatch,eligibility}=require('./followups');
const {requestAccess}=require('./chat-workflows');
const v=require('./validation');
const {installVoiceRoutes}=require('./intelligence-api');
async function documentBytes(pool, doc) {
    if(doc.kind!=='claim_form')return renderPdf(doc);
    const pdf=(await pool.query('SELECT bytes FROM claim_form_pdfs WHERE document_id=$1',[doc.id])).rows[0];
    if(!pdf)throw v.fail('Claim form unavailable. Return to WhatsApp to prepare a new draft.',404);
    return pdf.bytes;
}
function requireRole(actor,roles=['admin']) {
    if(actor.kind!=='operator'||!actor.verified||actor.disabled||!roles.includes(actor.role)) throw v.fail('This action requires an authorized staff role.',403);
}
async function tokenActor(pool,record) {
    const [kind,id]=record.principal.split(':');
    if(kind==='farmer') return {kind,id};
    const o=(await pool.query('SELECT id,role,verified,disabled FROM operators WHERE id=$1',[id])).rows[0];
    if(!o) throw v.fail('Account unavailable.',403);return {...o,kind:'operator'};
}
function installPublicWorkspace(app,pool,config) {
    for(const [route,purpose] of [['/api/capture/:token/voice','capture'],['/api/shared-document/:token/voice','document']]) {
        installVoiceRoutes(app,route,config,async req=>{
            const record=await resolveToken(pool,req.params.token,purpose);const actor=await tokenActor(pool,record);
            await authorize(pool,actor,await ws.getCase(pool,record.case_id),purpose==='capture'?'evidence':'read');return actor;
        });
    }
    app.get('/api/capture/:token',async(req,res)=>{
        const record=await resolveToken(pool,req.params.token,'capture');const actor=await tokenActor(pool,record);const claim=await ws.getCase(pool,record.case_id);
        await authorize(pool,actor,claim,'evidence');res.json({caseId:claim.id,views:['wide','close','boundary'],expiresAt:record.expires_at});
    });
    app.post('/api/capture/:token',express.raw({type:()=>true,limit:'25mb'}),async(req,res)=>{
        const record=await resolveToken(pool,req.params.token,'capture');const actor=await tokenActor(pool,record);
        const saved=await transaction(pool,async client=>{
            const claim=await ws.getCase(client,record.case_id,true);
            return saveEvidence(client,config,claim,actor,req.body,req.get('content-type')?.split(';')[0],{
                filename:'Guided field capture',view:req.query.view || 'other',deviceCapture:req.query.camera==='true',capturedAt:req.query.capturedAt || null});
        });res.status(201).json(saved);
    });
    app.get('/api/shared-document/:token',async(req,res)=>{
        const record=await resolveToken(pool,req.params.token,'document');const actor=await tokenActor(pool,record);const claim=await ws.getCase(pool,record.case_id);
        await authorize(pool,actor,claim);
        const doc=(await pool.query('SELECT * FROM case_documents WHERE id=$1 AND case_id=$2',[record.resource_id,record.case_id])).rows[0];
        if(!doc) throw v.fail('Document unavailable.',404);
        res.set('Cache-Control','private, no-store');
        if(req.query.pdf==='true') {res.type('application/pdf').set('Content-Disposition',`attachment; filename="${claim.id}-${doc.kind}-DRAFT.pdf"`).send(await documentBytes(pool,doc));}
        else res.json({document:doc});
    });
}
function filterCases(cases,query) {
    let list=cases;const q=String(query.q || '').toLowerCase();
    if(q) list=list.filter(c=>[c.id,c.display_name,c.fields.crop,c.fields.village,c.status].join(' ').toLowerCase().includes(q));
    if(query.queue==='urgent') list=list.filter(c=>c.fields.reportingRule?.deadline && new Date(c.fields.reportingRule.deadline).getTime()-Date.now()<86400000 && !c.official_submitted && c.status!=='Closed');
    if(query.queue==='missing') list=list.filter(c=>!c.fields.confirmedAt||!c.fields.policy||c.task_kinds?.includes('document'));
    if(query.queue==='submission') list=list.filter(c=>c.fields.confirmedAt && c.status==='Draft');
    if(query.queue==='survey') list=list.filter(c=>c.status==='Survey pending'||c.task_kinds?.includes('survey'));
    if(query.queue==='rejected') list=list.filter(c=>c.status==='Rejected');
    if(query.queue==='payment') list=list.filter(c=>c.status==='Payment recorded'||c.payment_issue||c.task_kinds?.includes('payment'));
    if(query.queue==='stalled') list=list.filter(c=>c.status!=='Closed' && Date.now()-new Date(c.updated_at)>7*86400000);
    if(query.queue==='closed') list=list.filter(c=>c.status==='Closed');
    return list;
}
function installWorkspaceApi(app,pool,config) {
    app.get('/api/cases',async(req,res)=>{
        const allowed=await ws.allowedCases(pool,req.actor);const ids=allowed.map(c=>c.id);
        const summaries=(await pool.query(`SELECT c.id,
            EXISTS(SELECT 1 FROM case_events e WHERE e.case_id=c.id AND e.verified AND e.kind IN ('submission','acknowledgement')) AS official_submitted,
            EXISTS(SELECT 1 FROM case_events e WHERE e.case_id=c.id AND e.kind='payment_issue') AS payment_issue,
            ARRAY(SELECT DISTINCT t.kind FROM case_tasks t WHERE t.case_id=c.id AND t.state='open') AS task_kinds
            FROM cases c WHERE c.id=ANY($1::text[])`,[ids])).rows;
        const cases=filterCases(allowed.map(c=>({...c,...summaries.find(s=>s.id===c.id)})),req.query);
        res.json({cases:cases.map(c=>({...c,farmer_phone:req.actor.kind==='farmer'?c.farmer_phone:v.mask(c.farmer_phone)}))});
    });
    app.post('/api/cases',async(req,res)=>res.status(201).json(await transaction(pool,c=>ws.makeCase(c,req.actor,req.body))));
    app.get('/api/cases/:id',async(req,res)=>res.json(await ws.bundle(pool,req.actor,req.params.id)));
    app.post('/api/cases/:id/preview',async(req,res)=>res.json(await transaction(pool,c=>ws.preview(c,req.actor,req.params.id,req.body.action,req.body.payload || {}))));
    app.post('/api/actions/:id/confirm',async(req,res)=>res.json(await ws.commit(pool,req.actor,req.params.id)));
    app.post('/api/cases/:id/link',async(req,res)=>res.json(await transaction(pool,async client=>{
        const claim=await ws.getCase(client,req.params.id);const purpose=req.body.purpose || 'capture';
        if(!['capture','document','portal'].includes(purpose)) throw v.fail('Choose a supported private link.');
        if(purpose==='portal') ws.owner(req.actor,claim);
        if(purpose==='document' && !(await client.query('SELECT id FROM case_documents WHERE id=$1 AND case_id=$2',[req.body.documentId,claim.id])).rowCount) throw v.fail('Document not found.',404);
        return {url:await ws.portalLink(client,req.actor,claim,config,purpose,req.body.documentId || null)};
    })));
    app.post('/api/cases/:id/evidence',express.raw({type:()=>true,limit:'25mb'}),async(req,res)=>res.status(201).json(await transaction(pool,async client=>{
        const claim=await ws.getCase(client,req.params.id,true);
        const mime=req.get('content-type')?.split(';')[0];
        const metadata={filename:req.query.filename,view:req.query.view,purpose:req.query.purpose,
            capturedAt:req.query.capturedAt,deviceCapture:req.query.camera==='true'};
        const {requestId}=req.query;
        if(requestId===undefined)return saveEvidence(client,config,claim,req.actor,req.body,mime,metadata);
        if(typeof requestId!=='string'||!/^\p{ASCII_Hex_Digit}{8}(?:-\p{ASCII_Hex_Digit}{4}){3}-\p{ASCII_Hex_Digit}{12}$/u.test(requestId)||!Buffer.isBuffer(req.body))
            throw v.fail('A valid upload request and file are required.');
        await authorize(client,req.actor,claim,'evidence');
        if(metadata.purpose==='identity'&&!(req.actor.kind==='farmer'&&req.actor.id===claim.farmer_phone))
            await authorize(client,req.actor,claim,'identity');
        const fingerprint=createHash('sha256').update(JSON.stringify([mime,metadata])).update(req.body).digest('hex');
        const old=(await client.query('SELECT * FROM web_evidence_requests WHERE request_id=$1',[requestId])).rows[0];
        if(old){
            if(old.case_id!==claim.id||old.payload_hash!==fingerprint)throw v.fail('This upload changed. Choose the photo again.',409);
            return {id:old.evidence_id,replayed:true};
        }
        const saved=await saveEvidence(client,config,claim,req.actor,req.body,mime,metadata);
        await client.query('INSERT INTO web_evidence_requests(request_id,case_id,evidence_id,payload_hash) VALUES($1,$2,$3,$4)',
            [requestId,claim.id,saved.id,fingerprint]);
        return saved;
    })));
    app.get('/api/evidence/:id',async(req,res)=>{
        const record=(await pool.query('SELECT * FROM evidence WHERE id=$1',[req.params.id])).rows[0];if(!record) throw v.fail('Evidence not found.',404);
        const claim=await ws.getCase(pool,record.case_id);await require('./evidence-policy').authorizeEvidence(pool,req.actor,claim,record);
        const file=path.resolve(config.dataDir,record.relative_path);
        if(!file.startsWith(path.resolve(config.dataDir)+path.sep)) throw v.fail('Invalid file path.',400);
        const inline=req.query.inline==='true'&&record.mime_type.startsWith('image/');
        res.set('Content-Disposition',inline?'inline':'attachment').type(record.mime_type).sendFile(file);
    });
    app.get('/api/documents/:id/pdf',async(req,res)=>{
        const doc=(await pool.query('SELECT * FROM case_documents WHERE id=$1',[req.params.id])).rows[0];if(!doc) throw v.fail('Document not found.',404);
        await authorize(pool,req.actor,await ws.getCase(pool,doc.case_id));
        res.type('application/pdf').set('Cache-Control','private, no-store').set('Content-Disposition',`attachment; filename="${doc.case_id}-${doc.kind}-v${doc.revision}-DRAFT.pdf"`).send(await documentBytes(pool,doc));
    });
    app.post('/api/access-request',async(req,res)=>{
        const caseId=v.text(req.body.caseId,'Case ID',30).toUpperCase();
        if(req.actor.kind==='operator'&&!req.actor.verified) throw v.fail('Operator verification required.',403);
        const id=await transaction(pool,c=>requestAccess(c,req.actor,caseId,req.actor.kind==='farmer'?'helper':'operator',req.actor.id));
        res.json({requested:true,message:'The farmer must approve from their own WhatsApp account or private portal.'});
    });
    app.get('/api/operators',async(req,res)=>{
        const admin=req.actor.kind==='operator'&&req.actor.role==='admin';
        const rows=(await pool.query(`SELECT id,name,organization,role,verified,disabled${admin?',email':''} FROM operators ${admin?'':'WHERE verified AND NOT disabled'} ORDER BY name`)).rows;
        res.json({operators:rows});
    });
    app.post('/api/operators',async(req,res)=>{requireRole(req.actor);res.status(201).json({id:await newOperator(pool,req.body)});});
    app.post('/api/operators/:id',async(req,res)=>{
        requireRole(req.actor);if(req.params.id===req.actor.id && (req.body.disabled||req.body.verified!==true||req.body.role!=='admin')) throw v.fail('Keep your administrator account enabled and verified.');
        if(!['admin','supervisor','operator','readonly'].includes(req.body.role)) throw v.fail('Choose a role.');
        await pool.query('UPDATE operators SET role=$2,verified=$3,disabled=$4 WHERE id=$1',[req.params.id,req.body.role,req.body.verified===true,req.body.disabled===true]);
        res.json({ok:true});
    });
    app.get('/api/rules',async(req,res)=>res.json({rules:(await pool.query('SELECT * FROM field_rules ORDER BY created_at DESC')).rows}));
    app.post('/api/rules',async(req,res)=>{
        requireRole(req.actor,['admin','supervisor']);const p=req.body;const id=randomUUID();
        const from=v.date(p.effectiveFrom,'Effective from',true).slice(0,10),to=v.date(p.effectiveTo,'Effective to',true).slice(0,10);
        if(from>to) throw v.fail('Effective end must follow the start.');
        const hours=p.hours===''||p.hours===null?null:Number(p.hours);if(hours!==null&&(!Number.isInteger(hours)||hours<=0||hours>8760)) throw v.fail('Enter a valid reporting-hour rule or leave it blank.');
        await pool.query(`INSERT INTO field_rules(id,title,scheme,state,season,crop,peril,stage,hours,route,source_url,source_passage,effective_from,effective_to,verified_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,[id,v.text(p.title,'Rule title',200),...['scheme','state','season','crop','peril','stage'].map(k=>v.text(p[k],k,150)),hours,
            v.text(p.route,'Official route',1000),v.url(p.sourceUrl),v.text(p.passage,'Source passage',4000),from,to,req.actor.id]);
        res.status(201).json({id});
    });
    app.get('/api/analytics',async(req,res)=>{
        const cases=await ws.allowedCases(pool,req.actor);const ids=cases.map(c=>c.id);
        const events=(await pool.query('SELECT * FROM case_events WHERE case_id=ANY($1::text[])',[ids])).rows;
        const tasks=(await pool.query('SELECT * FROM case_tasks WHERE case_id=ANY($1::text[])',[ids])).rows;
        const statuses={};for(const c of cases) statuses[c.status]=(statuses[c.status]||0)+1;
        const verified=events.filter(e=>e.verified);
        const lags=[];for(const c of cases){const sub=verified.find(e=>e.case_id===c.id&&e.kind==='submission');const ack=verified.find(e=>e.case_id===c.id&&e.kind==='acknowledgement');if(sub&&ack) lags.push(Math.max(0,new Date(ack.source_at)-new Date(sub.source_at))/3600000);}
        res.json({total:cases.length,statuses,unconfirmed:cases.filter(c=>!c.fields.confirmedAt).length,unknownPolicy:cases.filter(c=>!c.fields.policy).length,
            openTasks:tasks.filter(t=>t.state==='open').length,overdueTasks:tasks.filter(t=>t.state==='open'&&t.due_at&&new Date(t.due_at)<new Date()).length,
            verifiedSubmissions:verified.filter(e=>e.kind==='submission').length,verifiedPayments:verified.filter(e=>e.kind==='payment').length,
            unverifiedEvents:events.length-verified.length,averageAcknowledgementHours:lags.length?lags.reduce((a,b)=>a+b,0)/lags.length:null,
            workload:cases.reduce((acc,c)=>{const key=c.assigned_operator || 'Unassigned';acc[key]=(acc[key]||0)+1;return acc;},{}),
            caveat:'Only cases you may access are counted. Outcomes are source-verified human records; no success-rate or payout prediction is inferred.'});
    });
    app.post('/api/batches/preview',async(req,res)=>res.json(await transaction(pool,c=>prepareBatch(c,req.actor,req.body))));
    app.post('/api/batches/:id/approve',async(req,res)=>res.json(await approveBatch(pool,req.actor,req.params.id)));
    app.get('/api/incidents',async(req,res)=>{
        const allowed=await ws.allowedCases(pool,req.actor);const ids=allowed.map(c=>c.id);
        const rows=(await pool.query(`SELECT i.*,count(ic.case_id)::integer AS independent_cases FROM incidents i LEFT JOIN incident_cases ic ON ic.incident_id=i.id
            LEFT JOIN cases c ON c.id=ic.case_id LEFT JOIN farmers f ON f.phone=c.farmer_phone
            WHERE f.preferences->>'community'='true' OR ic.case_id IS NULL GROUP BY i.id ORDER BY i.created_at DESC LIMIT 100`)).rows;
        const staff=req.actor.kind==='operator';
        res.json({incidents:rows.filter(i=>staff||i.independent_cases>=3).map(i=>({...i,independent_cases:i.independent_cases<3?'Fewer than 3':i.independent_cases})),
            privacy:'Only opt-in independent cases are counted. Farmer views suppress clusters below three cases. No names or neighbouring case details are shared.'});
    });
    app.post('/api/incidents',async(req,res)=>{
        requireRole(req.actor,['admin','supervisor']);const p=req.body;const id=randomUUID();
        await pool.query('INSERT INTO incidents(id,title,region,event_date,source_url,description,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
            [id,v.text(p.title,'Title',200),v.text(p.region,'Region',200),v.date(p.eventDate,'Event date').slice(0,10),v.url(p.sourceUrl),v.text(p.description,'Description',3000),actorId(req.actor)]);
        res.status(201).json({id});
    });
    app.post('/api/incidents/:id/link',async(req,res)=>res.json(await transaction(pool,async client=>{
        const claim=await ws.getCase(client,req.body.caseId,true);await authorize(client,req.actor,claim,'manage');
        if(!claim.preferences.community) throw v.fail('Farmer community-awareness opt-in is required.');
        await client.query('INSERT INTO incident_cases(incident_id,case_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.params.id,claim.id]);
        await ws.audit(client,claim,req.actor,'incident_linked',{incidentId:req.params.id});return {ok:true};
    })));
    app.post('/api/commands',async(req,res)=>{
        const instruction=v.text(req.body.instruction,'Instruction',1000);const cases=await ws.allowedCases(pool,req.actor);const lower=instruction.toLowerCase();let result;
        const nav=lower.match(/^(?:go to|open|show)\s+(intake|evidence|documents|tasks|timeline|permissions|appeals|survey|payment|audit|analytics|incidents|settings)$/u);
        const explicit=instruction.match(/CLM-[A-F0-9]{8}/iu);
        if(nav) result={type:'navigate',target:nav[1]};
        else if(/urgent|deadline|आज|जरूरी/u.test(lower)) result={type:'filter',queue:'urgent',q:''};
        else if(/missing|incomplete|बाकी/u.test(lower)) result={type:'filter',queue:'missing',q:''};
        else if(/stalled|delayed|अटका/u.test(lower)) result={type:'filter',queue:'stalled',q:''};
        else if(/analytics|statistics/u.test(lower)) result={type:'navigate',target:'analytics'};
        else if(/undo|generate.*pack|prepare.*appeal|change (?:the )?(?:crop|area|date|village)/u.test(lower)) {
            const id=explicit?.[0].toUpperCase() || req.body.caseId;
            if(!id) throw v.fail('Select an explicit case before changing it.');
            let action,payload;
            const edit=instruction.match(/change (?:the )?(crop|area|date|village) to (.+?)(?: in CLM-[A-F0-9]{8})?$/iu);
            if(edit) {action='edit';payload={key:edit[1].toLowerCase()==='date'?'lossDate':edit[1].toLowerCase(),value:edit[2],source:'Operator command'};}
            else if(/undo/u.test(lower)) {action='undo';payload={};}
            else {action='document';payload={kind:/appeal/u.test(lower)?'appeal':'pack'};}
            result={type:'proposal',proposal:await transaction(pool,c=>ws.preview(c,req.actor,id,action,payload))};
        } else {
            const search=explicit?.[0] || instruction.replace(/^(?:open|show|find)\s+/iu,'').replace(/(?:'s)?\s+latest case$/iu,'').trim();
            const matches=cases.filter(c=>[c.id,c.display_name,c.fields.farmerName,c.fields.village].join(' ').toLowerCase().includes(search.toLowerCase()));
            result=matches.length===1?{type:'open',caseId:matches[0].id}:{type:'matches',matches:matches.map(c=>({id:c.id,name:c.display_name,crop:c.fields.crop})),message:matches.length?'Choose a matching case. No edit was made.':'No supported command or matching accessible case. Try “show urgent cases”, “go to evidence” or “open CLM-…”.'};
        }
        await pool.query('INSERT INTO command_receipts(id,actor,instruction,result) VALUES($1,$2,$3,$4)',[randomUUID(),actorId(req.actor),instruction,result]);
        res.json(result);
    });
}
module.exports={installPublicWorkspace,installWorkspaceApi,filterCases,requireRole};
