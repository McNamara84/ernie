import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { runCompose } from './docker-compose.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const statePath = join(root, '.tmp/isolated-workspace');
const excludedDirectories = new Set(['.git', '.tmp', '.release-candidate', '.vitest', 'node_modules', 'vendor', 'coverage', 'playwright-report', 'test-results', '.trivy-cache']);
const environmentTemplates = new Set(['.env.example', '.env.docker.example', '.env.production', '.env.testing']);

export function includeSnapshotPath(relative) {
    if (excludedDirectories.has(relative.split('/')[0])) return false;
    if (/^\.env(?:[.-]|$)/.test(relative)) return environmentTemplates.has(relative);
    if (/^storage\/app\//.test(relative)) return relative.startsWith('storage/app/testing/') || relative.endsWith('/.gitignore');
    return !/^storage\/(?:logs|framework|inertia-devtools)(?:\/|$)/.test(relative)
        && !/^public\/(?:build|hot)(?:\/|$)/.test(relative)
        && !/^docker\/traefik\/certs\/.*\.(?:key|crt)$/.test(relative);
}

export function runtimePins(compose) {
    const mysql = compose.match(/\bmysql:9\.7\.\d+@sha256:[a-f0-9]{64}\b/g);
    const redis = compose.match(/\bredis:[\w.-]+@sha256:[a-f0-9]{64}\b/g);
    if (!mysql?.length || new Set(mysql).size !== 1 || !redis?.length || new Set(redis).size !== 1) {
        throw new Error('Expected one pinned MySQL 9.7 server and Redis runtime in the development Compose file.');
    }
    return { mysql: mysql[0], redis: redis[0] };
}

function copySnapshot(workspace) {
    const listing = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (listing.error || listing.status !== 0) throw new Error('Could not enumerate the source snapshot.');
    for (const relative of new Set(listing.stdout.split('\0').filter(Boolean))) {
        const source = join(root, relative);
        if (!includeSnapshotPath(relative) || !existsSync(source)) continue;
        const destination = resolve(workspace, relative);
        if (!destination.startsWith(workspace + sep)) throw new Error('Source snapshot path escaped its workspace.');
        mkdirSync(dirname(destination), { recursive: true });
        cpSync(source, destination);
    }
    for (const directory of ['storage/framework/cache/data', 'storage/framework/sessions', 'storage/framework/views', 'storage/framework/testing', 'storage/logs', 'bootstrap/cache', 'database']) {
        mkdirSync(join(workspace, directory), { recursive: true });
    }
}

function writeEnvironment(workspace) {
    const settings = { APP_ENV: 'testing', APP_DEBUG: 'false', APP_URL: 'http://localhost', ASSET_URL: 'http://localhost', DB_CONNECTION: 'sqlite', DB_DATABASE: '/var/www/html/database/database.sqlite', CACHE_STORE: 'array', SESSION_DRIVER: 'array', QUEUE_CONNECTION: 'sync', MAIL_MAILER: 'array' };
    let dotenv = readFileSync(join(root, '.env.example'), 'utf8');
    for (const [key, value] of Object.entries(settings)) {
        const pattern = new RegExp(`^${key}=.*$`, 'm');
        dotenv = pattern.test(dotenv) ? dotenv.replace(pattern, `${key}=${value}`) : `${dotenv}\n${key}=${value}\n`;
    }
    writeFileSync(join(workspace, '.env'), dotenv);
    writeFileSync(join(workspace, 'database/database.sqlite'), '');
}

function setup() {
    const pins = runtimePins(readFileSync(join(root, 'docker-compose.dev.yml'), 'utf8'));
    const workspace = join(resolve(tmpdir()), `ernie-isolated-${randomBytes(8).toString('hex')}`);
    mkdirSync(workspace, { mode: 0o700 });
    // The wrappers find the stack through this one variable; Compose reads the rest from the file.
    process.env.ERNIE_ISOLATED_WORKSPACE = workspace;
    writeFileSync(join(workspace, '.env.docker'), [
        `ERNIE_ISOLATED_SOURCE=${workspace.replaceAll('\\', '/')}`, `ERNIE_ISOLATED_MYSQL_IMAGE=${pins.mysql}`, `ERNIE_ISOLATED_REDIS_IMAGE=${pins.redis}`, '',
    ].join('\n'));
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, workspace);
    copySnapshot(workspace);
    writeEnvironment(workspace);
    const php = (...args) => runCompose(['exec', '-T', 'app', 'php', '-d', 'memory_limit=2G', ...args]);
    runCompose(['build', 'app']);
    runCompose(['up', '-d', '--wait', 'app', 'db', 'redis']);
    php('/usr/bin/composer', 'install', '--no-interaction', '--prefer-dist', '--optimize-autoloader');
    php('artisan', 'key:generate', '--force');
}

function cleanup() {
    if (!existsSync(statePath)) return;
    const workspace = readFileSync(statePath, 'utf8');
    if (dirname(workspace) !== resolve(tmpdir())) throw new Error('Refusing cleanup of an unrecognized isolated workspace.');
    process.env.ERNIE_ISOLATED_WORKSPACE = workspace;
    runCompose(['--profile', 'test', 'down', '--volumes', '--remove-orphans', '--rmi', 'local']);
    rmSync(workspace, { recursive: true, force: true });
    rmSync(statePath, { force: true });
}

function runScript(args) {
    if (!process.env.npm_execpath) throw new Error('Run this check with npm run check:backend:isolated.');
    const result = spawnSync(process.execPath, [process.env.npm_execpath, 'run', ...args], { stdio: 'inherit' });
    if (result.error || result.signal || result.status !== 0) {
        const error = result.error ?? new Error(`npm run ${args[0]} exited with ${result.signal ?? result.status}.`);
        error.exitCode = result.status ?? 1;
        throw error;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const args = process.argv.slice(2);
    process.chdir(root);
    try {
        if (args[0] === '--cleanup') {
            cleanup();
        } else {
            if (existsSync(statePath)) throw new Error('Another isolated run is active or was interrupted. If none is active, run npm run check:backend:isolated -- --cleanup first.');
            try {
                setup();
                runScript(args.length ? args : ['check:backend']);
            } finally {
                cleanup();
            }
        }
    } catch (error) {
        console.error(`[isolated] ${error.message}`);
        process.exitCode = error.exitCode ?? 1;
    }
}
