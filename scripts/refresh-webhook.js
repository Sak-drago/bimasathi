'use strict';

// Repair a temporary tunnel and synchronize its tested URL with the Meta app.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { configuration } = require('../server/config');
const { graph } = require('../server/meta');
const execute = promisify(execFile);
const root = path.resolve(__dirname, '..');

function findTunnelUrl(log) {
    const matches = [...String(log).matchAll(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/g)];
    return matches.at(-1)?.[0] || null;
}

async function docker(args) {
    const result = await execute(process.execPath, [path.join(__dirname, 'docker-selfhost.js'), ...args],
        { cwd: root, windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
    // Compose can forward cloudflared's URL announcement through stderr.
    return `${result.stdout}\n${result.stderr}`;
}

async function refresh({ reuseTunnel = false } = {}) {
    const config = configuration();
    // Recreate only the expendable tunnel; database/evidence volumes are preserved.
    if (!reuseTunnel) await docker(['--profile', 'tunnel', 'up', '-d', '--force-recreate', 'tunnel']);
    let url;
    for (let attempt = 0; attempt < 25; attempt++) {
        url = findTunnelUrl(await docker(['logs', '--tail=80', 'tunnel']));
        if (url) break;
        await new Promise(resolve => setTimeout(resolve, 2000));
    }
    if (!url) throw new Error('Tunnel URL not available yet; inspect tunnel logs.');
    let ready = false;
    for (let attempt = 0; attempt < 8; attempt++) {
        try {
            const challenge = new URL(`${url}/webhook/whatsapp`);
            challenge.searchParams.set('hub.mode', 'subscribe');
            challenge.searchParams.set('hub.verify_token', config.verifyToken);
            challenge.searchParams.set('hub.challenge', 'bimasathi-connectivity-check');
            const response = await fetch(challenge, { signal: AbortSignal.timeout(8000) });
            ready = response.ok && await response.text() === 'bimasathi-connectivity-check';
            if (ready) break;
        } catch { /* DNS and tunnel registration can take a few seconds. */ }
        await new Promise(resolve => setTimeout(resolve, 2000));
    }
    if (!ready) throw new Error('New public webhook did not pass verification; Meta settings were not changed.');
    const envPath = path.join(root, '.env.selfhost');
    const content = fs.readFileSync(envPath, 'utf8');
    if (!/^PUBLIC_BASE_URL=/m.test(content)) throw new Error('PUBLIC_BASE_URL entry missing in .env.selfhost');
    fs.writeFileSync(envPath, content.replace(/^PUBLIC_BASE_URL=.*$/m, () => `PUBLIC_BASE_URL=${url}`));
    config.publicUrl = url;
    await docker(['up', '-d', 'app']);
    const previous = await graph(config, `${config.appId}/subscriptions`, { token: `${config.appId}|${config.appSecret}` });
    const fields = [...new Set(['messages', ...(previous.data?.find(item => item.object === 'whatsapp_business_account')?.fields || []).map(field => field.name)])];
    let result;
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            result = await graph(config, `${config.appId}/subscriptions`, {
                method: 'POST', token: `${config.appId}|${config.appSecret}`,
                body: { object: 'whatsapp_business_account', callback_url: `${url}/webhook/whatsapp`,
                    verify_token: config.verifyToken, fields: fields.join(',') },
            });
            break;
        } catch (error) {
            if (error.code !== 'META_2200' || attempt === 3) throw error;
            console.log('Meta callback verification was temporarily unavailable; retrying.');
            await new Promise(resolve => setTimeout(resolve, 5000));
        }
    }
    if (!result.success) throw new Error('Meta did not confirm the webhook update.');
    const saved = await graph(config, `${config.appId}/subscriptions`, { token: `${config.appId}|${config.appSecret}` });
    const subscription = saved.data?.find(item => item.object === 'whatsapp_business_account');
    if (subscription?.callback_url !== `${url}/webhook/whatsapp`
        || !subscription.fields?.some(field => field.name === 'messages')) throw new Error('Meta webhook readback did not match.');
    console.log(JSON.stringify({ webhookConfigured: true, publicUrl: url, webhookUrl: `${url}/webhook/whatsapp` }, null, 2));
}

if (require.main === module) refresh({ reuseTunnel: process.argv.includes('--reuse-tunnel') }).catch(error => {
    console.error('Webhook refresh failed:', error.code || error.name);
    process.exitCode = 1;
});
module.exports = { findTunnelUrl };
