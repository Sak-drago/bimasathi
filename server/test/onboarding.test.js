'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { connectDedicatedNumber } = require('../onboarding');
const config = { businessNumber: '919999000003', protectedNumber: '919999000001', phoneId: '123', accountId: '456', appId: '789' };

test('onboarding refuses the protected personal number without making API calls', async () => {
    let calls = 0;
    await assert.rejects(connectDedicatedNumber({ ...config, businessNumber: config.protectedNumber }, { request: async () => { calls++; } }), /personal number/);
    assert.equal(calls, 0);
});

test('onboarding refuses mismatched and unverified numbers before registration', async () => {
    for (const phone of [
        { id: '123', display_phone_number: '+91 9999000004', code_verification_status: 'VERIFIED' },
        { id: '123', display_phone_number: '+91 9999000003', code_verification_status: 'NOT_VERIFIED' },
    ]) {
        let mutations = 0;
        await assert.rejects(connectDedicatedNumber(config, { request: async (c, resource, options) => {
            if (options?.method === 'POST') mutations++;
            return { data: [phone] };
        } }), /does not belong|ownership verification/);
        assert.equal(mutations, 0);
    }
});

test('verified dedicated number is registered once, then the account subscription is verified', async () => {
    const mutations = [];
    let pinReads = 0;
    const request = async (c, resource, options) => {
        if (options?.method === 'POST') { mutations.push(resource); return { success: true }; }
        if (resource.includes('/phone_numbers')) return { data: [{ id: '123', display_phone_number: '+91 9999000003', code_verification_status: 'VERIFIED', status: 'PENDING' }] };
        if (resource.includes('/subscribed_apps')) return { data: [{ whatsapp_business_api_data: { id: '789' } }] };
        return { id: '123', display_phone_number: '+91 9999000003', status: 'CONNECTED' };
    };
    const result = await connectDedicatedNumber(config, { request, getPin: async () => { pinReads++; return '654321'; } });
    assert.equal(result.connected, true);
    assert.deepEqual(mutations, ['123/register', '456/subscribed_apps']);
    assert.equal(pinReads, 1);
});

test('an already connected number keeps its two-step PIN', async () => {
    const mutations = [];
    const request = async (c, resource, options) => {
        if (options?.method === 'POST') { mutations.push(resource); return { success: true }; }
        if (resource.includes('/phone_numbers')) return { data: [{ id: '123', display_phone_number: '+91 9999000003', code_verification_status: 'VERIFIED', status: 'CONNECTED' }] };
        if (resource.includes('/subscribed_apps')) return { data: [{ id: '789' }] };
        return { id: '123', display_phone_number: '+91 9999000003', status: 'CONNECTED' };
    };
    await connectDedicatedNumber(config, { request, getPin: async () => { throw new Error('PIN must not change'); } });
    assert.deepEqual(mutations, ['456/subscribed_apps']);
});
