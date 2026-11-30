'use strict';

const { randomUUID } = require('node:crypto');
const { transaction } = require('./db');
const { isStart, reduceConversation } = require('./conversation');
const { normalizeInput, cleanDictation } = require('./commands');
const { checklist, preparationHelp } = require('./case-workflows');
const { voiceFailureReply } = require('./speech');
const aiFlow = require('./ai-workflows');
const { LANGUAGES,languageCommand,detectTextLanguage } = require('./languages');
const { handleWorkflow, requestAccess } = require('./chat-workflows');
const { authorize } = require('./access');
const { saveEvidence } = require('./files');
const workspace = require('./workspace');
const validation = require('./validation');
const welcome=require('./welcome');
const claimForms=require('./claim-form');
const {handlePreferences}=require('./chat-preferences');
const chatControls=require('./interactive');
const { snapshot:voiceSnapshot }=require('./whatsapp-voice');

async function acceptWebhook(pool, parsed, config) {
    return transaction(pool, async client => {
        for (const status of parsed.statuses) {
            if (status.phoneId !== config.phoneId) continue;
            await client.query('UPDATE outbox SET delivery_status=CASE WHEN meta_message_id=$1 THEN $2 ELSE delivery_status END, delivery_receipts=delivery_receipts || jsonb_build_object($1::text,$2::text), error_code=COALESCE($3,error_code) WHERE meta_message_id=$1 OR text_message_id=$1 OR interactive_message_id=$1 OR text_parts ? $1',
                [status.id, status.status, status.errorCode ? `META_${status.errorCode}` : null]);
        }
        let accepted = 0;
        for (const message of parsed.messages) {
            if (message.phoneId !== config.phoneId) continue;
            if ((await client.query('SELECT id FROM inbox WHERE id=$1', [message.id])).rowCount) continue;
            // A private conversation or history-sync event must never become a bot case.
            const known=(await client.query('SELECT bot_active_until,intro_sent FROM farmers WHERE phone=$1',[message.sender])).rows[0];
            const firstDedicated=welcome.dedicated(config)&&(!known||!known.intro_sent||known.bot_active_until&&new Date(known.bot_active_until)<=new Date());
            if (isStart(message.text)||firstDedicated||welcome.dedicated(config)&&welcome.greeting(message.text)) {
                await client.query(`INSERT INTO farmers(phone,display_name,bot_active_until)
                    VALUES($1,$2,now()+interval '24 hours') ON CONFLICT(phone) DO UPDATE
                    SET bot_active_until=now()+interval '24 hours'`, [message.sender, message.displayName || '']);
            }
            const active = await client.query('SELECT phone FROM farmers WHERE phone=$1 AND bot_active_until>now()', [message.sender]);
            if (!active.rowCount) continue;
            const inserted = await client.query(`INSERT INTO inbox(id,sender,payload) VALUES($1,$2,$3)
                ON CONFLICT(id) DO NOTHING RETURNING id`, [message.id, message.sender, message]);
            accepted += inserted.rowCount;
        }
        return accepted;
    });
}

async function processMessage(pool, job, text, mediaRecord, voiceError = '', config = {}, aiPlan, voicePlan) {
    const formVoice=aiPlan?.formRevision?aiPlan:voicePlan?.kind==='story'?{unresolved:true}:undefined;
    if(formVoice?.formRevision)aiPlan=undefined;
    return transaction(pool, async client => {
        // Lock the sender so two workers cannot edit one conversation concurrently.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [job.sender]);
        const already = await client.query('SELECT status FROM inbox WHERE id=$1 FOR UPDATE', [job.id]);
        if (already.rows[0]?.status === 'done') return;
        const farmer = (await client.query('SELECT * FROM farmers WHERE phone=$1 FOR UPDATE', [job.sender])).rows[0];
        if(farmer&&!farmer.language_selected&&job.payload.type==='text'){
            const detected=detectTextLanguage(text);if(detected){farmer.language=detected;farmer.language_selected=true;await client.query('UPDATE farmers SET language=$2,language_selected=true WHERE phone=$1',[job.sender,detected]);}
        }
        let reply;
        let claim;
        let aiSuggestionId,uploadedEvidenceNumber,interactionInput,taskInteraction,translate;
        let staleVoice=false,viewSnapshot;
        if(voicePlan) {
            viewSnapshot=await voiceSnapshot(client,farmer,job,true);
            staleVoice=voicePlan.snapshot!==viewSnapshot.key;
            text=staleVoice?'':voicePlan.text || '';
        }
        const selection=chatControls.selectedStep(String(text||''));
        text=selection?selection[2]:(chatControls.navigationAction(text,farmer?.language) || text);
        const userInput=String(text||'');
        let value = normalizeInput(text);
        if (/^(stop|बंद)$/iu.test(value)) {
            await client.query('UPDATE farmers SET bot_active_until=NULL,intro_sent=true,onboarding_pending=false WHERE phone=$1', [job.sender]);
            reply = 'BimaSathi stopped. Your draft remains saved. Send BIMASATHI to resume. / बीमासाथी बंद है। फिर शुरू करने के लिए BIMASATHI भेजें।';
        } else if (!farmer?.bot_active_until || new Date(farmer.bot_active_until) <= new Date()) {
            await client.query("UPDATE inbox SET status='done',locked_at=NULL WHERE id=$1", [job.id]);
            return;
        } else {
            await client.query("UPDATE farmers SET bot_active_until=now()+interval '24 hours' WHERE phone=$1", [job.sender]);
            const actor={kind:'farmer',id:job.sender};
            const connect=String(text || '').trim().match(/^CONNECT\s+([a-f0-9]{64})$/iu);
            let linkFailure;
            if(connect){
                await client.query('SAVEPOINT chat_connect');
                try{
                    claim=await require('./web-cases').connectWhatsApp(client,job.sender,connect[1]);
                    Object.assign(farmer,(await client.query('SELECT * FROM farmers WHERE phone=$1',[job.sender])).rows[0]);
                    text='STATUS';value='status';
                }catch(error){
                    await client.query('ROLLBACK TO SAVEPOINT chat_connect');
                    if(!error.public)throw error;
                    linkFailure=error;
                }
                await client.query('RELEASE SAVEPOINT chat_connect');
            }
            if(!claim)claim = farmer.active_case_id ? (await client.query('SELECT * FROM cases WHERE id=$1 FOR UPDATE', [farmer.active_case_id])).rows[0] : null;
            if(claim) {try {await authorize(client,actor,claim);} catch {claim=null;}}
            if (!claim) claim = (await client.query('SELECT * FROM cases WHERE farmer_phone=$1 ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE', [job.sender])).rows[0];
            const staleSelection=selection
                ? !chatControls.stepAction(userInput) || !claim || selection[1]!==claimForms.revisionFor(claim,await claimForms.getForm(client,claim.id))
                : job.payload.type==='interactive' && chatControls.stepAction(userInput);
            if (!claim || !staleSelection && /^(new|नया)$/iu.test(value)) {
                const id = `CLM-${randomUUID().slice(0, 8).toUpperCase()}`;
                claim=(await client.query('INSERT INTO cases(id,farmer_phone) VALUES($1,$2) RETURNING *', [id, job.sender])).rows[0];
            }
            await client.query('UPDATE farmers SET active_case_id=$2 WHERE phone=$1', [job.sender, claim.id]);
            await client.query('SAVEPOINT chat_action');
            try {
            if(linkFailure)throw linkFailure;
            if(!staleVoice && aiPlan && (aiPlan.caseId!==claim.id || aiPlan.version!==claim.version)) throw Object.assign(new Error('Case changed during AI processing'),{code:'AI_STALE_CONTEXT'});
            if(aiPlan?.result.command && !Object.keys(aiPlan.result.fields).length && !mediaRecord) {
                text=aiPlan.result.command;value=normalizeInput(text);
            }
            const languageText=String(text || '').trim().replace(/[.!।]+$/u,'').replace(/^(?:language|भाषा)\s+/iu,'');
            const chosenLanguage=languageCommand(text)||LANGUAGES.find(item=>[item.code,item.name,item.english].some(name=>name.toLowerCase()===languageText.toLowerCase()))
                || (value==='hindi'?LANGUAGES[0]:value==='english'?LANGUAGES[1]:undefined);
            const decision=String(text || '').trim().match(/^(ACCEPT AI|REJECT AI)(?:\s+([a-f0-9-]{36}))?[.!।]?$/iu);
            const open = cleanDictation(text).match(/^(?:open|खोलो)\s+(CLM-[A-F0-9]{8})$/iu);
            const helper=cleanDictation(text).match(/^HELPER\s+(CLM-[A-F0-9]{8})$/iu);
            const context={farmer,claim,job,text,config,formVoice,voiceIntent:voicePlan?.kind,
                voiceField:voicePlan?.kind==='field'?voicePlan.value:undefined};
            const continueClaim=/^continue claim$/iu.test(value);
            const skipWorkflow=staleSelection || helper || open || mediaRecord || chosenLanguage || decision || !farmer.intro_sent || farmer.onboarding_pending || !String(text || '').trim();
            let workflow={handled:false};
            if(!skipWorkflow && !isStart(value) && (!welcome.greeting(text)||claim.chat_state?.setting==='quiet')) {
                workflow=await handlePreferences(client,context) || await claimForms.handleClaimForm(client,context) || await handleWorkflow(client,context);
            }
            if(!staleSelection&&!workflow.handled&&!continueClaim&&!chosenLanguage&&!mediaRecord&&!decision&&!open&&!helper&&farmer.intro_sent&&!farmer.onboarding_pending){
                const guided=require('./guided-input').guidedInput(text,claim,farmer.language);
                if(guided.reply)workflow={handled:true,reply:guided.reply};
                else if(guided.text){text=guided.text;value=normalizeInput(text);}
                else if(guided.needsAI&&!aiPlan&&!job.ai_error_code)workflow={handled:true,reply:farmer.language==='en'?'That was not saved as a field. Please answer the current question, say EDIT, or MENU for help.':'इसे जानकारी के रूप में सुरक्षित नहीं किया गया। सवाल का जवाब दें या EDIT या MENU कहें।'};
            }
            if(voicePlan && farmer.intro_sent && !farmer.onboarding_pending && (staleVoice || voicePlan.kind==='clarify')){
                const menu=!staleVoice && voicePlan.menu?viewSnapshot.last?.payload?.interactive:undefined;
                const step=menu?undefined:await claimForms.currentStep(client,{actor,claim,config});
                reply=staleVoice?'The conversation moved to a different step. Please answer the current question.':
                    voicePlan.privateInput?'Please repeat without private identification numbers, passwords or verification codes.':
                    voicePlan.error?'Voice interpretation is temporarily unavailable. Please try again or use the buttons.':
                    'I couldn’t match that voice note to the current step. Please try again or use the buttons.';
                if(step)reply+='\n'+step.reply;
                else if(!staleVoice && voicePlan.field)reply+='\n'+voicePlan.field;
                taskInteraction=menu || step?.interactive;
                interactionInput='MENU';
                translate=true;
            }else if(staleSelection && farmer.intro_sent && !farmer.onboarding_pending){
                const step=await claimForms.currentStep(client,{actor,claim,config});
                reply='That button belongs to an earlier step. Use the current options below.\n'+(step?.reply || '');
                taskInteraction=step?.interactive;
                translate=true;
                interactionInput='MENU';
            }else if(!farmer.intro_sent&&!chosenLanguage||farmer.onboarding_pending&&!chosenLanguage&&!/^languages(?: 2)?$/iu.test(value)){
                await client.query('UPDATE farmers SET intro_sent=true,onboarding_pending=true WHERE phone=$1',[job.sender]);
                if(mediaRecord?.buffer){const saved=await saveEvidence(client,config,claim,actor,mediaRecord.buffer,mediaRecord.mimeType,{filename:job.payload.media?.filename || 'WhatsApp upload'},job.id);const files=(await client.query('SELECT id FROM evidence WHERE case_id=$1 ORDER BY created_at,id',[claim.id])).rows;await client.query('UPDATE cases SET chat_state=chat_state || $2::jsonb WHERE id=$1',[claim.id,JSON.stringify({pendingWelcomeFile:files.findIndex(e=>e.id===saved.id)+1})]);}
                if(text&&!isStart(value)&&!welcome.greeting(text)&&!chosenLanguage&&require('./incoming-ai').needsAI(text)&&!claim.chat_state?.pendingWelcomeText)await client.query('UPDATE cases SET chat_state=chat_state || $2::jsonb WHERE id=$1',[claim.id,JSON.stringify({pendingWelcomeText:String(text).slice(0,6000)})]);
                reply=farmer.language==='en'?welcome.introduction:welcome.introductionHindi;interactionInput='LANGUAGES';
            }else if(chosenLanguage) {
                farmer.language=chosenLanguage.id;
                await client.query('UPDATE farmers SET language=$2,language_selected=true,onboarding_pending=false,intro_sent=true WHERE phone=$1',[job.sender,chosenLanguage.id]);
                if(claim.chat_state?.pendingWelcomeText&&!claim.fields.story){await workspace.apply(client,actor,claim,'edit',{fields:{story:claim.chat_state.pendingWelcomeText},source:'Original message before language selection'});const state={...claim.chat_state};delete state.pendingWelcomeText;await client.query('UPDATE cases SET chat_state=$2 WHERE id=$1',[claim.id,state]);}
                if(claim.chat_state?.pendingWelcomeFile){uploadedEvidenceNumber=claim.chat_state.pendingWelcomeFile;await client.query("UPDATE cases SET chat_state=chat_state-'pendingWelcomeFile' WHERE id=$1",[claim.id]);}
                reply=`${!farmer.intro_sent?(chosenLanguage.id==='en'?welcome.introduction:welcome.introductionHindi)+'\n':''}Language: ${chosenLanguage.name}. Send your account or MENU. / भाषा चुनी गई है। अपनी बात या MENU भेजें।`;
                interactionInput='MENU';
                const step=await claimForms.currentStep(client,{actor,claim,config});
                if(step){
                    reply=`Language: ${chosenLanguage.name}.\n${step.reply}`;
                    taskInteraction=step.interactive;
                    translate=true;
                }
            }else if(isStart(value)||welcome.greeting(text)&&!workflow.handled){
                reply=farmer.language==='en'?`Welcome back to BimaSathi. Your language is ${LANGUAGES.find(l=>l.id===farmer.language)?.name || farmer.language}. Your saved case is ready. Choose an action below, or change language from the menu.`:`बीमासाथी में फिर स्वागत है। आपकी भाषा ${LANGUAGES.find(l=>l.id===farmer.language)?.name || farmer.language} याद है। अपना काम चुनें या मेनू से भाषा बदलें।`;
                interactionInput='MENU';
            } else if(/^languages(?: 2)?$/iu.test(value)) {
                reply=farmer.language==='en'?'Choose a language from the list below. More languages opens the remaining choices.':'नीचे सूची से भाषा चुनें। बाकी भाषाओं के लिए More languages चुनें।';
            } else if(decision) {
                const suggestion=(await client.query(`SELECT id FROM ai_suggestions WHERE case_id=$1 AND actor=$2 AND state='pending'
                    ${decision[2]?'AND id=$3':''} ORDER BY created_at DESC LIMIT 1`,decision[2]?[claim.id,`farmer:${job.sender}`,decision[2]]:[claim.id,`farmer:${job.sender}`])).rows[0];
                if(!suggestion) throw validation.fail('No pending AI suggestion. Send your account again. / कोई प्रस्ताव बाकी नहीं है।');
                if(/^ACCEPT/iu.test(decision[1])) {
                    await aiFlow.acceptAI(client,actor,suggestion.id);
                    claim=await workspace.getCase(client,claim.id);
                    reply=`Candidate details saved; farmer confirmation is still required. / प्रस्तावित जानकारी सुरक्षित है, पुष्टि बाकी है।\n${Object.entries(claim.fields).filter(([key])=>validation.MATERIAL.includes(key)).map(([key,val])=>`${key}: ${typeof val==='object'?JSON.stringify(val):val}`).join('\n')}\n${farmer.language==='en'?'Send REVIEW to check the details. Complete missing details, then CONFIRM only if correct.':'REVIEW कहकर जानकारी जाँचें। बाकी जानकारी पूरी करें। सही हो तभी CONFIRM कहें।'}`;
                } else {await aiFlow.dismissAI(client,actor,suggestion.id);reply='Suggestion discarded. No case fields were changed. / प्रस्ताव हटा दिया गया। केस की जानकारी नहीं बदली गई।';}
            } else if(helper) {
                await requestAccess(client,actor,helper[1].toUpperCase(),'helper',job.sender);
                reply='Access request recorded if the case is available. The farmer must open PERMISSIONS and approve it from their own WhatsApp account. No case information has been shared. / किसान की मंजूरी तक कोई केस जानकारी नहीं मिलेगी।';
            } else if(workflow.handled) {
                reply=workflow.reply;
                taskInteraction=workflow.interactive;
                translate=workflow.translate;
            }
            else if (open) {
                const selected = await client.query('SELECT * FROM cases WHERE id=$1 FOR UPDATE', [open[1].toUpperCase()]);
                let permitted=false;
                if(selected.rowCount) {try {await authorize(client,actor,selected.rows[0]);permitted=true;} catch { /* Do not reveal another farmer's case. */ }}
                if (!permitted) reply = farmer.language === 'en' ? 'That case is not available to this WhatsApp account. Send CASES to list your cases.' : 'यह केस इस WhatsApp खाते के लिए उपलब्ध नहीं है। अपने केस देखने के लिए मेरे केस कहें।';
                else {
                    claim = selected.rows[0];
                    await client.query('UPDATE farmers SET active_case_id=$2 WHERE phone=$1', [job.sender, claim.id]);
                    const workflow=await claimForms.getForm(client,claim.id)
                        ? await claimForms.handleClaimForm(client,{farmer,claim,job,text:'CLAIM RESUME',config})
                        : await handleWorkflow(client,{farmer,claim,job,text:'STATUS',config});
                    reply=workflow?.reply || 'Case opened. Choose an action below.';
                    taskInteraction=workflow?.interactive;translate=workflow?.translate;
                }
            } else if (value === 'cases' || continueClaim) {
                const available=await workspace.allowedCases(client,actor);
                const cases=(continueClaim?available.filter(item=>item.farmer_phone===actor.id&&item.status!=='Closed'):available).slice(0,12);
                reply=cases.length?cases.map(item=>`${item.id} · ${item.fields.crop || '—'} · ${item.status}`).join('\n')+
                    (farmer.language==='en'?'\nChoose a case below or say OPEN and its case ID.':'\nनीचे केस चुनें या OPEN और उसकी केस आईडी बोलें।'):
                    (farmer.language==='en'?'There is no open claim to continue. Choose New claim to begin.':'जारी रखने के लिए कोई खुला क्लेम नहीं है। नया क्लेम चुनें।');
                taskInteraction=chatControls.rows([...cases.slice(0,8).map(item=>[`OPEN ${item.id}`,item.id]),['NEW','New claim'],['MENU','Main menu']],
                    {prompt:'Your cases',button:'Choose case'});
            } else if (value === 'repeat') {
                const last = await client.query('SELECT body FROM outbox WHERE recipient=$1 ORDER BY id DESC LIMIT 1', [job.sender]);
                reply = last.rows[0]?.body || reduceConversation(claim, '', farmer.language).reply;
            } else if (value === 'undo') {
                await authorize(client,actor,claim,'edit');
                if(claim.status!=='Draft') throw Object.assign(new Error('Official records cannot be undone. Add a correction note.'),{public:true,status:400});
                const previous = await client.query('SELECT * FROM case_revisions WHERE case_id=$1 AND undone_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE', [claim.id]);
                if (!previous.rowCount) reply = farmer.language === 'en' ? 'No reversible case edit is available.' : 'वापस लेने के लिए कोई बदलाव उपलब्ध नहीं है।';
                else {
                    const revision = previous.rows[0];
                    claim.fields = {...revision.previous_fields,confirmedAt:null,submissionApprovedAt:null,submissionApprovedHash:null};
                    claim.step = revision.previous_step==='complete'?'review':revision.previous_step;
                    await client.query("UPDATE cases SET fields=$2,step=$3,status='Draft',updated_at=now(),version=version+1 WHERE id=$1", [claim.id, claim.fields, claim.step]);
                    const keys=Object.keys(claim.fields).filter(key=>validation.MATERIAL.includes(key)||key==='story');
                    await client.query('DELETE FROM case_fields WHERE case_id=$1 AND NOT(key=ANY($2::text[]))',[claim.id,keys]);
                    for(const key of keys) await client.query(`INSERT INTO case_fields(case_id,key,value,source_type,source_text,entered_by) VALUES($1,$2,$3,'undo','Previous revision restored',$4)
                        ON CONFLICT(case_id,key) DO UPDATE SET value=EXCLUDED.value,source_type='undo',confirmed_at=NULL,confirmed_by=NULL`,[claim.id,key,JSON.stringify(claim.fields[key]),`farmer:${job.sender}`]);
                    await client.query('UPDATE case_revisions SET undone_at=now() WHERE id=$1', [revision.id]);
                    reply = farmer.language === 'en' ? `Last case edit undone for ${claim.id}. Original messages and evidence are preserved. Send STATUS or continue your answer.` : `${claim.id} का पिछला बदलाव वापस लिया गया। पुराने संदेश और सबूत सुरक्षित हैं। स्थिति पूछें या जवाब जारी रखें।`;
                }
            } else if (value === 'checklist') {
                const count = await client.query('SELECT count(*)::integer AS n FROM evidence WHERE case_id=$1', [claim.id]);
                reply = checklist(claim, count.rows[0].n, farmer.language);
            } else if (preparationHelp(value, claim, farmer.language)) {
                reply = preparationHelp(value, claim, farmer.language);
            } else
            if (/^(english|हिन्दी|हिंदी|hindi)$/iu.test(value)) {
                const language = /^english$/iu.test(value) ? 'en' : 'hi';
                await client.query('UPDATE farmers SET language=$2 WHERE phone=$1', [job.sender, language]);
                reply = language === 'en' ? 'Language set to English. Continue your answer, or send STATUS.' : 'भाषा हिन्दी है। अपना जवाब या STATUS भेजें।';
            } else if (job.payload.type === 'audio' && !value) {
                reply = voiceFailureReply(voiceError || 'SARVAM_NOT_CONFIGURED', farmer.language);
            } else if (mediaRecord) {
                if(mediaRecord.buffer) {
                    const form=await claimForms.getForm(client,claim.id);
                    const upload=await claimForms.uploadContext(client,claim,actor);
                    const isAppeal=claim.chat_state?.flow==='appeal';
                    const purpose=form&&!isAppeal?upload?.uploadPurpose:claim.chat_state?.uploadPurpose;
                    if(form && !isAppeal && !upload) {
                        const step=await claimForms.currentStep(client,{actor,claim,config});
                        reply='Complete the current form step before adding proof. This file has not been saved.\n'+(step?.reply || '');
                        taskInteraction=step?.interactive;translate=true;
                    } else if(upload && !isAppeal && (!purpose || purpose==='crop_photo'&&!mediaRecord.mimeType.startsWith('image/'))) {
                        const step=await claimForms.currentStep(client,{actor,claim,config},
                            !purpose?'Choose what this file shows, then send it again.':'Crop photos must be images. Send an image or choose Change proof type.');
                        reply=step.reply;
                        taskInteraction=step.interactive;translate=step.translate;
                    } else {
                    const saved=await saveEvidence(client,config,claim,actor,mediaRecord.buffer,mediaRecord.mimeType,{filename:job.payload.media?.filename || 'WhatsApp upload',caption:job.payload.media?.caption,purpose},job.id);
                    if(upload&&!isAppeal) {
                        const step=await claimForms.proofSaved(client,claim,upload,purpose);
                        reply=step.reply;taskInteraction=step.interactive;translate=step.translate;
                    } else {
                    const list=(await client.query('SELECT id FROM evidence WHERE case_id=$1 ORDER BY created_at,id',[claim.id])).rows;uploadedEvidenceNumber=list.findIndex(e=>e.id===saved.id)+1;
                    const state={...claim.chat_state};delete state.uploadPurpose;await client.query('UPDATE cases SET chat_state=$2 WHERE id=$1',[claim.id,state]);
                    reply=`Evidence saved for ${claim.id}. / सबूत सुरक्षित है।\n${saved.analysis.flags.join('\n')}\nThis has not been sent to an insurer. Send EVIDENCE for annotations, or PACK for a draft. / बीमा कंपनी को नहीं भेजा गया है।`;
                    if(job.ai_error_code)reply+='\nAutomatic reading was unavailable or unclear. Please upload a clearer document or use human review. / दस्तावेज़ अपने आप साफ नहीं पढ़ा गया। साफ प्रति भेजें या सहायक से जाँच कराएँ।';
                    if(aiPlan) {
                        const suggestion=await aiFlow.proposeAI(client,actor,config,{caseId:claim.id,text:aiPlan.text,result:aiPlan.result,evidenceId:saved.id,sourceId:job.id});
                        aiSuggestionId=suggestion.id;
                        reply+=`\n\n${aiFlow.suggestionReadback(suggestion,farmer.language)}`;
                    }
                    }
                    }
                } else {
                await client.query(`INSERT INTO evidence(id,case_id,source_id,mime_type,relative_path,sha256)
                    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(source_id) DO NOTHING`,
                [mediaRecord.id, claim.id, job.id, mediaRecord.mimeType, mediaRecord.relativePath, mediaRecord.sha256]);
                reply = `Evidence saved for ${claim.id}. It has not been assessed or sent to an insurer. / सबूत सुरक्षित है; अभी बीमा कंपनी को नहीं भेजा गया है।`;
                }
            } else if (['image', 'document'].includes(job.payload.type)) {
                reply = job.media_error?'The attachment was not saved. Send JPEG, PNG, WebP or PDF under 25 MB. Your draft remains available. / फाइल सुरक्षित नहीं हुई। 25 MB से छोटी JPEG, PNG, WebP या PDF भेजें। ड्राफ्ट सुरक्षित है।':'The attachment could not be saved. Please retry. Your draft remains available.';
                const step=await claimForms.currentStep(client,{actor,claim,config});
                if(step){reply+='\n'+step.reply;taskInteraction=step.interactive;translate=true;}
            } else if(value==='review') {
                reply=`${Object.entries(claim.fields).filter(([key])=>validation.MATERIAL.includes(key)).map(([key,val])=>`${key}: ${typeof val==='object'?JSON.stringify(val):val}`).join('\n')}\n${reduceConversation(claim,claim.step==='review'?'':'STATUS',farmer.language).reply}\nNext intake step / अगला सवाल: ${claim.step}`;
            } else if(job.ai_error_code) {
                reply=farmer.language==='en'?'The AI assistant is temporarily unavailable. Your confirmed case details were not changed. Retry, or send MENU for the guided commands.':'अभी AI सहायता उपलब्ध नहीं है। केस की पुष्ट जानकारी नहीं बदली गई है। फिर कोशिश करें या MENU भेजें।';
            } else if(aiPlan) {
                const suggestion=await aiFlow.proposeAI(client,actor,config,{caseId:claim.id,text:aiPlan.text,result:aiPlan.result,sourceId:job.id,snapshotVersion:aiPlan.version,evidenceId:aiPlan.evidenceId});
                aiSuggestionId=suggestion.id;
                reply=aiFlow.suggestionReadback(suggestion,farmer.language);
            } else if (/^(new|नया)$/iu.test(value)) {
                const start=await claimForms.start(client,claim);
                reply=start.reply;taskInteraction=start.interactive;translate=start.translate;
            } else {
                await authorize(client,actor,claim,'edit');
                if(claim.status==='Closed') throw Object.assign(new Error('This case is closed. Send REOPEN followed by the reason.'),{public:true,status:400});
                if(value==='confirm' && claim.farmer_phone!==job.sender) throw Object.assign(new Error('The farmer must confirm material details from their own WhatsApp account.'),{public:true,status:403});
                const previousStatus=claim.status;
                const previousFields={...claim.fields};
                const result = reduceConversation(claim, isStart(value) && claim.step !== 'story' ? 'status' : value, farmer.language);
                if(validation.MATERIAL.some(key=>JSON.stringify(previousFields[key])!==JSON.stringify(result.state.fields[key]))){
                    Object.assign(result.state.fields,{confirmedAt:null,confirmedBy:null,submissionApprovedAt:null,submissionApprovedHash:null});
                    await client.query("UPDATE case_documents SET state='superseded' WHERE case_id=$1 AND state='approved'",[claim.id]);
                }
                const flags=validation.contradictions(result.state.fields);
                if(flags.length) throw validation.fail(flags.join(' '));
                for(const key of validation.MATERIAL) if(Object.hasOwn(result.state.fields,key)) validation.field(key,result.state.fields[key]);
                if (JSON.stringify(result.state.fields) !== JSON.stringify(claim.fields) || result.state.step !== claim.step) {
                    await client.query(`INSERT INTO case_revisions(case_id,source_id,previous_fields,previous_step)
                        VALUES($1,$2,$3,$4) ON CONFLICT(source_id) DO NOTHING`, [claim.id, job.id, claim.fields, claim.step]);
                }
                claim = result.state;
                if(previousStatus!=='Draft') claim.status=previousStatus;
                if(JSON.stringify(previousFields)!==JSON.stringify(claim.fields)) {
                    if(claim.chat_state?.editField)await client.query("UPDATE cases SET chat_state=chat_state-'editField' WHERE id=$1",[claim.id]);
                    if(!claim.fields.confirmedAt) {claim.fields.submissionApprovedAt=null;claim.fields.submissionApprovedHash=null;}
                    for(const [key,fieldValue] of Object.entries(claim.fields).filter(([key])=>validation.MATERIAL.includes(key)||key==='story')) {
                        await client.query(`INSERT INTO case_fields(case_id,key,value,source_type,source_text,source_id,entered_by,confirmed_at,confirmed_by)
                            VALUES($1,$2,$3,$9,$4,$5,$6,$7,$8) ON CONFLICT(case_id,key) DO UPDATE SET value=EXCLUDED.value,
                            entered_by=CASE WHEN case_fields.value IS DISTINCT FROM EXCLUDED.value THEN EXCLUDED.entered_by ELSE case_fields.entered_by END,
                            source_type=CASE WHEN case_fields.value IS DISTINCT FROM EXCLUDED.value THEN EXCLUDED.source_type ELSE case_fields.source_type END,
                            source_text=CASE WHEN case_fields.value IS DISTINCT FROM EXCLUDED.value THEN EXCLUDED.source_text ELSE case_fields.source_text END,
                            source_id=CASE WHEN case_fields.value IS DISTINCT FROM EXCLUDED.value THEN EXCLUDED.source_id ELSE case_fields.source_id END,
                            confirmed_at=EXCLUDED.confirmed_at,confirmed_by=EXCLUDED.confirmed_by`,
                            [claim.id,key,JSON.stringify(fieldValue),String(text).slice(0,6000),job.id,`farmer:${job.sender}`,claim.fields.confirmedAt || null,claim.fields.confirmedAt?`farmer:${job.sender}`:null,claim.farmer_phone===job.sender?'farmer_statement':'helper_statement']);
                    }
                }
                reply = result.reply;
                await client.query('UPDATE cases SET fields=$2,step=$3,status=$4,updated_at=now(),version=version+1 WHERE id=$1',
                    [claim.id, claim.fields, claim.step, claim.status]);
            }
            await client.query('RELEASE SAVEPOINT chat_action');
            } catch(error) {
                await client.query('ROLLBACK TO SAVEPOINT chat_action');
                if(!error.public) throw error;
                reply=error.message;
            }
            await client.query(`INSERT INTO audit_events(case_id,source_id,action,details) VALUES($1,$2,'message_processed',$3)
                ON CONFLICT(source_id,action) DO NOTHING`, [claim.id, job.id, { step: claim.step, type: job.payload.type,
                actor: job.sender, voiceProvider: job.payload.type === 'audio' ? 'sarvam' : undefined, voiceError: voiceError || undefined,
                aiModel:voicePlan?.model || (aiPlan || formVoice)?.result?.modelUsed, voiceStage:voicePlan?.stage, voiceDecision:voicePlan?.kind, voiceAIError:voicePlan?.error }]);
        }
        let interactive,actionRevision;
        if(claim&&reply){
            const current=await workspace.getCase(client,claim.id);
            interactive=taskInteraction || await chatControls.interaction(client,{actor:{kind:'farmer',id:job.sender},claim:current,input:interactionInput||userInput,reply,aiSuggestionId,uploadedEvidenceNumber});
            if((interactive?.buttons || interactive?.rows || []).some(item=>chatControls.stepAction(item.id)))
                actionRevision=claimForms.revisionFor(current,await claimForms.getForm(client,current.id));
        }
        await client.query(`INSERT INTO outbox(source_id,recipient,body,language,speech_requested,payload,case_id) VALUES($1,$2,$3,$4,$5,$6,$7)
            ON CONFLICT(source_id) DO NOTHING`,             [job.id, job.sender, reply,farmer?.language || 'hi',config.speechOutputEnabled===true,{
                interactive,translate,actionRevision,voiceView:/^languages(?: 2)?$/iu.test(interactionInput || userInput)?'languages':undefined,
            },claim?.id || null]);
        await client.query("UPDATE inbox SET status='done',locked_at=NULL,error_code=NULL WHERE id=$1", [job.id]);
        if (voiceError) await client.query('UPDATE inbox SET voice_error_code=$2 WHERE id=$1', [job.id, voiceError]);
    });
}

module.exports = { acceptWebhook, processMessage };
