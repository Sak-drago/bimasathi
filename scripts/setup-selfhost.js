'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const target = path.join(root, '.env.selfhost');
function parseEnv(content) {
    const values = {};
    for (const line of content.split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
        if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
    return values;
}
async function setup() {
    if (fs.existsSync(target)) { console.log('.env.selfhost already exists; preserved without changes.'); return; }
    const old = fs.existsSync(path.join(root, '.env')) ? parseEnv(fs.readFileSync(path.join(root, '.env'), 'utf8')) : {};
    const safe = value => JSON.stringify(String(value || ''));
    let appId = old.META_APP_ID || '';
    if (!appId && old.META_ACCESS_TOKEN) {
        try {
            const url = new URL('https://graph.facebook.com/v27.0/debug_token');
            url.searchParams.set('input_token', old.META_ACCESS_TOKEN);
            const response = await fetch(url, { headers: { Authorization: `Bearer ${old.META_ACCESS_TOKEN}` }, signal: AbortSignal.timeout(10000) });
            const result = await response.json();
            if (result.data?.is_valid) appId = result.data.app_id;
        } catch { /* Offline setup still works. */ }
    }
    const password = randomBytes(32).toString('hex');
    const lines = ['# Private self-hosted configuration. Never commit or share this file.',
        'NODE_ENV=production', 'HOST=127.0.0.1', 'PORT=3000', 'HOST_PORT=3100',
        `POSTGRES_PASSWORD=${password}`, `DATABASE_URL=postgresql://bimasathi:${password}@127.0.0.1:5432/bimasathi`,
        `OPERATOR_PASSWORD=${randomBytes(24).toString('hex')}`, 'PUBLIC_BASE_URL=',
        'META_GRAPH_API_VERSION=v27.0', `META_APP_ID=${appId}`,
        `META_ACCESS_TOKEN=${safe(old.META_ACCESS_TOKEN)}`, `META_APP_SECRET=${safe(old.META_APP_SECRET)}`,
        `META_VERIFY_TOKEN=${randomBytes(32).toString('hex')}`,
        '# Enter the NEW registered business number IDs, not your personal number or an example ID.',
        'META_PHONE_NUMBER_ID=', 'META_WABA_ID=', 'META_BUSINESS_NUMBER=', 'PROTECTED_PERSONAL_NUMBER=',
        'WHATSAPP_SEND_ENABLED=false',
        `WISPR_API_KEY=${safe(old.WISPR_API_KEY || old.WISPR_FLOW_API_KEY)}`,
        'SARVAM_API_KEY=', 'SARVAM_CHAT_MODEL=sarvam-105b', 'TESSERACT_PATH=tesseract',
        'VOICE_ENABLED=false', 'SPEECH_OUTPUT_ENABLED=false', 'AI_ENABLED=false', 'SARVAM_DICTIONARY_ID=', 'FFMPEG_PATH=ffmpeg', ''];
    fs.writeFileSync(target, lines.join('\n'), { flag: 'wx', mode: 0o600 });
    console.log('Created .env.selfhost with random database/setup passwords and a webhook verification token.');
    console.log('Only Meta/Wispr settings were carried over; the inaccessible old phone ID was not reused.');
    console.log('Read OPERATOR_PASSWORD locally in .env.selfhost, then run npm run docker:up.');
}
if (require.main === module) setup().catch(error => { console.error('Setup failed:', error.code || error.name); process.exitCode = 1; });
module.exports = { parseEnv };
