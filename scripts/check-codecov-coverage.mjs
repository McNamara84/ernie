import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

function validateTotals(totals) {
    for (const field of ['lines', 'hits', 'misses', 'partials', 'sessions']) {
        if (!Number.isSafeInteger(totals?.[field]) || totals[field] < 0) {
            throw new Error(`Invalid coverage counter: ${field}.`);
        }
    }

    if (totals.lines === 0 || totals.hits + totals.misses + totals.partials !== totals.lines) {
        throw new Error('Coverage counters do not describe a complete, non-empty report.');
    }
}

export function hasBackendAndFrontendCoverage(report) {
    const sessions = report?.totals?.sessions;
    const files = report?.report?.files;
    // Pest uploads all three Clover files together. Vitest uploads one merged LCOV.
    return Number.isSafeInteger(sessions) && sessions >= 2 && Array.isArray(files)
        && files.some((file) => file.name?.startsWith('app/'))
        && files.some((file) => file.name?.startsWith('resources/js/'));
}

function checkRatio(label, actual, floor) {
    for (const counts of [actual, floor]) {
        if (!Number.isSafeInteger(counts?.lines) || counts.lines <= 0
            || !Number.isSafeInteger(counts.hits) || counts.hits < 0 || counts.hits > counts.lines) {
            throw new Error(`Invalid line counts for ${label}.`);
        }
    }
    if (BigInt(actual.hits) * BigInt(floor.lines) < BigInt(floor.hits) * BigInt(actual.lines)) {
        throw new Error(`${label} coverage is below the fixed refactoring baseline.`);
    }
}

function coverageByArea(files, totals) {
    const areas = { php: { hits: 0, lines: 0 }, frontend: { hits: 0, lines: 0 } };
    const names = new Set();
    for (const { name, totals: counts } of files) {
        const area = name.startsWith('resources/js/') ? 'frontend' : name.endsWith('.php') ? 'php' : undefined;
        if (!area || names.has(name) || !Number.isSafeInteger(counts?.lines) || !Number.isSafeInteger(counts.hits)
            || counts.hits < 0 || counts.hits > counts.lines) {
            throw new Error(`Invalid or unclassified coverage file: ${name}.`);
        }
        names.add(name);
        areas[area].hits += counts.hits;
        areas[area].lines += counts.lines;
    }
    if (areas.php.hits + areas.frontend.hits !== totals.hits || areas.php.lines + areas.frontend.lines !== totals.lines
        || (totals.files !== undefined && names.size !== totals.files)) {
        throw new Error('Per-file coverage does not account for the complete project report.');
    }
    return areas;
}

export function verifyProjectCoverage(report, baseline, expectedCommit, { successfulSuites } = {}) {
    if (!expectedCommit || report.commitid !== expectedCommit) {
        throw new Error('Coverage report belongs to a different commit.');
    }

    // An audit inside Vitest cannot wait for its own workflow to finish. That
    // caller must independently verify Pest and its own completed test/merge
    // steps; the manual audit continues to require Codecov's CI result.
    const suitesPassed = successfulSuites?.backend === 'success' && successfulSuites?.frontend === 'success';
    if (report.state !== 'complete' || (report.ci_passed !== true && !suitesPassed)) {
        throw new Error('Coverage requires a complete report and successful CI.');
    }

    validateTotals(baseline.totals);
    validateTotals(report.totals);

    if (!hasBackendAndFrontendCoverage(report)) {
        throw new Error('Coverage must include fresh backend and frontend reports.');
    }

    // Compare integer ratios: rounded percentages can hide a one-line loss.
    checkRatio('Overall project', report.totals, baseline.totals);
    let areas;
    if (baseline.schemaVersion === 2 || baseline.areas) {
        areas = coverageByArea(report.report.files, report.totals);
        for (const [area, counts] of Object.entries(areas)) {
            checkRatio(area, counts, baseline.areas?.[area]);
        }
    }

    return {
        commit: report.commitid,
        coveredLines: report.totals.hits,
        totalLines: report.totals.lines,
        coverage: (100 * report.totals.hits / report.totals.lines).toFixed(8),
        baselineCommit: baseline.commit,
        ...(areas && { areas }),
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const { values } = parseArgs({ options: {
            report: { type: 'string' },
            commit: { type: 'string', default: process.env.GITHUB_SHA },
            baseline: { type: 'string' },
        } });
        if (!values.report || !values.commit) {
            throw new Error('Usage: --report <Codecov API JSON> --commit <expected SHA> [--baseline <JSON>].');
        }
        const readJson = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
        const baseline = readJson(values.baseline ?? new URL('../tests/coverage-baseline.json', import.meta.url));
        const result = verifyProjectCoverage(readJson(values.report), baseline, values.commit);
        console.log(JSON.stringify(result, null, 2));
    } catch (error) {
        console.error(`[coverage] ${error.message}`);
        process.exitCode = 1;
    }
}
