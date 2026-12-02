import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/ci/runtime-scan-release.mjs', import.meta.url));

test('only the v1.2.2 source and matching Production tag skip runtime scans', async (t) => {
    const cases = [
        { version: '1.2.2', skip: true },
        { version: '1.2.2', tag: 'v1.2.2', skip: true },
        { version: '1.2.2', tag: 'v1.2.1', skip: false },
        { version: '1.2.1', skip: false },
        { version: '1.2.3', tag: 'v1.2.2', skip: false },
        { version: '1.3.0dev', skip: false },
    ];

    for (const { version, tag, skip } of cases) {
        await t.test(tag ? `${version} with release tag ${tag}` : version, (t) => {
            const directory = mkdtempSync(join(tmpdir(), 'ernie-runtime-scan-'));
            t.after(() => rmSync(directory, { recursive: true, force: true }));
            const env = {
                ...process.env,
                GITHUB_OUTPUT: join(directory, 'output'),
                GITHUB_STEP_SUMMARY: join(directory, 'summary'),
                SOURCE_SHA: 'a'.repeat(40),
            };
            if (tag) env.RELEASE_TAG = tag;
            else delete env.RELEASE_TAG;

            execFileSync(process.execPath, [script], {
                cwd: directory,
                env,
                input: JSON.stringify([{ version }, { version: '1.2.2' }]),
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
            }
        });
    }
});
