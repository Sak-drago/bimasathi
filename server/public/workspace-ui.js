'use strict';
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const farmerMode=document.body.dataset.mode==='farmer';
const state={actor:null,cases:[],bundle:null,tab:'overview',view:'cases',lang:farmerMode?'hi':'en',proposal:null,batch:null};
let assistantResult;
const t=(en,hi)=>window.BimaSathiI18n?en:state.lang==='hi'?(hi||en):en;
const date=value=>value?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)):t('Not recorded','दर्ज नहीं है');
const empty=message=>`<div class="empty"><h2>${esc(message)}</h2><p>${esc(t('A saved record will appear here when it is added.','जानकारी जुड़ने के बाद यहाँ दिखेगी।'))}</p></div>`;
const pill=(label,kind='')=>`<span class="pill ${esc(kind)}">${esc(label)}</span>`;
const button=(label,action,id='',kind='')=>`<button type="button" data-action="${esc(action)}" data-id="${esc(id)}" class="${esc(kind)}">${esc(label)}</button>`;
const sourceLabel=field=>field?.confirmed_at?t('Farmer confirmed','किसान ने पुष्ट किया'):t('Candidate — needs readback','प्रस्तावित — पुष्टि बाकी');
let toastTimer;
function toast(message,error=false){$('toast').hidden=false;$('toast').textContent=message;$('toast').classList.toggle('error',error);clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,error?12000:6500);}
async function api(url,body,method='POST'){
    const response=await fetch(url,body===undefined?{headers:{'X-Bimasathi-Actor':farmerMode?'farmer':'operator'}}:{method,headers:{'Content-Type':'application/json','X-Bimasathi-Actor':farmerMode?'farmer':'operator'},body:JSON.stringify(body)});
    const value=await response.json().catch(()=>({error:t('The service could not complete the request.','अनुरोध पूरा नहीं हुआ।')}));
    if(!response.ok) throw new Error(value.error || 'Request failed');return value;
}
function formHtml(id,fields,submitLabel,extra=''){
    return `<form class="workspace-form" id="${esc(id)}"><div class="form-grid">${fields.map(f=>{
        if(f.type==='check')return `<label class="check ${f.full?'full':''}"><input name="${esc(f.key)}" type="checkbox" ${f.value?'checked':''}>${esc(f.label)}</label>`;
        const common=`name="${esc(f.key)}" ${f.required?'required':''} ${f.placeholder?`placeholder="${esc(f.placeholder)}"`:''}`;
        let control;
        if(f.type==='textarea')control=`<textarea ${common}>${esc(f.value)}</textarea>`;
        else if(f.options)control=`<select ${common}>${f.options.map(o=>{const val=Array.isArray(o)?o[0]:o;return `<option value="${esc(val)}" ${String(f.value)===String(val)?'selected':''}>${esc(Array.isArray(o)?o[1]:o)}</option>`;}).join('')}</select>`;
        else control=`<input type="${esc(f.type||'text')}" ${common} value="${esc(f.value)}" ${f.min!==undefined?`min="${f.min}"`:''} ${f.max!==undefined?`max="${f.max}"`:''} ${f.step?`step="${f.step}"`:''}>`;
        return `<label class="${f.full?'full':''}">${esc(f.label)}${f.hint?`<span class="field-status">${esc(f.hint)}</span>`:''}${control}</label>`;
    }).join('')}</div>${extra}<div class="form-actions"><button class="primary" type="submit">${esc(submitLabel)}</button></div></form>`;
}
function getForm(form){const data=Object.fromEntries(new FormData(form));for(const checkbox of form.querySelectorAll('input[type=checkbox]'))data[checkbox.name]=checkbox.checked;return data;}
function openForm(title,fields,onSubmit,extra=''){
    $('form-dialog-content').innerHTML=`<h2>${esc(title)}</h2>${formHtml('modal-form',fields,t('Review action','काम जाँचें'),extra)}`;
    $('modal-form').addEventListener('submit',async event=>{event.preventDefault();const submit=event.submitter;submit.disabled=true;try{await onSubmit(getForm(event.target));$('form-dialog').close();}catch(error){toast(error.message,true);}finally{submit.disabled=false;}});
    $('form-dialog').showModal();
}
async function propose(action,payload){
    if(!state.bundle) throw new Error(t('Select a case first.','पहले केस चुनें।'));
    const p=await api(`/api/cases/${state.bundle.claim.id}/preview`,{action,payload});await showProposal(p);
}
let reviewGeneration=0;
async function showProposal(proposal){
    const generation=++reviewGeneration;state.proposal=proposal;$('review-confirm').disabled=true;
    const summary=await window.BimaSathiI18n.localize(proposal.summary);if(generation!==reviewGeneration)return;
    $('review-title').textContent=`${proposal.caseId} · ${t('Review action','काम की समीक्षा')}`;$('review-body').textContent=summary;if(!$('review-dialog').open)$('review-dialog').showModal();$('review-confirm').disabled=false;
}
async function loadCases(){
    const result=await api(`/api/cases?q=${encodeURIComponent($('search').value)}&queue=${encodeURIComponent($('queue').value)}`);
    state.cases=result.cases;$('case-count').textContent=state.cases.length;
    $('case-list').innerHTML=state.cases.length?state.cases.map(c=>`<button type="button" class="case-card ${state.bundle?.claim.id===c.id?'active':''}" data-action="open" data-id="${esc(c.id)}"><span class="case-number">${esc(c.id)}</span><strong>${esc(c.fields.farmerName||c.display_name||t('Farmer','किसान'))}</strong><p>${esc(c.fields.crop||t('Crop pending','फसल बाकी'))} · ${esc(c.fields.village||t('Village pending','गाँव बाकी'))}</p><span class="case-bottom">${pill(c.status,c.status==='Draft'?'warn':c.status==='Rejected'?'bad':'')}<time>${esc(new Date(c.updated_at).toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'2-digit',year:'numeric'}))}</time></span></button>`).join(''):empty(t('No matching cases','कोई केस नहीं मिला'));
}
async function openCase(id){state.bundle=await api(`/api/cases/${id}`);state.view='cases';$('desk').hidden=false;$('global-panel').hidden=true;$('page-title').textContent=t('The case desk','आपका अगला कदम');$('page-description').textContent=t('A shared record. A clear next step.','एक केस। अगला काम साफ।');for(const nav of document.querySelectorAll('[data-view]'))nav.classList.toggle('active',nav.dataset.view==='cases');renderCase();await loadCases();}
async function refreshCase(){if(state.bundle)await openCase(state.bundle.claim.id);else {await loadCases();if(!state.cases.length && state.actor.kind==='operator')$('case-panel').innerHTML=`<div class="empty"><h2>Farmer permission comes first.</h2><p>Ask the farmer to send HUMAN on WhatsApp, select your verified operator account and approve the described scope. You can also request access using an exact case ID.</p>${button('Request case access','request-access')}</div>`;}}
const tabs=[['overview','Overview','जानकारी'],['assistant','Talk to BimaSathi','बीमासाथी से बात'],['intake','Intake & review','जाँचें'],['evidence','Evidence','सबूत'],['documents','Documents','दस्तावेज़'],['tasks','Tasks','बाकी काम'],['timeline','Timeline','इतिहास'],['survey','Survey','सर्वे'],['payment','Payment','भुगतान'],['appeals','Appeals','शिकायत'],['permissions','Permissions','अनुमति'],['audit','Audit','कार्य रिकॉर्ड']];
function renderCase(){
    const b=state.bundle,c=b.claim;const owner=state.actor.kind==='farmer'&&state.actor.id===c.farmer_phone;
    $('case-panel').innerHTML=`<header class="case-header"><div><span class="eyebrow">${esc(c.id)}</span><h2>${esc(c.fields.farmerName||c.display_name||t('Your case','आपका केस'))}</h2><p>${esc(c.fields.crop||t('Crop not recorded','फसल दर्ज नहीं'))} · ${esc(c.fields.village||t('Village not recorded','गाँव दर्ज नहीं'))}</p></div><div class="actions">${pill(c.status,c.status==='Draft'?'warn':'')}${button(t('Camera task','कैमरा'),'capture')}${button(t('Prepare pack','ड्राफ्ट बनाएं'),'pack','', 'primary')}${c.status==='Closed'?button(t('Reopen','दोबारा खोलें'),'reopen'):button(t('Close case','केस बंद करें'),'close')}</div></header><nav class="case-tabs" aria-label="Case sections">${tabs.map(([id,en,hi])=>`<button type="button" data-action="tab" data-id="${id}" class="${state.tab===id?'active':''}" aria-current="${state.tab===id?'page':'false'}">${esc(t(en,hi))}</button>`).join('')}</nav><div class="tab-content" id="tab-content"></div>`;
    const renderers={overview:renderOverview,assistant:renderAssistant,intake:renderIntake,evidence:renderEvidence,documents:renderDocuments,tasks:renderTasks,timeline:renderTimeline,survey:()=>renderEvents('survey'),payment:()=>renderEvents('payment'),appeals:renderAppeals,permissions:renderPermissions,audit:renderAudit};
    renderers[state.tab]();
    if(state.tab==='documents') renderDocumentSources();
    if(['documents','evidence'].includes(state.tab))for(const control of $('tab-content').querySelectorAll('[data-action="document-review"]'))if(['policy','receipt','crop_proof','land_record'].includes(b.evidence.find(e=>e.id===control.dataset.id)?.metadata.purpose))control.insertAdjacentHTML('afterend',button(t('Ask AI about original','असली दस्तावेज़ पर AI से पूछें'),'ai-document',control.dataset.id));
    if(state.tab==='overview' && state.actor.kind==='operator') $('tab-content').insertAdjacentHTML('beforeend', '<div class="form-actions">'+button('Prepare consented handover','assign')+'</div>');
    if(state.actor.role==='readonly') for(const control of $('case-panel').querySelectorAll('[data-action]')) if(!['tab','open'].includes(control.dataset.action)){control.disabled=true;control.title='Read-only account';}
}
function renderOverview(){
    const b=state.bundle,c=b.claim;
    $('tab-content').innerHTML=`<div class="metrics"><div class="metric"><small>${esc(t('MATERIAL DETAILS','जरूरी जानकारी'))}</small><strong>${esc(c.fields.confirmedAt?t('Confirmed','पुष्ट'):t('Review needed','जाँच बाकी'))}</strong><p>${esc(date(c.fields.confirmedAt))}</p></div><div class="metric"><small>${esc(t('EVIDENCE ITEMS','सबूत'))}</small><strong>${b.evidence.filter(e=>!e.withdrawn_at).length}</strong><p>${esc(t('Original files preserved','असली फाइलें सुरक्षित'))}</p></div><div class="metric"><small>${esc(t('OPEN TASKS','बाकी काम'))}</small><strong>${b.tasks.filter(t=>t.state==='open').length}</strong><p>${esc(t('Follow-ups with a source','स्रोत सहित आगे के काम'))}</p></div></div><div class="callout"><strong>${esc(t('Next action','अगला काम'))}</strong><p data-localize>${esc(b.summary.nextAction)}</p></div>${b.flags.map(flag=>`<div class="callout bad">${esc(flag)}</div>`).join('')}<div class="section"><div class="section-title"><h3>${esc(t('The farmer’s account','किसान की बात'))}</h3>${button(t('Add note','टिप्पणी जोड़ें'),'note')}</div><p class="prose" data-i18n-raw>${esc(c.fields.story||t('The first account is still pending.','पहली बात अभी दर्ज नहीं है।'))}</p></div><div class="section"><h3>${esc(t('Preparation checklist','तैयारी की सूची'))}</h3><p class="prose" data-localize>${esc(b.checklist)}</p></div><div class="callout ${b.summary.stale?'warn':''}"><strong>${esc(t('Official reporting record','आधिकारिक रिपोर्ट का रिकॉर्ड'))}</strong><p>${esc(b.summary.submitted?t('Source-backed transmission is recorded.','प्रमाण सहित जमा करने का रिकॉर्ड है।'):t('No verified official submission is recorded. Saving a case or generating a pack does not report the loss.','सत्यापित आधिकारिक जमा दर्ज नहीं है। केस सुरक्षित करना या ड्राफ्ट बनाना नुकसान की आधिकारिक रिपोर्ट नहीं है।'))}</p><p>${esc(t('Last official source','आखिरी आधिकारिक स्रोत'))}: ${esc(b.summary.lastSource||t('Unknown','पता नहीं'))} · ${esc(date(b.summary.lastOfficialUpdate))}</p></div><div class="section"><h3>${esc(t('Reporting route and urgency','रिपोर्टिंग का रास्ता और समय'))}</h3><p class="prose">${esc(c.fields.reportingRule?`${c.fields.reportingRule.title}\n${c.fields.reportingRule.route}\n${c.fields.reportingRule.deadline||'No countdown recorded'}\n${c.fields.reportingRule.uncertainty}`:t('An applicable official rule has not been verified. Contact the channel on the policy/enrolment receipt promptly; do not wait for a complete pack.','लागू आधिकारिक नियम की पुष्टि नहीं है। पॉलिसी/नामांकन रसीद के अधिकृत चैनल से जल्दी संपर्क करें; पूरा ड्राफ्ट बनने का इंतजार न करें।'))}</p>${c.fields.reportingRule?`<a href="${esc(c.fields.reportingRule.sourceUrl)}" target="_blank" rel="noreferrer">${esc(t('Rule source','नियम का स्रोत'))}</a>`:''}${state.actor.kind==='operator'?button('Apply a verified rule','apply-rule'):''}</div>`;
}
function renderIntake(){
    const b=state.bundle,c=b.claim,f=c.fields;
    const definitions=[['farmerName','Farmer name','किसान का नाम'],['crop','Crop','फसल'],['village','Village','गाँव'],['district','District','जिला'],['state','State','राज्य'],['scheme','Scheme','योजना'],['season','Season / year','मौसम / वर्ष'],['parcel','Parcel / khasra reference','खेत / खसरा संदर्भ'],['peril','Reported cause of loss','नुकसान का बताया कारण'],['stage','Crop / loss stage','फसल / नुकसान का चरण'],['lossDate','Loss date','नुकसान की तारीख','date'],['sowingDate','Sowing date','बुवाई की तारीख','date'],['policy','Policy / insurer reference','पॉलिसी / बीमा संदर्भ']];
    const fields=definitions.map(([key,en,hi,type])=>({key,label:t(en,hi),type,value:f[key] || '',hint:sourceLabel(b.fields.find(row=>row.key===key))}));
    fields.push({key:'areaValue',label:t('Affected area','प्रभावित क्षेत्र'),type:'number',value:f.area?.value,min:.0001,step:'any'},{key:'areaUnit',label:t('Area unit','इकाई'),options:['acres','hectares'],value:f.area?.unit},
        {key:'insuredValue',label:t('Insured area (if verified)','बीमित क्षेत्र (यदि रिकॉर्ड हो)'),type:'number',value:f.insuredArea?.value,min:.0001,step:'any'},{key:'insuredUnit',label:t('Insured area unit','बीमित क्षेत्र की इकाई'),options:['acres','hectares'],value:f.insuredArea?.unit},
        {key:'story',label:t('Original farmer account','किसान की असली बात'),type:'textarea',value:f.story,full:true},{key:'source',label:t('Entry source / evidence passage','जानकारी का स्रोत / दस्तावेज़ अंश'),value:t('Direct interview / farmer statement','सीधी बातचीत / किसान का कथन'),full:true,required:true});
    $('tab-content').innerHTML=`<div class="callout warn">${esc(t('Changes are candidates until the farmer reviews and confirms them. Exact dates and area units are required; local bigha conversions are not inferred.','किसान के जाँचकर पुष्ट करने तक जानकारी प्रस्तावित है। सही तारीख और क्षेत्र की इकाई जरूरी है; बीघा का माप अपने आप नहीं निकाला जाएगा।'))}</div>${formHtml('intake-form',fields,t('Preview candidate changes','बदलाव पहले देखें'))}<div class="form-actions">${button(t('Confirm reviewed details','जाँची जानकारी की पुष्टि'),'confirm-fields','', 'primary')}${button(t('Undo last edit','पिछला बदलाव हटाएँ'),'undo')}</div><details class="section"><summary>${esc(t('Field sources and confirmations','जानकारी के स्रोत और पुष्टि'))}</summary><div class="table-wrap"><table><thead><tr><th>Field</th><th>Value</th><th>Source / actor</th><th>Confirmation</th></tr></thead><tbody>${b.fields.map(row=>`<tr><td>${esc(row.key)}</td><td data-i18n-raw>${esc(typeof row.value==='object'?JSON.stringify(row.value):row.value)}</td><td data-i18n-raw>${esc(row.source_text)}<br>${esc(row.entered_by)}</td><td>${esc(sourceLabel(row))}<br>${esc(date(row.confirmed_at))}</td></tr>`).join('')}</tbody></table></div></details>`;
    $('intake-form').addEventListener('submit',event=>safeSubmit(event,async data=>{
        const values={};for(const [key] of definitions)if(data[key])values[key]=data[key];values.policy=data.policy||null;
        if(data.areaValue)values.area={value:Number(data.areaValue),unit:data.areaUnit};if(data.insuredValue)values.insuredArea={value:Number(data.insuredValue),unit:data.insuredUnit};if(data.story)values.story=data.story;
        await propose('edit',{fields:values,source:data.source,sourceType:state.actor.kind==='farmer'?'farmer_statement':'operator_entry'});
    }));
}
async function safeSubmit(event,fn){event.preventDefault();const submit=event.submitter;submit.disabled=true;try{await fn(getForm(event.target));}catch(error){toast(error.message,true);}finally{submit.disabled=false;}}
const proofNames={crop_photo:'Crop photograph',identity:'Identity proof',crop_proof:'Crop proof',land_record:'Land record',policy:'Policy document',receipt:'Receipt',other:'Other document'};
const cameraViews={wide:'Wide field',close:'Damage close-up',boundary:'Boundary or landmark'};
const cameraPlans={pair:['wide','close'],wide:['wide'],close:['close'],boundary:['boundary']};
const cameraDrafts=new Map();
const cameraCopy={
    en:['Keep photo','Review this photo. Keep it or take it again.'],hi:['फोटो रखें','फोटो देखें। इसे रखें या फिर से लें।'],
    bn:['ছবি রাখুন','ছবি দেখুন। এটি রাখুন অথবা আবার তুলুন।'],gu:['ફોટો રાખો','ફોટો જુઓ. તેને રાખો અથવા ફરી લો.'],
    kn:['ಫೋಟೋ ಉಳಿಸಿ','ಫೋಟೋ ನೋಡಿ. ಉಳಿಸಿ ಅಥವಾ ಮತ್ತೆ ತೆಗೆಯಿರಿ.'],ml:['ഫോട്ടോ സൂക്ഷിക്കുക','ഫോട്ടോ നോക്കുക. സൂക്ഷിക്കുക അല്ലെങ്കിൽ വീണ്ടും എടുക്കുക.'],
    mr:['फोटो ठेवा','फोटो पाहा. तो ठेवा किंवा पुन्हा घ्या.'],od:['ଫଟୋ ରଖନ୍ତୁ','ଫଟୋ ଦେଖନ୍ତୁ। ଏହା ରଖନ୍ତୁ କିମ୍ବା ପୁଣି ଉଠାନ୍ତୁ।'],
    pa:['ਫੋਟੋ ਰੱਖੋ','ਫੋਟੋ ਦੇਖੋ। ਇਸ ਨੂੰ ਰੱਖੋ ਜਾਂ ਦੁਬਾਰਾ ਲਓ।'],ta:['படத்தை வைத்துக்கொள்ளுங்கள்','படத்தைப் பாருங்கள். வைத்துக்கொள்ளுங்கள் அல்லது மீண்டும் எடுங்கள்.'],
    te:['ఫోటో ఉంచండి','ఫోటో చూడండి. దాన్ని ఉంచండి లేదా మళ్లీ తీయండి.'],
};
function canCapture(b){
    return Boolean(window.SmartCamera) && state.actor.kind==='operator' && state.actor.role!=='readonly' &&
        b.consents.some(c=>c.kind==='operator'&&c.state==='approved'&&Date.parse(c.expires_at)>Date.now()&&c.scopes.some(scope=>scope==='evidence'||scope==='manage'));
}
async function uploadEvidence(caseId,file,details){
    const response=await fetch('/api/cases/'+encodeURIComponent(caseId)+'/evidence?'+new URLSearchParams(details),{
        method:'POST',headers:{'Content-Type':file.type||'application/octet-stream','X-Bimasathi-Actor':state.actor.kind},body:file
    });
    if(!response.ok){
        const result=await response.json().catch(()=>null);
        throw new Error(result?.error || 'The upload could not be completed.');
    }
}
function cameraControls(draft){
    if(!draft)return `<div class="actions"><label>Camera views<select id="camera-views"><option value="pair">Wide field and damage close-up</option>${Object.entries(cameraViews).map(([key,val])=>`<option value="${key}">${esc(val)}</option>`).join('')}</select></label>${button('Open guided camera','camera-start','', 'primary')}</div>`;
    const preview=draft.photos.map(photo=>`<figure><img src="${esc(photo.url)}" alt="${esc(cameraViews[photo.kind])}"><figcaption>${esc(cameraViews[photo.kind])}</figcaption></figure>`).join('');
    return `<div class="guided-previews">${preview}</div><div class="actions"><button id="camera-upload" type="button" class="primary" data-action="camera-upload" ${draft.saving?'disabled':''}>${draft.saving?'Attaching photos…':'Attach photos to case'}</button><button type="button" data-action="camera-discard" ${draft.saving?'disabled':''}>Discard pending photos</button></div>`;
}
function showCameraDraft(caseId){
    if(state.view==='cases'&&state.tab==='evidence'&&state.bundle?.claim.id===caseId&&$('camera-controls'))
        $('camera-controls').innerHTML=cameraControls(cameraDrafts.get(caseId));
}
async function startGuidedCamera(b){
    if(!canCapture(b))throw new Error('Farmer permission to add evidence is required.');
    const caseId=b.claim.id;
    const shots=cameraPlans[$('camera-views').value];
    const lang=window.BimaSathiI18n?.language || state.lang;
    const labels=window.BIMA_LANG.text[lang] || window.BIMA_LANG.text.en;
    const [keepPhoto,reviewPhoto]=cameraCopy[lang] || cameraCopy.en;
    const copy={...labels,keepPhoto,reviewPhoto,shot_boundary:labels.shot_mark,tip_boundary:labels.tip_mark};
    const photos=await window.SmartCamera.capture({
        shots,review:true,t:key=>copy[key] || key,
        say:text=>window.BimaVoice.speak(text,lang,{endpoint:'/api/voice/speak'})
    });
    if(!photos)return;
    cameraDrafts.set(caseId,{photos:photos.map(photo=>({...photo,requestId:crypto.randomUUID()})),saving:false});
    showCameraDraft(caseId);
    $('camera-upload')?.focus();
}
async function attachGuidedPhotos(b){
    const caseId=b.claim.id,draft=cameraDrafts.get(caseId);
    if(!draft || draft.saving)return;
    draft.saving=true;
    showCameraDraft(caseId);
    try {
        while(draft.photos.length){
            const photo=draft.photos[0];
            const details={filename:photo.blob.name || cameraViews[photo.kind]+'.jpg',view:photo.kind,purpose:'crop_photo',requestId:photo.requestId};
            if(photo.origin==='camera'){
                details.camera='true';details.capturedAt=new Date(photo.at).toISOString();
            }
            await uploadEvidence(caseId,photo.blob,details);
            URL.revokeObjectURL(photo.url);
            draft.photos.shift();
        }
    }catch(error){
        toast('Remaining photos are ready to retry. '+error.message,true);
    }finally{
        draft.saving=false;
        if(!draft.photos.length)cameraDrafts.delete(caseId);
        showCameraDraft(caseId);
    }
    if(!draft.photos.length)toast('Photos saved to case '+caseId+'.');
    if(state.view==='cases'&&state.tab==='evidence'&&state.bundle?.claim.id===caseId)await refreshCase();
}
function renderEvidence(){
 const b=state.bundle;
 const draft=cameraDrafts.get(b.claim.id);
 const options=Object.entries(proofNames).map(([key,name])=>'<option value="'+key+'">'+esc(name)+'</option>').join('');
 $('tab-content').innerHTML=`<div class="callout">If safe, capture a wide field view, a close-up and a boundary/landmark. Quality flags are suggestions for review; they do not decide eligibility or authenticity.</div><p>Identity proof is optional unless the applicable official process requires it. Prefer a masked copy. Never send OTPs or passwords. Identity proof needs separate permission and is excluded from AI reading.</p><form id="upload-form" class="workspace-form"><div class="form-grid"><label>Original photos / PDF<input id="evidence-upload" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple required></label><label>Document purpose<select name="purpose">${options}</select></label><label>View / document type<select name="view"><option value="wide">Wide field</option><option value="close">Damage close-up</option><option value="boundary">Boundary or landmark</option><option value="document">Document</option><option value="other">Other</option></select></label></div><div class="form-actions"><button type="submit" class="primary">Upload originals</button>${button('Open camera task','capture')}${button('Add contextual observation','corroboration')}</div><p>JPEG, PNG, WebP or PDF · 25 MB per file. Originals remain private to authorized case participants.</p></form><div class="evidence-grid">${b.evidence.map((e,i)=>{
 const m=e.metadata||{};
 if(e.restricted)return '<article class="evidence-card"><div class="file-placeholder">'+esc(e.metadata.classificationPending?'Choose file purpose':'Restricted identity proof')+'</div><p>'+esc(e.metadata.classificationPending?'The farmer must choose the file purpose before sharing this original.':'Separate identity permission is required to view this file.')+'</p></article>';
 return `<article class="evidence-card" ${m.purpose==='identity'?'data-sensitive="true"':''}>${e.mime_type.startsWith('image/')?'<img src="/api/evidence/'+esc(e.id)+'?inline=true&actor='+state.actor.kind+'" alt="Original evidence" loading="lazy">':'<div class="file-placeholder">Original document</div>'}<div class="evidence-body"><h3>${i+1}. <span>${esc(proofNames[m.purpose]||'Choose file purpose')}</span></h3>${pill(e.withdrawn_at?'Withdrawn':m.reviewState==='human_reviewed'?'Human reviewed':'Stored, not verified','warn')}<p>${esc(date(e.created_at))}</p>${(e.analysis.flags||[]).map(flag=>'<p class="callout warn">'+esc(flag)+'</p>').join('')}<p data-i18n-raw>${esc((m.notes||[]).map(n=>n.text).join(' · '))}</p><div class="actions"><a class="button" href="/api/evidence/${esc(e.id)}?actor=${state.actor.kind}">Original</a>${button('Save classification','classify-proof',e.id)}${button('Annotate / review','annotate',e.id)}${button('Review source / missing items','document-review',e.id)}${!e.withdrawn_at?button('Withdraw','withdraw',e.id):''}</div><details><summary>Text &amp; provenance</summary><p>${esc(m.extractionMethod||'No extraction')}</p><pre class="document-text">${esc(m.extractedText||'No readable text layer. Review the original or record a source passage manually.')}</pre><code>${esc(e.sha256)}</code></details></div></article>`;
 }).join('')}</div>`;
 if(canCapture(b) || draft){
   $('tab-content').insertAdjacentHTML('afterbegin',`<section class="row-card guided-camera"><h3>Guided crop photos</h3><p>Use the live framing and quality prompts when it is safe to take photos. Review each shot before attaching it to the case.</p><div id="camera-controls">${cameraControls(draft)}</div></section>`);
 }
 $('tab-content').insertAdjacentHTML('beforeend','<h3>Contextual observations</h3>'+b.events.filter(e=>e.kind==='corroboration').map(e=>'<article class="row-card"><p data-i18n-raw>'+esc(e.description)+'</p><p data-i18n-raw>'+esc(e.source)+'</p><p data-i18n-raw>'+esc(e.details.uncertainty)+'</p></article>').join(''));
 $('upload-form').addEventListener('submit',event=>safeSubmit(event,async data=>{
   for(const file of $('evidence-upload').files)await uploadEvidence(b.claim.id,file,{filename:file.name,view:data.view,purpose:data.purpose});
   toast('Originals received and saved.');await refreshCase();
 }));
}
function renderDocuments(){
    const b=state.bundle;
    $('tab-content').innerHTML=`<div class="section-title"><h3>${esc(t('Reviewed preparation, preserved versions','जाँचे ड्राफ्ट और पुराने संस्करण'))}</h3>${button(t('Prepare document','दस्तावेज़ बनाएं'),'new-document','', 'primary')}</div><div class="callout warn">${esc(t('Only farmer-confirmed material details populate generated drafts. Templates are BimaSathi preparation layouts; an applicable official form/version must be verified separately. Approval does not transmit a claim.','केवल किसान की पुष्ट जरूरी जानकारी ड्राफ्ट में भरी जाती है। यह बीमासाथी का तैयारी प्रारूप है; लागू आधिकारिक फॉर्म अलग से जाँचें। मंजूरी से क्लेम अपने आप जमा नहीं होता।'))}</div>${b.documents.map(d=>`<article class="row-card"><div class="section-title"><h3>${esc(d.title)} · v${d.revision}</h3>${pill(d.state,d.state==='draft'?'warn':'')}</div><p>${esc(date(d.created_at))} · ${esc(d.created_by)}</p><div class="actions"><a class="button" href="/api/documents/${esc(d.id)}/pdf?actor=${state.actor.kind}">${esc(t('Download PDF','PDF डाउनलोड'))}</a>${button(t('Approve wording','बात मंजूर करें'),'approve-doc',d.id)}${button(t('Approve official sharing','आधिकारिक साझा करने की मंजूरी'),'share-doc',d.id)}${button(t('Private link','निजी लिंक'),'doc-link',d.id)}</div><details><summary>${esc(t('Read the full draft','पूरा ड्राफ्ट पढ़ें'))}</summary><pre class="document-text">${esc(d.content)}</pre></details></article>`).join('')||empty(t('No documents prepared yet','अभी कोई दस्तावेज़ नहीं बना'))}`;
}
function renderDocumentSources(){
    const files=state.bundle.evidence.filter(e=>!e.restricted).filter(e=>e.mime_type==='application/pdf'||e.metadata.view==='document'||e.metadata.documentReview);
    const section=document.createElement('section');section.className='section';
    section.innerHTML=`<h3>${esc(t('Policy and query source workbench','पॉलिसी और नोटिस की स्रोत समीक्षा'))}</h3><p>${esc(t('Read original passages, classify held documents and record exact requested items. Source mismatches remain review flags; nothing silently changes case facts.','असली अंश पढ़ें, दस्तावेज़ का प्रकार और माँगी गई चीजें दर्ज करें। अंतर होने पर जाँच का संकेत मिलेगा; केस की जानकारी अपने आप नहीं बदलेगी।'))}</p>${files.map(e=>`<article class="row-card"><h3>${esc(e.metadata.filename||e.mime_type)}</h3><p>${esc(e.metadata.documentReview?.kind||'Classification pending')} · ${esc(e.metadata.documentReview?.actor||'Source review pending')}</p><p class="prose">${esc(e.metadata.documentReview?.passage||e.metadata.extractedText?.slice(0,1000)||'No readable text layer. Review the original and transcribe the relevant passage.')}</p>${(e.metadata.documentReview?.requirements||[]).map(r=>`<p><strong>${esc(r.name)}</strong><br>${esc(r.source)}</p>`).join('')}<div class="actions"><a class="button" href="/api/evidence/${esc(e.id)}?actor=${state.actor.kind}">${esc(t('Open original','असली दस्तावेज़'))}</a>${button(t('Review source / missing items','स्रोत / बाकी दस्तावेज़ जाँचें'),'document-review',e.id)}</div></article>`).join('')||`<p>${esc(t('Upload a policy, query, receipt or rejection notice in Evidence first.','पहले सबूत में पॉलिसी, नोटिस, रसीद या अस्वीकृति का दस्तावेज़ भेजें।'))}</p>`}`;
    $('tab-content').prepend(section);
}
function renderTasks(){
    const b=state.bundle;
    $('tab-content').innerHTML=`<div class="section-title"><h3>${esc(t('Next actions and reminders','अगले काम और याद दिलाना'))}</h3>${button(t('Add task','काम जोड़ें'),'new-task','', 'primary')}</div><div class="callout">${esc(t('Reminders respect farmer opt-in and quiet hours. Outside an open WhatsApp reply window, proactive delivery waits for approved message templates. Completed tasks are suppressed.','किसान की अनुमति और शांति के समय का ध्यान रखा जाता है। WhatsApp की जवाब अवधि के बाहर संदेश के लिए मंजूर टेम्पलेट चाहिए। पूरे काम की याद नहीं दिलाई जाएगी।'))}</div>${b.tasks.map(task=>`<article class="row-card"><div class="section-title"><h3>${esc(task.title)}</h3>${pill(task.state,task.state==='open'?'warn':'')}</div><p>${esc(task.kind)} · ${esc(date(task.due_at))}<br>${esc(t('Basis','आधार'))}: ${esc(task.basis)}<br>${esc(t('Owner','जिम्मेदारी'))}: ${esc(task.owner_id||'Unassigned')}</p>${task.state==='open'?`<div class="actions">${button(t('Completed','पूरा हुआ'),'task-done',task.id)}${button(t('Snooze','बाद में याद दिलाएँ'),'task-snooze',task.id)}${button(t('Cancel task','काम रद्द करें'),'task-cancel',task.id)}</div>`:''}</article>`).join('')||empty(t('No tasks recorded','कोई काम दर्ज नहीं'))}`;
}
function renderTimeline(){
    const b=state.bundle;
    $('tab-content').innerHTML=`<div class="section-title"><h3>${esc(t('Case chronology','केस का इतिहास'))}</h3>${button(t('Record sourced event','स्रोत वाला रिकॉर्ड जोड़ें'),'new-event','', 'primary')}</div><div class="callout warn">${esc(t('Farmer statements remain unverified reports. Only a supervisor with source proof may record a verified official event. Official references are separate from the internal case ID.','किसान की बताई बात असत्यापित रिपोर्ट रहती है। स्रोत प्रमाण देखकर सुपरवाइज़र ही आधिकारिक घटना को सत्यापित कर सकता है। आधिकारिक संदर्भ केस ID से अलग है।'))}</div><div class="timeline">${b.events.map(e=>`<article class="timeline-item"><strong>${esc(e.kind.replace(/_/g,' '))} ${pill(e.verified?t('Human-verified source','मानव ने स्रोत जाँचा'):t('Unverified report','असत्यापित'),e.verified?'':'warn')}</strong><time>${esc(date(e.source_at))}</time><p>${esc(e.description)}</p><p>${esc(t('Source','स्रोत'))}: ${esc(e.source)}<br>${esc(e.actor)}${e.details.reference?`<br>Official reference: ${esc(e.details.reference)}`:''}${e.proof_id?`<br><a href="/api/evidence/${esc(e.proof_id)}">${esc(t('Source proof','स्रोत प्रमाण'))}</a>`:''}</p></article>`).join('')||empty(t('No timeline records yet','अभी इतिहास दर्ज नहीं'))}</div>`;
}
function renderEvents(kind){
    const b=state.bundle;const entries=b.events.filter(e=>kind==='survey'?e.kind.startsWith('survey'):e.kind.startsWith('payment')||e.kind==='decision');
    $('tab-content').innerHTML=`<div class="section-title"><h3>${esc(kind==='survey'?t('Survey companion','सर्वे सहायता'):t('Payment and discrepancy assistance','भुगतान और अंतर की सहायता'))}</h3>${button(t('Record update','जानकारी जोड़ें'),kind==='survey'?'survey-event':'payment-event','', 'primary')}</div><div class="callout">${esc(kind==='survey'?t('Keep policy records, parcel details and available evidence ready. Farmer availability is separate from an official appointment. Do not modify original evidence after a visit.','पॉलिसी, खेत की जानकारी और उपलब्ध सबूत तैयार रखें। आपकी उपलब्धता और आधिकारिक समय अलग हैं। पुराने सबूत न बदलें।'):t('Use actual notices and receipts to record approval, partial payment, failure or a missing deposit. No payout is predicted. Never provide an OTP, password or full bank credentials.','असली नोटिस और रसीद से मंजूरी, आंशिक भुगतान, असफल भुगतान या जमा न होने की बात दर्ज करें। भुगतान का अनुमान नहीं लगाया जाता। OTP, पासवर्ड या पूरी बैंक जानकारी न दें।'))}</div>${entries.map(e=>`<article class="row-card"><h3>${esc(e.kind.replace(/_/g,' '))}</h3><p>${esc(e.description)}</p><p>${esc(e.source)} · ${esc(date(e.source_at))}</p>${e.details.amount!==null&&e.details.amount!==undefined?`<strong>INR ${esc(e.details.amount)}</strong>`:''}${e.details.appointmentAt?`<p>Appointment: ${esc(date(e.details.appointmentAt))}</p>`:''}${pill(e.verified?t('Human-verified source','स्रोत जाँचा गया'):t('Not officially verified','आधिकारिक पुष्टि नहीं'),e.verified?'':'warn')}</article>`).join('')||empty(t('No sourced updates recorded','स्रोत वाली जानकारी दर्ज नहीं'))}<div class="form-actions">${button(t('Add follow-up task','आगे का काम जोड़ें'),'new-task')}${button(t('Prepare factual appeal','तथ्य वाली शिकायत बनाएं'),'appeal')}</div>`;
}
function renderAppeals(){
    const b=state.bundle;
    $('tab-content').innerHTML=`<div class="section-title"><h3>${esc(t('A factual request for review','तथ्यों पर समीक्षा का अनुरोध'))}</h3>${button(t('Prepare appeal','शिकायत ड्राफ्ट बनाएं'),'appeal','', 'primary')}</div><p>${esc(t('Review the actual notice, case chronology and supporting records together. State the issue and requested correction without inventing reasons or promising a result. Verify the appeal route and deadline before sharing.','असली नोटिस, केस का इतिहास और सबूत साथ जाँचें। कारण गढ़े या नतीजे का वादा किए बिना समस्या और जरूरी सुधार बताएं। भेजने से पहले सही चैनल और समय सीमा जाँचें।'))}</p><div class="section"><h3>${esc(t('Recorded rejection / query reasons','दर्ज अस्वीकृति / पूछताछ के कारण'))}</h3>${b.events.filter(e=>['rejection','official_query','payment_issue'].includes(e.kind)).map(e=>`<article class="row-card"><strong>${esc(e.description)}</strong><p>${esc(e.source)} · ${esc(date(e.source_at))}</p></article>`).join('')||`<p>${esc(t('No notice reason is recorded yet. Add the original document and its exact passage.','अभी नोटिस का कारण दर्ज नहीं है। असली दस्तावेज़ और उसका सही अंश जोड़ें।'))}</p>`}</div><div class="section"><h3>${esc(t('Preserved grievance versions','शिकायत के पुराने ड्राफ्ट'))}</h3>${b.documents.filter(d=>d.kind==='appeal').map(d=>`<article class="row-card"><h3>${esc(d.title)} · v${d.revision}</h3><a class="button" href="/api/documents/${esc(d.id)}/pdf?actor=${state.actor.kind}">PDF</a><pre class="document-text">${esc(d.content)}</pre>${button(t('Approve wording','बात मंजूर करें'),'approve-doc',d.id)}</article>`).join('')}</div>`;
}
function renderPermissions(){
    const b=state.bundle;
    $('tab-content').innerHTML=`<div class="section-title"><h3>${esc(t('Help with your permission','आपकी अनुमति से सहायता'))}</h3>${button(t('Request scoped access','सीमित अनुमति माँगें'),'new-consent','', 'primary')}</div><div class="callout">${esc(t('The farmer approves from their own WhatsApp account or private portal. A helper may supply candidates and evidence within scope; material facts and official sharing still require the farmer. Permissions expire and can be revoked.','किसान अपने WhatsApp या निजी पोर्टल से मंजूरी देता है। सहायक सीमा के अनुसार जानकारी और सबूत दे सकता है; जरूरी तथ्य और आधिकारिक साझा करना किसान मंजूर करता है। अनुमति का समय पूरा हो सकता है और इसे रद्द कर सकते हैं।'))}</div>${b.consents.map(c=>`<article class="row-card"><div class="section-title"><h3>${esc(c.kind)} · ${esc(c.grantee)}</h3>${pill(c.state,c.state==='approved'?'':'warn')}</div><p>${esc(t('Scope','सीमा'))}: ${esc(c.scopes.join(', '))}<br>${esc(t('Expires','समय पूरा'))}: ${esc(date(c.expires_at))}</p><div class="actions">${button(t('Approve','मंजूर करें'),'consent-approve',c.id)}${button(t('Deny','मना करें'),'consent-deny',c.id)}${button(t('Revoke','अनुमति रद्द'),'consent-revoke',c.id)}</div></article>`).join('')||`<p>${esc(t('No access has been requested.','अभी कोई अनुमति नहीं माँगी गई।'))}</p>`}<h3>${esc(t('Privacy and notification preferences','गोपनीयता और संदेशों की पसंद'))}</h3>${formHtml('preferences-form',[
        {key:'reminders',label:t('Task reminders','बाकी काम की याद'),type:'check',value:b.claim.preferences.reminders},{key:'weather',label:t('Weather-event check-ins','मौसम की घटना पर पूछताछ'),type:'check',value:b.claim.preferences.weather},{key:'community',label:t('Anonymous community incident counts','बिना नाम सामुदायिक गिनती'),type:'check',value:b.claim.preferences.community},{key:'location',label:t('Contextual location observations','स्थान संबंधी अवलोकन'),type:'check',value:b.claim.preferences.location},{key:'retainProfile',label:t('Retain profile for future seasons','अगले मौसम के लिए प्रोफाइल रखें'),type:'check',value:b.claim.preferences.retainProfile},{key:'discreet',label:t('Discreet notifications on shared devices','साझा फोन पर निजी जानकारी छिपाएँ'),type:'check',value:b.claim.preferences.discreet},{key:'quietStart',label:t('Quiet hours start (India time)','शांति का समय शुरू (भारत)'),type:'number',value:b.claim.preferences.quietStart??20,min:0,max:23},{key:'quietEnd',label:t('Quiet hours end (India time)','शांति का समय खत्म (भारत)'),type:'number',value:b.claim.preferences.quietEnd??8,min:0,max:23}
    ],t('Review preferences','पसंद जाँचें'))}<div class="form-actions">${button(t('Leave feedback','अपनी राय दें'),'feedback')}</div>`;
    // Only the farmer can change these (server rule). Show operators the current choices read-only
    // instead of a form that previews fine and then fails on confirm.
    if(!(state.actor.kind==='farmer'&&state.actor.id===b.claim.farmer_phone)){
        const form=$('preferences-form');for(const control of form.querySelectorAll('input,select,textarea'))control.disabled=true;
        form.querySelector('.form-actions')?.remove();document.querySelector('#tab-content [data-action="feedback"]')?.closest('.form-actions')?.remove();
        form.insertAdjacentHTML('afterend',`<p class="callout">${esc(t('Only the farmer can change these, from WhatsApp (send PREFERENCES) or their private link.','इन्हें केवल किसान बदल सकते हैं: WhatsApp पर PREFERENCES भेजकर या अपने निजी लिंक से।'))}</p>`);
        return;
    }
    $('preferences-form').addEventListener('submit',event=>safeSubmit(event,data=>propose('preferences',data)));
}
function renderAudit(){const b=state.bundle;$('tab-content').innerHTML=`<div class="callout ${b.auditIntegrity?'':'bad'}"><strong>${esc(b.auditIntegrity?t('Linked audit entries are consistent','कार्य रिकॉर्ड की कड़ियाँ मेल खाती हैं'):t('Audit integrity check failed — review required','कार्य रिकॉर्ड की जाँच असफल — समीक्षा जरूरी'))}</strong><p>${esc(t('Original messages and historical pre-chain records remain preserved. Hash links detect changes to chained records; database administrators remain a separate trust boundary.','असली संदेश और पुराने रिकॉर्ड सुरक्षित हैं। जुड़ी कड़ियों में बदलाव का पता लगाया जाता है।'))}</p></div><div class="table-wrap"><table><thead><tr><th>When</th><th>Action / actor</th><th>Details</th></tr></thead><tbody>${b.audit.map(a=>`<tr><td>${esc(date(a.created_at))}</td><td>${esc(a.action)}<br>${esc(a.actor||a.details.actor||'WhatsApp source')}</td><td><details><summary>${esc(t('Inspect','देखें'))}</summary><pre class="document-text">${esc(JSON.stringify(a.details,null,2))}</pre><code>${esc(a.entry_hash||'Historical entry')}</code></details></td></tr>`).join('')}</tbody></table></div>`;}

async function showLink(purpose,documentId){const result=await api(`/api/cases/${state.bundle.claim.id}/link`,{purpose,documentId});$('form-dialog-content').innerHTML=`<h2>${esc(t('Private, expiring link','निजी, सीमित समय का लिंक'))}</h2><p>${esc(t('Open on your phone. Share only with the intended person; this link grants limited access.','फोन पर खोलें। केवल सही व्यक्ति के साथ साझा करें; इस लिंक से सीमित जानकारी खुलती है।'))}</p><a class="button primary link-text" href="${esc(result.url)}" target="_blank" rel="noreferrer">${esc(t('Open private task','निजी काम खोलें'))}</a><p class="link-text">${esc(result.url)}</p>`;$('form-dialog').showModal();}
async function eventForm(kind){const b=state.bundle;const options=kind==='survey'?['survey_requested','survey_scheduled','survey_missed']:kind==='payment'?['payment','payment_issue','decision']:['submission','acknowledgement','official_query','rejection','decision','survey_requested','survey_scheduled','survey_missed','payment','payment_issue','followup','closure'];
    openForm(t('Record a sourced event','स्रोत वाली बात दर्ज करें'),[
        {key:'kind',label:t('Event type','रिकॉर्ड का प्रकार'),options,required:true},{key:'sourceAt',label:t('Source / receipt date','स्रोत / रसीद की तारीख'),type:'datetime-local',required:true},
        {key:'description',label:t('Exact account or notice passage','सही बात या नोटिस का अंश'),type:'textarea',required:true,full:true},{key:'source',label:t('Source / issuer / channel','स्रोत / जारीकर्ता / चैनल'),required:true,full:true},
        {key:'reference',label:t('Actual official reference, if available','असली आधिकारिक संदर्भ (यदि हो)')},{key:'channel',label:t('Transmission channel','भेजने का चैनल')},
        {key:'proofId',label:t('Proof from this case','इसी केस का प्रमाण'),options:[['','No proof selected'],...b.evidence.filter(e=>!e.withdrawn_at).map((e,i)=>[e.id,`${i+1}. ${e.metadata.filename||e.mime_type}`])]},
        {key:'amount',label:t('Recorded amount (INR), if applicable','दर्ज रकम (₹), यदि लागू हो'),type:'number',min:0,step:'0.01'},
        {key:'appointmentAt',label:t('Recorded appointment, if applicable','दर्ज सर्वे का समय (यदि हो)'),type:'datetime-local'},
        ...(state.actor.kind==='operator'&&['admin','supervisor'].includes(state.actor.role)?[{key:'verified',label:'I reviewed the attached official-source proof and its actual reference/date',type:'check',full:true}]:[])
    ],data=>{if(data.amount==='')delete data.amount;return propose('event',data);});
}
async function action(name,id){
    const b=state.bundle;
    if(name==='ai-accept'){
        const result=await api(`/api/assistant/${id}/accept`,{});assistantResult=null;state.tab='intake';await openCase(result.caseId);
        toast(t('Candidates saved. Review the original and confirm the material details separately.','प्रस्ताव सुरक्षित है। असली स्रोत जाँचकर जरूरी तथ्यों की अलग पुष्टि करें।'));return;
    }
    if(name==='ai-dismiss'){await api(`/api/assistant/${id}/dismiss`,{});assistantResult=null;renderAssistant();return;}
    if(name==='ai-read'){await window.BimaSathiVoice?.speak(assistantResult?.reply || '');return;}
    if(name==='ai-document'){state.tab='assistant';renderCase();$('assistant-evidence').value=id;$('assistant-text').value=t('Explain this document and propose explicitly supported case details. Quote the source and identify uncertainty.','इस दस्तावेज़ को सरल भाषा में समझाएँ। स्रोत का सही अंश दिखाएँ और केवल स्पष्ट जानकारी का प्रस्ताव दें।');return;}
    if(name==='open'){await openCase(id);return;}
    if(name==='tab'){state.tab=id;renderCase();return;}
    if(name==='camera-start'){await startGuidedCamera(b);return;}
    if(name==='camera-upload'){await attachGuidedPhotos(b);return;}
    if(name==='camera-discard'){
        const draft=cameraDrafts.get(b.claim.id);
        if(!draft || draft.saving)return;
        for(const photo of draft.photos)URL.revokeObjectURL(photo.url);
        cameraDrafts.delete(b.claim.id);showCameraDraft(b.claim.id);return;
    }
    if(name==='capture'){await showLink('capture');return;}
    if(name==='doc-link'){await showLink('document',id);return;}
    if(name==='pack'){await propose('document',{kind:'pack'});return;}
    if(name==='undo'){await propose('undo',{});return;}
    if(name==='confirm-fields'){await propose('confirm',{});return;}
    if(name==='note'){openForm(t('Add an attributed note','अपने नाम से टिप्पणी जोड़ें'),[{key:'text',label:t('Note / original account','टिप्पणी / असली बात'),type:'textarea',required:true,full:true},{key:'source',label:t('Source','स्रोत'),required:true,value:state.actor.kind==='farmer'?'Farmer statement':'Operator observation',full:true}],data=>propose('note',data));return;}
    if(name==='classify-proof'){const e=b.evidence.find(e=>e.id===id);openForm('Choose file purpose',[{key:'purpose',label:'Document purpose',options:Object.entries(proofNames),value:e.metadata.purpose||'other'}],data=>propose('evidence_classify',{id,...data}));return;}
    if(name==='document-review'){
        const e=b.evidence.find(file=>file.id===id);openForm('Review a source document',[
            {key:'kind',label:'Document classification',options:['policy','query','rejection','receipt','land_record','crop_proof','identity','other'],value:e.metadata.documentReview?.kind || 'policy'},
            {key:'page',label:'Page / section reference',value:e.metadata.documentReview?.page || ''},
            {key:'passage',label:'Exact source passage (human transcription)',type:'textarea',required:true,full:true,value:e.metadata.documentReview?.passage || e.metadata.extractedText?.slice(0,3000) || ''},
            {key:'legible',label:'The relevant passage is legible in the original',type:'check',value:true},
            {key:'crop',label:'Policy crop, as written'},{key:'season',label:'Policy season, as written'},{key:'parcel',label:'Policy parcel reference'},{key:'insuredArea',label:'Policy insured area, with acres / hectares'},
            {key:'requirements',label:'Requested missing items: one per line as name | type | authorized source/basis',type:'textarea',full:true,placeholder:'Readable land record | land_record | Query page 2; authorized land-record office'}
        ],data=>{const fields={};for(const key of ['crop','season','parcel','insuredArea'])if(data[key])fields[key]=data[key];const requirements=data.requirements.split('\n').filter(line=>line.trim()).map(line=>{const [name,kind,source]=line.split('|').map(s=>s.trim());return {name,kind,source};});return propose('document_review',{id,kind:data.kind,page:data.page,passage:data.passage,legible:data.legible,fields,requirements});});return;
    }
    if(name==='new-document'||name==='appeal'){
        openForm(t('Prepare a factual draft','तथ्य वाला ड्राफ्ट बनाएं'),[{key:'kind',label:t('Document type','दस्तावेज़ का प्रकार'),options:[['pack','Claim preparation pack'],['intimation','Intimation draft'],['evidence','Evidence inventory'],['survey','Survey request'],['appeal','Grievance / appeal'],['request','Missing-document request'],['handover','Case handover'],['shift','Pending-action handover']],value:name==='appeal'?'appeal':'pack'},
            {key:'recipient',label:t('Intended recipient (verify official route)','प्राप्तकर्ता (अधिकृत चैनल जाँचें)')},{key:'reason',label:t('Actual query/rejection reason or complaint','असली पूछताछ/अस्वीकृति का कारण या शिकायत'),type:'textarea',full:true,value:name==='appeal'?b.events.find(e=>e.kind==='rejection')?.description:''},
            {key:'resolution',label:t('Requested review / correction','जरूरी समीक्षा / सुधार'),type:'textarea',full:true},{key:'items',label:t('Requested missing documents','जरूरी बाकी दस्तावेज़'),type:'textarea',full:true},{key:'content',label:t('Additional reviewed wording','जाँची गई अतिरिक्त बात'),type:'textarea',full:true},
            {key:'sourceEvidence',label:t('Source notice','स्रोत नोटिस'),options:[['','No notice selected'],...b.evidence.map((e,i)=>[e.id,`${i+1}. ${e.metadata.filename||e.mime_type}`])]}],data=>propose('document',data));return;
    }
    if(name==='approve-doc'){await propose('document_approve',{id});return;}
    if(name==='share-doc'){openForm(t('Approve a named official recipient','अधिकृत प्राप्तकर्ता को मंजूरी'),[{key:'recipient',label:t('Official recipient / route','अधिकृत प्राप्तकर्ता / चैनल'),required:true,full:true}],data=>propose('share_approve',{id,...data}),`<p>${esc(t('This records your permission; it does not transmit the claim. Actual submission proof is recorded separately.','इससे आपकी अनुमति दर्ज होती है; क्लेम अपने आप नहीं भेजा जाता। असली जमा का प्रमाण अलग दर्ज होता है।'))}</p>`);return;}
    if(name==='new-task'){const staff=await api('/api/operators');openForm(t('Create a sourced task','स्रोत सहित काम जोड़ें'),[{key:'title',label:t('What needs doing?','क्या काम बाकी है?'),required:true,full:true},{key:'kind',label:t('Task type','काम का प्रकार'),options:['followup','document','intimation','survey','payment','grievance','renewal']},{key:'dueAt',label:t('Due time (device local time)','आखिरी समय (आपके फोन का समय)'),type:'datetime-local'},{key:'basis',label:t('Source / reason for this task','काम का स्रोत / कारण'),required:true,type:'textarea',full:true},{key:'ownerId',label:t('Assigned operator','जिम्मेदार सहायक'),options:[['','Unassigned'],...staff.operators.filter(o=>o.verified&&!o.disabled).map(o=>[o.id,o.name])]}],data=>propose('task',data));return;}
    if(name==='task-done'||name==='task-cancel'){await propose('task_update',{id,state:name==='task-done'?'done':'cancelled'});return;}
    if(name==='task-snooze'){openForm(t('Snooze this task','बाद में याद दिलाएँ'),[{key:'dueAt',label:t('Remind after','इसके बाद याद दिलाएँ'),type:'datetime-local',required:true}],data=>propose('task_update',{id,state:'snooze',...data}));return;}
    if(name==='new-event'||name==='survey-event'||name==='payment-event'){await eventForm(name==='survey-event'?'survey':name==='payment-event'?'payment':'all');return;}
    if(name==='withdraw'){await propose('evidence_withdraw',{id});return;}
    if(name==='annotate'){
        const e=b.evidence.find(e=>e.id===id);const staff=state.actor.kind==='operator';
        openForm(t('Evidence observation and source review','सबूत पर टिप्पणी और स्रोत समीक्षा'),[{key:'text',label:t('Your observation / exact source passage','आपकी टिप्पणी / स्रोत का सही अंश'),type:'textarea',required:true,full:true},{key:'view',label:t('View','फोटो का प्रकार'),options:['wide','close','boundary','document','other'],value:e.metadata.view},{key:'capturedAt',label:t('Farmer-reported capture date (not upload time)','किसान की बताई फोटो की तारीख (भेजने का समय नहीं)'),type:'datetime-local'},...(staff?[{key:'review',label:'Human review notes / crop mismatch / legibility / missing item',type:'textarea',full:true}]:[])],data=>{if(data.review)data.review={notes:data.review};return propose('evidence_note',{id,...data});});return;
    }
    if(name==='corroboration'){openForm(t('Record a contextual observation','संबंधित अवलोकन जोड़ें'),[{key:'kind',label:'Observation type',options:['weather','satellite','location']},{key:'sourceAt',label:'Observation date',type:'datetime-local',required:true},{key:'source',label:'Credible named source',required:true},{key:'url',label:'HTTPS source URL',type:'url',required:true},{key:'description',label:'Observation (not eligibility or severity)',type:'textarea',required:true,full:true},{key:'uncertainty',label:'Gaps, uncertainty and limitations',type:'textarea',required:true,full:true}],data=>propose('corroboration',data));return;}
    if(name==='new-consent'){
        openForm('Request limited assistance',[
            {key:'kind',label:'Helper or operator',options:[['helper','Helper'],['operator','Operator']]},
            {key:'grantee',label:'Helper WhatsApp digits or operator ID',required:true},
            {key:'days',label:'Expiry in days',type:'number',value:7,min:1,max:90},
            ...[['read','Read case details'],['edit','Propose case edits'],['evidence','Upload and review evidence'],['tasks','Manage preparation tasks'],['documents','Prepare and review documents'],['identity','Allow viewing identity proof (sensitive; optional)']].map(([key,label])=>({key:'scope_'+key,label,type:'check',value:key!=='identity',full:true}))
        ],data=>propose('consent',{kind:data.kind,grantee:data.grantee,days:data.days,scopes:['read','edit','evidence','tasks','documents','identity'].filter(key=>data['scope_'+key])}));return;
    }
    if(name.startsWith('consent-')){await propose('consent_decide',{id,state:{'consent-approve':'approved','consent-deny':'denied','consent-revoke':'revoked'}[name]});return;}
    if(name==='close'||name==='reopen'){openForm(t('Review case closure / reopening','केस बंद / दोबारा खोलना'),[{key:'reason',label:t('Explicit reason / new evidence','सही कारण / नया सबूत'),type:'textarea',required:true,full:true}],data=>propose(name,data));return;}
    if(name==='feedback'){openForm(t('How was the assistance?','सहायता कैसी रही?'),[{key:'rating',label:t('Rating, 1 to 5','रेटिंग, 1 से 5'),type:'number',min:1,max:5,value:4,required:true},{key:'text',label:t('Your feedback','आपकी राय'),type:'textarea',full:true}],data=>propose('feedback',data));return;}
    if(name==='apply-rule'){const result=await api('/api/rules');openForm('Apply an exactly matching verified rule',[{key:'id',label:'Rule',options:result.rules.map(r=>[r.id,`${r.title} · ${r.state} · ${r.season} · ${r.crop}`]),required:true}],data=>propose('rule_apply',data),'<p>Scheme, state, crop, season, cause, stage and effective dates must match. No universal countdown is assumed.</p>');return;}
    if(name==='assign'){const result=await api('/api/operators');openForm('Consented handover',[{key:'operatorId',label:'Receiving verified operator',options:result.operators.filter(o=>o.verified&&!o.disabled).map(o=>[o.id,o.name]),required:true},{key:'summary',label:'History, open questions and next action',type:'textarea',required:true,full:true,value:b.summary.nextAction}],data=>propose('handover',data));return;}
    if(name==='operator-edit'){const o=state.operators.find(o=>o.id===id);openForm('Verify role and organization responsibility',[{key:'role',label:'Role',options:['operator','supervisor','readonly','admin'],value:o.role},{key:'verified',label:'I have verified this staff member and their organization responsibilities',type:'check',value:o.verified,full:true},{key:'disabled',label:'Disable account access',type:'check',value:o.disabled}],async data=>{await api(`/api/operators/${id}`,data);await globalView('operators');toast('Staff access updated.');});return;}
    if(name==='rule-create'){openForm('Record an applicable official rule',[
        {key:'title',label:'Rule title',required:true,full:true},...['scheme','state','season','crop','peril','stage'].map(key=>({key,label:key,required:true})),{key:'hours',label:'Reporting hours, only if explicitly specified',type:'number',min:1,max:8760},
        {key:'route',label:'Authorized reporting route',required:true,full:true},{key:'sourceUrl',label:'Official HTTPS source URL',type:'url',required:true,full:true},{key:'passage',label:'Exact supporting passage / version',type:'textarea',required:true,full:true},{key:'effectiveFrom',label:'Effective from',type:'date',required:true},{key:'effectiveTo',label:'Effective to',type:'date',required:true}],async data=>{await api('/api/rules',data);await globalView('rules');toast('Source-backed rule recorded.');});return;}
    if(name==='incident-create'){openForm('Record a credible regional event',[{key:'title',label:'Event title',required:true},{key:'region',label:'Region / village / district',required:true},{key:'eventDate',label:'Event date',type:'date',required:true},{key:'sourceUrl',label:'Credible HTTPS source',type:'url',required:true},{key:'description',label:'Observed event and uncertainty',type:'textarea',required:true,full:true}],async data=>{await api('/api/incidents',data);await globalView('incidents');toast('Event recorded; no claims were automatically created.');});return;}
    if(name==='incident-link'){openForm('Associate a consented independent case',[{key:'caseId',label:'Accessible case ID',required:true,value:b?.claim.id}],async data=>{await api(`/api/incidents/${id}/link`,data);await globalView('incidents');toast('Independent case linked with community consent.');});return;}
    if(name==='weather-batch'){await bulkPreview('weather',id);return;}
    if(name==='batch-approve'){const result=await api(`/api/batches/${id}/approve`,{});toast(`${result.queued||0} queued; ${result.excluded?.length||0} excluded after rechecking consent and delivery rules.`);$('form-dialog').close();return;}
    if(name==='meta-check'){const result=await api('/api/setup/check',{});toast(result.connected?`Connected: ${result.phone.display_phone_number}`:`Check: ${result.code||result.phone?.status||'Not connected'}`);return;}
    if(name==='request-access'){openForm('Request farmer approval',[{key:'caseId',label:'Exact internal case ID',required:true}],async data=>{const r=await api('/api/access-request',data);toast(r.message);});return;}
}
async function bulkPreview(kind='reminder',incidentId){
    let description='';if(kind==='weather'){const record=state.incidents.find(i=>i.id===incidentId);description=`${record.title} · ${record.region} · ${record.source_url}`;}
    const result=await api('/api/batches/preview',{caseIds:state.cases.map(c=>c.id),kind,description,incidentId});state.batch=result;
    $('form-dialog-content').innerHTML=`<span class="eyebrow">REVIEW EVERY RECIPIENT</span><h2>${result.eligible} eligible · ${result.excluded} excluded</h2><p>Nothing has been sent. Consent, quiet hours, task completion and the reply window will be rechecked on approval.</p>${result.items.map(i=>`<article class="row-card"><strong>${esc(i.caseId)} · ${esc(i.recipient.replace(/^.+(?=\d{4}$)/u,'••••••'))}</strong>${i.exclusion?`<p class="callout warn">${esc(i.exclusion)}</p>`:`<p class="prose">${esc(i.body)}</p>`}</article>`).join('')}${button('Approve eligible follow-ups','batch-approve',result.id,'primary')}`;$('form-dialog').showModal();
}
async function globalView(view){
    state.view=view;$('desk').hidden=view!=='cases';$('global-panel').hidden=view==='cases';for(const el of document.querySelectorAll('[data-view]'))el.classList.toggle('active',el.dataset.view===view);
    const labels={cases:['The case desk','A shared record. A clear next step.'],analytics:['Workload and outcomes','Measured from source-backed records you may access.'],incidents:['Community incident awareness','Independent cases, anonymous counts and consent.'],rules:['Reporting rules','Exact applicability and supporting official passages.'],operators:['Team and case access','Verified staff, scoped permissions and clear responsibility.'],settings:['Connection and readiness','Operational status for the project administrator.']};
    $('page-title').textContent=labels[view]?.[0]||'Workspace';$('page-description').textContent=labels[view]?.[1]||'';
    if(view==='cases'){await loadCases();return;}
    const panel=$('global-panel');panel.innerHTML='<p class="loading">Loading…</p>';
    if(view==='analytics'){
        const a=await api('/api/analytics');panel.innerHTML=`<article class="global-card"><div class="metrics">${[['Accessible cases',a.total],['Open tasks',a.openTasks],['Overdue tasks',a.overdueTasks],['Verified submissions',a.verifiedSubmissions],['Unconfirmed details',a.unconfirmed],['Policy recovery',a.unknownPolicy],['Verified payments',a.verifiedPayments],['Unverified reports',a.unverifiedEvents]].map(([label,value])=>`<div class="metric"><small>${esc(label)}</small><strong>${value}</strong></div>`).join('')}</div><h2>Recorded case status</h2>${Object.entries(a.statuses).map(([status,count])=>`<div class="bar-row"><span>${esc(status)}</span><progress max="${Math.max(1,a.total)}" value="${count}">${count}</progress><strong>${count}</strong></div>`).join('')}<p class="small">${esc(a.caveat)}</p><p>Average acknowledgement lag: ${a.averageAcknowledgementHours===null?'Not enough verified records':`${a.averageAcknowledgementHours.toFixed(1)} hours`}</p><h3>Assigned workload</h3>${Object.entries(a.workload).map(([name,count])=>`<p>${esc(name)}: ${count}</p>`).join('')}</article>`;
    }else if(view==='incidents'){
        const result=await api('/api/incidents');state.incidents=result.incidents;panel.innerHTML=`<article class="global-card"><div class="section-title"><h2>Credible event records</h2>${state.actor.kind==='operator'?button('Record event','incident-create','','primary'):''}</div><p>${esc(result.privacy)}</p>${result.incidents.map(i=>`<article class="row-card"><div class="section-title"><h3>${esc(i.title)}</h3>${pill(`${i.independent_cases} independent cases`)}</div><p>${esc(i.region)} · ${esc(new Date(i.event_date).toLocaleDateString((state.lang==='od'?'or':state.lang)+'-IN'))}</p><p>${esc(i.description)}</p><a href="${esc(i.source_url)}" rel="noreferrer" target="_blank">Source</a>${state.actor.kind==='operator'?`<div class="actions">${button('Link consented case','incident-link',i.id)}${button('Preview opt-in check-ins','weather-batch',i.id)}</div>`:''}</article>`).join('')||empty(t('No publishable incident counts','दिखाने योग्य सामुदायिक गिनती नहीं'))}</article>`;
    }else if(view==='rules'){
        const result=await api('/api/rules');panel.innerHTML=`<article class="global-card"><div class="section-title"><h2>Source-backed applicability</h2>${button('Add verified rule','rule-create','','primary')}</div><p>A rule is applied only after the confirmed scheme, state, crop, season, cause, stage and dates match. No universal reporting deadline is seeded.</p>${result.rules.map(r=>`<article class="row-card"><h3>${esc(r.title)}</h3><p>${esc([r.scheme,r.state,r.season,r.crop,r.peril,r.stage].join(' · '))}</p><p>${esc(r.route)} · ${r.hours?`${r.hours} reporting hours`:'No fixed countdown'}</p><p>${esc(r.source_passage)}</p><a href="${esc(r.source_url)}" target="_blank" rel="noreferrer">Official source</a></article>`).join('')||empty('No rules have been verified yet')}</article>`;
    }else if(view==='operators'){
        const result=await api('/api/operators');state.operators=result.operators;panel.innerHTML=`<article class="global-card"><div class="section-title"><h2>Verified project team</h2>${button('Request a case','request-access')}</div><p>Account verification is performed by your project administrator; it is separate from official institutional authorization. Farmer consent controls non-administrator case access.</p><div class="table-wrap"><table><thead><tr><th>Name / organization</th><th>Role / ID</th><th>Access</th><th>Review</th></tr></thead><tbody>${result.operators.map(o=>`<tr><td><strong>${esc(o.name)}</strong><br>${esc(o.organization)}<br>${esc(o.email||'')}</td><td>${esc(o.role)}<br><code>${esc(o.id)}</code></td><td>${pill(o.disabled?'Disabled':o.verified?'Verified':'Pending',o.verified?'':'warn')}</td><td>${state.actor.role==='admin'?button('Verify / change role','operator-edit',o.id):''}</td></tr>`).join('')}</tbody></table></div>${state.actor.role==='admin'?`<h3>Create a named operator</h3>${formHtml('operator-create-form',[{key:'name',label:'Name',required:true},{key:'email',label:'Email',type:'email',required:true},{key:'organization',label:'Organization',required:true},{key:'password',label:'Initial password (share privately)',type:'password',required:true},{key:'role',label:'Role',options:['operator','supervisor','readonly','admin']},{key:'verified',label:'I have verified this staff member and their responsibility',type:'check'}],'Create account')}`:''}</article>`;
        if($('operator-create-form'))$('operator-create-form').addEventListener('submit',event=>safeSubmit(event,async data=>{await api('/api/operators',data);toast('Named account created.');await globalView('operators');}));
    }else if(view==='settings'){
        const s=await api('/api/setup');panel.innerHTML=`<article class="global-card"><div class="section-title"><h2>WhatsApp connection</h2>${button('Check Meta','meta-check','','primary')}</div><dl class="detail-grid">${Object.entries({'Business number':s.businessNumber,'App ID':s.appId,'Phone Number ID':s.phoneId,'Account ID':s.accountId,'Webhook':s.webhookUrl,'Live replies':s.sendsEnabled?'Enabled':'Disabled','Credentials':s.configured.accessToken&&s.configured.appSecret?'Configured; hidden':'Incomplete','Speech recognition':s.integrations.transcription?'Saaras v4 enabled':'Not enabled','AI reasoning':s.integrations.ai?s.integrations.models.reasoning:'Not enabled','Speech output':s.integrations.speechOutput?'Bulbul v4 Flash enabled':'Not enabled','Official submission':'Assisted recording; no direct institutional integration'}).map(([key,value])=>`<div class="detail-item"><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl><h3>Durable queues</h3>${s.queue.map(q=>`<p>${esc(q.queue)} · ${esc(q.status)}: ${q.count}</p>`).join('')}<p>Keep the host and Docker running. A stable public HTTPS domain is needed for reliable judging; temporary tunnels can expire.</p></article>`;
    }
}
async function executeCommand(instruction){
    const local={'मेरा क्लेम दिखाओ':'overview','जानकारी':'overview','सबूत दिखाओ':'evidence','दस्तावेज़ दिखाओ':'documents','क्या बाकी है':'tasks','अनुमति दिखाओ':'permissions','शिकायत दिखाओ':'appeals'}[instruction.trim().replace(/[।.!]+$/u,'')];
    if(local&&state.bundle){state.tab=local;renderCase();return;}
    const result=await api('/api/commands',{instruction,caseId:state.bundle?.claim.id});
    const box=$('command-result');box.hidden=true;
    if(result.type==='open')await openCase(result.caseId);
    else if(result.type==='proposal')showProposal(result.proposal);
    else if(result.type==='filter'){$('queue').value=result.queue;$('search').value=result.q;await globalView('cases');}
    else if(result.type==='navigate'){
        if(['analytics','incidents','settings'].includes(result.target))await globalView(result.target);
        else {if(!state.bundle)throw new Error(t('Select a case first.','पहले केस चुनें।'));state.tab=result.target==='intake'?'intake':result.target;renderCase();}
    }else{box.hidden=false;box.innerHTML=`<p>${esc(result.message)}</p>${(result.matches||[]).map(m=>button(`${m.name||m.id} · ${m.crop||''}`,'open',m.id)).join('')}`;}
}
async function boot(){
    if(window.BimaSathiI18n){await window.BimaSathiI18n.ready;state.lang=window.BimaSathiI18n.language;}
    const requested=new URLSearchParams(location.search);if(requested.get('case'))state.initialCase=requested.get('case');if(requested.get('tab'))state.tab=requested.get('tab');
    if(farmerMode&&location.hash.length>1){const token=location.hash.slice(1);history.replaceState(null,'',location.pathname);const result=await api('/api/portal/session',{token});state.initialCase=result.caseId;}
    const result=await api('/api/me');state.actor=result.actor;$('auth').hidden=true;$('app').hidden=false;
    $('user-name').textContent=result.actor.name||t('Farmer','किसान');$('user-role').textContent=result.actor.role||t('Private case access','निजी केस');
    $('today').textContent=new Date().toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'2-digit',year:'numeric'});
    for(const el of document.querySelectorAll('.staff'))el.hidden=result.actor.kind!=='operator';for(const el of document.querySelectorAll('.admin'))el.hidden=result.actor.role!=='admin';
    await loadCases();if(state.initialCase)await openCase(state.initialCase);else if(state.cases.length)await openCase(state.cases[0].id);else await refreshCase();
    if(window.BimaSathiI18n&&!window.BimaSathiI18n.hasPreference&&state.bundle?.claim.language)await window.BimaSathiI18n.setLanguage(state.bundle.claim.language,{persist:false});
    window.dispatchEvent(new CustomEvent('bimasathi:ready',{detail:{language:state.actor.kind==='farmer'?(state.bundle?.claim.language || state.lang):state.lang}}));
}
document.addEventListener('click',async event=>{
    const target=event.target.closest('[data-action],[data-view]');if(!target||target.disabled)return;target.disabled=true;
    try{if(target.dataset.action)await action(target.dataset.action,target.dataset.id);else await globalView(target.dataset.view);}catch(error){toast(error.message,true);}finally{if(target.isConnected)target.disabled=false;}
});
if($('login-form'))$('login-form').addEventListener('submit',event=>safeSubmit(event,async data=>{await api('/api/session',data);event.target.reset();await boot();}));
if($('register-form'))$('register-form').addEventListener('submit',event=>safeSubmit(event,async data=>{const result=await api('/api/operator-request',data);event.target.reset();toast(result.message);}));
$('command-form').addEventListener('submit',event=>safeSubmit(event,data=>executeCommand(data.instruction)));
$('search-form').addEventListener('submit',event=>{event.preventDefault();loadCases().catch(error=>toast(error.message,true));});
$('queue').addEventListener('change',()=>loadCases().catch(error=>toast(error.message,true)));
$('refresh').addEventListener('click',()=>{(state.view==='cases'?refreshCase():globalView(state.view)).catch(error=>toast(error.message,true));});
$('new-case').addEventListener('click',()=>openForm(t('Register or continue a farmer case','केस दर्ज करें या जारी रखें'),[
    ...(state.actor.kind==='operator'?[{key:'phone',label:'International WhatsApp number, digits only',required:true}]:[]),{key:'name',label:t('Farmer name','किसान का नाम'),required:true},
    {key:'newCase',label:t('Create a separate case for another crop / season / parcel','दूसरी फसल / मौसम / खेत के लिए अलग केस'),type:'check',full:true}],async data=>{
    const result=await api('/api/cases',data);if(result.existing){toast(`Existing case(s): ${result.existing.join(', ')}. Continue or request permission.`);return;}
    await loadCases();if(result.pendingConsent)toast('Registration saved. The farmer must send BIMASATHI, then PERMISSIONS and approve your access.');else await openCase(result.id);
}));
$('bulk').addEventListener('click',()=>bulkPreview().catch(error=>toast(error.message,true)));
$('logout').addEventListener('click',async()=>{await api('/api/logout',{});sessionStorage.removeItem('bimasathi-welcomed');location.reload();});
$('menu-toggle').addEventListener('click',()=>document.querySelector('.sidebar').classList.toggle('open'));
$('review-cancel').addEventListener('click',()=>$('review-dialog').close());
$('review-confirm').addEventListener('click',async()=>{const control=$('review-confirm');control.disabled=true;try{const result=await api(`/api/actions/${state.proposal.id}/confirm`,{});$('review-dialog').close();toast(t('Reviewed action saved.','मंजूर काम सुरक्षित है।'));await openCase(result.caseId);}catch(error){toast(error.message,true);}finally{control.disabled=false;}});
if($('language-toggle'))$('language-toggle').addEventListener('click',()=>{const lang=state.lang==='hi'?'en':'hi';if(window.BimaSathiI18n)window.BimaSathiI18n.setLanguage(lang);else state.lang=lang;});
document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();$('command').focus();}});
window.addEventListener('offline',()=>toast(t('You are offline. Unsent actions have not been received. Reconnect, refresh the case and review before retrying.','इंटरनेट बंद है। न भेजे गए काम सर्वर को नहीं मिले हैं। जुड़ने पर केस ताज़ा करके जाँचें और फिर भेजें।'),true));
// Speech and typed commands share the same preview/permission path.
window.BimaSathiCommands={execute:executeCommand};
window.BimaSathiAssistant={ask:askAssistant};
window.addEventListener('bimasathi:language',event=>{state.lang=event.detail.language;document.documentElement.lang=state.lang;if($('today'))$('today').textContent=new Date().toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'2-digit',year:'numeric'});if($('review-dialog').open&&state.proposal)showProposal(state.proposal).catch(error=>{ $('review-confirm').disabled=true;toast(error.message,true); });});
window.addEventListener('bimasathi:transcript',event=>{if(typeof event.detail?.text==='string')executeCommand(event.detail.text).catch(error=>toast(error.message,true));});
boot().catch(error=>{if(error.message!=='Sign in to setup first.')toast(error.message,true);});

function renderAssistant(){
    const b=state.bundle;
    $('tab-content').innerHTML=`<h3>${esc(t('Tell your story or ask about this case','अपनी बात या केस का सवाल बताएँ'))}</h3><p>${esc(t('Speak with the microphone or type below. AI suggestions need source review; confirmed facts and official status are separate.','माइक से बोलें या नीचे लिखें। AI प्रस्ताव का स्रोत जाँचें। पुष्ट तथ्य और आधिकारिक स्थिति अलग हैं।'))}</p><form class="workspace-form" id="assistant-form"><label>${esc(t('Your account or question','आपकी बात या सवाल'))}<textarea id="assistant-text" name="text" required maxlength="6000"></textarea></label><label>${esc(t('Optional source document from this case','इसी केस का दस्तावेज़, यदि जरूरी हो'))}<select id="assistant-evidence"><option value="">${esc(t('No attachment','दस्तावेज़ नहीं'))}</option>${b.evidence.filter(e=>!e.withdrawn_at&&!e.restricted&&['policy','receipt','crop_proof','land_record'].includes(e.metadata.purpose)).map(e=>`<option value="${esc(e.id)}">${esc(e.metadata.filename || e.id)} · ${esc(e.mime_type)}</option>`).join('')}</select></label><button class="primary" type="submit">${esc(t('Ask BimaSathi','बीमासाथी से पूछें'))}</button></form><section id="assistant-answer" aria-live="polite"></section>`;
    $('assistant-form').addEventListener('submit',event=>safeSubmit(event,data=>askAssistant(data.text,$('assistant-evidence').value)));
    if(assistantResult?.caseId===b.claim.id)renderAssistantAnswer();
}
async function askAssistant(text,evidenceId=''){
    if(!state.bundle)throw new Error(t('Choose a case first.','पहले केस चुनें।'));
    const id=state.bundle.claim.id;state.tab='assistant';renderCase();$('assistant-text').value=text;
    const button=$('assistant-form').querySelector('button');button.disabled=true;
    try{
        const result=await api(`/api/cases/${id}/assistant`,{text,evidenceId:evidenceId || undefined,language:window.BimaSathiVoice?.language || state.lang});
        if(state.bundle?.claim.id!==id)return;assistantResult=result;renderAssistantAnswer();
        await window.BimaSathiVoice?.speak(result.reply);
    }finally{if(button.isConnected)button.disabled=false;}
}
function renderAssistantAnswer(){
    const r=assistantResult;if(!r||!$('assistant-answer'))return;
    $('assistant-answer').innerHTML=`<article class="row-card"><p class="prose">${esc(r.reply)}</p>${button(t('Listen again','फिर सुनें'),'ai-read')}<p class="small">${esc(t('AI suggestion. Check original sources.','AI प्रस्ताव है। असली स्रोत जाँचें।'))}</p>${Object.keys(r.fields).length?`<h3>${esc(t('Review proposed details','प्रस्तावित जानकारी जाँचें'))}</h3><div class="table-wrap"><table><thead><tr><th>Field / जानकारी</th><th>Candidate / प्रस्ताव</th><th>Source / स्रोत</th></tr></thead><tbody>${Object.entries(r.fields).map(([key,value])=>`<tr><td>${esc(key)}</td><td>${esc(typeof value==='object'?JSON.stringify(value):value)}</td><td>${esc(r.quotes[key])}</td></tr>`).join('')}</tbody></table></div><p>${esc(t('Accepting saves unconfirmed candidates. The farmer must confirm material facts separately.','मंजूरी से प्रस्तावित जानकारी सुरक्षित होगी। जरूरी तथ्यों की किसान को अलग पुष्टि करनी है।'))}</p><div class="actions">${button(t('Accept candidates','प्रस्तावित जानकारी स्वीकार करें'),'ai-accept',r.id,'primary')}${button(t('Discard suggestion','प्रस्ताव हटाएँ'),'ai-dismiss',r.id)}</div>`:''}${r.uncertainties.map(x=>`<p class="callout warn" data-localize>${esc(x)}</p>`).join('')}${r.citations.length?`<p>Source IDs: ${esc(r.citations.join(', '))}</p>`:''}</article>`;
}
