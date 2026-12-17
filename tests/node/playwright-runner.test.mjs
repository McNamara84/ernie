import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import process from 'node:process';
import test from 'node:test';

import { runPlaywrightDevstack as runDevstack } from '../../scripts/run-playwright-devstack.mjs';

function runPlaywrightDevstack(args, { execute: onExecute, backendOutput = 'true\n', ...options }) {
    const execute = (command, args, spawnOptions) => {
        onExecute(command, args, spawnOptions);
        if (spawnOptions?.stdio?.[1] === 'pipe') return backendOutput;
    };
    if (options.rootDirectory) return runDevstack(args, { ...options, execute });
    const temporaryRoot = resolve(tmpdir());
    const directory = mkdtempSync(join(temporaryRoot, 'ernie-browser-routing-'));
    try {
        return runDevstack(args, { ...options, execute, rootDirectory: directory });
    } finally {
        assert.ok(resolve(directory).startsWith(`${temporaryRoot}${sep}`));
        rmSync(directory, { recursive: true });
    }
}

test('browser validation verifies synchronous log mail and fake DataCite before tests, then restores the app', () => {
    const calls = [];
    runPlaywrightDevstack(['--project=chromium'], { execute: (command, args, options) => calls.push([command, args, options]) });
    assert.equal(calls.length, 10);
    assert.ok(calls[0][1].includes('scripts/verify-vite-dependencies.mjs'));
    assert.ok(calls[1][1].includes('scripts/verify-php-dependencies.mjs'));
    assert.ok(calls[2][1].includes('docker-compose.playwright-test.yml'));
    assert.equal(calls[2][2].env.ERNIE_PLAYWRIGHT_IGSN_IMPORT_QUEUE_SUFFIX, '');
    assert.ok(!calls[2][1].includes('docker-compose.playwright-native.yml'));
    assert.deepEqual(calls[3][1].slice(-3), ['nginx', '-s', 'reload']);
    assert.ok(calls[4][1].includes('memory_limit=2G'));
    assert.ok(calls[4][1].at(-1).includes('FakeDataCiteRegistrationService'));
    assert.ok(calls[4][1].at(-1).includes('DataPublicationTeamRecipientService'));
    assert.ok(calls[4][1].at(-1).includes('public_pages.home_enabled'));
    assert.ok(calls[5][1].includes('scripts/wait-for-playwright-backend.mjs'));
    assert.deepEqual(calls[6][1].slice(-4), [
        'app', 'sh', '-c', 'exec php -d memory_limit=2G artisan queue:work database --queue="$IGSN_IMPORT_QUEUE" --sleep=1',
    ]);
    assert.ok(calls[7][1].includes('--project=chromium'));
    assert.ok(!calls[8][1].includes('docker-compose.playwright-test.yml'));
    assert.deepEqual(calls[8][1].slice(-5), ['up', '-d', '--wait', 'app', 'webserver']);
    assert.deepEqual(calls[9][1].slice(-3), ['nginx', '-s', 'reload']);
});

test('Playwright receives the effective backend Home switch when it is absent from the host', (t) => {
    const host = { ...process.env, PLAYWRIGHT_BASE_URL: 'https://ernie.example.test' };
    delete host.PUBLIC_HOME_ENABLED;
    t.mock.property(process, 'env', host);

    for (const value of ['false', 'true']) {
        const calls = [];
        runPlaywrightDevstack(['--project=chromium'], {
            backendOutput: value + '\n',
            execute: (command, args, options) => calls.push({ command, args, options }),
        });
        const browser = calls.find(({ args }) => args.includes('--project=chromium'));
        assert.equal(browser.options?.env?.PUBLIC_HOME_ENABLED, value);
        assert.equal(browser.options.env.PLAYWRIGHT_BASE_URL, host.PLAYWRIGHT_BASE_URL);
        assert.equal(process.env.PUBLIC_HOME_ENABLED, undefined);
    }
});

test('an unreadable backend Home switch stops the browser run and restores the stack', () => {
    const calls = [];
    assert.throws(
        () => runPlaywrightDevstack([], {
            backendOutput: '',
            execute: (_command, args) => calls.push(args),
        }),
        /PUBLIC_HOME_ENABLED/u,
    );
    assert.ok(calls.every((args) => !args.includes('test')));
    assert.deepEqual(calls.at(-2).slice(-5), ['up', '-d', '--wait', 'app', 'webserver']);
});

test('failed browser execution and failed setup both restore the development backend', () => {
    for (const failedCall of [3, 4, 5, 6, 7, 8]) {
        const calls = [];
        assert.throws(
            () =>
                runPlaywrightDevstack([], {
                    execute(command, args) {
                        calls.push([command, args]);
                        if (calls.length === failedCall) throw new Error('validation failed');
                    },
                }),
            /validation failed/u,
        );
        assert.equal(calls.at(-1)[0], 'docker');
        assert.ok(!calls.at(-1)[1].includes('docker-compose.playwright-test.yml'));
        assert.deepEqual(calls.at(-2)[1].slice(-5), ['up', '-d', '--wait', 'app', 'webserver']);
        assert.deepEqual(calls.at(-1)[1].slice(-3), ['nginx', '-s', 'reload']);
    }
});

test('invalid frontend dependencies fail before changing the development backend', () => {
    const calls = [];
    assert.throws(
        () =>
            runPlaywrightDevstack([], {
                execute(command, args) {
                    calls.push([command, args]);
                    throw new Error('invalid dependencies');
                },
            }),
        /invalid dependencies/u,
    );
    assert.equal(calls.length, 1);
    assert.ok(calls[0][1].includes('scripts/verify-vite-dependencies.mjs'));
    assert.ok(!calls[0][1].includes('up'));
});

test('stale PHP dependencies fail before changing the development backend', () => {
    const calls = [];
    assert.throws(
        () =>
            runPlaywrightDevstack([], {
                execute(command, args) {
                    calls.push([command, args]);
                    if (calls.length === 2) throw new Error('stale PHP dependencies');
                },
            }),
        /stale PHP dependencies/u,
    );
    assert.equal(calls.length, 2);
    assert.ok(calls.at(-1)[1].includes('scripts/verify-php-dependencies.mjs'));
    assert.ok(calls.every(([, args]) => !args.includes('up')));
});

test('listing tests leaves backend services untouched', () => {
    const calls = [];
    runPlaywrightDevstack(['--list'], { execute: (command, args) => calls.push([command, args]) });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], process.execPath);
});

test('built assets restore the original Vite marker after success and failures', () => {
    for (const failedPhase of [undefined, 'prepare-pest-workspace.sh', 'build-playwright-assets.sh', 'cp', 'browser']) {
        const temporaryRoot = resolve(tmpdir());
        const directory = mkdtempSync(join(temporaryRoot, 'ernie-browser-assets-'));
        mkdirSync(join(directory, 'public'));
        const hotPath = join(directory, 'public', 'hot');
        const marker = Buffer.from('https://ernie.localhost:5173\r\n');
        writeFileSync(hotPath, marker);
        const calls = [];
        try {
            const validate = () =>
                runPlaywrightDevstack([], {
                    assets: 'build',
                    rootDirectory: directory,
                    execute(command, args) {
                        calls.push([command, args]);
                        if (command === process.execPath) {
                            assert.equal(existsSync(hotPath), false);
                            if (failedPhase === 'browser' && args.includes('test')) throw new Error('browser failed');
                        } else if (failedPhase && args.some((argument) => argument.endsWith(failedPhase))) {
                            throw new Error(`${failedPhase} failed`);
                        }
                    },
                });
            if (failedPhase) assert.throws(validate, /failed/u);
            else validate();
            assert.deepEqual(readFileSync(hotPath), marker);
            assert.deepEqual(calls.at(-2)[1].slice(-5), ['up', '-d', '--wait', 'app', 'webserver']);
            assert.deepEqual(calls.at(-1)[1].slice(-3), ['nginx', '-s', 'reload']);
            assert.equal(existsSync(join(directory, 'storage/framework/testing/playwright-nginx.conf')), false);
        } finally {
            assert.ok(resolve(directory).startsWith(`${temporaryRoot}${sep}`));
            rmSync(directory, { recursive: true });
        }
    }
});

test('invalid asset selection fails before changing the development backend', () => {
    const calls = [];
    assert.throws(() => runPlaywrightDevstack([], { assets: 'unknown', execute: (...call) => calls.push(call) }), /must be vite or build/u);
    assert.equal(calls.length, 0);
});

test('native browser validation isolates its import queue and restores development', (t) => {
    const configuredQueue = 'igsn-imports-playwright';
    t.mock.property(process, 'env', { ...process.env, IGSN_IMPORT_QUEUE: configuredQueue });
    for (const failBrowser of [false, true]) {
        const calls = [];
        const validate = () =>
            runPlaywrightDevstack([], {
                assets: 'build',
                backend: 'native',
                execute(command, args, options) {
                    calls.push([command, args, options]);
                    if (failBrowser && args.includes('test')) throw new Error('browser failed');
                },
            });
        if (failBrowser) assert.throws(validate, /browser failed/u);
        else validate();
        const workspace = calls.findIndex(([, args]) => args.includes('/var/www/html/scripts/prepare-pest-workspace.sh'));
        const dependencies = calls.findIndex(([, args]) => args.includes('/var/www/pest-workspace/node_modules'));
        const switched = calls.findIndex(([, args]) => args.includes('docker-compose.playwright-test.yml'));
        assert.ok(workspace >= 0 && workspace < dependencies && dependencies < switched);
        assert.ok(calls[switched][1].includes('docker-compose.playwright-native.yml'));
        assert.ok(!calls.at(-2)[1].includes('docker-compose.playwright-native.yml'));
        assert.equal(calls.filter(([, args]) => args.includes('/var/www/html/scripts/prepare-pest-workspace.sh')).length, 1);
        const backendCheck = calls.find(([, args]) => args.includes('-r'))[1];
        assert.deepEqual(backendCheck.slice(-8, -6), ['--workdir', '/var/www/pest-workspace']);
        assert.ok(backendCheck.includes('memory_limit=2G'));
        const { env } = calls[switched][2];
        assert.equal(env.IGSN_IMPORT_QUEUE, configuredQueue);
        assert.equal(env.ERNIE_PLAYWRIGHT_IGSN_IMPORT_QUEUE_SUFFIX, '-playwright');
        const worker = calls.find(([, args]) => args.includes('exec') && args.includes('--user'))[1];
        assert.ok(worker.includes('/var/www/pest-workspace'));
        assert.ok(worker.at(-1).includes('--queue="$IGSN_IMPORT_QUEUE"'));
        assert.ok(calls.every(([, args]) => !args.includes('stop')));
        assert.deepEqual(calls.at(-2)[1].slice(-5), ['up', '-d', '--wait', 'app', 'webserver']);
        assert.deepEqual(calls.at(-1)[1].slice(-3), ['nginx', '-s', 'reload']);
    }
});

test('invalid native backend configuration fails before any Docker changes', () => {
    for (const options of [{ backend: 'invalid' }, { backend: 'native', assets: 'vite' }]) {
        const calls = [];
        assert.throws(() => runPlaywrightDevstack([], { ...options, execute: (...call) => calls.push(call) }), /ERNIE_PLAYWRIGHT/u);
        assert.equal(calls.length, 0);
    }
});

test('a failed native workspace preparation restores routing before any test backend is started', () => {
    const calls = [];
    assert.throws(
        () =>
            runPlaywrightDevstack([], {
                assets: 'build',
                backend: 'native',
                execute(command, args) {
                    calls.push([command, args]);
                    if (args.includes('/var/www/html/scripts/prepare-pest-workspace.sh')) throw new Error('workspace failed');
                },
            }),
        /workspace failed/u,
    );
    assert.ok(calls.every(([, args]) => !args.includes('docker-compose.playwright-test.yml')));
    assert.deepEqual(calls.at(-2)[1].slice(-5), ['up', '-d', '--wait', 'app', 'webserver']);
    assert.deepEqual(calls.at(-1)[1].slice(-3), ['nginx', '-s', 'reload']);
});

test('an existing routing file is preserved and prevents concurrent backend changes', () => {
    const temporaryRoot = resolve(tmpdir());
    const directory = mkdtempSync(join(temporaryRoot, 'ernie-browser-existing-routing-'));
    const routingPath = join(directory, 'storage/framework/testing/playwright-nginx.conf');
    const calls = [];
    mkdirSync(join(directory, 'storage/framework/testing'), { recursive: true });
    writeFileSync(routingPath, 'existing owner');
    try {
        assert.throws(() => runPlaywrightDevstack([], { rootDirectory: directory, execute: (...call) => calls.push(call) }), /already exists/u);
        assert.equal(readFileSync(routingPath, 'utf8'), 'existing owner');
        assert.equal(calls.length, 2);
        assert.ok(calls.every(([, args]) => !args.includes('up')));
    } finally {
        assert.ok(resolve(directory).startsWith(`${temporaryRoot}${sep}`));
        rmSync(directory, { recursive: true });
    }
});

test('failed service restoration keeps its mounted routing file available for recovery', () => {
    const temporaryRoot = resolve(tmpdir());
    const directory = mkdtempSync(join(temporaryRoot, 'ernie-browser-routing-recovery-'));
    try {
        assert.throws(
            () =>
                runPlaywrightDevstack([], {
                    rootDirectory: directory,
                    execute(command, args) {
                        if (command === 'docker' && args.includes('up') && !args.includes('docker-compose.playwright-test.yml'))
                            throw new Error('restore failed');
                    },
                }),
            /restore failed/u,
        );
        assert.equal(existsSync(join(directory, 'storage/framework/testing/playwright-nginx.conf')), true);
    } finally {
        assert.ok(resolve(directory).startsWith(`${temporaryRoot}${sep}`));
        rmSync(directory, { recursive: true });
    }
});
