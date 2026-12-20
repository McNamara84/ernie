import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';

import { resolveMysqlSlices, runMysqlTests } from '../../scripts/run-mysql-tests.mjs';

function recorder(version = '9.7.2', failSlice) {
    const calls = [];
    return {
        calls,
        execute(args) {
            calls.push(args);
            if (args.includes('SELECT VERSION()')) return version;
            if (failSlice && args.includes(failSlice)) throw new Error('test failed');
        },
    };
}

test('complete MySQL inventory retains 36 reset boundaries including the community migration', () => {
    const slices = resolveMysqlSlices();
    assert.equal(slices.length, 36);
    assert.equal(new Set(slices.map(({ name }) => name)).size, 36);
    assert.deepEqual(
        slices.find(({ name }) => name === 'editor-background'),
        resolveMysqlSlices('editor-background')[0],
    );
    assert.deepEqual(slices.find(({ name }) => name === 'doi-publication'), resolveMysqlSlices('doi-publication')[0]);
    assert.deepEqual(slices.find(({ name }) => name === 'data-embargo'), resolveMysqlSlices('data-embargo')[0]);
    assert.deepEqual(slices.find(({ name }) => name === 'igsn-hierarchy')?.paths, [
        'tests/pest/Feature/IgsnHierarchyTest.php',
        'tests/pest/Feature/Igsn/IgsnCsvImportRunTest.php',
        'tests/pest/Feature/Database/IgsnHierarchyReferencesMigrationTest.php',
    ]);
    for (const { paths } of slices) for (const path of paths) assert.ok(existsSync(path), path);
    assert.deepEqual(resolveMysqlSlices('communities')[0].paths, ['tests/pest/Feature/Database/CommunityRenameMigrationTest.php']);
    assert.deepEqual(resolveMysqlSlices('sitemap')[0].paths, ['tests/pest/Feature/Sitemap/SitemapTest.php']);
    assert.deepEqual(slices.at(-1), resolveMysqlSlices('news')[0]);
    assert.ok(resolveMysqlSlices('news')[0].paths.includes('tests/pest/Feature/Database/NewsConcurrencyTest.php'));
    assert.ok(resolveMysqlSlices('curation')[0].paths.includes('tests/pest/Feature/Database/CurationConcurrencyTest.php'));
    assert.ok(resolveMysqlSlices('usage')[0].paths.includes('tests/pest/Feature/Usage/CounterConcurrencyTest.php'));
    assert.ok(resolveMysqlSlices('contact-persons')[0].paths.includes('tests/pest/Feature/Database/ContactPersonConcurrencyTest.php'));
    assert.equal(resolveMysqlSlices('tombstones').length, 1);
    assert.equal(resolveMysqlSlices('tombstones')[0].paths.length, 2);
});

test('refuses unknown slices, parallel workers, and incompatible servers before any reset', () => {
    for (const options of [
        { selection: 'unknown' },
        ...['--parallel', '-p', '--parallel=true', '--processes=2'].map((arg) => ({ pestArgs: [arg] })),
    ]) {
        const recording = recorder();
        assert.throws(() => runMysqlTests({ ...options, execute: recording.execute }));
        assert.deepEqual(recording.calls, []);
    }
    for (const version of ['8.4.0', '9.6.0', '', '9.7.2\n8.4.0']) {
        const recording = recorder(version);
        assert.throws(() => runMysqlTests({ execute: recording.execute }), /pinned MySQL 9.7/u);
        assert.ok(recording.calls.every((args) => !args.some((arg) => arg.includes('DROP DATABASE'))));
    }
});

test('isolated MySQL groups start from the same migrated schema and seed rows', () => {
    const recording = recorder();
    runMysqlTests({ execute: recording.execute });
    assert.equal(recording.calls.filter((args) => args[0] === 'up').length, 1);
    const tests = recording.calls.filter((args) => args.includes('./vendor/bin/pest'));
    assert.equal(tests.length, 36);
    let previousTest = -1;
    const dump = recording.calls.find((args) => args.includes('mysqldump'));
    const snapshot = dump.find((arg) => arg.startsWith('--result-file=')).slice('--result-file='.length);
    assert.ok(dump.includes('db-test') && dump.at(-1) === 'ernie_test' && !dump.includes('--no-data'));
    for (const [index, args] of tests.entries()) {
        const testIndex = recording.calls.indexOf(args);
        const preparation = recording.calls.slice(previousTest + 1, testIndex);
        const reset = preparation.find((call) => call.at(-1).startsWith('DROP DATABASE'));
        assert.ok(reset.at(-1).startsWith('DROP DATABASE IF EXISTS ernie_test; CREATE DATABASE ernie_test;'));
        assert.ok(reset.includes('db-test'));
        const afterReset = preparation.slice(preparation.indexOf(reset) + 1);
        if (index === 0) {
            assert.ok(afterReset[0].includes('migrate') && afterReset[0].includes('DB_HOST=db-test') && afterReset[0].includes('DB_DATABASE=ernie_test'));
            assert.ok(afterReset[0].includes('memory_limit=2G'));
            assert.deepEqual(afterReset.slice(1), [dump]);
        } else {
            assert.equal(afterReset.length, 1);
            assert.ok(afterReset[0].includes('restore-schema') && afterReset[0].includes('db-test') && afterReset[0].includes(snapshot));
        }
        assert.ok(args.includes('ERNIE_MYSQL_SCHEMA_PREPARED=1'));
        assert.ok(args.includes('ERNIE_TEST_DB_DATABASE=ernie_test'));
        assert.ok(args.includes('ERNIE_TEST_DB_HOST=db-test'));
        assert.ok(args.includes('memory_limit=2G'));
        assert.ok(args.includes('/var/www/pest-workspace'));
        previousTest = testIndex;
    }
    assert.deepEqual(recording.calls.at(-1).slice(-5), ['db-test', 'rm', '-f', '--', snapshot]);
});

test('a failed snapshot or restore stops before running tests against a partial schema', () => {
    for (const [stage, completed] of [['mysqldump', 0], ['restore-schema', 1]]) {
        const recording = recorder('9.7.4', stage);
        assert.throws(() => runMysqlTests({ execute: recording.execute }), /test failed/);
        assert.equal(recording.calls.filter((args) => args.includes('./vendor/bin/pest')).length, completed);
        assert.ok(recording.calls.at(-1).includes('rm'));
    }
});

test('stops on a failed test without resetting the next slice', () => {
    const recording = recorder('9.7.2', resolveMysqlSlices()[0].paths[0]);
    assert.throws(() => runMysqlTests({ execute: recording.execute }), /test failed/u);
    assert.equal(recording.calls.filter((args) => args.some((arg) => arg.startsWith('DROP DATABASE'))).length, 1);
});

test('collects failed-test evidence and preserves the original failure when collection also fails', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ernie-mysql-report-test-'));
    const previous = process.env.ERNIE_MYSQL_REPORT_DIR;
    process.env.ERNIE_MYSQL_REPORT_DIR = directory;
    try {
        for (const testFails of [false, true]) {
            const recording = recorder();
            const original = new Error('original test failure');
            assert.throws(() => runMysqlTests({ execute(args) {
                recording.execute(args);
                if (args.includes('SELECT VERSION()')) return '9.7.4';
                if (args.includes('./vendor/bin/pest') && testFails) throw original;
                if (args[0] === 'cp') throw new Error('artifact unavailable');
            } }), testFails ? (error) => error === original : /artifact unavailable/);
            assert.equal(recording.calls.filter((args) => args[0] === 'cp').length, 1);
            assert.equal(recording.calls.filter((args) => args.includes('./vendor/bin/pest')).length, 1);
            assert.ok(recording.calls.some((args) => args.some((arg) => arg.startsWith('--log-junit='))));
        }
    } finally {
        if (previous === undefined) delete process.env.ERNIE_MYSQL_REPORT_DIR;
        else process.env.ERNIE_MYSQL_REPORT_DIR = previous;
        rmSync(directory, { recursive: true, force: true });
    }
});

test('prepare preserves data, reset only addresses the test server, and exec does not reset', () => {
    const prepare = recorder();
    runMysqlTests({ action: 'prepare', execute: prepare.execute });
    assert.ok(prepare.calls.at(-1).includes('db-test'));
    assert.ok(prepare.calls.at(-1).at(-1).startsWith('CREATE DATABASE IF NOT EXISTS ernie_test;'));
    assert.ok(!prepare.calls.at(-1).at(-1).includes('DROP'));

    const reset = recorder();
    runMysqlTests({ action: 'reset', execute: reset.execute });
    assert.ok(reset.calls.at(-1).includes('db-test'));
    assert.ok(reset.calls.at(-1).at(-1).startsWith('DROP DATABASE IF EXISTS ernie_test;'));

    const execute = recorder();
    runMysqlTests({ action: 'exec', pestArgs: ['tests/pest/Feature/Database/EditorSettingsMigrationTest.php'], execute: execute.execute });
    assert.ok(execute.calls.at(-1).includes('./vendor/bin/pest'));
    assert.ok(!execute.calls.at(-1).includes('ERNIE_MYSQL_SCHEMA_PREPARED=1'));
    assert.ok(execute.calls.every((args) => !args.some((arg) => arg.includes('DROP DATABASE'))));
});
