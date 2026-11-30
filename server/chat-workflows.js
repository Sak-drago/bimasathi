'use strict';
const {randomUUID}=require('node:crypto');
const ws=require('./workspace');
const {authorize,actorId}=require('./access');
const {cleanDictation,command}=require('./commands');
const {fail,mask}=require('./validation');
const {PURPOSES,PURPOSE_NAMES}=require('./evidence-policy');
const {reduceConversation}=require('./conversation');

const menuEn=`BimaSathi · choose a task\nSTATUS · What happened / next action\nCHECKLIST · What is missing\nCAPTURE · Safe camera link\nEVIDENCE · Photos and annotations\nPOLICY · Policy/document help\nPACK · Reviewed claim PDF\nAPPEAL · Grievance draft\nTASKS · Reminders and snooze\nSURVEY · Appointments / availability\nPAYMENT · Recorded payment / issues\nHUMAN · Consented handover\nPERMISSIONS · Helper/operator access\nPORTAL · Your private website\nPREFERENCES · Privacy and notifications\nCASES / NEW · Separate cases\nMENU 2 · More commands\nSTOP · Pause replies`;
const menuHi=`बीमासाथी · क्या करना है?\nSTATUS · क्लेम की स्थिति\nCHECKLIST · क्या बाकी है\nCAPTURE · सुरक्षित कैमरा लिंक\nEVIDENCE · फोटो और विवरण\nPOLICY · पॉलिसी/दस्तावेज़ मदद\nPACK · क्लेम का PDF ड्राफ्ट\nAPPEAL · शिकायत का ड्राफ्ट\nTASKS · याद दिलाना\nSURVEY · सर्वे और उपलब्धता\nPAYMENT · भुगतान/समस्या\nHUMAN · सहायक से संपर्क\nPERMISSIONS · मदद की अनुमति\nPORTAL · आपकी निजी वेबसाइट\nPREFERENCES · गोपनीयता और सूचनाएँ\nCASES / NEW · अलग केस\nMENU 2 · और निर्देश\nSTOP · संदेश रोकें`;
function aliases(text) {
    const t=cleanDictation(text);
    if(command(t)==='help'||/^(?:main menu|open menu)$/iu.test(t))return 'MENU';
    const match=[[/^(?:मेनू|मदद|help|menu)$/iu,'MENU'],[/^(?:फोटो|तस्वीरें|evidence)$/iu,'EVIDENCE'],[/^(?:शिकायत|अपील|appeal)$/iu,'APPEAL'],[/^(?:इंसान से बात|किसी से बात|human)$/iu,'HUMAN'],[/^(?:पॉलिसी|policy)$/iu,'POLICY'],[/^(?:याद दिलाओ|tasks)$/iu,'TASKS'],[/^(?:सर्वे|survey)$/iu,'SURVEY'],[/^(?:भुगतान|payment)$/iu,'PAYMENT'],[/^(?:अनुमति|permissions)$/iu,'PERMISSIONS'],[/^(?:कैमरा|capture)$/iu,'CAPTURE'],[/^(?:वेबसाइट|portal)$/iu,'PORTAL'],[/^(?:पीडीएफ|pdf|claim pack|pack)$/iu,'PACK'],[/^(?:स्थिति|मेरा क्लेम दिखाओ|status)$/iu,'STATUS'],[/^(?:सरल भाषा में|simpler|explain simply)$/iu,'SIMPLER']].find(([pattern])=>pattern.test(t));
    return match?match[1]:t;
}
async function requestAccess(client,actor,caseId,kind,grantee) {
    // Requesting access reveals no case details. Only the farmer can grant it.
    const found=await client.query('SELECT id FROM cases WHERE id=$1',[caseId]);
    if(!found.rowCount) return null;
    const prior=(await client.query("SELECT id FROM case_consents WHERE case_id=$1 AND kind=$2 AND grantee=$3 AND state='pending' AND expires_at>now()",[caseId,kind,grantee])).rows[0];
    if(prior) return prior.id;
    const id=randomUUID();
    await client.query(`INSERT INTO case_consents(id,case_id,kind,grantee,requested_by,scopes,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+interval '7 days')`,
        [id,caseId,kind,grantee,actorId(actor),JSON.stringify(['read','edit','evidence','tasks','documents'])]);
    return id;
}
async function handleWorkflow(client,{farmer,claim,job,text,config}) {
    const actor={kind:'farmer',id:job.sender};
    const t=aliases(text),upper=t.toUpperCase(),en=farmer.language==='en';
    const globalCommand=['BIMASATHI','LOSS','MENU','MENU 2','MENU 3','LANGUAGES','LANGUAGES 2','FORM','PROOFS','DOCUMENTS','REVIEW','HELP','STATUS','CAPTURE','PORTAL','EVIDENCE','PACK','PREPARATION PACK','APPEAL','POLICY','TASKS','PREFERENCES','SURVEY','PAYMENT','HUMAN','PERMISSIONS','SIMPLER','CASES','NEW','UNDO','REPEAT','CONFIRM','STOP','ENGLISH','HINDI','CHECKLIST','DEADLINE'].includes(upper)
        || /^(?:NOTE|WITHDRAW|REQUEST|DONE|SNOOZE|REMINDERS|WEATHER|COMMUNITY|RETAIN|DISCREET|LOCATION|QUIET|APPROVE|DENY|REVOKE|CLOSE|REOPEN|FEEDBACK|SEASON|PARCEL|STATE|DISTRICT|SCHEME|PERIL|STAGE|SOWING|POLICY|SURVEY NOTE|PAYMENT ISSUE|CLAIM|READ DOC)\s/iu.test(t)
        || Boolean(command(t));
    const say=(english,hindi)=>en?english:hindi;
    const result=(reply,interactive)=>({handled:true,reply,interactive});
    const state=claim.chat_state || {};
    const clear=()=>client.query("UPDATE cases SET chat_state='{}' WHERE id=$1",[claim.id]);
    const apply=(action,payload)=>ws.apply(client,actor,claim,action,payload);
    const edit=t.match(/^EDIT\s+(crop|village|date|area|policy)$/iu);
    if(edit){const step=edit[1].toLowerCase();await client.query('UPDATE cases SET step=$2,chat_state=$3 WHERE id=$1',[claim.id,step,{...state,flow:'intake',editField:step}]);return result(say(`Please give the corrected ${step}. Your previous value is kept until a valid replacement is saved.`,`सही ${step} बताइए। नया सही मान मिलने तक पिछली जानकारी सुरक्षित है।`));}
    if(upper==='EDIT')return result(say('Choose the field to correct below, or say EDIT followed by CROP, VILLAGE, DATE, AREA or POLICY.','नीचे सुधारने की जानकारी चुनें या EDIT और CROP, VILLAGE, DATE, AREA या POLICY कहें।'));
    if(upper==='FORM'||upper==='QUICK REPORT'){
        const fields=claim.fields;const missing=[['story','story'],['crop','crop'],['village','village'],['lossDate','date'],['area','area']].find(([key])=>!fields[key]);
        const step=missing?missing[1]:Object.hasOwn(fields,'policy')?'review':'policy';
        await client.query('UPDATE cases SET step=$2,chat_state=$3 WHERE id=$1',[claim.id,step,{...state,flow:'intake'}]);
        const questions={story:say('Describe your crop loss in your own words.','अपनी फसल के नुकसान के बारे में बताइए।'),crop:say('Which crop was damaged?','कौन सी फसल खराब हुई?'),village:say('What is your village and district?','गाँव और जिले का नाम बताइए।'),date:say('What was the exact loss date? Use YYYY-MM-DD.','नुकसान की सही तारीख YYYY-MM-DD में बताइए।'),area:say('What area was affected? Include acres or hectares.','प्रभावित क्षेत्र और acres या hectares की इकाई बताइए।'),policy:say('What is the policy reference? Say UNKNOWN if unavailable.','पॉलिसी का संदर्भ बताइए। नहीं पता तो UNKNOWN कहें।')};
        return result(step==='review'?reduceConversation({...claim,step},'',farmer.language).reply:questions[step]);
    }
    if(upper==='PROOFS')return result(say('Choose what to upload. Say or tap the proof category, then send the file.','क्या भेजना है? प्रमाण का प्रकार बोलें या चुनें, फिर फाइल भेजें।'),{
        kind:'list',prompt:'Choose proof type',button:'Choose proof type',
        rows:PURPOSES.map(purpose=>({id:`UPLOAD ${purpose}`,title:PURPOSE_NAMES[purpose]})),
    });
    const upload=t.match(/^UPLOAD\s+(crop_photo|identity|crop_proof|land_record|policy|receipt|other)$/iu);
    if(upload){const purpose=upload[1].toLowerCase();await client.query('UPDATE cases SET chat_state=$2 WHERE id=$1',[claim.id,{...state,uploadPurpose:purpose}]);return result(`${PURPOSE_NAMES[purpose]}\n${say('Send the original photo or PDF now. The file will be saved in this case as unreviewed.','अब असली फोटो या PDF भेजें। फाइल इसी केस में जाँच बाकी के रूप में सुरक्षित होगी।')}${purpose==='identity'?say('\nSend only what is required. Mask unnecessary ID details where accepted. Identity files are restricted and are not sent for AI reading.','\nकेवल जरूरी प्रमाण दें। जहाँ स्वीकार हो अनावश्यक पहचान जानकारी छिपाएँ। पहचान पत्र सीमित अनुमति में रहेगा और AI को पढ़ने के लिए नहीं भेजा जाएगा।'):''}`);}
    const classify=t.match(/^CLASSIFY\s+(\d+)\s+(crop_photo|identity|crop_proof|land_record|policy|receipt|other)$/iu);
    if(classify){const b=await ws.bundle(client,actor,claim.id);const file=b.evidence[Number(classify[1])-1];if(!file)throw fail('Choose an existing evidence number.');await apply('evidence_classify',{id:file.id,purpose:classify[2].toLowerCase()});return result(say('Document purpose saved. This does not verify identity, crop ownership or insurance eligibility.','दस्तावेज़ का प्रकार सुरक्षित है। इससे पहचान, फसल के अधिकार या बीमा पात्रता की पुष्टि नहीं होती।'));}
    if(upper==='CANCEL') {await clear();return result(say('Pending interview cancelled. Your saved case remains. Send MENU.','अभी का सवाल रद्द है। आपका केस सुरक्षित है। MENU भेजें।'));}
    if(upper==='MENU'){
        if(state.flow || state.setting || state.claimTemplatePrompt)await client.query(
            "UPDATE cases SET chat_state=chat_state-'flow'-'editField'-'step'-'reason'-'setting'-'claimTemplatePrompt' WHERE id=$1",[claim.id]);
        const menu=await require('./interactive').interaction(client,{actor,claim,input:'MENU'});
        const hasDraft=menu.rows.some(row=>row.title==='Continue form');
        return result(say('Main menu. Choose a task below.'+(hasDraft?' You can also keep answering your current form by voice.':''),
            'मुख्य मेनू। नीचे कोई काम चुनें।'+(hasDraft?' आप अपने फॉर्म का अगला जवाब बोलकर भी दे सकते हैं।':'')),menu);
    }
    if(upper==='MENU 2'||upper==='MENU 3')return result(say('Choose another task below.','नीचे कोई काम चुनें।'),
        await require('./interactive').interaction(client,{actor,claim,input:upper}));
    if(upper==='DOCUMENTS'){const b=await ws.bundle(client,actor,claim.id);return result(say(b.documents.length?'Your saved document versions are available in your private website. Choose a preparation action below.':'No documents prepared yet. Choose a preparation action below.',b.documents.length?'आपके दस्तावेज़ निजी वेबसाइट में सुरक्षित हैं। नीचे तैयारी का काम चुनें।':'अभी दस्तावेज़ नहीं बना है। नीचे तैयारी का काम चुनें।'));}
    if(upper==='SIMPLER') return result(say('Your case is saved here. Saving is not official reporting. Confirm your crop, loss date, area and policy. Get help from the official channel promptly. Send CHECKLIST to see the next step.','आपका केस यहाँ सुरक्षित है। इसे सुरक्षित करना सरकारी या बीमा रिपोर्ट करना नहीं है। फसल, तारीख, क्षेत्र और पॉलिसी जाँचें। अधिकृत चैनल से जल्दी मदद लें। अगला काम जानने के लिए CHECKLIST भेजें।'));
    if(upper==='PORTAL'||upper==='CAPTURE') {
        if(upper==='PORTAL') ws.owner(actor,claim);
        const link=await ws.portalLink(client,actor,claim,config,upper==='CAPTURE'?'capture':'portal');
        return result(say(`Private ${upper==='CAPTURE'?'camera':'case'} link (expires in ${upper==='CAPTURE'?'30':'60'} minutes):\n${link}\nDo not forward this link. Camera/location permissions are optional.`,
            `आपका निजी ${upper==='CAPTURE'?'कैमरा':'केस'} लिंक (${upper==='CAPTURE'?'30':'60'} मिनट तक):\n${link}\nयह लिंक किसी को न भेजें। कैमरा/लोकेशन की अनुमति देना आपकी मर्जी है।`));
    }
    if(upper==='STATUS') {
        const b=await ws.bundle(client,actor,claim.id);
        const last=b.events.find(e=>e.verified);
        return result(say(`${claim.id}: ${claim.status}\n${b.summary.submitted?'Official-source transmission proof is recorded.':'No verified official submission is recorded.'}\n${b.summary.acknowledged?'An official acknowledgement reference is recorded.':'No verified official acknowledgement is recorded.'}\nLast official source: ${last?`${last.source} · ${new Date(last.source_at).toISOString()}`:'unknown'}\n${b.summary.stale?'Official information is absent or may be stale.\n':''}Next: ${b.summary.nextAction}\nSend MENU for actions.`,
            `${claim.id}: ${claim.status}\n${b.summary.submitted?'आधिकारिक स्रोत से जमा करने का प्रमाण दर्ज है।':'आधिकारिक जमा का सत्यापित प्रमाण नहीं है।'}\n${b.summary.acknowledged?'पावती संदर्भ दर्ज है।':'सत्यापित पावती नहीं है।'}\nआखिरी स्रोत: ${last?`${last.source} · ${new Date(last.source_at).toISOString()}`:'पता नहीं'}\n${b.summary.stale?'आधिकारिक जानकारी नहीं है या पुरानी हो सकती है।\n':''}अगला काम: ${b.summary.nextAction}\nविकल्प के लिए MENU भेजें।`));
    }
    if(upper==='EVIDENCE') {
        const b=await ws.bundle(client,actor,claim.id);
        return result(b.evidence.length?b.evidence.map((e,i)=>`${i+1}. ${e.metadata.view || e.mime_type} · ${e.withdrawn_at?'withdrawn':'saved'}\n${(e.analysis.flags || []).join(' ')}\n${(e.metadata.notes || []).map(n=>n.text).join('; ')}`).join('\n\n').slice(0,3300)+say('\nNOTE 1 your observation adds an annotation. CAPTURE opens safe capture.','\nNOTE 1 विवरण से फोटो पर टिप्पणी जोड़ें। कैमरे के लिए CAPTURE भेजें।'):
            say('No files yet. Send a photo/PDF, or CAPTURE for a guided camera link. Only take photos if safe.','अभी कोई फाइल नहीं है। फोटो/PDF भेजें या कैमरे के लिए CAPTURE भेजें। सुरक्षित हो तभी फोटो लें।'));
    }
    let m=t.match(/^(NOTE|WITHDRAW)\s+(\d+)(?:\s+([\s\S]+))?$/iu);
    if(m) {
        const b=await ws.bundle(client,actor,claim.id);const e=b.evidence[Number(m[2])-1];if(!e) throw fail('Choose an existing evidence number.');
        if(m[1].toUpperCase()==='NOTE') {await apply('evidence_note',{id:e.id,text:m[3]});return result(say('Observation attached to that file with your attribution.','आपकी टिप्पणी उसी फाइल पर आपके नाम से जुड़ी है।'));}
        const proposal=await ws.preview(client,actor,claim.id,'evidence_withdraw',{id:e.id});
        return result(say(`Withdraw item ${m[2]} from the working pack? Original retained. Reply APPROVE ACTION ${proposal.id}.`,`फोटो ${m[2]} को काम की सूची से हटाएँ? पुराना सबूत सुरक्षित रहेगा। पुष्टि: APPROVE ACTION ${proposal.id}`),
            {kind:'buttons',prompt:'Review withdrawal',buttons:[{id:`APPROVE ACTION ${proposal.id}`,title:'Withdraw file'},{id:'EVIDENCE',title:'Keep file'}]});
    }
    if(upper==='PACK'||upper==='PREPARATION PACK') return result(await documentReply('pack'),{kind:'buttons',prompt:'Claim pack ready',
        buttons:[{id:'DOCUMENTS',title:'Documents'},{id:'MENU',title:'Main menu'}]});
    async function documentReply(kind,options={}) {
        const r=await apply('document',{kind,...options});
        const link=await ws.portalLink(client,actor,claim,config,'document',r.documentId);
        return say(`Draft prepared for ${claim.id}. It has NOT been submitted. Review/download:\n${link}\nOnly confirmed material values populate the draft. To approve the wording: APPROVE DOCUMENT ${r.documentId}.`,
            `${claim.id} का ड्राफ्ट बना है। अभी आधिकारिक जमा नहीं हुआ। पढ़ें/डाउनलोड करें:\n${link}\nड्राफ्ट में केवल पुष्ट जरूरी जानकारी भरी गई है। पुष्टि: APPROVE DOCUMENT ${r.documentId}`);
    }
    if(upper==='APPEAL') {
        await client.query('UPDATE cases SET chat_state=$2 WHERE id=$1',[claim.id,{flow:'appeal',step:'reason'}]);
        return result(say('Tell me the actual rejection reason or your complaint. You can upload the notice first. I will preserve your account without inventing reasons. CANCEL stops this interview.','असली अस्वीकृति का कारण या शिकायत बताएं। पहले नोटिस भी भेज सकते हैं। आपकी बात सुरक्षित रखेंगे, कोई कारण नहीं गढ़ेंगे। रोकने के लिए CANCEL भेजें।'));
    }
    if(state.flow==='appeal' && !globalCommand) {
        if(state.step==='reason') {
            await client.query('UPDATE cases SET chat_state=$2 WHERE id=$1',[claim.id,{flow:'appeal',step:'resolution',reason:String(text).slice(0,3000)}]);
            return result(say('What correction or review are you requesting? Do not include banking passwords or OTPs.','आप क्या सुधार या समीक्षा चाहते हैं? बैंक पासवर्ड या OTP न बताएं।'));
        }
        await apply('note',{text:`Grievance account: ${state.reason}\nRequested resolution: ${String(text).slice(0,3000)}`,source:'Farmer grievance account'});
        await clear(); return result(await documentReply('appeal',{reason:state.reason,resolution:String(text).slice(0,3000)}));
    }
    if(upper==='POLICY') {
        const b=await ws.bundle(client,actor,claim.id);const docs=b.evidence.filter(e=>e.mime_type==='application/pdf'||e.metadata.view==='document');
        return result(say(`Policy reference: ${claim.fields.policy || 'unknown'}\n${docs.length} document(s) saved. PDF text layers are available to your authorized operator for review. For AI source reading, send READ DOC followed by the evidence number. Compare proposed details with the original. Confirm crop, season, parcel and area against the actual policy. Unknown policy? Ask your authorized bank/CSC/insurer for your enrolment record.\nSend REQUEST followed by the document you need to prepare a request draft.`,
            `पॉलिसी: ${claim.fields.policy || 'पता नहीं'}\n${docs.length} दस्तावेज़ सुरक्षित हैं। अधिकृत सहायक दस्तावेज़ पढ़कर समीक्षा कर सकता है। AI से पढ़वाने के लिए READ DOC और सबूत का नंबर भेजें। प्रस्ताव असली दस्तावेज़ से जाँचें। फसल, मौसम, खेत और क्षेत्र असली पॉलिसी से जाँचें। पॉलिसी नहीं मिले तो अधिकृत बैंक/CSC/बीमा कंपनी से नामांकन रिकॉर्ड माँगें।\nREQUEST और जरूरी दस्तावेज़ का नाम भेजकर अनुरोध ड्राफ्ट बनाएं।`));
    }
    m=t.match(/^REQUEST\s+(?!OPERATOR(?:\s|$))([\s\S]+)$/iu);if(m) return result(await documentReply('request',{items:m[1]}));
    if(upper==='TASKS') {
        const b=await ws.bundle(client,actor,claim.id);const tasks=b.tasks.filter(t=>t.state==='open');
        return result(tasks.length?tasks.map(t=>`${t.id}\n${t.title}\n${t.due_at?new Date(t.due_at).toISOString():'No verified due date'}\nBasis: ${t.basis}`).join('\n\n').slice(0,3300)+say('\nDONE task-ID or SNOOZE task-ID hours.','\nDONE कार्य-ID या SNOOZE कार्य-ID घंटे भेजें।'):
            say('No open tasks. An operator can add sourced document, reporting, survey or follow-up tasks. Send REMINDERS ON to opt in.','अभी कोई खुला कार्य नहीं है। सहायक स्रोत सहित दस्तावेज़, रिपोर्टिंग या सर्वे का काम जोड़ सकता है। सूचनाएँ चाहिए तो REMINDERS ON भेजें।'));
    }
    m=t.match(/^(DONE|SNOOZE)\s+([a-f0-9-]{36})(?:\s+(\d{1,3}))?$/iu);
    if(m) {const hours=Number(m[3] || 24);if(hours<1||hours>720) throw fail('Choose a snooze of 1–720 hours.');await apply('task_update',{id:m[2],state:m[1].toUpperCase()==='DONE'?'done':'snooze',dueAt:new Date(Date.now()+hours*3600000).toISOString()});return result(say('Task updated. Completed tasks will not be reminded.','कार्य बदल दिया गया। पूरे काम की याद नहीं दिलाई जाएगी।'));}
    if(upper==='SURVEY'||upper==='PAYMENT') {
        const b=await ws.bundle(client,actor,claim.id);const events=b.events.filter(e=>upper==='SURVEY'?e.kind.startsWith('survey'):e.kind.startsWith('payment')||e.kind==='decision');
        return result((events.length?events.map(e=>`${e.description}\n${e.verified?'Human-verified source':'Farmer/unverified report'} · ${e.source} · ${new Date(e.source_at).toISOString()}${e.details.amount!==null&&e.details.amount!==undefined?` · INR ${e.details.amount}`:''}`).join('\n\n'):
            say('No verified record is available.','अभी सत्यापित रिकॉर्ड नहीं है।'))+say(upper==='SURVEY'?'\nSURVEY NOTE followed by availability, a missed visit or observations. An official appointment needs verified proof.':'\nPAYMENT ISSUE followed by your concern. Upload the actual notice/receipt; never send full banking credentials.',upper==='SURVEY'?'\nSURVEY NOTE के बाद उपलब्धता, छूटा दौरा या अपनी बात बताएं। आधिकारिक समय के लिए सत्यापित प्रमाण जरूरी है।':'\nPAYMENT ISSUE के बाद समस्या बताएं। असली नोटिस/रसीद भेजें; पूरी बैंक जानकारी न भेजें।'));
    }
    m=t.match(/^(SURVEY NOTE|PAYMENT ISSUE)\s+([\s\S]+)$/iu);if(m) {
        const payment=m[1].toUpperCase()==='PAYMENT ISSUE';
        await apply('event',{kind:payment?'payment_issue':'survey_requested',description:m[2],source:'Farmer WhatsApp statement',sourceAt:new Date().toISOString(),verified:false});
        await apply('task',{kind:payment?'payment':'survey',title:payment?'Review reported payment issue':'Review survey availability / observations',basis:'Farmer statement; obtain official source evidence before confirming.'});
        return result(say('Your report is saved for follow-up. It is not an official confirmation.','आपकी बात आगे की मदद के लिए सुरक्षित है। यह आधिकारिक पुष्टि नहीं है।'),{kind:'buttons',prompt:'Follow-up options',
            buttons:[{id:payment?'PAYMENT':'SURVEY',title:payment?'Payment record':'Survey record'},{id:'TASKS',title:'Follow-up tasks'},{id:'HUMAN',title:'Get human help'}]});
    }
    m=t.match(/^(SUBMITTED|ACK)\s+(.+)$/iu);if(m) {
        await apply('event',{kind:m[1].toUpperCase()==='ACK'?'acknowledgement':'submission',description:`Farmer reported reference: ${m[2]}`,reference:m[2],source:'Farmer WhatsApp statement; proof awaiting review',sourceAt:new Date().toISOString(),verified:false});
        return result(say('Reference recorded as your statement. Upload the actual acknowledgement/receipt for authorized review. Official status has not been verified.','आपका बताया संदर्भ सुरक्षित है। अधिकृत समीक्षा के लिए असली पावती/रसीद भेजें। आधिकारिक स्थिति की पुष्टि नहीं हुई है।'));
    }
    if(upper==='HUMAN') {
        const staff=(await client.query('SELECT id,name,organization FROM operators WHERE verified AND NOT disabled ORDER BY name LIMIT 10')).rows;
        return result(say('We can prepare a handover without making you repeat your story. Choose an authorized operator, then approve the scope before sharing.\n','बात दोहराए बिना सहायता का सारांश बना सकते हैं। अधिकृत सहायक चुनें, फिर साझा करने की अनुमति दें।\n')+
            staff.map(o=>`${o.name} · ${o.organization}\nREQUEST OPERATOR ${o.id}`).join('\n')+say('\nYou can also contact the official channel on your policy receipt.','\nअपनी पॉलिसी रसीद के अधिकृत चैनल से भी संपर्क कर सकते हैं।'),
            require('./interactive').rows([...staff.slice(0,8).map(o=>[`REQUEST OPERATOR ${o.id}`,o.name]),['PERMISSIONS','Permissions'],['MENU','Main menu']],{prompt:'Human help',button:'Choose operator'}));
    }
    m=t.match(/^REQUEST OPERATOR\s+(.+)$/iu);if(m) {
        const r=await apply('consent',{kind:'operator',grantee:m[1],scopes:['read','edit','evidence','tasks','documents','manage'],days:7});
        return result(`Scope: read case, propose edits, evidence, tasks, documents and case management; 7 days. Farmer confirmation is still required for material details and sharing.\nAPPROVE PERMISSION ${r.consentId}\nDENY PERMISSION ${r.consentId}`,
            {kind:'buttons',prompt:'Review case access',buttons:[{id:`APPROVE PERMISSION ${r.consentId}`,title:'Approve access'},
                {id:`DENY PERMISSION ${r.consentId}`,title:'Decline access'},{id:'MENU',title:'Main menu'}]});
    }
    if(upper==='PERMISSIONS') {
        ws.owner(actor,claim);const rows=(await client.query('SELECT * FROM case_consents WHERE case_id=$1 ORDER BY created_at DESC LIMIT 20',[claim.id])).rows;
        return result(rows.length?rows.map(c=>`${c.id}\n${c.kind}: ${c.kind==='helper'?mask(c.grantee):c.grantee} · ${c.state}\nScope: ${c.scopes.join(', ')}\nExpires ${new Date(c.expires_at).toISOString()}\nAPPROVE PERMISSION ${c.id}\nDENY PERMISSION ${c.id}\nREVOKE PERMISSION ${c.id}`).join('\n\n').slice(0,3900):say('No permission requests. A helper can send HELPER followed by your case ID. No access is granted until you approve.','अभी अनुमति का अनुरोध नहीं है। सहायक HELPER और आपकी केस ID भेज सकता है। आपकी मंजूरी से पहले कोई जानकारी नहीं मिलेगी।'));
    }
    m=t.match(/^(APPROVE|DENY|REVOKE) PERMISSION\s+([a-f0-9-]{36})$/iu);if(m) {await apply('consent_decide',{id:m[2],state:{APPROVE:'approved',DENY:'denied',REVOKE:'revoked'}[m[1].toUpperCase()]});return result(say('Permission decision saved. Revoked/expired permissions cannot access your case.','अनुमति का फैसला सुरक्षित है। रद्द या समय पूरा होने पर केस की जानकारी नहीं मिलेगी।'));}
    m=t.match(/^APPROVE DOCUMENT\s+([a-f0-9-]{36})$/iu);if(m) {await apply('document_approve',{id:m[1]});return result(say('Document wording approved. It has not been shared or submitted. Approving sharing also requires a named official recipient in your private portal.','दस्तावेज़ की बात मंजूर है। अभी साझा या जमा नहीं हुआ। साझा करने के लिए निजी पोर्टल में अधिकृत प्राप्तकर्ता का नाम और आपकी मंजूरी जरूरी है।'));}
    m=t.match(/^APPROVE ACTION\s+([a-f0-9-]{36})$/iu);if(m) {
        const proposal=(await client.query('SELECT * FROM action_proposals WHERE id=$1 FOR UPDATE',[m[1]])).rows[0];
        if(!proposal||proposal.actor!==actorId(actor)||proposal.case_id!==claim.id||proposal.committed_at||new Date(proposal.expires_at)<new Date()||proposal.case_version!==claim.version) throw fail('That preview is unavailable or the case changed. Request a fresh preview.');
        await apply(proposal.action,proposal.payload);await client.query('UPDATE action_proposals SET committed_at=now() WHERE id=$1',[proposal.id]);return result(say('Reviewed action completed. Original evidence and history are preserved.','आपका मंजूर किया काम पूरा है। पुराना सबूत और इतिहास सुरक्षित है।'));
    }
    m=t.match(/^(CLOSE|REOPEN)\s+([\s\S]+)$/iu);if(m) {const proposal=await ws.preview(client,actor,claim.id,m[1].toLowerCase(),{reason:m[2]});return result(`${proposal.summary}\n${say('Review your reason and confirm:','कारण जाँचकर पुष्टि करें:')} APPROVE ACTION ${proposal.id}`);}
    m=t.match(/^FEEDBACK\s+([1-5])(?:\s+([\s\S]+))?$/iu);if(m) {await apply('feedback',{rating:Number(m[1]),text:m[2] || 'Feedback received'});return result(say('Feedback saved. Thank you.','आपकी राय सुरक्षित है। धन्यवाद।'));}
    m=t.match(/^(SEASON|PARCEL|STATE|DISTRICT|SCHEME|PERIL|STAGE|SOWING|POLICY)\s+(.+)$/iu);if(m) {const key={SOWING:'sowingDate'}[m[1].toUpperCase()] || m[1].toLowerCase();await apply('edit',{key,value:m[2],source:'Farmer WhatsApp entry',sourceId:job.id});return result(say('Candidate detail saved. Your material details need a fresh readback confirmation. Send PORTAL to review all fields.','जानकारी सुरक्षित है। जरूरी जानकारी की फिर से पुष्टि चाहिए। सभी जानकारी देखने के लिए PORTAL भेजें।'));}
    return {handled:false};
}
module.exports={handleWorkflow,requestAccess,menuEn,menuHi};
