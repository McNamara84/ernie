import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { composeArguments } from '../../scripts/docker-compose.mjs';
import { includeSnapshotPath, runtimePins } from '../../scripts/run-isolated.mjs';

test('the source snapshot retains committed environment templates and vocabulary fixtures while excluding private runtime data', () => {
    for (const file of ['.env.example', '.env.docker.example', '.env.production', '.env.testing', 'storage/app/testing/gcmd-instruments.json', 'storage/app/private/.gitignore', '.github/workflows/tests.yml']) {
        assert.equal(includeSnapshotPath(file), true, file);
    }
    for (const file of ['.env', '.env.docker', '.env.local', '.env-key.secret', '.env.production.local', 'storage/app/private/export.sql', 'storage/logs/laravel.log', 'storage/inertia-devtools/history.json', 'public/build/manifest.json', '.trivy-cache/db/trivy.db', 'vendor/autoload.php', 'node_modules/package.json', 'docker/traefik/certs/private.key']) {
        assert.equal(includeSnapshotPath(file), false, file);
    }
});

test('database pins are read from the development stack and never accept an older server', () => {
    const compose = readFileSync(new URL('../../docker-compose.dev.yml', import.meta.url), 'utf8');
    assert.match(runtimePins(compose).mysql, /^mysql:9\.7\./);
    assert.throws(() => runtimePins(compose.replace(/mysql:9\.7\.\d+/g, 'mysql:8.4.13')), /MySQL 9.7/);
    assert.throws(() => runtimePins(`${compose}\nimage: mysql:9.7.99@sha256:${'a'.repeat(64)}`), /one pinned/);
});

test('PHP wrappers select the isolated stack together and reject unsafe project names', () => {
    assert.deepEqual(composeArguments({}), ['compose', '--env-file', '.env.docker', '-f', 'docker-compose.dev.yml']);
    const project = 'ernie-isolated-0123456789abcdef';
    const workspace = join('temporary', project);
    assert.deepEqual(composeArguments({ ERNIE_ISOLATED_WORKSPACE: workspace }), [
        'compose', '--project-name', project, '--env-file', join(workspace, '.env.docker'), '-f', 'docker-compose.isolated.yml',
    ]);
    for (const name of ['ernie', 'ernie-isolated-', `${project}0`]) {
        assert.throws(() => composeArguments({ ERNIE_ISOLATED_WORKSPACE: join('temporary', name) }), /own project name/);
    }
});
