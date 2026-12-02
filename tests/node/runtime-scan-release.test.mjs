import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/ci/runtime-scan-release.mjs', import.meta.url));

test('only v1.2.2 and the single Stage build skip runtime scans', async (t) => {
    const stage = { version: '1.3.0dev', branch: 'dev', parent: 'bbf9e5ccf01f98c402f81c681c5b71a0913ae3b6' };
    const cases = [
        { version: '1.2.2', skip: true },
        { version: '1.2.2', tag: 'v1.2.2', skip: true },
        { version: '1.2.2', tag: 'v1.2.1', skip: false },
        { version: '1.2.1', skip: false },
        { version: '1.2.3', tag: 'v1.2.2', skip: false },
        { version: '1.3.0dev', skip: false },
        { ...stage, name: 'the approved Stage build', skip: true },
        { ...stage, name: 'a later dev build', parent: 'b'.repeat(40), skip: false },
        { ...stage, name: 'the same version on main', branch: 'main', skip: false },
        { ...stage, name: 'the Stage version in Production promotion', tag: 'v1.2.2', skip: false },
        { ...stage, name: 'a different stable version in the Stage changelog', previousVersion: '1.2.3', skip: false },
    ];

    for (const { name, version, previousVersion = '1.2.2', branch = '', parent = '', tag, skip } of cases) {
        await t.test(name ?? (tag ? `${version} with release tag ${tag}` : version), (t) => {
            const directory = mkdtempSync(join(tmpdir(), 'ernie-runtime-scan-'));
            t.after(() => rmSync(directory, { recursive: true, force: true }));
            const env = {
                ...process.env,
                GITHUB_OUTPUT: join(directory, 'output'),
                GITHUB_STEP_SUMMARY: join(directory, 'summary'),
                SOURCE_BRANCH: branch,
                SOURCE_FIRST_PARENT: parent,
                SOURCE_SHA: 'a'.repeat(40),
            };
            if (tag) env.RELEASE_TAG = tag;
            else delete env.RELEASE_TAG;

            execFileSync(process.execPath, [script], {
                cwd: directory,
                env,
                input: JSON.stringify([{ version }, { version: previousVersion }]),
            });

            const report = join(directory, 'trivy-results', 'release-exception.json');
            assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), `skip=${skip}\n`);
            assert.equal(existsSync(report), skip);
            if (skip) {
                const evidence = JSON.parse(readFileSync(report, 'utf8'));
                assert.equal(evidence.version, version);
                assert.equal(evidence.sourceSha, env.SOURCE_SHA);
                assert.equal(evidence.status, 'skipped');
                assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /v1\.2\.2 release exception/);
                if (version === '1.3.0dev') assert.match(evidence.reason, /one-time Stage build/);
            }
        });
    }
});
