import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const exceptionTag = 'v1.2.2';
const version = JSON.parse(readFileSync(0, 'utf8'))[0]?.version;
const { GITHUB_OUTPUT, GITHUB_SHA, GITHUB_STEP_SUMMARY, RELEASE_TAG, SOURCE_SHA = GITHUB_SHA } = process.env;
const skip = version === exceptionTag.slice(1) && (RELEASE_TAG === undefined || RELEASE_TAG === exceptionTag);

appendFileSync(GITHUB_OUTPUT, `skip=${skip}\n`);

if (skip) {
    const message = `Trivy runtime image scans were skipped under the ${exceptionTag} release exception.`;
    const evidence = { version, sourceSha: SOURCE_SHA, status: 'skipped', reason: message };

    mkdirSync('trivy-results', { recursive: true });
    writeFileSync('trivy-results/release-exception.json', `${JSON.stringify(evidence, null, 2)}\n`);
    appendFileSync(GITHUB_STEP_SUMMARY, `> [!WARNING]\n> ${message}\n`);
    console.log(`::warning::${message}`);
}
