import { spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Every PHP wrapper must use the same stack, including nested JSON-LD runs.
export function composeArguments(environment = process.env) {
    const workspace = environment.ERNIE_ISOLATED_WORKSPACE?.trim();
    if (workspace) {
        const project = basename(workspace);
        if (!/^ernie-isolated-[a-f0-9]{16}$/.test(project)) {
            throw new Error('The isolated stack requires its own project name.');
        }
        return ['compose', '--project-name', project, '--env-file', join(workspace, '.env.docker'), '-f', 'docker-compose.isolated.yml'];
    }
    return ['compose', '--env-file', '.env.docker', '-f', 'docker-compose.dev.yml'];
}

export function runCompose(args, options = {}) {
    const result = spawnSync('docker', [...composeArguments(), ...args], { stdio: 'inherit', ...options });
    if (result.error || result.signal || result.status !== 0) {
        const error = result.error ?? new Error(`Docker exited with ${result.signal ?? result.status ?? 1}.`);
        error.exitCode = result.status ?? 1;
        throw error;
    }
    return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try { runCompose(process.argv.slice(2)); }
    catch (error) { console.error(error.message); process.exitCode = error.exitCode ?? 1; }
}
