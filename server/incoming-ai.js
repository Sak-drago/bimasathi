'use strict';
const { assist, extractSpokenClaim } = require('./ai');
const flow = require('./ai-workflows');
const { command, normalizeInput } = require('./commands');
const { isStart } = require('./conversation');
const { LANGUAGES,languageCommand } = require('./languages');
const {automaticReadingAllowed,authorizeEvidence}=require('./evidence-policy');
const fs=require('node:fs/promises');
const path=require('node:path');
const { getForm, templateChoice, revisionFor }=require('./claim-form');
const {looksLikeFormStory}=require('./guided-input');

function needsAI(text, media) {
    if (media) return media.buffer.length <= 10 * 1024 * 1024;
    const value = String(text || '').trim();
    if (!value || isStart(value) || command(value)) return false;
    if(languageCommand(value)||templateChoice(value)||/^(?:FORM|QUICK REPORT|EDIT|PROOFS|UPLOAD|CLASSIFY|CLAIM|STEP [a-f0-9]{64}|MAIN MENU|OPEN MENU|PREPARATION PACK)(?:\s|$)/iu.test(value))return false;
    if(/^CONNECT\s+[a-f0-9]{64}$/iu.test(value))return false;
    if(/^LANGUAGES(?: 2)?[.!।]?$/iu.test(value))return false;
    if (LANGUAGES.some(l => [l.id,l.code,l.name,l.english].some(n => n.toLowerCase() === value.toLowerCase().replace(/^language\s+/i,'')))) return false;
    if (/^(?:ACCEPT AI|REJECT AI|APPROVE|DENY|REVOKE|HELPER|OPEN|NEW|STOP|REVIEW|MENU|PORTAL|CAPTURE|PACK|APPEAL|TASKS|TASK|EVIDENCE|DOCUMENTS|PERMISSIONS|HUMAN|REQUEST|SURVEY|PAYMENT|PHOTO|NOTE|SEASON|PARCEL|STATE|DISTRICT|SCHEME|PERIL|STAGE|SOWING|POLICY|AREA|DATE|CROP|VILLAGE|CLOSE|REOPEN|FEEDBACK|ACK|SENT|ASSIGN|CONSENT|SHARE|RETENTION|RENEWAL|COMMUNITY)(?:\s|$)/iu.test(normalizeInput(value))) return false;
    return true;
}
async function prepareIncomingAI(pool, config, job, text, media, voiceIntent) {
    if (!config.aiEnabled || !config.sarvamKey || voiceIntent!=='story' && !needsAI(text, media)) return;
    const farmer = (await pool.query('SELECT active_case_id,intro_sent,onboarding_pending,language FROM farmers WHERE phone=$1', [job.sender])).rows[0];
    if(!farmer?.intro_sent||farmer.onboarding_pending)return;
    if (!farmer?.active_case_id) return;
    if(!media && require('./interactive').navigationAction(text,farmer.language))return;
    const form=await getForm(pool,farmer.active_case_id);
    const formVoice=form && !form.paused && !/^READ DOC(?:UMENT)?\s/iu.test(String(text || ''));
    if(formVoice && (media || job.payload.type!=='audio' || form.picking || form.editField || form.editPage!=null ||
        form.documentId || voiceIntent!=='story' && !looksLikeFormStory(text,farmer.language) ||
        /\b(?:aadhaar|aadhar|otp|password|bank account number)\b|आधार|ओटीपी|पासवर्ड|(?:\d[\s-]?){12,}/iu.test(text)))return;
    const c = await flow.context(pool, { kind: 'farmer', id: job.sender }, farmer.active_case_id);
    if(formVoice && (c.claim.farmer_phone!==job.sender || c.claim.status==='Closed' || ['appeal','intake'].includes(c.claim.chat_state?.flow)))return;
    if(!media&&(c.claim.chat_state?.setting==='quiet'||/^(?:(?:set |change )?quiet|pref|preferences|settings|reminders|weather|community|retain|discreet|location|turn on|turn off)(?:\s|$)/iu.test(text)))return;
    if(c.claim.chat_state?.claimTemplatePrompt && !media)return;
    if(c.claim.chat_state?.flow==='intake'&&!media&&!/^READ DOC/iu.test(String(text))&&!require('./guided-input').guidedInput(text,c.claim,c.claim.language).needsAI)return;
    if(media&&!automaticReadingAllowed({metadata:{purpose:c.claim.chat_state?.uploadPurpose}}))return;
    const formRevision=formVoice?revisionFor(c.claim,form):undefined;
    if (job.ai_plan?.caseId === c.claim.id && job.ai_plan.version === c.claim.version && job.ai_plan.formRevision===formRevision &&
        job.ai_plan.result?.modelUsed === (config.sarvamChatModel || 'sarvam-105b')) return job.ai_plan;
    let attachment=media,evidenceId;
    if(!attachment && !formVoice) {
        const explicit=String(text).trim().match(/^READ DOC(?:UMENT)?\s+(\d+|[a-f0-9-]{36})$/iu);
        const latest=/(?:read|explain|समझा|पढ़)/iu.test(text)&&/(?:policy|notice|rejection|document|पॉलिसी|नोटिस|दस्तावेज)/iu.test(text);
        if(explicit||latest) {
            const records=(await pool.query('SELECT id,mime_type,relative_path,withdrawn_at,metadata FROM evidence WHERE case_id=$1 ORDER BY created_at,id',[c.claim.id])).rows;
            const record=explicit?(/^\d+$/.test(explicit[1])?records[Number(explicit[1])-1]:records.find(r=>r.id===explicit[1])):records.filter(r=>!r.withdrawn_at).at(-1);
            if(record&&!record.withdrawn_at) {
                await authorizeEvidence(pool,{kind:'farmer',id:job.sender},c.claim,record);
                if(!automaticReadingAllowed(record))throw Object.assign(new Error('Choose a document purpose before AI reading. Identity proof uses human review.'),{code:'DOCUMENT_PURPOSE_REVIEW_REQUIRED'});
                const file=path.resolve(config.dataDir,record.relative_path);
                if(file.startsWith(path.resolve(config.dataDir)+path.sep)&&(await fs.stat(file)).size<=10*1024*1024) {
                    attachment={buffer:await fs.readFile(file),mimeType:record.mime_type};evidenceId=record.id;
                    c.sources.push({id:record.id,kind:'uploaded document',verification:'Unverified original; AI quotations require comparison with the file.'});
                }
            }
        }
    }
    const source = media ? (job.payload.media?.caption || 'Read the visible policy, notice or image. Explain what can be established, quote visible passages and propose only explicitly supported details. Do not assess eligibility, authenticity or damage percentage.') : String(text);
    const result=formVoice
        ?await extractSpokenClaim(config,{text:source,lang:farmer.language,template:form.template})
        :await assist(config,{text:source,lang:c.claim.language,context:c.context,sources:c.sources,attachment});
    const plan = { result, caseId: c.claim.id, version: c.claim.version, text: source, evidenceId, formRevision };
    await pool.query('UPDATE inbox SET ai_plan=$2 WHERE id=$1', [job.id, plan]);
    return plan;
}
module.exports = { needsAI, prepareIncomingAI };
