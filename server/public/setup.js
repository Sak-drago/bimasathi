'use strict';
const byId = id => document.getElementById(id);
async function api(path, body) {
    const response = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Request failed');
    return result;
}
function showError(error) { byId('error').textContent = error.message; }
async function cases() {
    const result = await api('/api/cases'); byId('cases').replaceChildren();
    if (!result.cases.length) byId('cases').textContent = 'No cases yet. A farmer starts by sending BIMASATHI to the connected number.';
    for (const item of result.cases) {
        const article = document.createElement('article'); article.className = 'case';
        const title = document.createElement('strong'); title.textContent = `${item.id} · ${item.status}`;
        const details = document.createElement('p'); details.textContent = `${item.fields.crop || 'Crop pending'} · ${item.fields.village || 'Village pending'} · Next: ${item.step}`;
        article.append(title, details); byId('cases').append(article);
    }
}
async function load() {
    const settings = await api('/api/setup'); byId('login').hidden = true; byId('workspace').hidden = false;
    byId('connection-status').textContent = settings.sendsEnabled ? 'Live replies enabled. Check Meta connectivity below.' : 'Preparation mode: live replies are disabled.';
    const values = { 'Meta app ID': settings.appId || 'Not set', 'Phone Number ID': settings.phoneId || 'Not set — obtain a dedicated number first',
        'Messaging / WABA ID': settings.accountId || 'Not set', 'Webhook URL': settings.webhookUrl || 'Public HTTPS URL still needed',
        'Webhook verify token': settings.verifyToken, 'Meta credentials': settings.configured.accessToken && settings.configured.appSecret ? 'Present (values hidden)' : 'Incomplete',
        'Speech recognition': settings.integrations.transcription ? 'Saaras v4 enabled' : 'Not enabled',
        'Speech output': settings.integrations.speechOutput ? 'Bulbul v4 Flash enabled' : 'Not enabled',
        'Database': 'Self-hosted PostgreSQL', 'Queues': settings.queue.map(item => `${item.queue}: ${item.status} ${item.count}`).join('; ') || 'Empty' };
    byId('settings').replaceChildren();
    for (const [name, value] of Object.entries(values)) { const dt = document.createElement('dt'); dt.textContent = name; const dd = document.createElement('dd'); dd.textContent = value; byId('settings').append(dt, dd); }
    await cases();
}
byId('login-form').addEventListener('submit', async event => { event.preventDefault(); byId('error').textContent = ''; try { await api('/api/session', { password: byId('password').value }); byId('password').value = ''; await load(); } catch (error) { showError(error); } });
byId('check').addEventListener('click', async () => { byId('check').disabled = true; try { const result = await api('/api/setup/check', {}); byId('meta-result').textContent = result.connected ? `Connected: ${result.phone.display_phone_number} (${result.phone.verified_name})` : `Not connected: ${result.code || result.phone?.status || 'Registration pending'}`; } catch (error) { showError(error); } finally { byId('check').disabled = false; } });
byId('refresh').addEventListener('click', () => cases().catch(showError));
load().catch(error => { if (error.message !== 'Sign in to setup first.') showError(error); });
