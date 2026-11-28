'use strict';
const { randomUUID } = require('node:crypto');
const { assist } = require('./ai');
const ws = require('./workspace');
const { authorize, actorId } = require('./access');
const v = require('./validation');

async function context(client, actor, caseId) {
    const claim = await ws.getCase(client, caseId); await authorize(client, actor, claim);
    const events = (await client.query('SELECT id,kind,description,source,source_at FROM case_events WHERE case_id=$1 AND verified ORDER BY source_at DESC LIMIT 10', [caseId])).rows;
    const sources = events.map(e => ({ id: String(e.id), kind: e.kind, passage: e.description, source: e.source, date: e.source_at }));
    if (claim.fields.reportingRule) sources.push({ id: `rule:${claim.fields.reportingRule.id}`, ...claim.fields.reportingRule });
    return { claim, sources, context: { id: claim.id, status: claim.status, step: claim.step, fields: claim.fields,
        instruction: 'Case fields are farmer statements unless separately source-verified. No official status beyond supplied verified events is established.' } };
}
async function proposeAI(client, actor, config, { caseId, text, lang, attachment, evidenceId, sourceId, result, snapshotVersion }) {
    const c = await context(client, actor, caseId);
    const analysis = result || await assist(config, { text, lang: lang || c.claim.language || 'hi', context: c.context, sources: c.sources, attachment });
    if (snapshotVersion !== undefined && snapshotVersion !== c.claim.version) throw v.fail('This case changed while the assistant was working. Please retry.', 409);
    const id = randomUUID();
    await client.query(`INSERT INTO ai_suggestions(id,case_id,actor,case_version,source_text,result,evidence_id,source_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [id, caseId, actorId(actor), c.claim.version, text, analysis, evidenceId || null, sourceId || null]);
    return { id, caseId, caseVersion: c.claim.version, ...analysis, requiresConfirmation: Object.keys(analysis.fields).length > 0,
        warning: 'AI suggestion; compare the source and review before accepting. Acceptance saves candidates, not confirmed facts or an official report.' };
}
async function acceptAI(client, actor, id) {
    const suggestion = (await client.query('SELECT * FROM ai_suggestions WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!suggestion || suggestion.actor !== actorId(actor)) throw v.fail('Suggestion unavailable.', 404);
    const claim = await ws.getCase(client, suggestion.case_id, true); await authorize(client, actor, claim, 'edit');
    if (suggestion.state === 'accepted') return { ok: true, caseId: claim.id, alreadyAccepted: true };
    if (suggestion.state !== 'pending' || new Date(suggestion.created_at).getTime() < Date.now() - 30 * 60000 || claim.version !== suggestion.case_version) throw v.fail('Suggestion expired or the case changed. Ask for a fresh suggestion.', 409);
    const fields = { ...suggestion.result.fields };
    if (!Object.keys(fields).length) throw v.fail('No candidate fields to accept.');
    if (!suggestion.evidence_id && !claim.fields.story) fields.story = suggestion.source_text.slice(0, 6000);
    const source = Object.entries(suggestion.result.quotes).map(([key, quote]) => `${key}: ${quote}`).join('\n').slice(0, 1000);
    await ws.apply(client, actor, claim, 'edit', { fields, sourceType: 'ai_candidate', source, sourceId: suggestion.source_id });
    await client.query("UPDATE ai_suggestions SET state='accepted' WHERE id=$1", [id]);
    return { ok: true, caseId: claim.id, message: 'Candidates saved. The farmer must still review and confirm the material details.' };
}
async function dismissAI(client, actor, id) {
    const found = (await client.query('SELECT * FROM ai_suggestions WHERE id=$1 AND actor=$2', [id, actorId(actor)])).rows[0];
    if (!found) throw v.fail('Suggestion unavailable.', 404);
    await authorize(client, actor, await ws.getCase(client, found.case_id));
    await client.query("UPDATE ai_suggestions SET state='dismissed' WHERE id=$1 AND state='pending'", [id]); return { ok: true };
}
function suggestionReadback(s, lang = 'hi') {
    const facts = Object.entries(s.fields).map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`).join('\n');
    return `${s.reply}\n${facts ? `\n${lang === 'en' ? 'Proposed details — not saved or confirmed:' : 'प्रस्तावित जानकारी — अभी सुरक्षित या पुष्ट नहीं:'}\n${facts}\n\n${lang === 'en' ? 'If these match your account, send ACCEPT AI. Send REJECT AI to discard. You will still review and confirm the saved facts separately.' : 'बात सही समझी है तो ACCEPT AI कहें। हटाने के लिए REJECT AI कहें। सुरक्षित होने के बाद जरूरी तथ्यों की अलग पुष्टि होगी।'}` : ''}${s.uncertainties.length ? `\n${s.uncertainties.join('\n')}` : ''}`.slice(0, 4000);
}
module.exports = { context, proposeAI, acceptAI, dismissAI, suggestionReadback };
