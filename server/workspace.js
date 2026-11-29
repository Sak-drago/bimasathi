'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { transaction } = require('./db');
const { authorize, actorId, issueToken } = require('./access');
const v = require('./validation');
const { checklist } = require('./case-workflows');

const SCOPES = ['read','edit','evidence','tasks','documents','manage','identity'];
const ACTIONS = {
    edit: 'edit', confirm: 'edit', note: 'edit', task: 'tasks', task_update: 'tasks',
    evidence_note: 'evidence', evidence_withdraw: 'evidence', document: 'documents', document_approve: 'documents',
    event: 'edit', handover: 'manage', close: 'manage', reopen: 'manage', feedback: 'read',
    consent: 'read', consent_decide: 'read', preferences: 'read', corroboration: 'evidence',
    rule_apply: 'manage', undo: 'edit', intake: 'edit',
    share_approve: 'read',
    document_review: 'documents', evidence_classify:'evidence',
};
function canonical(value) {
    if(Array.isArray(value)) return value.map(canonical);
    if(value && typeof value==='object') return Object.fromEntries(Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>[key,canonical(value[key])]));
    return value;
}
function digest(value) { return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }
function materialHash(fields) { return digest(Object.fromEntries(v.MATERIAL.filter(key=>key!=='damagePercent'||Object.hasOwn(fields,key)).map(key=>[key,fields[key]===undefined?null:fields[key]]))); }
async function getCase(client, id, lock = false) {
    const found = await client.query(`SELECT c.*,f.display_name,f.language,f.preferences FROM cases c JOIN farmers f ON f.phone=c.farmer_phone WHERE c.id=$1${lock ? ' FOR UPDATE OF c' : ''}`, [id]);
    if (!found.rowCount) throw v.fail('Case not found.', 404);
    return found.rows[0];
}
async function audit(client, claim, actor, action, details = {}, sourceId = null) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [claim.id]);
    const previous = (await client.query('SELECT entry_hash FROM audit_events WHERE case_id=$1 AND entry_hash IS NOT NULL ORDER BY id DESC LIMIT 1', [claim.id])).rows[0]?.entry_hash || '';
    const entry = { caseId: claim.id, actor: actorId(actor), action, details, previous };
    await client.query('INSERT INTO audit_events(case_id,source_id,action,details,actor,previous_hash,entry_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [claim.id,sourceId,action,details,entry.actor,previous,digest(entry)]);
}
async function allowedCases(client, actor) {
    if (actor.kind === 'operator' && (!actor.verified || actor.disabled)) return [];
    return (await client.query(`SELECT c.*,f.display_name,f.language,f.preferences FROM cases c JOIN farmers f ON f.phone=c.farmer_phone
        WHERE ($1='farmer' AND c.farmer_phone=$2) OR EXISTS(SELECT 1 FROM case_consents a WHERE a.case_id=c.id AND a.grantee=$2
        AND a.kind=$3 AND a.state='approved' AND a.expires_at>now() AND (a.scopes ? 'read' OR a.scopes ? 'manage')) ORDER BY c.updated_at DESC LIMIT 500`,
    [actor.kind,actor.id,actor.kind === 'farmer' ? 'helper' : 'operator'])).rows;
}
async function bundle(client, actor, id) {
    const claim = await getCase(client,id); await authorize(client,actor,claim);
    const fields=await client.query('SELECT * FROM case_fields WHERE case_id=$1 ORDER BY key',[id]);
    const evidence=await client.query('SELECT id,case_id,mime_type,sha256,created_at,metadata,analysis,uploaded_by,withdrawn_at FROM evidence WHERE case_id=$1 ORDER BY created_at,id',[id]);
    for(let i=0;i<evidence.rows.length;i++)if(evidence.rows[i].metadata?.purpose==='identity'||evidence.rows[i].metadata?.classificationPending){
        const ep=require('./evidence-policy');try{await ep.authorizeEvidence(client,actor,claim,evidence.rows[i]);}catch{evidence.rows[i]=ep.restrictedRecord(evidence.rows[i]);}
    }
    const tasks=await client.query('SELECT * FROM case_tasks WHERE case_id=$1 ORDER BY state,due_at NULLS LAST,created_at',[id]);
    const events=await client.query('SELECT * FROM case_events WHERE case_id=$1 ORDER BY source_at DESC,created_at DESC',[id]);
    const documents=await client.query('SELECT * FROM case_documents WHERE case_id=$1 ORDER BY created_at DESC',[id]);
    const consents=await client.query('SELECT * FROM case_consents WHERE case_id=$1 ORDER BY created_at DESC',[id]);
    const log=await client.query('SELECT * FROM audit_events WHERE case_id=$1 ORDER BY id',[id]);
    const operator=await client.query('SELECT id,name,organization,role FROM operators WHERE id=$1',[claim.assigned_operator]);
    const flags = v.contradictions(claim.fields);
    for(const file of evidence.rows.filter(e=>!e.withdrawn_at && e.metadata.documentReview?.kind==='policy')) {
        const reviewed=file.metadata.documentReview.fields || {};
        for(const key of ['crop','season','parcel']) if(reviewed[key] && claim.fields[key] && String(reviewed[key]).toLowerCase()!==String(claim.fields[key]).toLowerCase()) flags.push(`Policy source mismatch: ${key}. Review the cited original; no eligibility determination has been made.`);
        if(reviewed.insuredArea && claim.fields.area && v.contradictions({insuredArea:reviewed.insuredArea,area:claim.fields.area}).length) flags.push('Affected area exceeds the policy area transcribed from the source. Clarify with the official record.');
    }
    let previous = ''; let integrity = true;
    for (const item of log.rows.filter(item => item.entry_hash)) {
        const actual = digest({caseId:id,actor:item.actor,action:item.action,details:item.details,previous:item.previous_hash});
        if (item.previous_hash !== previous || actual !== item.entry_hash) integrity = false;
        previous = item.entry_hash;
    }
    const official = events.rows.filter(event => event.verified);
    const pending = tasks.rows.filter(task => task.state === 'open');
    return { claim, fields: fields.rows, evidence: evidence.rows, tasks: tasks.rows, events: events.rows, documents: documents.rows,
        consents: actor.kind==='farmer'&&actor.id===claim.farmer_phone ? consents.rows : consents.rows.filter(c=>c.grantee===actor.id), audit: log.rows.map(row=>evidence.rows.some(e=>(e.metadata?.purpose==='identity'||e.metadata?.classificationPending)&&e.id===row.details?.id)?{...row,details:{id:row.details.id,restricted:true,note:'Sensitive evidence details are available only in the restricted original.'}}:row), auditIntegrity: integrity, assignedOperator: operator.rows[0] || null,
        flags, checklist: checklist(claim,evidence.rows.filter(e=>!e.withdrawn_at).length,claim.language),
        summary: { lastOfficialUpdate: official[0]?.source_at || null, lastSource: official[0]?.source || null,
            nextAction: pending[0]?.title || 'Review details and verify the applicable official reporting route.',
            stale: !official[0] || Date.now()-new Date(official[0].source_at)>7*86400000,
            submitted: official.some(e=>['submission','acknowledgement'].includes(e.kind)),
            acknowledged: official.some(e=>e.kind==='acknowledgement') } };
}
async function makeCase(client, actor, input) {
    if(actor.kind==='operator'&&(!actor.verified||actor.disabled))throw v.fail('Operator verification is required.',403);
    if (actor.kind !== 'farmer' && !['admin','supervisor','operator'].includes(actor.role)) throw v.fail('Registration is not allowed.',403);
    const phone = actor.kind === 'farmer' ? actor.id : String(input.phone || '').replace(/\D/g,'');
    if (!/^\d{8,15}$/.test(phone) && !(actor.kind==='farmer' && /^web-[a-f0-9]{32}$/.test(phone))) throw v.fail('Enter a valid international phone number.');
    const existing = (await client.query('SELECT id FROM cases WHERE farmer_phone=$1 AND status<>\'Closed\' ORDER BY updated_at DESC',[phone])).rows;
    if (existing.length && !input.newCase) return {existing: existing.map(c=>c.id), message:'Existing case found. Open it, or explicitly choose a separate season/parcel case.'};
    await client.query('INSERT INTO farmers(phone,display_name) VALUES($1,$2) ON CONFLICT(phone) DO NOTHING',[phone, v.text(input.name || 'Farmer','Name',100)]);
    const id = `CLM-${randomUUID().slice(0,8).toUpperCase()}`;
    const initialFields={};for(const [key,value] of Object.entries(input.initialFields || {}))initialFields[key]=v.field(key,value);
    await client.query('INSERT INTO cases(id,farmer_phone,fields) VALUES($1,$2,$3)',[id,phone,initialFields]);
    for(const [key,value] of Object.entries(initialFields))await client.query("INSERT INTO case_fields(case_id,key,value,source_type,source_text,entered_by) VALUES($1,$2,$3,'registration','Unconfirmed intake at case registration',$4)",[id,key,JSON.stringify(value),actorId(actor)]);
    const claim = await getCase(client,id,true);
    if (actor.kind === 'operator') {
        await client.query(`INSERT INTO case_consents(id,case_id,kind,grantee,requested_by,scopes,expires_at) VALUES($1,$2,'operator',$3,$4,$5,now()+interval '7 days')`,
            [randomUUID(),id,actor.id,actorId(actor),JSON.stringify(['read','edit','evidence','tasks','documents'])]);
    }
    await audit(client,claim,actor,'case_registered',{phone:v.mask(phone),consentRequired:actor.kind==='operator'});
    return {id, pendingConsent:actor.kind==='operator'};
}
async function preview(client, actor, id, action, payload) {
    if (!ACTIONS[action]) throw v.fail('Unknown action.');
    const claim = await getCase(client,id); await authorize(client,actor,claim,ACTIONS[action]);
    // Farmer-only actions fail here, before a review dialog promises a change that confirm would refuse.
    if (FARMER_ONLY.has(action)) owner(actor,claim);
    if (JSON.stringify(payload).length > 50000) throw v.fail('Action is too large.');
    const proposalId = randomUUID();
    const summary = action==='confirm' ? `Confirm the material facts for ${claim.id}:\n${v.MATERIAL.map(key=>`${key}: ${claim.fields[key]===undefined?'Not recorded':typeof claim.fields[key]==='object'?JSON.stringify(claim.fields[key]):claim.fields[key]}`).join('\n')}\nThis confirms the account; it does not submit an official report.`
        : `${action.replace(/_/g,' ')} · ${claim.id}: ${Object.entries(payload).filter(([key])=>!['password','token'].includes(key)).map(([key,value])=>`${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`).join('; ').slice(0,4000)}`;
    await client.query('INSERT INTO action_proposals(id,case_id,actor,action,payload,summary,case_version) VALUES($1,$2,$3,$4,$5,$6,$7)',[proposalId,id,actorId(actor),action,payload,summary,claim.version]);
    return {id:proposalId, summary, action, caseId:id, version:claim.version, requiresConfirmation:true};
}
async function commit(pool, actor, proposalId) {
    return transaction(pool,async client=>{
        const proposal = (await client.query('SELECT * FROM action_proposals WHERE id=$1 FOR UPDATE',[proposalId])).rows[0];
        if (!proposal || proposal.actor!==actorId(actor)) throw v.fail('Action preview is unavailable.',404);
        if (proposal.committed_at) return {ok:true,caseId:proposal.case_id,alreadyCommitted:true};
        if (new Date(proposal.expires_at)<new Date()) throw v.fail('Preview expired. Please review again.',409);
        const claim = await getCase(client,proposal.case_id,true);
        if (claim.version!==proposal.case_version) throw v.fail('This case changed after your preview. Refresh and review again.',409);
        await authorize(client,actor,claim,ACTIONS[proposal.action]);
        const result = await apply(client,actor,claim,proposal.action,proposal.payload);
        await client.query('UPDATE action_proposals SET committed_at=now() WHERE id=$1',[proposalId]);
        return {ok:true,caseId:claim.id,...result};
    });
}
async function revision(client,claim,actor) {
    // Web edits use a null source ID; WhatsApp inbox sources retain their own revisions.
    await client.query('INSERT INTO case_revisions(case_id,source_id,previous_fields,previous_step) VALUES($1,NULL,$2,$3)',[claim.id,claim.fields,claim.step]);
}
async function event(client,claim,actor,kind,description,details={},source='Farmer statement',verified=false,proofId=null,sourceAt=new Date().toISOString()) {
    const id = randomUUID();
    await client.query('INSERT INTO case_events(id,case_id,kind,description,details,source,source_at,verified,proof_id,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [id,claim.id,kind,description,details,source,sourceAt,verified,proofId,actorId(actor)]);
    return id;
}
const FARMER_ONLY = new Set(['confirm','document_approve','share_approve','consent_decide','preferences','feedback']);
function owner(actor,claim) {
    if (actor.kind!=='farmer' || actor.id!==claim.farmer_phone) throw v.fail('The farmer must approve this from their own WhatsApp account or private portal.',403);
}
async function apply(client,actor,claim,action,p) {
    await authorize(client,actor,claim,ACTIONS[action] || 'read');
    let result = {};
    if (claim.status==='Closed' && !['reopen','feedback','consent_decide','preferences','document','note'].includes(action)) throw v.fail('Reopen the closed case before changing it.',409);
    if (action==='edit') {
        const values = p.fields && typeof p.fields==='object' && !Array.isArray(p.fields) ? p.fields : {[p.key]:p.value};
        const next = {...claim.fields};
        for (const [key,value] of Object.entries(values)) next[key]=v.field(key,value);
        const flags = v.contradictions(next); if (flags.length) throw v.fail(flags.join(' '));
        await revision(client,claim,actor);
        for (const [key] of Object.entries(values)) {
            await client.query(`INSERT INTO case_fields(case_id,key,value,source_type,source_text,source_id,entered_by)
              VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(case_id,key) DO UPDATE SET value=EXCLUDED.value,source_type=EXCLUDED.source_type,
              source_text=EXCLUDED.source_text,source_id=EXCLUDED.source_id,entered_by=EXCLUDED.entered_by,confirmed_at=NULL,confirmed_by=NULL`,
            [claim.id,key,JSON.stringify(next[key]),p.sourceType || (actor.kind==='farmer'?'farmer_statement':'operator_entry'),v.text(p.source || 'Direct entry','Source',1000),p.sourceId || null,actorId(actor)]);
        }
        next.confirmedAt=null; next.confirmedBy=null; next.submissionApprovedAt=null; next.submissionApprovedHash=null;
        await client.query("UPDATE case_documents SET state='superseded' WHERE case_id=$1 AND state='approved'",[claim.id]);
        const missing = [['crop','crop'],['village','village'],['lossDate','date'],['area','area']].find(([key])=>!next[key]);
        await client.query('UPDATE cases SET fields=$2,step=$3 WHERE id=$1',[claim.id,next,missing ? missing[1] : Object.hasOwn(next,'policy')?'review':'policy']);
        result.flags=[];
    } else if (action==='confirm') {
        owner(actor,claim);
        for (const key of ['crop','village','lossDate','area']) if (!claim.fields[key]) throw v.fail(`Confirm ${key} after entering it.`);
        const flags = v.contradictions(claim.fields); if (flags.length) throw v.fail(flags.join(' '));
        await revision(client,claim,actor);
        const fields={...claim.fields,confirmedAt:new Date().toISOString(),confirmedBy:actorId(actor)};
        await client.query('UPDATE case_fields SET confirmed_at=now(),confirmed_by=$2 WHERE case_id=$1',[claim.id,actorId(actor)]);
        await client.query("UPDATE cases SET fields=$2,step='complete' WHERE id=$1",[claim.id,fields]);
    } else if (action==='note' || action==='intake') {
        await event(client,claim,actor,action,v.text(p.text,'Note',6000),{original:p.original || p.text, interpretation:p.interpretation || ''},p.source || (actor.kind==='farmer'?'Farmer statement':'Operator observation'));
    } else if (action==='task') {
        const id=randomUUID(); const due=p.dueAt?v.date(p.dueAt,'Due date',true):null;
        if(p.kind==='renewal'&&!claim.preferences.retainProfile) throw v.fail('Farmer consent to retain a seasonal profile is required for renewal reminders.');
        if(p.ownerId && !(await client.query('SELECT id FROM operators WHERE id=$1 AND verified AND NOT disabled',[p.ownerId])).rowCount) throw v.fail('Choose an active verified operator.');
        await client.query('INSERT INTO case_tasks(id,case_id,kind,title,basis,due_at,next_reminder_at,owner_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8)',
            [id,claim.id,p.kind || 'followup',v.text(p.title,'Task',300),v.text(p.basis,'Task basis/source',1000),due,p.ownerId || null,actorId(actor)]);
        result.taskId=id;
    } else if (action==='task_update') {
        if(!['done','cancelled','snooze','open'].includes(p.state)) throw v.fail('Choose done, cancelled, snooze or open.');
        const due=p.state==='snooze'?v.date(p.dueAt,'Snooze until',true):null;
        if(due && new Date(due)<=new Date()) throw v.fail('Choose a future snooze time.');
        const changed=await client.query(`UPDATE case_tasks SET state=$3,completed_at=CASE WHEN $3='done' THEN now() ELSE NULL END,
          next_reminder_at=CASE WHEN $3='open' THEN $4::timestamptz ELSE next_reminder_at END,notified_at=NULL WHERE id=$1 AND case_id=$2 RETURNING id`,
            [p.id,claim.id,p.state==='snooze'?'open':p.state,due]);
        if(!changed.rowCount) throw v.fail('Task not found.',404);
    } else if (action==='evidence_note' || action==='evidence_withdraw') {
        const e=(await client.query('SELECT * FROM evidence WHERE id=$1 AND case_id=$2',[p.id,claim.id])).rows[0];
        if(!e) throw v.fail('Evidence not found.',404);
        await require('./evidence-policy').authorizeEvidence(client,actor,claim,e,'evidence');
        if(action==='evidence_withdraw') await client.query('UPDATE evidence SET withdrawn_at=now() WHERE id=$1',[e.id]);
        else {
            const notes=[...(e.metadata.notes || []),{text:v.text(p.text,'Annotation',2000),actor:actorId(actor),at:new Date().toISOString(),kind:p.kind || 'observation'}];
            const meta={...e.metadata,notes};
            if(p.view) { if(!['wide','close','boundary','document','other'].includes(p.view)) throw v.fail('Choose an evidence view.'); meta.view=p.view; }
            if(p.capturedAt) meta.reportedCaptureTime=v.date(p.capturedAt,'Farmer-reported capture date');
            if(p.review) { if(actor.kind!=='operator') throw v.fail('An operator must record an evidence review.',403); meta.review={...p.review,actor:actorId(actor),at:new Date().toISOString(),basis:'Human observation; not an official assessment'}; }
            await client.query('UPDATE evidence SET metadata=$2 WHERE id=$1',[e.id,meta]);
        }
    } else if(action==='evidence_classify'){
        const file=(await client.query('SELECT * FROM evidence WHERE id=$1 AND case_id=$2',[p.id,claim.id])).rows[0];if(!file)throw v.fail('Evidence not found.',404);
        const ep=require('./evidence-policy');await ep.authorizeEvidence(client,actor,claim,file,'evidence');
        const selected=ep.purpose(p.purpose,file.metadata.view);
        if(selected==='identity' && !(actor.kind==='farmer'&&actor.id===claim.farmer_phone))await authorize(client,actor,claim,'identity');
        if(file.metadata.purpose==='identity'&&selected!=='identity')throw v.fail('Identity proof keeps its restricted classification. Upload a separate non-sensitive source instead.');
        const metadata={...file.metadata,purpose:selected,classificationPending:false,reviewState:'unreviewed'};
        await client.query('UPDATE evidence SET metadata=$2 WHERE id=$1',[file.id,metadata]);
    } else if (action==='document_review') {
        const file=(await client.query('SELECT * FROM evidence WHERE id=$1 AND case_id=$2 AND withdrawn_at IS NULL',[p.id,claim.id])).rows[0];
        if(!file) throw v.fail('Choose an active source document from this case.');
        await require('./evidence-policy').authorizeEvidence(client,actor,claim,file,'documents');
        if(!['policy','query','rejection','receipt','land_record','crop_proof','identity','other'].includes(p.kind)) throw v.fail('Choose a document classification.');
        if(p.kind==='identity'&&!(actor.kind==='farmer'&&actor.id===claim.farmer_phone))await authorize(client,actor,claim,'identity');
        const passage=v.text(p.passage,'Exact source passage',6000);
        const extracted={};for(const [key,value] of Object.entries(p.fields || {})) extracted[key]=v.field(key,value);
        const requirements=Array.isArray(p.requirements)?p.requirements.slice(0,15).map(item=>({name:v.text(item.name,'Requested item',200),kind:v.text(item.kind || 'other','Item type',60),source:v.text(item.source,'Authorized source / basis',1000)})):[];
        const review={kind:p.kind,passage,page:p.page || '',legible:p.legible!==false,fields:extracted,requirements,actor:actorId(actor),at:new Date().toISOString(),method:'Human source review'};
        const meta={...file.metadata,reviewState:'human_reviewed',...(p.kind==='identity'?{purpose:'identity'}:{}),documentReview:review,documentReviewHistory:[...(file.metadata.documentReviewHistory || []),review]};
        await client.query('UPDATE evidence SET metadata=$2 WHERE id=$1',[file.id,meta]);
        const held=(await client.query('SELECT metadata FROM evidence WHERE case_id=$1 AND withdrawn_at IS NULL',[claim.id])).rows;
        for(const requirement of p.kind==='identity'?[]:requirements) {
            const matches=held.some(row=>row.metadata.documentReview?.kind===requirement.kind && row.metadata.documentReview.legible);
            if(!matches) {
                const title=`Obtain ${requirement.name}`;
                if(!(await client.query("SELECT id FROM case_tasks WHERE case_id=$1 AND title=$2 AND state='open'",[claim.id,title])).rowCount) {
                    await client.query(`INSERT INTO case_tasks(id,case_id,kind,title,basis,created_by) VALUES($1,$2,'document',$3,$4,$5)`,[randomUUID(),claim.id,title,`${requirement.source}; source passage: ${passage.slice(0,600)}`,actorId(actor)]);
                }
            }
        }
        if(['query','rejection'].includes(p.kind)) await event(client,claim,actor,p.kind==='query'?'official_query':'rejection',passage,{page:p.page || '',requirements},'Human-transcribed source document; official verification pending',false,file.id);
    } else if (action==='document') {
        const {buildDocument}=require('./reports');
        if(p.sourceEvidence && !(await client.query('SELECT id FROM evidence WHERE id=$1 AND case_id=$2',[p.sourceEvidence,claim.id])).rowCount) throw v.fail('Source document must belong to this case.');
        const current=await bundle(client,actor,claim.id);
        const built=buildDocument(p.kind,current,p);
        const version=(await client.query('SELECT COALESCE(max(revision),0)+1 AS revision FROM case_documents WHERE case_id=$1 AND kind=$2',[claim.id,p.kind])).rows[0].revision;
        const id=randomUUID();
        await client.query(`INSERT INTO case_documents(id,case_id,kind,title,content,revision,created_by,case_version,source_evidence)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,claim.id,p.kind,built.title,built.content,version,actorId(actor),claim.version,p.sourceEvidence || null]);
        await client.query('UPDATE case_documents SET material_hash=$2 WHERE id=$1',[id,materialHash(claim.fields)]);
        result.documentId=id;
    } else if (action==='document_approve') {
        owner(actor,claim);
        const doc=(await client.query('SELECT * FROM case_documents WHERE id=$1 AND case_id=$2 FOR UPDATE',[p.id,claim.id])).rows[0];
        if(!doc) throw v.fail('Document not found.',404);
        // Document generation itself increments the case version once.
        if(doc.state==='superseded'||doc.material_hash!==materialHash(claim.fields)) throw v.fail('Case details changed since this draft. Generate and review a fresh version.',409);
        await client.query("UPDATE case_documents SET state='approved',approved_by=$2 WHERE id=$1",[doc.id,actorId(actor)]);
    } else if (action==='share_approve') {
        owner(actor,claim);
        if(!claim.fields.confirmedAt) throw v.fail('Confirm material details before approving sharing.');
        const doc=(await client.query("SELECT id FROM case_documents WHERE id=$1 AND case_id=$2 AND state='approved' AND material_hash=$3",[p.id,claim.id,materialHash(claim.fields)])).rows[0];
        if(!doc) throw v.fail('Review and approve a current document first.');
        const recipient=v.text(p.recipient,'Official recipient/channel',500);
        await client.query('UPDATE cases SET fields=fields || $2::jsonb WHERE id=$1',[claim.id,JSON.stringify({submissionApprovedAt:new Date().toISOString(),submissionApprovedHash:materialHash(claim.fields),submissionRecipient:recipient})]);
    } else if (action==='event') {
        const kinds=['submission','acknowledgement','survey_requested','survey_scheduled','survey_missed','decision','payment','payment_issue','rejection','followup','official_query','closure'];
        if(!kinds.includes(p.kind)) throw v.fail('Choose an event type.');
        const source=v.text(p.source,'Source',1000); const at=v.date(p.sourceAt,'Source date');
        const verified=p.verified===true;
        if(p.proofId && !(await client.query('SELECT id FROM evidence WHERE id=$1 AND case_id=$2 AND withdrawn_at IS NULL',[p.proofId,claim.id])).rowCount) throw v.fail('Source proof must belong to this case.');
        if(verified) {
            if(actor.kind!=='operator' || !['admin','supervisor'].includes(actor.role)) throw v.fail('A supervisor must verify official-source evidence.',403);
            if(!p.proofId || !(await client.query('SELECT id FROM evidence WHERE id=$1 AND case_id=$2 AND withdrawn_at IS NULL',[p.proofId,claim.id])).rowCount) throw v.fail('Attach source evidence from this case before verifying an official event.');
            if(['submission','acknowledgement'].includes(p.kind) && !p.reference) throw v.fail('Enter the actual official reference.');
            if(p.kind==='submission' && (!claim.fields.submissionApprovedAt || claim.fields.submissionApprovedHash!==materialHash(claim.fields))) throw v.fail('Farmer approval to share the current reviewed pack is required.');
        }
        if(p.amount!==undefined && (!Number.isFinite(Number(p.amount)) || Number(p.amount)<0)) throw v.fail('Enter a non-negative recorded amount.');
        if(verified && p.reference && ['submission','acknowledgement'].includes(p.kind) && (await client.query("SELECT id FROM case_events WHERE case_id=$1 AND kind=$2 AND verified AND details->>'reference'=$3",[claim.id,p.kind,p.reference])).rowCount) throw v.fail('That official reference is already recorded for this case. Add a correction note instead of duplicating it.',409);
        const details={reference:p.reference || '',channel:p.channel || '',amount:p.amount===undefined?null:Number(p.amount),outcome:p.outcome || '',appointmentAt:p.appointmentAt?v.date(p.appointmentAt,'Appointment',true):null};
        await event(client,claim,actor,p.kind,v.text(p.description,'Description',3000),details,source,verified,p.proofId || null,at);
        const statuses={submission:'Submitted',acknowledgement:'Acknowledged',survey_scheduled:'Survey pending',rejection:'Rejected',payment:'Payment recorded',decision:'Decision recorded'};
        if(verified && statuses[p.kind]) await client.query('UPDATE cases SET status=$2 WHERE id=$1',[claim.id,statuses[p.kind]]);
    } else if (action==='handover') {
        const target=(await client.query('SELECT id,name FROM operators WHERE id=$1 AND verified AND NOT disabled',[p.operatorId])).rows[0];
        if(!target) throw v.fail('Choose an active verified operator.');
        const grant=(await client.query("SELECT id FROM case_consents WHERE case_id=$1 AND grantee=$2 AND kind='operator' AND state='approved' AND expires_at>now()",[claim.id,target.id])).rowCount;
        if(!grant && target.id!==actor.id) throw v.fail('Farmer consent for the receiving operator is required.');
        await client.query('UPDATE cases SET assigned_operator=$2 WHERE id=$1',[claim.id,target.id]);
        await event(client,claim,actor,'handover',v.text(p.summary,'Handover summary',3000),{operatorId:target.id},'Consented operator handover');
    } else if (action==='consent') {
        if(!['helper','operator'].includes(p.kind)) throw v.fail('Choose helper or operator consent.');
        const grantee=v.text(p.grantee,'Recipient',100);
        if(p.kind==='helper' && !/^\d{8,15}$/.test(grantee)) throw v.fail('Use an international WhatsApp number, digits only.');
        if(p.kind==='operator' && !(await client.query('SELECT id FROM operators WHERE id=$1 AND verified AND NOT disabled',[grantee])).rowCount) throw v.fail('Verified operator not found.');
        const scopes=p.scopes || ['read','evidence'];
        if(!Array.isArray(scopes) || !scopes.length || scopes.some(scope=>!SCOPES.includes(scope)) || (p.kind==='helper' && scopes.includes('manage'))) throw v.fail('Choose valid limited permissions. Helpers cannot manage official actions.');
        const days=Number(p.days || 7); if(!Number.isInteger(days) || days<1 || days>90) throw v.fail('Permission must expire in 1–90 days.');
        const id=randomUUID();
        await client.query('INSERT INTO case_consents(id,case_id,kind,grantee,requested_by,scopes,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+make_interval(days=>$7))',
            [id,claim.id,p.kind,grantee,actorId(actor),JSON.stringify(scopes),days]);
        result.consentId=id;
    } else if (action==='consent_decide') {
        owner(actor,claim); if(!['approved','denied','revoked'].includes(p.state)) throw v.fail('Choose approve, deny or revoke.');
        const consent=(await client.query('UPDATE case_consents SET state=$3,decided_at=now() WHERE id=$1 AND case_id=$2 AND expires_at>now() RETURNING *',[p.id,claim.id,p.state])).rows[0];
        if(!consent) throw v.fail('Permission request not found or expired.',404);
        if(p.state==='revoked') {
            await client.query('UPDATE access_tokens SET revoked_at=now() WHERE case_id=$1 AND principal=$2',[claim.id,`${consent.kind==='helper'?'farmer':'operator'}:${consent.grantee}`]);
            if(consent.kind==='operator') await client.query('UPDATE cases SET assigned_operator=NULL WHERE id=$1 AND assigned_operator=$2',[claim.id,consent.grantee]);
        }
    } else if (action==='preferences') {
        owner(actor,claim);
        const stored=(await client.query('SELECT preferences FROM farmers WHERE phone=$1 FOR UPDATE',[claim.farmer_phone])).rows[0]?.preferences;
        const prefs={quietStart:20,quietEnd:8,...stored};
        for(const key of ['reminders','weather','community','retainProfile','discreet','location']) if(p[key]!==undefined) prefs[key]=p[key]===true;
        for(const key of ['quietStart','quietEnd']) if(p[key]!==undefined) { const h=Number(p[key]); if(!Number.isInteger(h)||h<0||h>23) throw v.fail('Quiet hours must be 0–23.'); prefs[key]=h; }
        if(prefs.quietStart===prefs.quietEnd) throw v.fail('Choose different quiet-hour start/end times.');
        await client.query('UPDATE farmers SET preferences=$2 WHERE phone=$1',[claim.farmer_phone,prefs]);
        await audit(client,claim,actor,action,p);
        return {preferences:prefs};
    } else if (action==='corroboration') {
        if(!claim.preferences.location) throw v.fail('Farmer location consent is required before recording contextual location data.');
        const kind=p.kind; if(!['weather','satellite','location'].includes(kind)) throw v.fail('Choose weather, satellite or location.');
        await event(client,claim,actor,'corroboration',v.text(p.description,'Observation',2000),{kind,url:v.url(p.url),uncertainty:v.text(p.uncertainty,'Uncertainty/gaps',1000)},v.text(p.source,'Source',500),false,null,v.date(p.sourceAt,'Observation date'));
    } else if (action==='rule_apply') {
        const rule=(await client.query('SELECT * FROM field_rules WHERE id=$1',[p.id])).rows[0];
        if(!rule) throw v.fail('Verified rule not found.',404);
        for(const key of ['scheme','state','season','crop','peril','stage']) if(String(claim.fields[key] || '').toLowerCase()!==rule[key].toLowerCase()) throw v.fail(`Rule does not match confirmed ${key}.`);
        if(!claim.fields.confirmedAt || !claim.fields.lossDate || claim.fields.lossDate<rule.effective_from.toISOString().slice(0,10) || claim.fields.lossDate>rule.effective_to.toISOString().slice(0,10)) throw v.fail('Confirm matching case details and rule-effective dates.');
        const deadline=rule.hours?new Date(new Date(`${claim.fields.lossDate}T00:00:00+05:30`).getTime()+rule.hours*3600000).toISOString():null;
        await client.query('UPDATE cases SET fields=fields || $2::jsonb WHERE id=$1',[claim.id,JSON.stringify({reportingRule:{id:rule.id,title:rule.title,route:rule.route,sourceUrl:rule.source_url,passage:rule.source_passage,deadline,uncertainty:'Event time is not recorded; date-start calculation is conservative and needs confirmation.'}})]);
        if(!(await client.query("SELECT id FROM case_tasks WHERE case_id=$1 AND kind='intimation' AND state='open'",[claim.id])).rowCount) await client.query(`INSERT INTO case_tasks(id,case_id,kind,title,basis,due_at,next_reminder_at,created_by)
            VALUES($1,$2,'intimation',$3,$4,$5,$5,$6)`,[randomUUID(),claim.id,`Verify/report promptly through ${rule.route}`,`${rule.source_url}; ${rule.source_passage}; event time requires clarification`,deadline,actorId(actor)]);
    } else if (action==='close') {
        if(actor.kind==='farmer') owner(actor,claim);
        else {
            const outcome=(await client.query("SELECT id FROM case_events WHERE case_id=$1 AND verified AND kind IN ('decision','payment','closure')",[claim.id])).rowCount;
            if(!outcome) throw v.fail('A verified outcome or the farmer’s own closure request is required.');
        }
        await event(client,claim,actor,'closure',v.text(p.reason,'Closure reason',2000),{requestedBy:actorId(actor)},'Explicit closure request');
        await client.query("UPDATE cases SET status='Closed' WHERE id=$1",[claim.id]);
        await client.query("UPDATE case_tasks SET state='cancelled' WHERE case_id=$1 AND state='open'",[claim.id]);
    } else if (action==='reopen') {
        if(claim.status!=='Closed') throw v.fail('This case is already open.');
        await event(client,claim,actor,'reopened',v.text(p.reason,'Reason/new evidence',2000),{},'Authorized reopening');
        await client.query("UPDATE cases SET status='Draft' WHERE id=$1",[claim.id]);
    } else if (action==='feedback') {
        owner(actor,claim); const rating=Number(p.rating); if(!Number.isInteger(rating)||rating<1||rating>5) throw v.fail('Choose a rating from 1 to 5.');
        await event(client,claim,actor,'feedback',v.text(p.text || 'Feedback received','Feedback',2000),{rating},'Farmer feedback');
    } else if (action==='undo') {
        const old=(await client.query('SELECT * FROM case_revisions WHERE case_id=$1 AND undone_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE',[claim.id])).rows[0];
        if(!old) throw v.fail('No reversible edit is available.');
        if(claim.status!=='Draft') throw v.fail('Official timeline records cannot be undone. Add a correction instead.');
        await client.query('UPDATE cases SET fields=$2,step=$3 WHERE id=$1',[claim.id,{...old.previous_fields,confirmedAt:null,submissionApprovedAt:null},old.previous_step==='complete'?'review':old.previous_step]);
        await client.query('UPDATE case_fields SET confirmed_at=NULL,confirmed_by=NULL WHERE case_id=$1',[claim.id]);
        const restored={...old.previous_fields,confirmedAt:null,submissionApprovedAt:null};
        const materialKeys=Object.keys(restored).filter(key=>[...v.MATERIAL,'story'].includes(key));
        await client.query('DELETE FROM case_fields WHERE case_id=$1 AND NOT(key=ANY($2::text[]))',[claim.id,materialKeys]);
        for(const key of materialKeys) await client.query(`INSERT INTO case_fields(case_id,key,value,source_type,source_text,entered_by)
            VALUES($1,$2,$3,'undo','Restored from a preserved previous revision',$4) ON CONFLICT(case_id,key) DO UPDATE SET value=EXCLUDED.value,source_type=EXCLUDED.source_type,source_text=EXCLUDED.source_text,entered_by=EXCLUDED.entered_by,confirmed_at=NULL,confirmed_by=NULL`,[claim.id,key,JSON.stringify(restored[key]),actorId(actor)]);
        await client.query('UPDATE case_revisions SET undone_at=now() WHERE id=$1',[old.id]);
    } else throw v.fail('Unsupported action.');
    await client.query('UPDATE cases SET version=version+1,updated_at=now() WHERE id=$1',[claim.id]);
    await audit(client,claim,actor,action,action==='document_review'&&p.kind==='identity'?{id:p.id,kind:'identity',humanReviewed:true,details:'Sensitive source text retained only in restricted evidence metadata.'}:p);
    return result;
}
async function portalLink(client,actor,claim,config,purpose='portal',resourceId=null) {
    await authorize(client,actor,claim,purpose==='capture'?'evidence':'read');
    if(!config.publicUrl) throw v.fail('A public HTTPS address is needed to share a mobile link.');
    const token=await issueToken(client,claim,purpose,actorId(actor),resourceId,purpose==='portal'?60:30);
    return `${config.publicUrl}/${purpose==='capture'?'capture.html':purpose==='document'?'document.html':'farmer.html'}#${token}`;
}
module.exports={getCase,bundle,allowedCases,makeCase,preview,commit,apply,event,audit,portalLink,owner,materialHash,SCOPES};
