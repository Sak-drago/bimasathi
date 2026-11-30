'use strict';

const { randomUUID, createHash } = require('node:crypto');
const { command, cleanDictation, requestWords } = require('./commands');
const { PURPOSE_NAMES } = require('./evidence-policy');
const { actorId } = require('./access');
const ws = require('./workspace');
const { contradictions, fail } = require('./validation');
const { companies, fields, profileKeys, parseField, normalize, display, indiaDate, hectare } = require('./forms/fields');
const { renderClaimForm } = require('./forms/render');
const { formStory, looksLikeFormStory } = require('./guided-input');

const templates = { sbi: 'SBI General', icici_lombard: 'ICICI Lombard' };
const sbiLocationFields = [
    {key:'land_district',label:'Insured land district',type:'text',required:false},
    {key:'land_state',label:'Insured land state',type:'text',required:false},
];
const spokenClaimFields={
    farmerName:['farmer_name'],crop:['crop_name'],lossDate:['loss_date'],area:['affected_area'],
    insuredArea:['insured_area_hectare'],village:['village','land_village'],
    district:['land_district'],state:['land_state'],policy:['policy_number'],
    season:['crop_season_year'],stage:['crop_stage'],parcel:['survey_or_khasara_or_udyan_no'],
    sowingDate:['sowing_date'],peril:['loss_cause_primary','loss_event_summary'],
};
const proofTypes = { crop_photo:'Crop photos', crop_proof:'Crop proof', land_record:'Land record',
    policy:'Policy document', receipt:'Receipt', identity:'Identity proof', other:'Other document' };
const buttons = (prompt, items) => ({ kind:'buttons', prompt, buttons:items.map(([id,title])=>({id,title})) });
const list = (prompt, items) => ({ kind:'list', prompt, button:prompt, rows:items.map(([id,title])=>({id,title})) });
const menu = ['MENU','Main menu'];
const next = ['CLAIM RESUME','Continue form'];
const otherTasks=/^(?:READ DOC|REQUEST|APPROVE|DENY|REVOKE|NOTE|WITHDRAW|OPEN|HELPER|LANGUAGE|LANGUAGES|PORTAL|CAPTURE|HUMAN|PERMISSIONS|PREFERENCES|TASKS|SURVEY|PAYMENT|EVIDENCE|APPEAL|DOCUMENTS|PREPARATION PACK|MENU [23]|CLOSE|REOPEN|FEEDBACK|ACK|SUBMITTED|ACCEPT AI|REJECT AI)(?:\s|$)/iu;
const reviewPageSize = 8;
const reply = (text, interactive) => ({ handled:true, reply:text, interactive, translate:true });
const element = (value, fallback) => Object.hasOwn(commands,value) ? commands[value] : fallback;
const commands = {
    'form':'CLAIM RESUME', 'fill details':'CLAIM RESUME', 'claim form':'CLAIM RESUME', 'fill my form':'CLAIM RESUME',
    'start claim form':'CLAIM RESUME', 'resume claim form':'CLAIM RESUME', 'continue claim form':'CLAIM RESUME', 'continue claim':'CLAIM RESUME', 'resume':'CLAIM RESUME',
    'फॉर्म भरो':'CLAIM RESUME', 'फॉर्म भरें':'CLAIM RESUME', 'क्लेम फॉर्म':'CLAIM RESUME',
    'select insurer':'CLAIM INSURER', 'choose insurer':'CLAIM INSURER', 'change insurer':'CLAIM INSURER',
    'pdf':'CLAIM DOWNLOAD', 'पीडीएफ':'CLAIM DOWNLOAD',
    'download claim':'CLAIM DOWNLOAD','download claim form':'CLAIM DOWNLOAD','download the claim form':'CLAIM DOWNLOAD',
    'download':'CLAIM DOWNLOAD','फॉर्म डाउनलोड करो':'CLAIM DOWNLOAD','फॉर्म डाउनलोड करें':'CLAIM DOWNLOAD',
    'photos and proof':'CLAIM PROOFS','proof options':'CLAIM PROOFS','फोटो और प्रमाण':'CLAIM PROOFS',
    'continue to review':'CLAIM REVIEW','review form':'CLAIM REVIEW','फॉर्म की जांच':'CLAIM REVIEW',
    'next page':'CLAIM NEXT','next review page':'CLAIM NEXT','अगला पेज':'CLAIM NEXT',
    'previous page':'CLAIM BACK','back':'CLAIM BACK','वापस':'CLAIM BACK',
    'go back':'CLAIM BACK','last question':'CLAIM BACK','previous question':'CLAIM BACK',
    'repeat question':'CLAIM REPEAT','repeat the question':'CLAIM REPEAT',
    'edit':'CLAIM EDIT','edit field':'CLAIM EDIT','सुधार':'CLAIM EDIT',
    'skip':'CLAIM SKIP','skip optional':'CLAIM SKIP','छोड़ें':'CLAIM SKIP','छोड़ दो':'CLAIM SKIP',
    'same as mailing address':'CLAIM COPY ADDRESS','same as mailing':'CLAIM COPY ADDRESS','पते के समान':'CLAIM COPY ADDRESS',
    'confirm details':'CLAIM CONFIRM','confirm form':'CLAIM CONFIRM',
    'confirm claim form':'CLAIM CONFIRM','क्लेम फॉर्म की पुष्टि करें':'CLAIM CONFIRM',
    'confirm farmer details':'CLAIM PROFILE','save farmer details':'CLAIM PROFILE','किसान की जानकारी की पुष्टि करें':'CLAIM PROFILE',
};
function templateChoice(value) {
    value=value.replace(/^(?:choose|select|use)\s+/iu,'').trim();
    if (/^(?:sbi(?: general(?: insurance)?)?|s b i|state bank(?: of india)?|एस\s*बी\s*आई(?: जनरल)?|एसबीआई)$/iu.test(value)) return 'sbi';
    if (/^(?:icici(?: lombard)?|i c i c i(?: lombard)?|आई\s*सी\s*आई\s*सी\s*आई(?: लोम्बार्ड| लंबार्ड)?|आईसीआईसीआई(?: लोम्बार्ड| लंबार्ड)?)$/iu.test(value)) return 'icici_lombard';
}
const proofAliases = { crop_photo:['crop photograph','crop photo','फसल की फोटो','फसल का फोटो'],
    crop_proof:['proof of crop','फसल का प्रमाण'], land_record:['land proof','जमीन का रिकॉर्ड'],
    policy:['policy','पॉलिसी'], receipt:['रसीद'], identity:['id proof','identity document','पहचान पत्र','पहचान का प्रमाण'], other:[] };
function proofChoice(value,lang='en') {
    const spoken=normalize(value).replace(/^(?:upload|add|select) /u,'');
    const label=require('./interactive').label;
    return Object.keys(proofTypes).find(key=>[key,proofTypes[key],label(proofTypes[key],lang),...proofAliases[key]].some(alias=>normalize(alias)===spoken));
}
function numbered(input, options) {
    const value=normalize(input).replace(/^(?:option|number|choice|विकल्प) /u,'');
    const words=['one','two','three','four','five','six','seven','eight','nine'];
    const hindi=['एक','दो','तीन','चार','पाँच','छह','सात','आठ','नौ'];
    const number=/^[1-9]$/.test(value)?Number(value):Math.max(words.indexOf(value),hindi.indexOf(value))+1;
    return number ? Object.keys(options)[number-1] : undefined;
}
function insurerMenu(switching=false) {
    return reply((switching?'Choose the insurer for this case. Changing it requires a fresh review, and your files are kept.':'Choose the insurer printed on your policy to start the claim form.')+' Say one for SBI General or two for ICICI Lombard, or tap a choice.',
        buttons('Choose insurer',[['CLAIM TEMPLATE sbi','SBI General'],['CLAIM TEMPLATE icici_lombard','ICICI Lombard'],switching?next:menu]));
}
async function start(client, claim) {
    await client.query("UPDATE cases SET chat_state=jsonb_set(chat_state,'{claimTemplatePrompt}','true') WHERE id=$1",[claim.id]);
    return insurerMenu();
}
async function getForm(client, id) {
    const row=(await client.query('SELECT template,state FROM claim_forms WHERE case_id=$1',[id])).rows[0];
    if (!row) return null;
    const form={ ...row.state, paused:row.state.paused==='cancelled'?'cancelled':undefined,
        template:row.template, values:{...row.state.values}, skipped:row.state.skipped || [] };
    if(!form.documentId && invalidFarmerName(form.values.farmer_name)){
        delete form.values.farmer_name;
        form.profileApproved=false;
        delete form.profileReview;
        delete form.review;
    }
    if(!form.profileApproved){
        for(const key of ['father_name_or_spouse_name','farmer_address','mailing_address']){
            const value=form.values[key];
            const parsed=value&&parseField({key,type:'text'},value);
            if(parsed && parsed!==value){
                form.values[key]=parsed;
                delete form.profileReview;
            }
        }
    }
    return form;
}
function invalidFarmerName(value){
    return value!=null && parseField({key:'farmer_name',type:'text'},value)==null;
}
async function save(client, claim, form) {
    const {template,...state}=form;
    await client.query(`INSERT INTO claim_forms(case_id,template,state) VALUES($1,$2,$3)
        ON CONFLICT(case_id) DO UPDATE SET template=EXCLUDED.template,state=EXCLUDED.state`,[claim.id,template,state]);
}
async function invalidate(client,claim,form) {
    if (form.documentId) await client.query("UPDATE case_documents SET state='superseded' WHERE id=$1 AND case_id=$2",[form.documentId,claim.id]);
    delete form.documentId;
    delete form.finalVersion;
    delete form.finalHash;
    delete form.review;
}
function knownValues(claim, farmer, template) {
    const c=claim.fields;
    const profile=farmer.claim_profile || {};
    const mobile=parseField({key:'mobile_number',type:'text'},farmer.phone || '');
    const fromCase = { farmer_name:c.farmerName, crop_name:c.crop, loss_date:c.lossDate, affected_area:c.area, insured_area_hectare:c.insuredArea,
        village:c.village, policy_number:c.policy, crop_season_year:c.season, sowing_date:c.sowingDate, crop_stage:c.stage,
        survey_or_khasara_or_udyan_no:c.parcel, mobile_number:mobile, land_village:c.village, land_state:c.state, land_district:c.district };
    const seeded={...fromCase,...profile};
    if(invalidFarmerName(seeded.farmer_name))delete seeded.farmer_name;
    if (template==='sbi') seeded.farmer_address ||= profile.mailing_address;
    else seeded.mailing_address ||= profile.farmer_address;
    const definitions=template==='sbi'?[...fields(template,seeded),...sbiLocationFields]:fields(template,seeded);
    return Object.fromEntries(definitions.filter(f=>seeded[f.key]!=null && (!f.options||Object.hasOwn(f.options,seeded[f.key])))
        .map(f=>[f.key,seeded[f.key]]));
}
async function evidenceStatus(client, claim) {
    const records=(await client.query(`SELECT e.id,e.case_id,e.metadata->>'purpose' AS purpose
        FROM evidence e JOIN cases c ON c.id=e.case_id WHERE c.farmer_phone=$1
        AND (e.case_id=$2 OR e.metadata->>'purpose'='identity') AND e.withdrawn_at IS NULL
        AND coalesce(e.metadata->>'classificationPending','false')='false'
        ORDER BY (e.case_id=$2) DESC,e.created_at DESC,e.id`,[claim.farmer_phone,claim.id])).rows;
    const current=records.filter(file=>file.case_id===claim.id);
    const identity=records.find(file=>file.purpose==='identity');
    return { current, identity, crop:current.some(file=>['crop_photo','crop_proof'].includes(file.purpose)) };
}
const missingField = form => fields(form.template,form.values).find(f=>form.values[f.key] == null && !form.skipped.includes(f.key));
const available = (form, includeUnansweredLocation = false) => {
    const templateFields=fields(form.template,form.values);
    if(form.template==='sbi')templateFields.push(...sbiLocationFields.filter(field=>includeUnansweredLocation || form.values[field.key]!=null));
    return templateFields;
};
const profileQuestions = form => available(form).filter(field=>field.profile || field.key==='mobile_number');
const missingProfile = form => profileQuestions(form).find(field=>form.values[field.key]==null && !form.skipped.includes(field.key));
async function reviewProfile(client,claim,form,reason='') {
    form.profileReview ||= randomUUID();
    await save(client,claim,form);
    const lines=profileQuestions(form).filter(field=>form.values[field.key]!=null).map(field=>`${field.label}: ${display(field,form.values[field.key])}`);
    return reply(`${reason?reason+'\n':''}Review farmer details\n${lines.join('\n')}\nSay confirm farmer details to save these for future drafts and continue.`,
        buttons('Review farmer details',[[`CLAIM PROFILE ${form.profileReview}`,'Save farmer details'],['CLAIM EDIT','Edit field'],menu]));
}
async function saveProfile(client,farmer,form) {
    const questions=profileQuestions(form);
    const saved=Object.fromEntries(questions.filter(f=>profileKeys.has(f.key)&&form.values[f.key]!=null).map(f=>[f.key,form.values[f.key]]));
    if(saved.mailing_address) saved.farmer_address=saved.mailing_address;
    else if(saved.farmer_address) saved.mailing_address=saved.farmer_address;
    const cleared=questions.filter(f=>profileKeys.has(f.key)&&form.skipped.includes(f.key)).map(f=>f.key);
    saved.skipped=[...new Set([...(farmer.claim_profile?.skipped || []),...cleared])].filter(key=>!Object.hasOwn(saved,key));
    await client.query('UPDATE farmers SET claim_profile=(claim_profile - $2::text[]) || $3::jsonb WHERE phone=$1',[farmer.phone,cleared,JSON.stringify(saved)]);
}
function fieldMessage(form, field, reason = '') {
    const value = form.values[field.key];
    const prefix=reason ? reason+'\n' : '';
    const title=(field.profile?'Farmer details':'Claim details')+' · '+companies[form.template];
    const options=Object.entries(field.options || {});
    const cue = field.type==='date' ? 'Say the day, month and year.' :
        field.type==='area' || field.key.endsWith('_hectare') ? 'Say the amount and unit, for example 1.5 acres or 2 hectares.' : '';
    const canCopy=field.key.startsWith('land_') && ['land_address','land_village','land_tehsil','land_district','land_state','land_post_office','land_pin_code'].every(key=>{
        const mailing=key.replace('land_','mailing_');return form.values[mailing]!=null || available(form).find(f=>f.key===mailing)?.required===false;
    });
    const copy=canCopy?['CLAIM COPY ADDRESS','Same as mailing']:null;
    const skip=!field.required?[`CLAIM SKIP ${field.key}`,'Skip optional']:null;
    const prefixText=`${prefix}${title}\n${field.label}${value!=null?` · Saved: ${display(field,value)}`:''}\n`;
    if (options.length) {
        const items=options.map(([id,name])=>[`CLAIM ANSWER ${field.key} ${id}`,name]);
        return reply(prefixText+`Say the option name or number: ${options.map(([,name],i)=>`${i+1}. ${name}`).join('; ')}.`+(skip?' You can say skip.':''),
            list('Answer this question',[...items,...(skip?[skip]:[]),menu]));
    }
    const voiceInstruction=cue || 'Send a voice note or type the answer.';
    return reply(prefixText+voiceInstruction+(copy?' Say same as mailing if the full addresses match.':'')+(skip?' Say skip if unavailable.':''),
        buttons('Enter this detail',[...(copy?[copy]:[]),...(skip?[skip]:[]),...(copy&&skip?[]:[['CLAIM REPEAT','Repeat question']]),menu]));
}
function editMenu(form, choices) {
    const page=form.editPage;
    return reply(`Edit field · page ${page+1}/${Math.ceil(choices.length/7)}. Say the field name or tap it.`,
        list('Choose field',[...choices.slice(page*7,(page+1)*7).map(f=>[`CLAIM FIELD ${f.key}`,f.label]),
            ...((page+1)*7<choices.length?[[`CLAIM EDIT ${page+1}`,'More fields']]:[]),...(page?[[`CLAIM EDIT ${page-1}`,'Previous page']]:[]),next]));
}
const editableFields=form=>(form.profileApproved?available(form):profileQuestions(form))
    .filter(field=>form.values[field.key]!=null || form.skipped.includes(field.key));
const profileConfirmation=/^(?:yes[, ]+)?(?:confirm|save|approve) (?:(?:my|the) )?(?:(?:farmer|profile|personal) )?details(?: and continue)?$/iu;
function voiceCandidates(form,result){
    const values={};
    const definitions=available(form,true);
    for(const [key,candidate] of Object.entries(result?.fields || {})){
        const quote=result.quotes?.[key];
        if(!quote)continue;
        for(const name of spokenClaimFields[key] || []){
            const field=definitions.find(item=>item.key===name);
            if(!field)continue;
            const value=typeof candidate==='object'?`${candidate.value} ${candidate.unit}`:candidate;
            const parsed=parseField(field,value);
            if(parsed==null)continue;
            if(field.type==='date' && parseField(field,quote.replace(/^on\s+/iu,''))!==parsed)continue;
            if(field.type==='text' && !field.options && typeof candidate==='string' &&
                !normalize(quote).includes(normalize(candidate)))continue;
            values[name]=parsed;
        }
    }
    return values;
}
function proofsMessage(evidence, reason='', pending) {
    if (pending) return reply(`${reason?reason+'\n':''}Send the file for ${proofTypes[pending]}. ${pending==='crop_photo'?'Use a JPEG, PNG or WebP image.':'Use a photo or PDF under 25 MB.'} ${pending==='identity'?'Use a masked copy where accepted. Never send an OTP.':''}`,
        buttons('Send the selected proof',[['CLAIM PROOFS','Change proof type'],...(evidence.crop?[['CLAIM REVIEW','Review form']]:[]),menu]));
    const options=Object.entries(proofOptions(evidence))
        .map(([kind,title])=>[`CLAIM PROOF ${kind}`,title]);
    if(evidence.crop) options.push(['CLAIM REVIEW','Review form']);
    return reply(`${reason?reason+'\n':''}Supporting files · ${evidence.crop?'Crop proof saved. You can review now or add another file.':'Add at least one crop photo or crop proof to unlock review.'}\n${evidence.identity?'Your existing identity proof is available; no need to send it again.':'Identity proof is optional here. Upload only if needed.'}\nSay the number or type of file you want to upload: ${Object.values(proofOptions(evidence)).map((name,i)=>`${i+1}. ${name}`).join('; ')}.`,
        list('Choose proof type',[...options,menu]));
}
const proofOptions = evidence => Object.fromEntries(Object.entries(proofTypes).filter(([kind])=>kind!=='identity'||!evidence.identity));
function readback(claim,form,evidence,page,reason='') {
    const rows=available(form).filter(f=>form.values[f.key]!=null);
    const pages=Math.max(1,Math.ceil(rows.length/reviewPageSize));
    page=Math.max(0,Math.min(pages-1,page));
    const last=page===pages-1;
    const content=rows.slice(page*reviewPageSize,(page+1)*reviewPageSize).map(f=>`${f.label}: ${display(f,form.values[f.key])}`).join('\n');
    const suffix=last ? `\n${evidence.current.length} proof file(s) on this case. ${evidence.identity?'Identity proof available. ':''}${form.template==='sbi'?'Aadhaar and bank account number can be entered privately in the downloaded PDF. ':''}Confirm the reviewed details to prepare your draft.`
        : '\nSay next review page to continue, or edit field to correct a value.';
    const options=[last?[`CLAIM CONFIRM ${form.review.id}`,'Confirm claim form']:['CLAIM NEXT','Next review page'],['CLAIM EDIT','Edit field'],page?['CLAIM BACK','Previous page']:['CLAIM PROOFS','Proof options']];
    return reply(`${reason?reason+'\n':''}${companies[form.template]} · ${claim.id} · Review ${page+1}/${pages}\n${content}`+suffix,buttons('Review claim details',options));
}
function snapshot(claim,form,evidence) {
    return createHash('sha256').update(JSON.stringify([ws.materialHash(claim.fields),claim.fields.confirmedAt,
        form.template,form.values,form.skipped,evidence.current.map(e=>[e.id,e.purpose]),evidence.identity?.id])).digest('hex');
}
const finished=(claim,form,evidence)=>Boolean(form.documentId &&
    (form.finalHash?form.finalHash===snapshot(claim,form,evidence):form.finalVersion===claim.version));
function formFields(form) {
    const v=form.values;
    const names={farmerName:v.farmer_name,crop:v.crop_name,village:v.land_village || v.village,lossDate:v.loss_date,area:v.affected_area,
        insuredArea:v.insured_area_hectare,district:v.land_district,state:v.land_state,policy:v.policy_number,season:v.crop_season_year,stage:v.crop_stage,
        sowingDate:v.sowing_date,parcel:v.survey_or_khasara_or_udyan_no,peril:v.loss_event_summary,scheme:'PMFBY'};
    return Object.fromEntries(Object.entries(names).filter(([,value])=>value!=null && value!==''));
}
function inconsistent(form) {
    const v=form.values;
    const issues=contradictions(formFields(form));
    if (v.harvesting_date > v.loss_date) issues.push('Actual harvest date is after the date of loss.');
    if (v.proposed_harvest_date && v.sowing_date && v.proposed_harvest_date < v.sowing_date) issues.push('Proposed harvest is before sowing.');
    if (v.harvesting_date && v.sowing_date && v.harvesting_date < v.sowing_date) issues.push('Actual harvest is before sowing.');
    if(v.total_land_insured_hectare && hectare(v.insured_area_hectare)>hectare(v.total_land_insured_hectare)) issues.push('Insured crop area is greater than total insured land.');
    if(v.total_land_hectare && v.total_land_insured_hectare && hectare(v.total_land_insured_hectare)>hectare(v.total_land_hectare)) issues.push('Total insured land is greater than total land.');
    return issues;
}
async function makeDocument(client, actor, claim, form, evidence, config) {
    const version=(await client.query("SELECT COALESCE(max(revision),0)+1 AS revision FROM case_documents WHERE case_id=$1 AND kind='claim_form'",[claim.id])).rows[0].revision;
    const availableFields=available(form);
    const values=Object.fromEntries(availableFields.filter(f=>form.values[f.key]!=null).map(f=>[f.key,
        f.key.endsWith('_hectare')?hectare(form.values[f.key]):form.values[f.key]]));
    const pdf=await renderClaimForm(form.template,values,claim.id);
    await ws.apply(client,actor,claim,'edit',{fields:formFields(form),source:'Farmer-reviewed insurer form'});
    let updated=await ws.getCase(client,claim.id);
    await ws.apply(client,actor,updated,'confirm',{});
    updated=await ws.getCase(client,claim.id);
    const id=randomUUID();
    const content=[
        `BimaSathi draft · ${claim.id} · ${companies[form.template]}`,
        'Review the original insurer form before signing or filing. This draft has not been filed.',
        ...availableFields.filter(f=>form.values[f.key]!=null).map(f=>`${f.label}: ${display(f,form.values[f.key])}`),
        `${evidence.current.length} evidence file(s) saved in the case. Originals are separate from this PDF.`,
        ...(form.template==='sbi'?['Open the downloaded PDF in a PDF viewer to enter Aadhaar and bank account information privately if required. The signature remains blank.']:[]),
    ].join('\n');
    await client.query(`INSERT INTO case_documents(id,case_id,kind,title,content,revision,created_by,case_version,material_hash)
        VALUES($1,$2,'claim_form',$3,$4,$5,$6,$7,$8)`,[id,claim.id,`${companies[form.template]} claim form`,content,version,actorId(actor),updated.version,ws.materialHash(updated.fields)]);
    await client.query('INSERT INTO claim_form_pdfs(document_id,bytes) VALUES($1,$2)',[id,pdf]);
    form.documentId=id;
    form.finalVersion=updated.version;
    form.finalHash=snapshot(updated,form,evidence);
    delete form.review;
    await save(client,updated,form);
    return download(client,actor,updated,form,config);
}
async function download(client,actor,claim,form,config) {
    if(config.formChannel==='web')return {...reply(`Your ${companies[form.template]} draft is ready. Download the PDF, check the entries, and sign it before filing.`,
        buttons('Claim form ready',[['CLAIM EDIT','Edit field']])),documentUrl:`/api/documents/${form.documentId}/pdf?actor=farmer`};
    const link=await ws.portalLink(client,actor,claim,config,'document',form.documentId);
    return reply(`Your ${companies[form.template]} claim form for ${claim.id} is ready. Open the private link and select Download PDF.\n${link}\nThe link expires in 30 minutes. Review and sign your draft before filing.`,buttons('Claim form ready',[['PREPARATION PACK','Preparation pack'],['CLAIM DOWNLOAD','Fresh PDF link'],menu]));
}

async function handleClaimForm(client, {farmer,claim,job,text,config,formVoice}) {
    const actor={kind:'farmer',id:job.sender};
    if (claim.farmer_phone!==actor.id) return;
    const source=cleanDictation(text);
    const words=requestWords(source);
    const normalized=normalize(words);
    if(normalized==='continue claim' && claim.status==='Closed')return;
    const form=await getForm(client,claim.id);
    const upload=form&&source.match(/^UPLOAD\s+(\w+)$/iu);
    const approveProfile=form && !form.profileApproved && !missingProfile(form) && profileConfirmation.test(words);
    const operation=approveProfile?'CLAIM PROFILE':element(normalized,upload?`CLAIM PROOF ${upload[1]}`:form && normalized==='proofs'?'CLAIM PROOFS':source);
    const oldCommand=command(source);
    const explicit=/^CLAIM\s/iu.test(operation);
    const choosing=!form && claim.chat_state?.claimTemplatePrompt===true;
    const otherInterview=['appeal','intake'].includes(claim.chat_state?.flow);
    const inside=form && !form.paused && !otherInterview;
    const wantsPack=/^(?:pack|preparation pack)$/iu.test(source);
    if(/^(?:main menu|menu(?: [23])?|help)$/iu.test(source) || oldCommand==='help')return;
    if(!explicit && !inside && !choosing && !(form&&wantsPack) && (form || !templateChoice(normalized))) return;
    if(claim.status==='Closed') return explicit ? reply('This claim is closed. Open another draft or request a reopening.',buttons('Closed claim',[menu])) : undefined;
    const match=operation.match(/^CLAIM\s+(\w+)(?:\s+([\s\S]+))?$/iu);
    let action=match?.[1].toUpperCase(), arg=match?.[2]?.trim();
    if(farmer.onboarding_pending || !farmer.intro_sent) return;
    if(form && wantsPack){
        const evidence=await evidenceStatus(client,claim);
        if(!finished(claim,form,evidence))return prompt(client,actor,claim,form,config,'Complete and confirm the insurer form to prepare its claim pack.');
        if(!form.finalHash){
            form.finalHash=snapshot(claim,form,evidence);
            await save(client,claim,form);
        }
        return;
    }
    if(!form&&!choosing&&action==='EDIT'&&!/^CLAIM\s/iu.test(source))return;
    if(!form && ['RESUME','INSURER','DOWNLOAD','REVIEW','PROOFS','REPEAT'].includes(action)) return start(client,claim);
    if(choosing && (oldCommand==='new' || oldCommand==='cases' || /^(?:OPEN |PORTAL\b|MENU\b|HELP\b|HUMAN\b|PROOFS\b)/iu.test(source))) {
        await client.query("UPDATE cases SET chat_state=chat_state-'claimTemplatePrompt' WHERE id=$1",[claim.id]);
        return;
    }
    const selectedTemplate = action==='TEMPLATE' ? templateChoice(normalize(arg)) || (Object.hasOwn(templates,arg)?arg:null) : (!action && (!form || form.picking) ? templateChoice(normalized) || numbered(source,templates):null);
    if(selectedTemplate) {
        if(form?.template===selectedTemplate) {
            form.paused=false;delete form.picking;
            await save(client,claim,form);
            return prompt(client,actor,claim,form,config);
        }
        if(form && !form.picking) return reply('Choose Change insurer to switch the template for this case.',buttons('Insurer already selected',[['CLAIM INSURER','Change insurer'],next,menu]));
        if(form) await invalidate(client,claim,form);
        const seed=knownValues(claim,farmer,selectedTemplate);
        if(form) {
            // Carry shared, template-independent answers only. A new insurer
            // requires its own policy and conditional declarations.
            const excluded=['policy_number','pep_declaration','pep_details','social_category'];
            for(const field of fields(selectedTemplate,{})) if(!excluded.includes(field.key) && form.values[field.key]!=null) seed[field.key]=form.values[field.key];
        }
        if(form && form.template!==selectedTemplate) delete seed.policy_number;
        const chosen={template:selectedTemplate,values:seed,skipped:[]};
        const profile=farmer.claim_profile || {};
        chosen.skipped=profileQuestions(chosen).filter(f=>!f.required && !Object.hasOwn(seed,f.key) && profile.skipped?.includes(f.key)).map(f=>f.key);
        chosen.profileApproved=Boolean(profile.farmer_name) && !missingProfile(chosen) && profileQuestions(chosen).every(f=>
            f.key==='mobile_number'||chosen.skipped.includes(f.key)||seed[f.key]===profile[f.key]);
        await save(client,claim,chosen);
        await client.query("UPDATE cases SET chat_state=chat_state-'uploadPurpose'-'flow'-'editField'-'claimTemplatePrompt' WHERE id=$1",[claim.id]);
        const known=Object.keys(seed).length;
        return prompt(client,actor,claim,chosen,config,known?'I’ve carried forward details already saved for you to review.':'');
    }
    if(!form) return explicit || choosing ? insurerMenu():undefined;
    if(normalized==='cancel'){
        form.paused='cancelled';
        delete form.uploadPurpose;
        await save(client,claim,form);
        return reply('Your form is saved. Say continue claim form when you are ready.',buttons('Continue later',[next,menu]));
    }
    if(action==='INSURER') {
        form.picking=true;form.paused=false;await save(client,claim,form);
        return insurerMenu(true);
    }
    if(action==='RESUME') {
        form.paused=false;delete form.picking;delete form.editPage;delete form.editField;
        if(otherInterview)await client.query("UPDATE cases SET chat_state=chat_state-'flow'-'step'-'reason'-'editField' WHERE id=$1",[claim.id]);
        await save(client,claim,form);
        return prompt(client,actor,claim,form,config);
    }
    if(form.picking && !action && !otherTasks.test(source) && !['new','cases'].includes(oldCommand)) return insurerMenu(true);
    if(form.paused && !['DOWNLOAD','REVIEW','PROOFS','EDIT','CONFIRM','PROOF','REPEAT'].includes(action)) return;
    if (!action) {
        if(/^APPROVE ACTION /iu.test(source)) {
            const proposal=(await client.query('SELECT action FROM action_proposals WHERE id::text=$1 AND case_id=$2',[source.split(/\s+/u).at(-1),claim.id])).rows[0];
            if(proposal?.action==='confirm')return prompt(client,actor,claim,form,config,'Review the selected insurer form to confirm it.');
        }
        if(oldCommand==='new'||oldCommand==='cases'||['status','checklist'].includes(oldCommand)||otherTasks.test(source))return;
        if(oldCommand==='repeat') action='REPEAT';
        else if(normalized==='review') action='REVIEW';
        else if(normalized==='proofs' || normalized==='upload proof' || normalized==='add evidence')action='PROOFS';
        else if(proofChoice(source,farmer.language) && (!missingField(form)||/^upload /iu.test(source))){action='PROOF';arg=proofChoice(source,farmer.language);}
        else if(oldCommand==='confirm' && (form.review && !missingField(form) && !form.editField || /^(?:confirm|correct|सही है|पुष्टि करें)$/iu.test(source))) action='CONFIRM';
        else if(normalized==='undo') action='BACK';
        const change=source.match(/^(?:change|correct|edit)\s+(.+?)(?:\s+to\s+(.+))?$/iu);
        if(change){
            const field=available(form).find(f=>[f.key,f.label].some(label=>normalize(label)===normalize(change[1])));
            if(field){action=change[2]?'VALUE':'FIELD';arg=field.key;if(change[2])text=change[2];}
            else action='EDIT';
        }
    }
    if(form.paused && explicit) {form.paused=false;await save(client,claim,form);}
    const missing=missingField(form);
    const last=available(form).find(f=>f.key===form.lastField);
    const current=available(form).find(f=>f.key===form.editField) || (form.profileApproved?missing:missingProfile(form));
    const evidence=await evidenceStatus(client,claim);
    if(!action && !form.editField && (current || !form.profileApproved)){
        const literal=formStory(source,farmer.language);
        const result=formVoice?.formRevision===revisionFor(claim,form)?formVoice.result:null;
        const captured={...voiceCandidates(form,result),...literal};
        if(Object.keys(captured).length){
            const accepted=available(form,true).filter(field=>Object.hasOwn(captured,field.key)&&form.values[field.key]==null);
            if(!accepted.length)return prompt(client,actor,claim,form,config,'Those details are already filled. Say edit field if you need a correction.');
            for(const field of accepted)form.values[field.key]=captured[field.key];
            form.skipped=form.skipped.filter(key=>!accepted.some(field=>field.key===key));
            if(accepted.some(field=>field.profile)){
                form.profileApproved=false;
                delete form.profileReview;
            }
            if(accepted.some(field=>field.key===current.key))form.lastField=current.key;
            await invalidate(client,claim,form);
            await save(client,claim,form);
            const readback=accepted.map(field=>`${field.label}: ${display(field,form.values[field.key])}`).join('\n');
            return prompt(client,actor,claim,form,config,`Added these details to your draft for review:\n${readback}`);
        }
        if(job.payload?.type==='audio' && looksLikeFormStory(source,farmer.language))
            return prompt(client,actor,claim,form,config,'I heard your note but could not safely match its details to the form. Answer the current question or repeat the loss details.');
    }
    if(action==='REPEAT') return prompt(client,actor,claim,form,config);
    if(action==='EDIT' || (action==='BACK'&&!form.review)) {
        if(action==='BACK' && form.uploadPurpose) {
            delete form.uploadPurpose;await save(client,claim,form);
            return proofsMessage(evidence);
        }
        if(action==='BACK' && last && current?.key!==last.key && form.editPage==null) {
            form.editField=last.key;await save(client,claim,form);
            return fieldMessage(form,last);
        }
        if(action==='BACK'&&form.editPage!=null){
            delete form.editPage;await save(client,claim,form);return prompt(client,actor,claim,form,config);
        }
        const choices=editableFields(form);
        if(!choices.length)return prompt(client,actor,claim,form,config,'There are no saved answers to edit yet.');
        const pages=Math.ceil(choices.length/7);
        const page=Math.max(0,Math.min(pages-1,Number(arg)||0));
        form.editPage=page;await save(client,claim,form);
        return editMenu(form,choices);
    }
    if(!action && form.editPage!=null) {
        const selected=editableFields(form).find(f=>[f.key,f.label].some(label=>normalize(label)===normalized));
        if(normalized==='more fields'||normalized==='next') return handleClaimForm(client,{farmer,claim,job,text:`CLAIM EDIT ${form.editPage+1}`,config});
        if(selected){action='FIELD';arg=selected.key;}
        else return handleClaimForm(client,{farmer,claim,job,text:`CLAIM EDIT ${form.editPage}`,config});
    }
    if(action==='FIELD'||action==='VALUE') {
        const field=(form.profileApproved?available(form):profileQuestions(form)).find(f=>f.key===arg);
        if(!field || form.values[arg]==null && arg!==current?.key && !form.skipped.includes(arg)) return prompt(client,actor,claim,form,config,'Complete the current question before opening a later field.');
        form.editField=field.key;delete form.editPage;
        await save(client,claim,form);
        if(action==='VALUE') return handleClaimForm(client,{farmer,claim,job,text,config});
        return fieldMessage(form,field);
    }
    if(!form.profileApproved && !current) {
        if(action!=='PROFILE'||!form.profileReview||arg && arg!==form.profileReview)return reviewProfile(client,claim,form);
        await saveProfile(client,farmer,form);
        form.profileApproved=true;
        delete form.profileReview;
        await save(client,claim,form);
        return prompt(client,actor,claim,form,config,'Farmer details saved for future drafts.');
    }
    const proofNumber=!current && !form.review && !form.uploadPurpose && numbered(source,proofOptions(evidence));
    if(action==='PROOFS' || action==='PROOF' || (!current && proofChoice(source,farmer.language)) || proofNumber) {
        if(current || missing)return prompt(client,actor,claim,form,config,'Complete the claim details to unlock the proof step.');
        if(action==='PROOFS') {
            delete form.uploadPurpose;delete form.review;await save(client,claim,form);
            return proofsMessage(evidence);
        }
        const purpose=proofNumber || proofChoice(arg || source,farmer.language);
        if(!purpose)return proofsMessage(evidence,'Choose a proof type from the list.');
        if(purpose==='identity'&&evidence.identity)return proofsMessage(evidence,'An identity proof is already saved for your account.');
        form.uploadPurpose=purpose;delete form.review;await save(client,claim,form);
        return proofsMessage(evidence,'',purpose);
    }
    if (['NEXT','BACK','REVIEW','CONFIRM','DOWNLOAD'].includes(action)) {
        if(current)return fieldMessage(form,current,'Complete your details before review or download.');
        if(!evidence.crop)return proofsMessage(evidence);
        if(finished(claim,form,evidence) && ['DOWNLOAD','CONFIRM'].includes(action))return download(client,actor,claim,form,config);
        if(form.documentId && !finished(claim,form,evidence))await invalidate(client,claim,form);
        const problems=inconsistent(form);
        if(problems.length) return reply(problems.join('\n')+' Say edit field to correct the claim.',buttons('Correct these details',[['CLAIM EDIT','Edit field'],menu]));
        const hash=snapshot(claim,form,evidence);
        const valid=form.review?.hash===hash;
        const lastPage=Math.max(0,Math.ceil(available(form).filter(f=>form.values[f.key]!=null).length/reviewPageSize)-1);
        if(action==='CONFIRM' && valid && form.review.page===lastPage && (!arg||arg===form.review.id)) {
            return makeDocument(client,actor,claim,form,evidence,config);
        }
        const page=valid && action!=='REVIEW' ? form.review.page+(action==='NEXT'?1:action==='BACK'?-1:0) : 0;
        const clamped=Math.max(0,Math.min(lastPage,page));
        form.review={id:valid?form.review.id:randomUUID(),hash,page:clamped};
        delete form.uploadPurpose;delete form.editPage;
        await save(client,claim,form);
        const reason = action==='CONFIRM'?'Review every page before confirmation.':action==='DOWNLOAD'?'Confirm the review before downloading your form.':'';
        return readback(claim,form,evidence,clamped,reason);
    }
    if(!current) {
        if(form.review && ['yes','no','हाँ','नहीं','correct','confirm'].includes(normalized)) {
            return readback(claim,form,evidence,form.review.page,'Say confirm claim form if all pages are correct.');
        }
        return prompt(client,actor,claim,form,config);
    }
    if(action==='COPY'&&arg?.toUpperCase()==='ADDRESS'&&current.key.startsWith('land_')) {
        const mappings=available(form).filter(f=>f.key.startsWith('land_')).map(f=>[f.key,f.key.replace('land_','mailing_')]);
        if(mappings.some(([target,sourceKey])=>form.values[sourceKey]==null && available(form).find(f=>f.key===target)?.required))return fieldMessage(form,current,'Complete the matching mailing details first.');
        for(const [target,sourceKey] of mappings) {
            if(form.values[sourceKey]!=null){form.values[target]=form.values[sourceKey];form.skipped=form.skipped.filter(key=>key!==target);}
            else if(!form.skipped.includes(target))form.skipped.push(target);
        }
    } else if(action==='SKIP' || (action===undefined && normalized==='unknown')) {
        if(current.required||arg && arg!==current.key)return fieldMessage(form,current,'This answer is required for the selected form.');
        delete form.values[current.key];
        if(!form.skipped.includes(current.key))form.skipped.push(current.key);
    } else {
        if(action && action!=='ANSWER') return fieldMessage(form,current,'Continue with the question below.');
        const button=arg?.match(/^(\w+) (\w+)$/u);
        if(action==='ANSWER' && button?.[1]!==current.key) return fieldMessage(form,current,'That choice belongs to a previous question.');
        const value=parseField(current,action==='ANSWER'?button[2]:text) ?? (current.options && numbered(text,current.options));
        if(value==null) return fieldMessage(form,current,'I could not use that answer. Please say or type it again.');
        form.values[current.key]=value;
        form.skipped=form.skipped.filter(key=>key!==current.key);
    }
    form.lastField=current.key;
    delete form.editField;
    if(current.profile || current.key==='mobile_number') {
        form.profileApproved=false;
        delete form.profileReview;
    }
    await invalidate(client,claim,form);
    await save(client,claim,form);
    const entered=form.values[current.key];
    return prompt(client,actor,claim,form,config,entered==null?'Optional field skipped.':`Saved ${current.label}: ${display(current,entered)}.`);
}

async function prompt(client,actor,claim,form,config,reason='') {
    if(form.picking)return insurerMenu(true);
    if(form.editPage!=null)return editMenu(form,editableFields(form));
    const field=available(form).find(f=>f.key===form.editField) || (form.profileApproved?missingField(form):missingProfile(form));
    if(field)return fieldMessage(form,field,reason);
    if(!form.profileApproved)return reviewProfile(client,claim,form,reason);
    const evidence=await evidenceStatus(client,claim);
    if(finished(claim,form,evidence))return download(client,actor,claim,form,config);
    if(form.review?.hash===snapshot(claim,form,evidence) && evidence.crop)return readback(claim,form,evidence,form.review.page,reason);
    return proofsMessage(evidence,reason,form.uploadPurpose);
}

async function uploadContext(client, claim, actor) {
    if(claim.farmer_phone!==actor.id)return;
    const form=await getForm(client,claim.id);
    if(form && !form.paused && !form.picking && !form.editField && form.editPage==null &&
        form.profileApproved && !missingField(form))return form;
}
async function currentStep(client,{actor,claim,config},reason='') {
    if(claim.farmer_phone!==actor.id || claim.status==='Closed')return;
    if(claim.chat_state?.setting==='quiet')return reply('Say both quiet hours to finish setting them, or choose a task below.',
        buttons('Quiet hours',[['PREFERENCES','Preferences'],next,menu]));
    if(claim.chat_state?.flow==='appeal')return reply(claim.chat_state.step==='resolution'
        ?'What correction or review would you like to request?' : 'What is the rejection reason or complaint?',
        buttons('Appeal details',[next,menu]));
    const form=await getForm(client,claim.id);
    if(!form)return claim.chat_state?.claimTemplatePrompt?insurerMenu():undefined;
    if(form.paused)return reply('Your form is saved. Choose Continue form when you are ready.',buttons('Continue later',[next,menu]));
    return prompt(client,actor,claim,form,config,reason);
}
async function proofSaved(client,claim,form,purpose) {
    delete form.uploadPurpose;
    await invalidate(client,claim,form);
    await save(client,claim,form);
    return proofsMessage(await evidenceStatus(client,claim),`Saved ${PURPOSE_NAMES[purpose]} for ${claim.id}.`);
}

function revisionFor(claim,form) {
    return createHash('sha256').update(JSON.stringify([claim.id,claim.version,claim.chat_state,form])).digest('hex');
}
function browserView(claim,form,response,lang) {
    const proofPrompt=['Choose proof type','Send the selected proof'].includes(response.interactive?.prompt);
    const stage=!form || form.picking?'insurer':!form.profileApproved?'profile':missingField(form)||form.editField||form.editPage!=null?'details':
        response.documentUrl?'download':form.review&&!proofPrompt?'review':'proofs';
    const field=form&&!form.picking&&(available(form).find(f=>f.key===form.editField)||(form.profileApproved?missingField(form):missingProfile(form)));
    const controls=response.interactive?.buttons || response.interactive?.rows || [];
    const title=label=>require('./interactive').label(label,lang);
    return {
        caseId:claim.id,revision:revisionFor(claim,form),stage,template:form?.template || null,
        body:response.reply.split('\n').filter(line=>!form||![`Farmer details · ${companies[form.template]}`,`Claim details · ${companies[form.template]}`].includes(line)).join('\n'),
        choices:controls.filter(c=>c.id!=='MENU').map(c=>({...c,title:title(c.title)})),uploadPurpose:stage==='proofs'?form?.uploadPurpose:null,
        answer:field && !form.editPage?{key:field.key,label:title(field.label),kind:field.options?'choice':field.type}:null,
        documentUrl:response.documentUrl || null,
    };
}
async function browserStep(client,{actor,claim,farmer,text,expected,config,response}) {
    ws.owner(actor,claim);
    config={...config,formChannel:'web'};
    const prior=await getForm(client,claim.id);
    const stale=Boolean(text && expected!==revisionFor(claim,prior));
    const context={farmer:{...farmer,intro_sent:true,onboarding_pending:false},claim,job:{sender:actor.id},text,config};
    if(!response && text && !stale)response=await handleClaimForm(client,context);
    if(!response)response=prior?await prompt(client,actor,claim,prior,config):await start(client,claim);
    const current=await ws.getCase(client,claim.id);
    return {...browserView(current,await getForm(client,claim.id),response,farmer.language),stale};
}

async function interpretVoice(pool,config,job,transcript) {
    if(!config.aiEnabled || !config.sarvamKey || !transcript || transcript.length>250 || job.payload.type!=='audio')return transcript;
    const farmer=(await pool.query('SELECT active_case_id,language FROM farmers WHERE phone=$1',[job.sender])).rows[0];
    if(!farmer?.active_case_id)return transcript;
    const form=await getForm(pool,job.caseId || farmer.active_case_id);
    const navigation=require('./interactive').navigationAction(transcript,farmer.language);
    if(navigation)return navigation;
    const words=requestWords(transcript);
    if(!form || form.paused || Object.hasOwn(commands,normalize(words)) || command(transcript) ||
        profileConfirmation.test(words) || /^(?:CLAIM\s|main menu\b)/iu.test(words) ||
        otherTasks.test(words) || looksLikeFormStory(transcript,farmer.language))return transcript;
    const target=available(form).find(f=>f.key===form.editField) || (form.profileApproved?missingField(form):missingProfile(form));
    const options=target?.options;
    const alreadyValid=target && (parseField(target,transcript)!=null || (options && numbered(transcript,options)));
    if(alreadyValid || (!target && (proofChoice(transcript,farmer.language) || numbered(transcript,proofTypes))))return transcript;
    const controls=[
        {id:'CLAIM REPEAT',label:'Repeat the current question or review page'},
        {id:'CLAIM BACK',label:'Back to the previous field or page'},
        {id:'CLAIM EDIT',label:'Correct a saved field'},
        ...(target ? (target.required?[]:[{id:`CLAIM SKIP ${target.key}`,label:'Skip optional question'}]) : [
            {id:'CLAIM REVIEW',label:'Review claim details'},{id:'CLAIM NEXT',label:'Next review page'},
            {id:'CLAIM DOWNLOAD',label:'Download claim form'},{id:'CLAIM PROOFS',label:'Show proof types'},
            ...Object.entries(proofTypes).map(([id,label])=>({id:`CLAIM PROOF ${id}`,label:`Upload ${label}`}))]),
        ...Object.entries(options || {}).map(([id,label])=>({id:`CLAIM ANSWER ${target.key} ${id}`,label})),
    ];
    const literalValue=target && !options && (target.type==='date'||target.type==='number'||target.type==='area'||target.key.endsWith('_hectare'));
    if(literalValue)controls.push({id:'answer',kind:target.type==='date'?'input:date':target.type==='number'?'input:number':'input:text',label:target.label});
    // Provider IDs are short, opaque, and translated back to the known choices.
    const modelControls=controls.map((control,index)=>({id:control.id==='answer'?'answer':String(index),label:control.label,kind:control.kind || 'button'}));
    try{
        const result=await require('./ai').interpretControls(config,{text:transcript,lang:farmer.language,controls:modelControls,focusedId:literalValue?'answer':''});
        if(result.action==='click' && /^\d+$/.test(result.id) && controls[Number(result.id)])return controls[Number(result.id)].id;
        if(literalValue && result.action==='set' && result.id==='answer' && parseField(target,result.value)!=null) {
            // Relative dates and isolated digits are not enough to authorize an
            // inferred date. A four-digit year must actually have been spoken.
            if(target.type==='date' && !/\b\d{4}\b/u.test(require('./locale-values').digits(transcript)))return transcript;
            return result.value;
        }
    }catch{ /* The same question remains open when interpretation is unavailable. */ }
    return transcript;
}

module.exports={getForm,handleClaimForm,uploadContext,proofSaved,proofsMessage,proofTypes,templateChoice,start,interpretVoice,browserStep,revisionFor,currentStep};
