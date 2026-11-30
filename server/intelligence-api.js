'use strict';
const express = require('express');
const fs = require('node:fs/promises');
const path = require('node:path');
const speech = require('./speech');
const ai = require('./ai');
const flow = require('./ai-workflows');
const ws = require('./workspace');
const { authorize } = require('./access');
const { transaction } = require('./db');
const { language } = require('./languages');
const v = require('./validation');

function makeLimiter() {
    const usage = new Map(); let active = 0;
    return async (key, operation) => {
        const now = Date.now();
        for (const [id, item] of usage) if (item.until < now) usage.delete(id);
        const item = usage.get(key) || { count: 0, until: now + 60000 };
        if (item.count >= 20 || active >= 4) throw v.fail('Please wait a moment before another voice or AI request.', 429);
        item.count++; usage.set(key, item); active++;
        try { return await operation(); } finally { active--; }
    };
}
const limited = makeLimiter();
function providerError(error) {
    if (error.public) return error;
    const code = error.code || 'PROVIDER_UNAVAILABLE';
    if (/^SARVAM(_CHAT)?_NOT_CONFIGURED$/.test(code)) return require('./integrations').keyNotSet(code === 'SARVAM_CHAT_NOT_CONFIGURED' ? 'AI understanding' : 'Voice',
        code === 'SARVAM_CHAT_NOT_CONFIGURED' ? ['SARVAM_API_KEY', 'AI_ENABLED=true'] : ['SARVAM_API_KEY', 'VOICE_ENABLED=true or SPEECH_OUTPUT_ENABLED=true']);
    const reason = /NOT_CONFIGURED/.test(code) ? 'This connection is not enabled yet.' : /401|403/.test(code) ? 'The service credentials or model permissions need attention.'
        : /402|429/.test(code) ? 'The service quota is exhausted or busy. Please try again later.' : /AUDIO_TOO_LONG/.test(code) ? 'Please record less than three minutes.'
        : /AI_DOCUMENT_SIZE/.test(code) ? 'For AI review, choose a supported image or PDF smaller than 10 MB.'
        : /DOCUMENT_/.test(code) ? 'Readable document text could not be extracted. Please upload a clearer scan, paste the relevant passage, or request human review. The original file remains saved.'
        : 'The voice or AI request could not be completed. Your confirmed case details are unchanged.';
    return Object.assign(v.fail(reason, /NOT_CONFIGURED/.test(code) ? 503 : 502), { code });
}
function installVoiceRoutes(app, base, config, authenticate) {
    app.get(`${base}/capabilities`, async (req, res) => { await authenticate(req); res.json(speech.capabilities(config)); });
    app.post(`${base}/transcribe`, express.raw({ type: () => true, limit: '25mb' }), async (req, res) => {
        const actor = await authenticate(req);
        try { res.json(await limited(`${actor.kind}:${actor.id}`, async () => {
            let detected;const text=await speech.transcribe({...config,autoDetectVoiceLanguage:true,onVoiceLanguage:id=>{detected=id;}},req.body,req.query.language || 'hi');
            return {text,language:detected || req.query.language || 'hi'};
        })); }
        catch (error) { throw providerError(error); }
    });
    app.post(`${base}/speak`, async (req, res) => {
        const actor = await authenticate(req);
        const text = v.text(req.body?.text, 'Text to read', 12000), lang = req.body.language || 'hi';
        try {
            const bytes = await limited(`${actor.kind}:${actor.id}`, async () => {
                const spoken = req.body.translate === true ? await ai.localize(config, text, lang) : text;
                return speech.synthesize(config, spoken, lang);
            });
            res.set('Cache-Control', 'no-store').type('audio/mpeg').send(bytes);
        } catch (error) { throw providerError(error); }
    });
    app.post(`${base}/interpret`, async(req,res)=>{
        const actor=await authenticate(req);
        try {res.json(await limited(`${actor.kind}:${actor.id}`,()=>ai.interpretControls(config,req.body)));}
        catch(error){throw providerError(error);}
    });
    app.post(`${base}/localize`,async(req,res)=>{
        const actor=await authenticate(req),lang=language(req.body?.language);
        if(!lang)throw v.fail('Choose a supported language.');
        const text=v.text(req.body?.text,'Text to translate',12000);
        try{res.set('Cache-Control','no-store').json({text:await limited(`${actor.kind}:${actor.id}`,()=>ai.localize(config,text,lang.id)),language:lang.id});}
        catch(error){throw providerError(error);}
    });
}
function installIntelligenceApi(app, pool, config) {
    installVoiceRoutes(app, '/api/voice', config, async req => req.actor);
    app.post('/api/cases/:id/assistant', async (req, res) => {
        const c = await flow.context(pool, req.actor, req.params.id);
        const text = v.text(req.body.text, 'Your account or question', 6000), lang = req.body.language || c.claim.language;
        let attachment, evidenceId;
        if (req.body.evidenceId) {
            const record = (await pool.query('SELECT * FROM evidence WHERE id=$1 AND case_id=$2 AND withdrawn_at IS NULL', [req.body.evidenceId, c.claim.id])).rows[0];
            if (!record) throw v.fail('Choose an active document from this case.', 404);
            const ep=require('./evidence-policy');await ep.authorizeEvidence(pool,req.actor,c.claim,record);
            if(!ep.automaticReadingAllowed(record))throw v.fail('Choose the document purpose first. Identity proofs and crop photographs use human review, not automatic text extraction.');
            const file = path.resolve(config.dataDir, record.relative_path);
            if (!file.startsWith(path.resolve(config.dataDir) + path.sep)) throw v.fail('Invalid file path.');
            if ((await fs.stat(file)).size > 10 * 1024 * 1024) throw v.fail('AI document review accepts files smaller than 10 MB. The original remains saved.');
            attachment = { mimeType: record.mime_type, buffer: await fs.readFile(file) }; evidenceId = record.id;
        }
        try {
            const result = await limited(`${req.actor.kind}:${req.actor.id}`, () => ai.assist(config, { text, lang, context: c.context, sources: c.sources, attachment }));
            const suggestion = await transaction(pool, client => flow.proposeAI(client, req.actor, config, { caseId: c.claim.id, text, result, evidenceId, snapshotVersion: c.claim.version }));
            res.json(suggestion);
        } catch (error) { throw providerError(error); }
    });
    app.post('/api/assistant/:id/accept', async (req, res) => res.json(await transaction(pool, client => flow.acceptAI(client, req.actor, req.params.id))));
    app.post('/api/assistant/:id/dismiss', async (req, res) => res.json(await transaction(pool, client => flow.dismissAI(client, req.actor, req.params.id))));
    app.post('/api/voice/language', async (req, res) => {
        const selected = language(req.body.language); if (!selected) throw v.fail('Choose an offered language.');
        if (req.actor.kind === 'farmer') await pool.query('UPDATE farmers SET language=$2,language_selected=true WHERE phone=$1', [req.actor.id, selected.id]);
        res.json({ language: selected.id });
    });
}
module.exports = { installIntelligenceApi, installVoiceRoutes, providerError, makeLimiter };

function installWelcomeVoice(app,config) {
    const visits=new Map();let total=0,reset=Date.now()+3600000;
    installVoiceRoutes(app,'/api/welcome/voice',config,async req=>{
        const key=req.socket.remoteAddress || 'visitor',now=Date.now();
        if(now>reset){visits.clear();total=0;reset=now+3600000;}
        if(req.method==='POST'){
            if((visits.get(key)||0)>=12||total>=100)throw v.fail('Please use WhatsApp or open your private case link to continue voice assistance.',429);
            visits.set(key,(visits.get(key)||0)+1);total++;
            if(req.path.endsWith('/speak'))req.body={...req.body,text:'Welcome to BimaSathi. You can say Start on WhatsApp or Open operator workspace. Farmers can send PORTAL in WhatsApp to open their private case website. A saved draft is separate from official reporting. Do not delay urgent official reporting.',translate:req.body?.language!=='en'};
            if(Buffer.isBuffer(req.body)&&req.body.length>2*1024*1024)throw v.fail('Please record a short instruction.');
        }
        return {kind:'visitor',id:key};
    });
}
module.exports.installWelcomeVoice=installWelcomeVoice;
