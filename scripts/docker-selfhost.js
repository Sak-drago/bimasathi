'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const configDir = path.join(root, '.docker-selfhost');
fs.mkdirSync(configDir, { recursive: true });
const configFile = path.join(configDir, 'config.json');
if (!fs.existsSync(configFile)) fs.writeFileSync(configFile, '{}\n');
const args = ['--config', configDir];
if (process.platform === 'win32') args.push('--host', 'npipe:////./pipe/dockerDesktopLinuxEngine');
const envFile = path.join(root, '.env.selfhost');
const hasPrivateConfig = fs.existsSync(envFile);
const configuredProject = hasPrivateConfig
    ? fs.readFileSync(envFile, 'utf8').match(/^COMPOSE_PROJECT_NAME\s*=\s*["']?([a-z0-9][a-z0-9_-]*)["']?\s*$/m)?.[1]
    : undefined;
// Existing installations used this project name before docker-compose.yml was
// introduced. Keep their database/evidence volumes and webhook tunnel attached.
const project = process.env.COMPOSE_PROJECT_NAME || configuredProject || (hasPrivateConfig ? 'bimasathi-selfhost' : undefined);
args.push('compose', ...(hasPrivateConfig ? ['--env-file', envFile] : []),
    ...(project ? ['--project-name', project] : []), ...process.argv.slice(2));
const child = spawn(process.platform === 'win32' ? 'docker.exe' : 'docker', args, { cwd: root, stdio: 'inherit', windowsHide: true });
child.on('error', error => { console.error('Docker could not start:', error.code); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
