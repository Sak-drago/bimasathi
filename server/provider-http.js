'use strict';
const failure = code => Object.assign(new Error('The connected service could not complete this request.'), { code });
async function providerJson(request, url, options, prefix, maximum = 2 * 1024 * 1024) {
    let response;
    try { response = await request(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(prefix==='SARVAM_CHAT'?35000:60000) }); }
    catch { throw failure(`${prefix}_UNAVAILABLE`); }
    // Provider errors can contain private inputs. Never log or return their bodies.
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw failure(`${prefix}_${response.status}`); }
    if (Number(response.headers.get('content-length')) > maximum) throw failure(`${prefix}_RESPONSE_SIZE`);
    const chunks = []; let size = 0;
    try {
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > maximum) { await response.body.cancel().catch(() => {}); throw failure(`${prefix}_RESPONSE_SIZE`); }
            chunks.push(chunk);
        }
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) { throw error.code ? error : failure(`${prefix}_INVALID_RESPONSE`); }
}
module.exports = { providerJson, failure };
