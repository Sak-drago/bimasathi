'use strict';
const { configuration } = require('../server/config');
const { graph, inspectMeta } = require('../server/meta');
const fs = require('node:fs');
async function main() {
    const config = configuration();
    const command = process.argv[2] || 'check';
    if (command === 'check') {
        console.log(JSON.stringify({ configured: { accessToken: Boolean(config.metaToken), appSecret: Boolean(config.appSecret),
            verifyToken: Boolean(config.verifyToken), phoneId: Boolean(config.phoneId), accountId: Boolean(config.accountId),
            wispr: Boolean(config.wisprKey) }, sendsEnabled: config.sendEnabled, appId: config.appId,
            webhookUrl: config.publicUrl ? `${config.publicUrl}/webhook/whatsapp` : null }, null, 2));
        const meta = await inspectMeta(config); console.log(JSON.stringify(meta, null, 2));
        if (!meta.connected) process.exitCode = 1;
        return;
    }
    if (command === 'subscribe') {
        if (!/^\d+$/.test(config.accountId) || !config.metaToken) throw new Error('META_WABA_ID and META_ACCESS_TOKEN are required.');
        const result = await graph(config, `${config.accountId}/subscribed_apps`, { method: 'POST' });
        console.log(JSON.stringify({ subscribed: result.success === true })); return;
    }
    if (command === 'configure-webhook') {
        if (!/^\d+$/.test(config.appId) || !config.appSecret || !config.verifyToken || !config.publicUrl.startsWith('https://')) {
            throw new Error('META_APP_ID, META_APP_SECRET, META_VERIFY_TOKEN and HTTPS PUBLIC_BASE_URL are required.');
        }
        const result = await graph(config, `${config.appId}/subscriptions`, { method: 'POST',
            token: `${config.appId}|${config.appSecret}`, body: { object: 'whatsapp_business_account',
                callback_url: `${config.publicUrl}/webhook/whatsapp`, verify_token: config.verifyToken, fields: 'messages' } });
        console.log(JSON.stringify({ webhookConfigured: result.success === true })); return;
    }
    if (command === 'subscriptions') {
        if (!/^\d+$/.test(config.accountId)) throw new Error('META_WABA_ID is required.');
        const result = await graph(config, `${config.accountId}/subscribed_apps`);
        console.log(JSON.stringify({ apps: result.data?.map(item => item.whatsapp_business_api_data || item) }, null, 2)); return;
    }
    if (command === 'register-new') {
        if (!/^\d{8,15}$/.test(config.businessNumber) || !/^\d+$/.test(config.phoneId)) {
            throw new Error('Set META_BUSINESS_NUMBER and META_PHONE_NUMBER_ID for the dedicated new number first.');
        }
        if (!config.protectedNumber || config.businessNumber === config.protectedNumber) {
            throw new Error('Registration blocked: the personal number must be protected and different from the dedicated number.');
        }
        const phone = await graph(config, `${config.phoneId}?fields=display_phone_number,code_verification_status,is_on_biz_app,status`);
        if (String(phone.display_phone_number).replace(/\D/g, '') !== config.businessNumber) throw new Error('Phone ID does not match the dedicated number.');
        if (phone.is_on_biz_app) throw new Error('Do not re-register a coexistence number. Use its supported onboarding flow.');
        if (phone.status === 'CONNECTED') { console.log('Number is already connected; no registration change made.'); return; }
        if (phone.code_verification_status !== 'VERIFIED') throw new Error('Complete SMS/call ownership verification in Meta first.');
        const pin = fs.readFileSync(0, 'utf8').trim();
        if (!/^\d{6}$/.test(pin)) throw new Error('Supply a six-digit two-step PIN through stdin, not command-line arguments.');
        const result = await graph(config, `${config.phoneId}/register`, { method: 'POST', body: { messaging_product: 'whatsapp', pin } });
        console.log(JSON.stringify({ registered: result.success === true })); return;
    }
    // There is deliberately no deletion, migration, or message-sending command.
    throw new Error('Use check, subscriptions, subscribe, configure-webhook, or register-new for a verified dedicated number.');
}
if (require.main === module) main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
