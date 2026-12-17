import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { composeArguments } from './docker-compose.mjs';
import { createTestTimings } from './test-runtime.mjs';

const compose = [...composeArguments(), '--profile', 'test'];
const manifest = JSON.parse(readFileSync(new URL('../tests/mysql-sensitive-slices.json', import.meta.url), 'utf8'));
const resetSql = "DROP DATABASE IF EXISTS ernie_test; CREATE DATABASE ernie_test; GRANT ALL PRIVILEGES ON ernie_test.* TO 'ernie'@'%'; FLUSH PRIVILEGES;";
const prepareSql = "CREATE DATABASE IF NOT EXISTS ernie_test; GRANT ALL PRIVILEGES ON ernie_test.* TO 'ernie'@'%'; FLUSH PRIVILEGES;";
const mysqlEnvironment = [
    'DB_CONNECTION=mysql', 'DB_HOST=db-test', 'DB_PORT=3306', 'DB_DATABASE=ernie_test', 'DB_USERNAME=ernie', 'DB_PASSWORD=secret',
];
const databaseEnvironment = mysqlEnvironment.map((entry) => 'ERNIE_TEST_' + entry);
const nativeWorkspace = '/var/www/pest-workspace';

function prepareMysqlSnapshot(execute, path) {
    const environment = [
        ...mysqlEnvironment, 'DB_URL=', 'DB_SOCKET=', 'APP_ENV=testing', 'APP_CONFIG_CACHE=' + path + '.config.php',
        'CACHE_STORE=array', 'QUEUE_CONNECTION=sync', 'SESSION_DRIVER=array',
    ];
    execute(['exec', '-T', '-w', nativeWorkspace, ...environment.flatMap((value) => ['-e', value]),
        'app', 'php', '-d', 'memory_limit=2G', 'artisan', 'migrate', '--database=mysql', '--force', '--no-interaction']);
    execute(['exec', '-T', 'db-test', 'mysqldump', '-uroot', '-prootsecret', '--single-transaction',
        '--routines', '--events', '--triggers', '--hex-blob', '--set-gtid-purged=OFF', '--no-tablespaces',
        '--result-file=' + path, 'ernie_test']);
}

export function resolveMysqlSlices(selection) {
    const names = selection === undefined ? manifest.complete : manifest.aliases[selection] ?? [selection];
    return names.map((name) => {
        const paths = manifest.slices[name];
        if (!paths) {
            throw new Error(`Unknown MySQL test slice: ${name}`);
        }
        return { name, paths };
    });
}

function docker(args, { capture = false } = {}) {
    const result = spawnSync('docker', [...compose, ...args], {
        stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
        encoding: 'utf8',
    });
    if (result.error || result.signal || result.status !== 0) {
        const error = result.error ?? new Error(`Docker exited with ${result.signal ?? result.status ?? 1}.`);
        error.exitCode = result.status ?? 1;
        throw error;
    }
    return result.stdout?.trim();
}

function runMysqlSlice({ name, paths, pestArgs, complete, execute, timings }) {
    const reportDirectory = process.env.ERNIE_MYSQL_REPORT_DIR?.trim();
    const reportPath = `/tmp/ernie-mysql-${name}.xml`;
    let failure;
    try {
        timings.measure(`Tests: ${name}`, () => execute([
            'exec', '-T', ...(complete ? ['-w', nativeWorkspace, '-e', 'ERNIE_MYSQL_SCHEMA_PREPARED=1'] : []),
            ...databaseEnvironment.flatMap((value) => ['-e', value]),
            'app', 'php', '-d', 'memory_limit=2G', './vendor/bin/pest', '--no-coverage', ...paths, ...pestArgs,
            ...(reportDirectory ? [`--log-junit=${reportPath}`] : []),
        ]));
    } catch (error) {
        failure = error;
    } finally {
        if (reportDirectory) {
            try {
                mkdirSync(reportDirectory, { recursive: true });
                execute(['cp', `app:${reportPath}`, resolve(reportDirectory, `${name}.xml`)]);
            } catch (error) {
                console.error(`[mysql] Could not collect ${name} JUnit evidence: ${error.message}`);
                failure ??= error;
            }
        }
    }
    if (failure) throw failure;
}

// Injectable transport verifies reset ordering and failure handling without
// starting Docker or issuing DDL in the tooling tests.
export function runMysqlTests({ selection, action = 'tests', pestArgs = [], execute = docker, timings = createTestTimings('mysql') } = {}) {
    if (!['tests', 'prepare', 'reset', 'exec'].includes(action)) throw new Error(`Unknown MySQL action: ${action}`);
    const slices = action === 'tests' ? resolveMysqlSlices(selection) : [];
    if (action === 'exec' && pestArgs.length === 0) throw new Error('--exec requires a test path or filter.');
    if (pestArgs.some((argument) => argument === '-p' || argument === '--parallel' || argument.startsWith('--parallel=') || argument.startsWith('--processes'))) {
        throw new Error('MySQL slices share ernie_test and must run serially.');
    }
    timings.report.mode = selection ?? 'complete';
    timings.report.phpMemoryLimit = '2G';
    timings.report.database = 'ernie_test';
    timings.measure('Backend services', () => execute(['up', '-d', '--wait', 'db', 'redis', 'app', 'db-test']));
    timings.measure('Verify PHP dependencies', () => execute(['exec', '-T', 'app', 'node', 'scripts/verify-php-dependencies.mjs']));
    const version = timings.measure('MySQL version', () => execute([
        'exec', '-T', 'db-test', 'mysql', '-uroot', '-prootsecret', '--batch', '--skip-column-names', '-e', 'SELECT VERSION()',
    ], { capture: true }));
    if (!/^9\.7\.\d+(?:[-\w.]*)$/u.test(version ?? '')) {
        throw new Error(`Expected the pinned MySQL 9.7 server; received ${version ?? 'no version'}. No schema was reset.`);
    }
    timings.report.mysql = version;
    console.log(`[mysql] Server ${version}; isolated schema ernie_test; ${slices.length} serial slices.`);

    const reset = (name, sql = resetSql) => timings.measure(`Reset: ${name}`, () => execute([
        'exec', '-T', 'db-test', 'mysql', '-uroot', '-prootsecret', '-e', sql,
    ]));
    if (action === 'prepare' || action === 'reset') {
        reset(action, action === 'prepare' ? prepareSql : resetSql);
        return;
    }

    const complete = action === 'tests' && selection === undefined;
    if (complete) {
        timings.measure('Workspace preparation', () => execute([
            'exec', '-T', 'app', 'sh', '/var/www/html/scripts/prepare-pest-workspace.sh',
        ]));
    }
    const snapshot = complete ? '/tmp/ernie-mysql-migrated-' + randomUUID() + '.sql' : undefined;
    let failure;
    try {
        for (const { name, paths } of action === 'exec' ? [{ name: 'focused', paths: [] }] : slices) {
            if (action !== 'exec') reset(name);
            if (snapshot && name === slices[0].name) {
                timings.measure('Build migrated MySQL snapshot', () => prepareMysqlSnapshot(execute, snapshot));
            } else if (snapshot) {
                timings.measure('Restore: ' + name, () => execute([
                    'exec', '-T', 'db-test', 'sh', '-ec', 'mysql -uroot -prootsecret ernie_test < "$1"', 'restore-schema', snapshot,
                ]));
            }
            runMysqlSlice({ name, paths, pestArgs, complete, execute, timings });
        }
    } catch (error) {
        failure = error;
    } finally {
        if (snapshot) {
            try {
                execute(['exec', '-T', 'db-test', 'rm', '-f', '--', snapshot]);
            } catch (error) {
                console.error(`[mysql] Could not remove the test schema snapshot: ${error.message}`);
                failure ??= error;
            }
        }
    }
    if (failure) throw failure;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const timings = createTestTimings('mysql');
    const args = process.argv.slice(2);
    let selection;
    let action = 'tests';
    if (['--prepare', '--reset', '--exec'].includes(args[0])) action = args.shift().slice(2);
    if (args[0] === '--slice') {
        args.shift();
        selection = args.shift();
        if (!selection) {
            console.error('--slice requires a name.');
            timings.finish(1);
            process.exit(1);
        }
    }
    try {
        runMysqlTests({ selection, action, pestArgs: args, timings });
    } catch (error) {
        console.error(`[mysql] ${error.message}`);
        process.exitCode = error.exitCode ?? 1;
    } finally {
        timings.finish(process.exitCode ?? 0);
    }
}
