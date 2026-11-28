'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');

function validSignature(signature, rawBody, appSecret) {
    if (!appSecret || typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
    const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
    return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

function parseWebhook(body) {
    const messages = [];
    const statuses = [];
    if (body?.object !== 'whatsapp_business_account') return { messages, statuses };
    for (const entry of Array.isArray(body.entry) ? body.entry : []) {
        for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
            // Deliberately exclude history, contact sync and business-app echoes.
            if (change.field !== 'messages') continue;
            const value = change.value || {};
            for (const message of value.messages || []) {
                if (!message.id || !/^\d{8,15}$/.test(message.from || '')) continue;
                const contact = (value.contacts || []).find(item => item.wa_id === message.from);
                messages.push({
                    id: message.id, sender: message.from, phoneId: value.metadata?.phone_number_id,
                    displayName: contact?.profile?.name || '', type: message.type,
                    text: message.text?.body || message.interactive?.button_reply?.id
                        || message.interactive?.list_reply?.id || message.button?.payload || '',
                    timestamp: message.timestamp,
                    media: ['audio', 'image', 'document'].includes(message.type) ? message[message.type] : null,
                });
            }
            for (const status of value.statuses || []) {
                statuses.push({ id: status.id, status: status.status,
                    errorCode: status.errors?.[0]?.code, phoneId: value.metadata?.phone_number_id });
            }
        }
    }
    return { messages, statuses };
}

async function graph(config, resource, { method = 'GET', body, token = config.metaToken } = {}) {
    const url = new URL(`https://graph.facebook.com/${config.graphVersion}/${resource}`);
    const response = await fetch(url, {
        method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) {
        // Never put credentials, full request URLs, or user message bodies in errors/logs.
        const error = new Error(`Meta request failed (${data.error?.code || response.status})`);
        error.code = `META_${data.error?.code || response.status}`;
        error.subcode = data.error?.error_subcode;
        throw error;
    }
    return data;
}

async function inspectMeta(config) {
    if (!config.metaToken) return { connected: false, code: 'MISSING_META_ACCESS_TOKEN' };
    if (!config.phoneId) return { connected: false, code: 'MISSING_META_PHONE_NUMBER_ID' };
    try {
        const phone = await graph(config, `${encodeURIComponent(config.phoneId)}?fields=id,display_phone_number,verified_name,code_verification_status,platform_type,status`);
        return { connected: phone.status === 'CONNECTED', phone };
    } catch (error) {
        return { connected: false, code: error.code || 'META_UNREACHABLE', subcode: error.subcode };
    }
}

function allowedMediaUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password &&
            ['fbsbx.com', 'fbcdn.net', 'whatsapp.net', 'facebook.com'].some(domain =>
                url.hostname === domain || url.hostname.endsWith(`.${domain}`));
    } catch { return false; }
}

async function downloadMedia(config, mediaId) {
    if (!/^\d+$/.test(mediaId || '')) throw Object.assign(new Error('Invalid media ID'), { code: 'INVALID_MEDIA_ID' });
    const metadata = await graph(config, encodeURIComponent(mediaId));
    if (!allowedMediaUrl(metadata.url)) throw Object.assign(new Error('Unexpected media host'), { code: 'MEDIA_HOST' });
    if (metadata.file_size > 25 * 1024 * 1024) throw Object.assign(new Error('File too large'), { code: 'MEDIA_SIZE' });
    const response = await fetch(metadata.url, { headers: { Authorization: `Bearer ${config.metaToken}` },
        redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Object.assign(new Error('Media download failed'), { code: 'MEDIA_DOWNLOAD' });
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 25 * 1024 * 1024) throw Object.assign(new Error('File too large'), { code: 'MEDIA_SIZE' });
        chunks.push(chunk);
    }
    return { buffer: Buffer.concat(chunks), mimeType: metadata.mime_type || 'application/octet-stream' };
}

async function uploadAudio(config, bytes, request=fetch) {
    if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>15*1024*1024) throw Object.assign(new Error('Invalid audio'),{code:'META_AUDIO_SIZE'});
    if(!/^\d+$/.test(config.phoneId || '')) throw Object.assign(new Error('Invalid phone ID'),{code:'META_PHONE_ID'});
    const body=new FormData();body.set('messaging_product','whatsapp');body.set('type','audio/mpeg');body.set('file',new Blob([bytes],{type:'audio/mpeg'}),'reply.mp3');
    const {providerJson,failure}=require('./provider-http');
    const data=await providerJson(request,`https://graph.facebook.com/${config.graphVersion}/${config.phoneId}/media`,{method:'POST',headers:{Authorization:`Bearer ${config.metaToken}`},body},'META');
    if(typeof data.id!=='string'||!/^\d+$/.test(data.id)) throw failure('META_NO_MEDIA_RECEIPT');return data.id;
}
module.exports = { validSignature, parseWebhook, graph, inspectMeta, downloadMedia, allowedMediaUrl, uploadAudio };
