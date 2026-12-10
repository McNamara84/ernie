import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { testInventory } from '../../scripts/test-inventory.mjs';
import { namingProblems } from '../../scripts/test-names.mjs';

test('test file names and declared titles identify their behavior', () => {
    const { pest, vitest, playwright, node } = testInventory();
    const paths = [
        ...pest.configured,
        ...pest.outsideDefaultSuites,
        ...vitest.configured,
        ...playwright.configured,
        ...playwright.outsideDefaultSuites,
        ...node.configured,
    ];
    const problems = paths.flatMap((path) => namingProblems(path, readFileSync(path, 'utf8')));
    assert.deepEqual(problems, []);
});

test('the naming check distinguishes declaration titles from historical test data', () => {
    assert.equal(namingProblems('Issue1270Test.php', '').length, 1);
    assert.equal(namingProblems('EditorIssue1270Test.php', '').length, 1);
    assert.equal(namingProblems('03-editor.spec.ts', '').length, 1);
    assert.equal(namingProblems('editor.test.ts', "test.describe('PR #1234', () => {});").length, 1);
    assert.equal(namingProblems('editor.test.ts', "it(\n 'reproduces issue 1234', () => {});").length, 1);
    const data = [
        '// Historical context: issue 1234.',
        "it('shows the ORCID link', () => expect(url).toContain('0000-0002-1825-0097'));",
        "test('shows the changelog title', () => expect(text).toContain('Fix #1234'));",
        "it('renders teal (#53BAA1)', () => {});",
        "it('can fix 2D coordinate values', () => {});",
    ].join('\n');
    assert.deepEqual(namingProblems('VisualRegressionTest.php', data), []);
});
