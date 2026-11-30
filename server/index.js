'use strict';

const express = require('express');
const path = require('node:path');
const fs = require('node:fs/promises');
const { configuration } = require('./config');
const { createDatabase, migrate } = require('./db');
const { validSignature, parseWebhook, inspectMeta } = require('./meta');
const { acceptWebhook } = require('./service');
const { startWorker } = require('./worker');
const { installSessions } = require('./sessions');
const { installPublicWorkspace, installWorkspaceApi, requireRole } = require('./workspace-api');
const { installIntelligenceApi, installWelcomeVoice } = require('./intelligence-api');
const { installFarmerVoice } = require('./farmer-voice');
const { installVoiceDesk } = require('./voice-desk');
const { integrationStatus } = require('./integrations');

function createApp(pool, config) {
    const app = express();
    app.disable('x-powered-by');
    app.use((req, res, next) => {
        res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
            'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
            'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self)' });
        if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
        next();
    });
    app.get('/healthz', async (req, res) => {
        try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'bimasathi-selfhost' }); }
        catch { res.status(503).json({ ok: false }); }
    });
    // Tells the pages which features have keys, so they can show "key not set" instead of failing.
    app.get('/api/demo-info', (req, res) => res.json({
        demoMode: config.demoMode,
        demoPassword: config.demoMode ? config.operatorPassword : undefined,
        keys: { sarvam: Boolean(config.sarvamKey), whatsapp: Boolean(config.metaToken && config.phoneId) },
        serverVoice: Boolean(config.sarvamKey && config.speechOutputEnabled),
        integrations: integrationStatus(config),
    }));
    app.get(['/index.html', '/chat.html', '/claim.html', '/camera.html'], (req, res) => res.redirect('/'));
    app.get('/webhook/whatsapp', (req, res) => {
        if (!config.verifyToken) return res.status(503).json({ error: 'WhatsApp is off: key not set (META_VERIFY_TOKEN).', code: 'KEY_NOT_SET' });
        if (config.verifyToken && req.query['hub.mode'] === 'subscribe'
            && req.query['hub.verify_token'] === config.verifyToken && typeof req.query['hub.challenge'] === 'string') {
            return res.type('text/plain').send(req.query['hub.challenge']);
        }
        res.status(403).send('Forbidden');
    });
    app.post('/webhook/whatsapp', express.raw({ type: 'application/json', limit: '3mb' }), async (req, res) => {
        if (!config.appSecret || !config.phoneId) return res.status(503).json({ error: 'WhatsApp is off: key not set (META_APP_SECRET, META_PHONE_NUMBER_ID).', code: 'KEY_NOT_SET' });
        if (!Buffer.isBuffer(req.body) || !validSignature(req.get('x-hub-signature-256'), req.body, config.appSecret)) {
            return res.status(403).send('Forbidden');
        }
        let parsed;
        try { parsed = parseWebhook(JSON.parse(req.body.toString('utf8'))); }
        catch { return res.status(400).send('Invalid JSON'); }
        try {
            await acceptWebhook(pool, parsed, config);
            res.type('text/plain').send('EVENT_RECEIVED');
        } catch (error) {
            console.error('Webhook persistence failed:', error.code || error.name);
            // Meta retries non-200 responses; do not acknowledge data we failed to save.
            res.status(503).send('Please retry');
        }
    });
    app.use('/api', express.json({ limit: '100kb' }));
    app.use('/api', (req, res, next) => {
        const origin = req.get('origin');
        const allowed = new Set([config.publicUrl, `http://${req.get('host')}`]);
        if (origin && !allowed.has(origin)) return res.status(403).json({ error: 'Origin not allowed' });
        next();
    });
    installPublicWorkspace(app,pool,config);
    installWelcomeVoice(app,config);
    installFarmerVoice(app, config); // public, but only same-site pages may call it
    require('./web-cases').installWebCases(app,pool,config,{validate:require('./voice-desk').validate});
    installSessions(app,pool,config);
    installIntelligenceApi(app,pool,config);
    installWorkspaceApi(app,pool,config);
    installVoiceDesk(app, pool, config);
    app.get('/api/setup', async (req, res) => {
        requireRole(req.actor);
        const queue = await pool.query(`SELECT 'inbox' AS queue,status,count(*)::integer AS count FROM inbox GROUP BY status
            UNION ALL SELECT 'outbox',status,count(*)::integer FROM outbox GROUP BY status`);
        res.json({ appId: config.appId, phoneId: config.phoneId, accountId: config.accountId,
            businessNumber: config.businessNumber, publicUrl: config.publicUrl,
            webhookUrl: config.publicUrl ? `${config.publicUrl}/webhook/whatsapp` : '',
            verifyToken: config.verifyToken, sendsEnabled: config.sendEnabled,
            configured: { accessToken: Boolean(config.metaToken), appSecret: Boolean(config.appSecret), sarvam: Boolean(config.sarvamKey) },
            integrations: require('./speech').capabilities(config),
            queue: queue.rows });
    });
    app.post('/api/setup/check', async (req, res) => {requireRole(req.actor);res.json(await inspectMeta(config));});
    app.use(express.static(path.join(__dirname, 'public'), { index: 'operator.html' }));
    app.use((error, req, res, next) => {
        console.error('HTTP request failed:', error.code || error.name);
        if (!res.headersSent) res.status(error.status || 500).json({ error: error.public ? error.message : 'Request could not be completed.', ...(error.public && error.code ? { code: error.code } : {}) });
    });
    return app;
}

async function main() {
    const config = configuration();
    if (!config.databaseUrl) throw new Error('DATABASE_URL is not set. Use docker compose up, which starts the database for you.');
    if (config.demoMode) console.log('Demo mode: OPERATOR_PASSWORD not set, using the demo operator password shown on the login page.');
    const pool = createDatabase(config.databaseUrl);
    await migrate(pool);
    if (config.demoMode) { const n = await require('./voice-desk').seedDemo(pool, config); if (n) console.log(`Demo mode: ${n} labelled sample farmers are in the operator queue.`); }
    await fs.mkdir(config.dataDir, { recursive: true });
    const stopWorker = startWorker(pool, config);
    const app = createApp(pool, config);
    const server = app.listen(config.port, config.host, () => console.log(`BimaSathi listening on port ${config.port}; database ready.`));
    async function shutdown() {
        server.close();
        await stopWorker();
        await pool.end();
        process.exit(0);
    }
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
}

if (require.main === module) main().catch(error => { console.error('Startup failed:', error.code || error.message); process.exitCode = 1; });
module.exports = { createApp };
