'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Demo password used only when OPERATOR_PASSWORD is not set, so judges can start the app with no secrets.
const DEMO_OPERATOR_PASSWORD = 'bimasathi-demo-operator';
const envFile = path.resolve(__dirname, '../.env.selfhost');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

function configuration(env = process.env) {
    const version = env.META_GRAPH_API_VERSION || 'v27.0';
    if (!/^v\d+\.\d+$/.test(version)) throw new Error('Invalid META_GRAPH_API_VERSION');
    return {
        port: Number(env.PORT || 3000),
        host: env.HOST || '127.0.0.1',
        databaseUrl: env.DATABASE_URL || '',
        publicUrl: (env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
        operatorPassword: env.OPERATOR_PASSWORD || DEMO_OPERATOR_PASSWORD,
        demoMode: !env.OPERATOR_PASSWORD,
        secureCookies: (env.PUBLIC_BASE_URL || '').startsWith('https://'),
        graphVersion: version,
        metaToken: env.META_ACCESS_TOKEN || '',
        phoneId: env.META_PHONE_NUMBER_ID || '',
        appId: env.META_APP_ID || '',
        appSecret: env.META_APP_SECRET || '',
        verifyToken: env.META_VERIFY_TOKEN || '',
        accountId: env.META_WABA_ID || '',
        businessNumber: (env.META_BUSINESS_NUMBER || '').replace(/\D/g, ''),
        protectedNumber: (env.PROTECTED_PERSONAL_NUMBER || '').replace(/\D/g, ''),
        wisprKey: env.WISPR_API_KEY || '',
        voiceEnabled: env.VOICE_ENABLED === 'true',
        wisprUrl: 'https://platform-api.wisprflow.ai/api/v1/dash/api',
        sarvamKey: env.SARVAM_API_KEY || '',
        sarvamChatModel: env.SARVAM_CHAT_MODEL || 'sarvam-105b',
        ocrPath: env.TESSERACT_PATH || 'tesseract',
        aiEnabled: env.AI_ENABLED === 'true',
        speechOutputEnabled: env.SPEECH_OUTPUT_ENABLED === 'true',
        sarvamDictionaryId: /^p_[a-f0-9]{8}$/.test(env.SARVAM_DICTIONARY_ID || '') ? env.SARVAM_DICTIONARY_ID : '',
        sarvamSpeakers: Object.fromEntries(['hi','en','bn','gu','kn','mr','pa','ta','te','ml','od'].map(id => [id, env[`SARVAM_SPEAKER_${id.toUpperCase()}`] || '']).filter(([,value]) => value)),
        dataDir: path.resolve(env.DATA_DIR || path.join(__dirname, '../data')),
        ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
        sendEnabled: env.WHATSAPP_SEND_ENABLED === 'true',
    };
}

module.exports = { configuration, DEMO_OPERATOR_PASSWORD };
