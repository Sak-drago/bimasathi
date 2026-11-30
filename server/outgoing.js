'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { graph, uploadAudio } = require('./meta');
const { synthesize } = require('./speech');
const { localize, localizeClaimPrompt } = require('./ai');
const { failure } = require('./provider-http');
const {payload:interactivePayload}=require('./interactive');

async function deliverOutgoing(pool, config, job, dependencies = {}) {
    const send = dependencies.graph || graph, speak = dependencies.synthesize || synthesize;
    const translate = dependencies.localize || (job.payload?.translate ? localizeClaimPrompt : localize), upload = dependencies.uploadAudio || uploadAudio;
    const lang = job.language || 'hi';
    const translationRequired = lang !== 'en' && (lang !== 'hi' || job.payload?.translate);
    let text = job.localized_body, translated = Boolean(text);
    if (!text) {
        text = job.body;
        // English and Hindi have existing reviewed UI. Other offered languages
        // need a translation; an unavailable model never silently changes language.
        if (translationRequired) {
            try {
                text = await translate(config, job.body, lang); translated = true;
                await pool.query('UPDATE outbox SET localized_body=$2,localized_language=$3 WHERE id=$1', [job.id,text,lang]);
            } catch (error) {
                await pool.query('UPDATE outbox SET speech_error=$2 WHERE id=$1', [job.id,error.code || 'TRANSLATION_UNAVAILABLE']);
                if (job.attempts < 3) throw error;
                text = `${job.body}\n\nThe selected-language connection is unavailable; this is the original message. / चुनी हुई भाषा का अनुवाद उपलब्ध नहीं है।`;
            }
        }
    }
    let textId = job.text_message_id;
    const interactive=job.payload?.interactive;
    const inlineInteraction=Boolean(interactive&&text.length<=1024);
    const textParts=Array.isArray(job.text_parts)?[...job.text_parts]:[];
    if(textId&&!textParts.length)textParts.push(textId);
    const pieces=[];let remainder=text;
    while(remainder.length){let end=Math.min(4096,remainder.length);if(end<remainder.length&&/[\uDC00-\uDFFF]/.test(remainder[end]))end--;pieces.push(remainder.slice(0,end));remainder=remainder.slice(end);}
    if(!pieces.length)pieces.push('BimaSathi');
    for(let i=textParts.length;i<pieces.length;i++){
        const response=await send(config,`${config.phoneId}/messages`,{method:'POST',body:{messaging_product:'whatsapp',to:job.recipient,
            ...(inlineInteraction?{type:'interactive',interactive:interactivePayload(interactive,pieces[i],lang,job.payload.actionRevision)}:{type:'text',text:{body:pieces[i]}})}});
        const id=response.messages?.[0]?.id;if(!id)throw failure('META_NO_RECEIPT');textParts.push(id);textId=textParts[0];
        await pool.query('UPDATE outbox SET text_message_id=$2,text_parts=$3 WHERE id=$1',[job.id,textId,JSON.stringify(textParts)]);
    }
    if(interactive&&!inlineInteraction&&!job.interactive_message_id){
        const response=await send(config,`${config.phoneId}/messages`,{method:'POST',body:{messaging_product:'whatsapp',to:job.recipient,type:'interactive',interactive:interactivePayload(interactive,'',lang,job.payload.actionRevision)}});
        const id=response.messages?.[0]?.id;if(!id)throw failure('META_NO_RECEIPT');
        await pool.query('UPDATE outbox SET interactive_message_id=$2 WHERE id=$1',[job.id,id]);
    }
    let mediaId = job.media_id, speechError;
    if (job.speech_requested && (!translationRequired || translated) && !mediaId) {
        try {
            const relative = `speech/${job.id}.mp3`, file = path.join(config.dataDir, relative);
            let audio;
            try { audio = await fs.readFile(file); }
            catch (error) {
                if (error.code !== 'ENOENT') throw error;
                const spoken=job.payload?.translate ? text.replace(/^https:\/\/[^\s]+\s*$/gmu,'').trim() : text;
                audio = await speak(config, spoken, lang);
                await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, audio, { mode: 0o600 });
                await pool.query('UPDATE outbox SET speech_path=$2 WHERE id=$1',[job.id,relative]);
            }
            mediaId = await upload(config, audio);
            await pool.query('UPDATE outbox SET media_id=$2 WHERE id=$1', [job.id,mediaId]);
        } catch (error) {
            speechError = error.code || 'SPEECH_UNAVAILABLE';
            await pool.query('UPDATE outbox SET speech_error=$2 WHERE id=$1', [job.id,speechError]);
            if (job.attempts < 3 && !/NOT_CONFIGURED|401|402|403|LANGUAGE/.test(speechError)) throw error;
        }
    }
    let finalId = textId;
    if (mediaId) {
        const response = await send(config, `${config.phoneId}/messages`, { method: 'POST', body: {
            messaging_product: 'whatsapp', to: job.recipient, type: 'audio', audio: { id: mediaId },
        } });
        finalId = response.messages?.[0]?.id; if (!finalId) throw failure('META_NO_RECEIPT');
    }
    await pool.query("UPDATE outbox SET status='sent',meta_message_id=$2,locked_at=NULL,error_code=NULL,speech_error=$3 WHERE id=$1",[job.id,finalId,speechError || (!translationRequired || translated ? null : 'TRANSLATION_UNAVAILABLE')]);
    // Files exist only while delivery is pending. Meta retains uploaded media under its own policy.
    await fs.unlink(path.join(config.dataDir, `speech/${job.id}.mp3`)).catch(() => {});
}
module.exports = { deliverOutgoing };
