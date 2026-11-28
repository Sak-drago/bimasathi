'use strict';

function assertDedicatedNumber(config) {
    if (!/^\d{8,15}$/.test(config.businessNumber || '') || !/^\d+$/.test(config.phoneId || '') || !/^\d+$/.test(config.accountId || '')) {
        throw new Error('The new business number, Phone Number ID and Messaging/WABA ID are required.');
    }
    if (!config.protectedNumber || config.businessNumber === config.protectedNumber) {
        throw new Error('The personal number is protected and cannot be registered.');
    }
}

async function connectDedicatedNumber(config, { request, getPin }) {
    assertDedicatedNumber(config);
    const list = await request(config, `${config.accountId}/phone_numbers?fields=id,display_phone_number,code_verification_status,is_on_biz_app,status`);
    const phone = list.data?.find(item => item.id === config.phoneId);
    if (!phone || String(phone.display_phone_number).replace(/\D/g, '') !== config.businessNumber) {
        throw new Error('The Phone Number ID does not belong to the specified account and new number.');
    }
    if (phone.is_on_biz_app) throw new Error('A coexistence number must use its supported onboarding flow.');
    if (phone.code_verification_status !== 'VERIFIED') {
        throw new Error('Complete SMS/call ownership verification in Meta before registration.');
    }
    if (phone.status !== 'CONNECTED') {
        const pin = await getPin();
        if (!/^\d{6}$/.test(pin)) throw new Error('A valid six-digit two-step PIN is required.');
        const registration = await request(config, `${config.phoneId}/register`, {
            method: 'POST', body: { messaging_product: 'whatsapp', pin },
        });
        if (registration.success !== true) throw new Error('Meta did not confirm number registration.');
    }
    const connected = await request(config, `${config.phoneId}?fields=id,display_phone_number,status`);
    if (connected.status !== 'CONNECTED' || String(connected.display_phone_number).replace(/\D/g, '') !== config.businessNumber) {
        throw new Error('Meta has not confirmed that the intended number is connected. Retry the readiness check later.');
    }
    const subscription = await request(config, `${config.accountId}/subscribed_apps`, { method: 'POST' });
    if (subscription.success !== true) throw new Error('Meta did not confirm the account subscription.');
    const saved = await request(config, `${config.accountId}/subscribed_apps`);
    if (!saved.data?.some(item => (item.whatsapp_business_api_data?.id || item.id) === config.appId)) {
        throw new Error('Account subscription readback did not contain the BimaSathi app.');
    }
    return { connected: true, businessNumber: config.businessNumber, phoneId: config.phoneId, accountId: config.accountId };
}

module.exports = { assertDedicatedNumber, connectDedicatedNumber };
