'use strict';

const { existsSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { configuration } = require('../server/config');
const root = path.resolve(__dirname, '..');

async function main() {
    const config = configuration();
    if (!config.wisprKey?.trim()) {
        console.log('Wispr API key is missing. Save WISPR_API_KEY in the ignored .env.selfhost file; do not paste it into chat.');
        process.exitCode = 1;
        return;
    }
    if (process.argv[2] === 'enable') {
        const helper = path.join(__dirname, 'docker-selfhost.js');
        if (!existsSync(helper)) throw Object.assign(new Error('Run this command on the host repository'), { code: 'HOST_ONLY' });
        const result = spawnSync(process.execPath, [helper, 'up', '-d', '--build', 'app'], { cwd: root, stdio: 'inherit', windowsHide: true });
        if (result.status !== 0) throw Object.assign(new Error('App reload failed'), { code: 'APP_RELOAD_FAILED' });
    }
    console.log(JSON.stringify({ configured: true, provider: 'Wispr', key: 'hidden',
        speechInput: 'Configured; a real WhatsApp voice-note test is still required.',
        speechOutput: 'Not connected; Wispr text-to-speech documentation is required.',
        test: 'Send BIMASATHI, then a short Hindi/English voice note to your bot. Check the reply; do not send banking credentials.' }, null, 2));
}
if (require.main === module) main().catch(error => { console.error('Wispr setup failed:', error.code || error.name); process.exitCode = 1; });
