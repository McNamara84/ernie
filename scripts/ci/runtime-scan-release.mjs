import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const exceptionVersion = '1.2.2';
const exceptionTag = `v${exceptionVersion}`;
const stageFirstParent = 'bbf9e5ccf01f98c402f81c681c5b71a0913ae3b6';
const releases = JSON.parse(readFileSync(0, 'utf8'));
const version = releases[0]?.version;
const { GITHUB_OUTPUT, GITHUB_SHA, GITHUB_STEP_SUMMARY, RELEASE_TAG, SOURCE_BRANCH, SOURCE_FIRST_PARENT, SOURCE_SHA = GITHUB_SHA } = process.env;
const releaseException = version === exceptionVersion && (RELEASE_TAG === undefined || RELEASE_TAG === exceptionTag);
const stageException =
    RELEASE_TAG === undefined &&
    SOURCE_BRANCH === 'dev' &&
    SOURCE_FIRST_PARENT === stageFirstParent &&
    version === '1.3.0dev' &&
    releases[1]?.version === exceptionVersion;
const skip = releaseException || stageException;

appendFileSync(GITHUB_OUTPUT, `skip=${skip}\n`);

if (skip) {
    const message = stageException
        ? `Trivy runtime image scans were skipped for the one-time Stage build under the ${exceptionTag} release exception.`
        : `Trivy runtime image scans were skipped under the ${exceptionTag} release exception.`;
    const evidence = { version, sourceSha: SOURCE_SHA, status: 'skipped', reason: message };

    mkdirSync('trivy-results', { recursive: true });
    writeFileSync('trivy-results/release-exception.json', `${JSON.stringify(evidence, null, 2)}\n`);
    appendFileSync(GITHUB_STEP_SUMMARY, `> [!WARNING]\n> ${message}\n`);
    console.log(`::warning::${message}`);
}
