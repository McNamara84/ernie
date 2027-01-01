import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';

const hook = readFileSync(new URL('../../.githooks/pre-commit', import.meta.url), 'utf8');

/** Runs the hook as Git for Windows would, in a checkout at the given path, and returns the started program. */
function runOnWindows(t, checkout, env = {}) {
    const directory = mkdtempSync(join(tmpdir(), 'ernie-pre-commit-'));
    t.after(() => rmSync(directory, { recursive: true }));

    const stub = (name, body) => {
        writeFileSync(join(directory, name), `#!/bin/sh\n${body}\n`);
        chmodSync(join(directory, name), 0o755);
    };
    stub('uname', 'echo MINGW64_NT-10.0');
    for (const name of ['npm.cmd', 'wsl.exe']) {
        stub(name, `printf '%s\\n' ${name} "$@" "index=\${GIT_INDEX_FILE:-}" "wslenv=\${WSLENV:-}"`);
    }

    // The path exists only on Windows, so the test sets the directory that the hook would change to.
    const script = hook.replace('cd "$(git rev-parse --show-toplevel)"', `PWD='${checkout}'`);
    assert.notEqual(script, hook);

    const { GIT_INDEX_FILE: _index, WSLENV: _wslenv, ...host } = process.env;
    const result = spawnSync('sh', ['-c', script], {
        encoding: 'utf8',
        env: { ...host, PATH: `${directory}:${process.env.PATH}`, ...env },
    });
    assert.equal(result.status, 0, result.stderr);

    return result.stdout.trimEnd().split('\n');
}

const skip = process.platform === 'win32' ? 'needs a POSIX shell' : false;

for (const host of ['wsl.localhost', 'wsl$']) {
    test(`the pre-commit hook runs inside WSL for a checkout at //${host}`, { skip }, (t) => {
        assert.deepEqual(runOnWindows(t, `//${host}/Ubuntu-26.04/home/user/src/ernie`), [
            'wsl.exe', '--distribution', 'Ubuntu-26.04', '--cd', '/home/user/src/ernie', '--shell-type', 'login', '--',
            'sh', '.githooks/pre-commit', 'index=', 'wslenv=',
        ]);
    });
}

test('the pre-commit hook passes an alternate staging index on to WSL', { skip }, (t) => {
    const checkout = '//wsl.localhost/Ubuntu-26.04/home/user/src/ernie';
    const output = runOnWindows(t, checkout, { GIT_INDEX_FILE: `${checkout}/.git/next-index-1.lock`, WSLENV: 'OTHER/u' });

    assert.deepEqual(output.slice(-2), ['index=.git/next-index-1.lock', 'wslenv=GIT_INDEX_FILE:OTHER/u']);
});

test('the pre-commit hook keeps using npm.cmd for a checkout on a Windows drive', { skip }, (t) => {
    assert.deepEqual(runOnWindows(t, '/d/projects/ernie').slice(0, 3), ['npm.cmd', 'run', 'precommit:check']);
});
