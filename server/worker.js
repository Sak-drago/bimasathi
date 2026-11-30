'use strict';

const { claimJob, failJob } = require('./db');
const { downloadMedia } = require('./meta');
const { transcribe, retryableVoiceError } = require('./speech');
const { prepareIncomingAI } = require('./incoming-ai');
const { deliverOutgoing } = require('./outgoing');
const { processMessage } = require('./service');
const { scheduleTasks, eligibility } = require('./followups');
const { getCase } = require('./workspace');
const { prepareVoice } = require('./whatsapp-voice');
const claimVoiceTerms=['SBI General','ICICI Lombard','crop proof','crop photos','claim form','IFSC','KCC'];

function startWorker(pool, config) {
    let stopping = false;
    let timer;
    let active;
    async function tick() {
        try {
            const job = await claimJob(pool, 'inbox');
            if (job) {
                try {
                    let text = job.transcript || job.payload.text;
                    let mediaRecord;
                    let voiceError;
                    if (job.payload.type === 'audio' && !job.transcript) {
                        try {
                            if (!config.voiceEnabled || !config.sarvamKey) throw Object.assign(new Error('Voice unavailable'), { code: 'SARVAM_NOT_CONFIGURED' });
                            const media = await downloadMedia(config, job.payload.media?.id);
                            const farmer = (await pool.query('SELECT language,language_selected FROM farmers WHERE phone=$1', [job.sender])).rows[0];
                            let detected;
                            text = await transcribe({...config,autoDetectVoiceLanguage:true,onVoiceLanguage:id=>{detected=id;}}, media.buffer, farmer?.language || 'hi',claimVoiceTerms);
                            if(detected&&!farmer?.language_selected)await pool.query('UPDATE farmers SET language=$2,language_selected=true WHERE phone=$1',[job.sender,detected]);
                            await pool.query('UPDATE inbox SET transcript=$2 WHERE id=$1', [job.id, text]);
                        } catch (error) {
                            // Retry transient provider failures; permanent/last-attempt
                            // failures must produce a useful reply and never edit fields.
                            if (retryableVoiceError(error.code) && job.attempts < 3) throw error;
                            voiceError = error.code || 'AUDIO_PROCESSING_FAILED';
                            text = '';
                        }
                    } else if (['image', 'document'].includes(job.payload.type)) {
                        try{
                            const media = await downloadMedia(config, job.payload.media?.id);
                            const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
                            if (!allowed.includes(media.mimeType)) throw Object.assign(new Error('Unsupported evidence format'), { code: 'MEDIA_FORMAT' });
                            mediaRecord = { buffer:media.buffer, mimeType:media.mimeType };
                        }catch(error){if(/^MEDIA_(SIZE|FORMAT|HOST)$|^META_(400|401|403|404)$/.test(error.code || ''))job.media_error=error.code;else throw error;}
                    }
                    let aiPlan,voicePlan;
                    if(job.payload.type==='text'){
                        const {detectTextLanguage}=require('./languages');const detected=detectTextLanguage(text);
                        if(detected)await pool.query('UPDATE farmers SET language=$2,language_selected=true WHERE phone=$1 AND NOT language_selected',[job.sender,detected]);
                    }
                    if(!voiceError) {
                        if(job.payload.type==='audio')voicePlan=await prepareVoice(pool,config,job,text);
                        try {
                            if(!voicePlan || voicePlan.kind==='story' || /^READ DOC\s/iu.test(voicePlan.text || ''))
                                aiPlan=await prepareIncomingAI(pool,voicePlan?{...config,sarvamChatModel:'sarvam-105b'}:config,
                                    job,voicePlan?.text || text,mediaRecord,voicePlan?.kind);
                        } catch(error) {
                            job.ai_error_code=error.code || 'SARVAM_CHAT_UNAVAILABLE';
                            console.error('AI assistant unavailable:',job.ai_error_code);
                        }
                    }
                    await processMessage(pool, job, text, mediaRecord, voiceError, config, aiPlan, voicePlan);
                } catch (error) {
                    await failJob(pool, 'inbox', job, error.code || error.name);
                    console.error('Incoming job failed:', error.code || error.name);
                }
            }
            if (config.sendEnabled && config.metaToken && config.phoneId) {
                const outgoing = await claimJob(pool, 'outbox');
                if (outgoing) {
                    try {
                        // Free-form replies are only valid within a customer-service window.
                        if(outgoing.payload?.notification) {
                            const claim=await getCase(pool,outgoing.case_id);
                            const reason=await eligibility(pool,claim,outgoing.payload.kind);
                            const done=outgoing.payload.taskId && !(await pool.query("SELECT id FROM case_tasks WHERE id=$1 AND state='open'",[outgoing.payload.taskId])).rowCount;
                            if(reason||done) {
                                await pool.query("UPDATE outbox SET status='failed',error_code=$2,locked_at=NULL WHERE id=$1",[outgoing.id,done?'TASK_ALREADY_COMPLETED':'NOTIFICATION_SUPPRESSED']);
                                return;
                            }
                        }
                        const source = outgoing.source_id ? (await pool.query('SELECT payload,created_at FROM inbox WHERE id=$1', [outgoing.source_id])).rows[0]
                            : (await pool.query('SELECT payload,created_at FROM inbox WHERE sender=$1 ORDER BY created_at DESC LIMIT 1',[outgoing.recipient])).rows[0];
                        const receivedAt = source?.payload?.timestamp ? Number(source.payload.timestamp) * 1000 : new Date(source?.created_at).getTime();
                        if (!Number.isFinite(receivedAt) || Date.now() - receivedAt >= 24 * 60 * 60 * 1000) {
                            await pool.query("UPDATE outbox SET status='failed',error_code='SERVICE_WINDOW_EXPIRED',locked_at=NULL WHERE id=$1", [outgoing.id]);
                        } else {
                            await deliverOutgoing(pool,config,outgoing);
                        }
                    } catch (error) {
                        await failJob(pool, 'outbox', outgoing, error.code || error.name);
                        console.error('Outgoing job failed:', error.code || error.name);
                    }
                }
            }
            await pool.query('DELETE FROM operator_sessions WHERE expires_at<now()');
            await scheduleTasks(pool);
        } catch (error) {
            console.error('Worker cycle failed:', error.code || error.name);
        } finally {
            if (!stopping) timer = setTimeout(() => { active = tick(); }, 1000);
        }
    }
    active = tick();
    return async () => { stopping = true; clearTimeout(timer); await active; };
}

module.exports = { startWorker };
