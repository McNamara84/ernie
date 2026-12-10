import assert from 'node:assert/strict';
import { test } from 'node:test';

import { verifyProjectCoverage } from '../../scripts/check-codecov-coverage.mjs';

const baseline = {
    commit: 'baseline',
    totals: { lines: 100000, hits: 90001, misses: 9999, partials: 0, sessions: 4 },
};
const report = () => ({
    commitid: 'current',
    state: 'complete',
    ci_passed: true,
    totals: { ...baseline.totals, sessions: 2 },
    report: { files: [{ name: 'app/Example.php' }, { name: 'resources/js/example.ts' }] },
});

test('two complete uploads meet a four-session reference with equal line coverage', () => {
    assert.equal(verifyProjectCoverage(report(), baseline, 'current').coveredLines, 90001);
});

test('a single lost line fails even when a two-decimal percentage would look unchanged', () => {
    const current = report();
    current.totals.hits--;
    current.totals.misses++;
    assert.throws(() => verifyProjectCoverage(current, baseline, 'current'), /below/);
});

test('historical project-only baselines still compare exact ratios when the source grows', () => {
    const current = report();
    current.report.files[0].totals = { hits: 10, misses: 90 };
    current.report.files[1].totals = { hits: 89991, misses: 9909 };
    assert.doesNotThrow(() => verifyProjectCoverage(current, baseline, 'current'));
    current.totals = { lines: 200000, hits: 180002, misses: 19998, partials: 0, sessions: 2 };
    assert.doesNotThrow(() => verifyProjectCoverage(current, baseline, 'current'));
});

const areaBaseline = {
    ...baseline,
    schemaVersion: 2,
    areas: { php: { lines: 50000, hits: 45000 }, frontend: { lines: 50000, hits: 45001 } },
};

function areaReport() {
    const current = report();
    current.report.files[0].totals = { ...areaBaseline.areas.php };
    current.report.files[1].totals = { ...areaBaseline.areas.frontend };
    return current;
}

test('the per-language counters explain the full report at the baseline', () => {
    assert.deepEqual(verifyProjectCoverage(areaReport(), areaBaseline, 'current').areas, areaBaseline.areas);
});

for (const [index, area] of ['php', 'frontend'].entries()) {
    test(`one lost ${area} line fails even when overall coverage increases`, () => {
        const current = areaReport();
        current.report.files[index].totals.hits--;
        current.report.files[1 - index].totals.hits += 2;
        current.totals.hits++;
        current.totals.misses--;
        assert.throws(() => verifyProjectCoverage(current, areaBaseline, 'current'), new RegExp(area + ' coverage is below'));
    });
}

test('incomplete file totals, repeated files and missing per-language baselines are rejected', () => {
    const incomplete = areaReport();
    incomplete.report.files[0].totals.lines--;
    assert.throws(() => verifyProjectCoverage(incomplete, areaBaseline, 'current'), /complete project/);
    const repeated = areaReport();
    repeated.report.files.push(repeated.report.files[0]);
    assert.throws(() => verifyProjectCoverage(repeated, areaBaseline, 'current'), /coverage file/);
    assert.throws(() => verifyProjectCoverage(areaReport(), { ...areaBaseline, areas: {} }, 'current'), /line counts/);
});

test('pending CI, stale commits, missing uploads and missing language reports fail', () => {
    for (const mutate of [
        (current) => { current.state = 'pending'; },
        (current) => { current.ci_passed = false; },
        (current) => { current.commitid = 'stale'; },
        (current) => { current.totals.sessions = 1; },
        (current) => { current.report.files.pop(); },
        (current) => { current.report.files.shift(); },
    ]) {
        const current = report();
        mutate(current);
        assert.throws(() => verifyProjectCoverage(current, baseline, 'current'));
    }
});

test('empty, inconsistent and unsafe numeric counters fail', () => {
    for (const mutate of [
        (current) => { current.totals.lines = 0; },
        (current) => { current.totals.hits = -1; },
        (current) => { current.totals.hits = 1.5; },
        (current) => { current.totals.lines = Number.MAX_SAFE_INTEGER + 1; },
        (current) => { current.totals.misses--; },
    ]) {
        const current = report();
        mutate(current);
        assert.throws(() => verifyProjectCoverage(current, baseline, 'current'));
    }
});
