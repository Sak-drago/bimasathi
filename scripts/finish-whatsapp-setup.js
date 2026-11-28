'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomInt } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { configuration } = require('../server/config');
const { graph } = require('../server/meta');
const { connectDedicatedNumber } = require('../server/onboarding');
const execute = promisify(execFile);
const root = path.resolve(__dirname, '..');
const envPath = path.join(root, '.env.selfhost');

function saveSetting(key, value) {
    if (!['META_REGISTRATION_PIN', 'WHATSAPP_SEND_ENABLED'].includes(key)) throw new Error('Unsupported setting');
    const content = fs.readFileSync(envPath, 'utf8');
    const expression = new RegExp(`^${key}=.*$`, 'm');
    fs.writeFileSync(envPath, expression.test(content) ? content.replace(expression, () => `${key}=${value}`) : `${content.trimEnd()}\n${key}=${value}\n`);
}

async function finish() {
    if (!fs.existsSync(path.join(__dirname, 'docker-selfhost.js'))) {
        throw new Error('Run finish-setup from the repository on the host, not inside the app container.');
    }
    const config = configuration();
    if (!config.publicUrl.startsWith('https://')) throw new Error('A tested HTTPS webhook is required.');
    // Check the public challenge before making any registration changes.
    const url = new URL(`${config.publicUrl}/webhook/whatsapp`);
    url.searchParams.set('hub.mode', 'subscribe'); url.searchParams.set('hub.verify_token', config.verifyToken);
    url.searchParams.set('hub.challenge', 'bimasathi-final-check');
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok || await response.text() !== 'bimasathi-final-check') throw new Error('Public webhook verification failed; refresh the tunnel first.');
    const appSubscriptions = await graph(config, `${config.appId}/subscriptions`, { token: `${config.appId}|${config.appSecret}` });
    const app = appSubscriptions.data?.find(item => item.object === 'whatsapp_business_account');
    if (app?.callback_url !== `${config.publicUrl}/webhook/whatsapp` || !app.fields?.some(field => field.name === 'messages')) {
        throw new Error('The app callback/messages subscription is not ready. Refresh the webhook first.');
    }
    const result = await connectDedicatedNumber(config, {
        request: graph,
        getPin: async () => {
            const pin = process.env.META_REGISTRATION_PIN || String(randomInt(100000, 1000000));
            // Preserve for recovery/retries, never write a PIN to stdout or command arguments.
            saveSetting('META_REGISTRATION_PIN', pin);
            return pin;
        },
    });
    saveSetting('WHATSAPP_SEND_ENABLED', 'true');
    await execute(process.execPath, [path.join(__dirname, 'docker-selfhost.js'), 'up', '-d', 'app'],
        { cwd: root, windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
    console.log(JSON.stringify({ ...result, liveRepliesEnabled: true,
        startLink: `https://wa.me/${config.businessNumber}?text=BIMASATHI`,
        note: 'Meta publishing/billing/account restrictions still apply. Test from an unlisted phone.' }, null, 2));
}

if (require.main === module) finish().catch(error => { console.error('Finish setup:', error.code || error.message); process.exitCode = 1; });
