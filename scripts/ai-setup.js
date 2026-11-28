'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { configuration } = require('../server/config');
const { synthesize, transcribe, capabilities } = require('../server/speech');
const { assist } = require('../server/ai');
const { parseEnv } = require('./setup-selfhost');
async function main() {
    const action = process.argv[2] || 'check';
    const config = configuration();
    if (action === 'check') {
        console.log(JSON.stringify({ credentials: { sarvam: Boolean(config.sarvamKey.trim()) }, ...capabilities(config) }, null, 2)); return;
    }
    if (!['test','test-model','enable'].includes(action)) throw Object.assign(new Error('Use check, test-model, test or enable.'), { code: 'INVALID_ACTION' });
    if (!config.sarvamKey.trim()) throw Object.assign(new Error('Add SARVAM_API_KEY to .env.selfhost first.'), { code: 'MISSING_API_KEYS' });
    if(action==='enable') {
        const target=path.resolve(__dirname,'../.env.selfhost');let content=fs.readFileSync(target,'utf8');const existing=parseEnv(content);
        for(const [key,value] of Object.entries({VOICE_ENABLED:'true',SPEECH_OUTPUT_ENABLED:'true',AI_ENABLED:'true',SARVAM_CHAT_MODEL:config.sarvamChatModel})) {
            if(Object.hasOwn(existing,key))content=content.replace(new RegExp(`^${key}=.*$`,'m'),`${key}=${value}`);
            else content=`${content.trimEnd()}\n${key}=${value}\n`;
        }
        fs.writeFileSync(target,content,{mode:0o600});console.log('Enabled configured connections. Recreate the app container to load them. Use ai:test inside Docker to verify connectivity.');return;
    }
    const testConfig = { ...config, voiceEnabled: true, speechOutputEnabled: true, aiEnabled: true };
    if(action==='test') {
        const audio = await synthesize(testConfig, 'नमस्ते। यह बीमासाथी की आवाज़ का परीक्षण है।', 'hi');
        console.log('PASS: Bulbul speech generation (synthetic greeting).');
        const transcript = await transcribe(testConfig, audio, 'hi');
        if (!transcript.trim()) throw Object.assign(new Error('No transcript'), { code: 'EMPTY_TRANSCRIPT' });
        console.log('PASS: Saaras transcription of the synthetic greeting.');
    }
    const result = await assist(testConfig, { text: 'बारिश से मेरी गेहूँ की फसल खराब हुई।', lang: 'hi', context: {}, sources: [] });
    if (!result.reply || result.command || !result.fields.crop) throw Object.assign(new Error('Unexpected model response'), { code: 'AI_SMOKE_RESPONSE' });
    console.log(`PASS: Sarvam structured response and source-checked candidate extraction (${result.modelUsed || config.sarvamChatModel}).`);
}
main().catch(error => { console.error('Integration check failed:', error.code || error.name); process.exitCode = 1; });
