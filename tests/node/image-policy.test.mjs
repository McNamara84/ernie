import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execPath } from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { evaluate } from '../../scripts/ci/image-findings.mjs';
import mysqlCiDeferral from '../../scripts/ci/mysql-ci-deferral.json' with { type: 'json' };
import mysqlReleaseDeferral from '../../scripts/ci/mysql-v1.2.1-deferral.json' with { type: 'json' };
import { infrastructureImages, runtimeImages } from '../../scripts/ci/runtime-images.mjs';

const ref = (prefix) => prefix + '@sha256:' + '1'.repeat(64);
const services = {
    db: { image: ref('mysql:9.7.4') }, redis: { image: ref('redis:8-alpine') },
    app: { image: '${ERNIE_PROD_APP_IMAGE:-' + ref('ghcr.io/example/ernie-app') + '}' },
    webserver: { image: ref('ghcr.io/example/ernie-nginx') }, fuji: { image: ref('ghcr.io/example/ernie-fuji') },
};
test('resolves five immutable digests including old artifact records and checks worker consistency', () => {
    assert.equal(Object.keys(runtimeImages(services, {}, 'example')).length, 5);
    assert.deepEqual(infrastructureImages(services), { db: services.db.image, redis: services.redis.image });
    assert.throws(() => infrastructureImages({}), /MySQL/u);
    assert.throws(() => runtimeImages({ ...services, redis: {} }, {}, 'example'), /Redis/u);
    assert.throws(() => runtimeImages({ ...services, queue: { image: 'different' } }, {}, 'example'), /queue/u);
});

test('high and critical findings require current digest-specific evidence, even without a fix', () => {
    const target = 'package-set';
    const image = services.db.image;
    const issue = { VulnerabilityID: 'TEST-1', PkgName: 'sample', InstalledVersion: '1', Severity: 'HIGH' };
    const report = { SchemaVersion: 2, Metadata: { OS: { Family: 'oracle' }, ImageID: 'sample-id' }, Results: [
        { Class: 'os-pkgs', Target: target, Packages: [{}], Vulnerabilities: [issue, { ...issue, VulnerabilityID: 'TEST-2', Severity: 'CRITICAL', FixedVersion: '2' }] },
    ] };
    const date = new Date('2026-11-30T00:00:00Z');
    const exception = { image, target, advisory: 'TEST-1', package: 'sample', version: '1', conditions: 'The affected component is absent.',
        owner: 'maintainer', source: 'https://example.org/evidence', reviewBy: '2026-12-01' };
    assert.equal(evaluate(report, image, [], date).blocking, 2);
    assert.equal(evaluate(report, image, [exception], date).blocking, 1);
    for (const change of [{ image: 'other' }, { reviewBy: '2026-11-29' }, { owner: '' }, { version: '2' }]) {
        assert.equal(evaluate(report, image, [{ ...exception, ...change }], date).blocking, 2);
    }
    assert.throws(() => evaluate({ ...report, Results: [] }, image, [], date), /Incomplete/u);
});

test('the v1.2.1 release option accepts only its recorded MySQL findings', (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'ernie-mysql-release-policy-'));
    const script = fileURLToPath(new URL('../../scripts/ci/image-findings.mjs', import.meta.url));
    const raw = join(directory, 'db.json');
    const output = join(directory, 'db-policy.json');
    const database = join(directory, 'metadata.json');
    t.after(() => {
        for (const file of [raw, output, database]) rmSync(file, { force: true });
        rmdirSync(directory);
    });
    writeFileSync(database, JSON.stringify({ UpdatedAt: new Date().toISOString() }));

    const { image, imageID, packages } = mysqlReleaseDeferral;
    const report = {
        SchemaVersion: 2,
        Metadata: { OS: { Family: 'oracle' }, ImageID: imageID },
        Results: packages.map((entry) => ({
            Class: 'os-pkgs',
            Packages: [{}],
            Target: entry.target,
            Vulnerabilities: entry.advisories.map((advisory) => ({
                VulnerabilityID: advisory, PkgName: entry.package, InstalledVersion: entry.version, Severity: entry.severity,
            })),
        })),
    };

    function scan(option, expectedStatus, reference = image) {
        writeFileSync(raw, JSON.stringify(report));
        const command = spawnSync(execPath, [script, raw, reference, output, database, option], { encoding: 'utf8' });
        assert.equal(command.status, expectedStatus, command.stderr);
        return JSON.parse(readFileSync(output, 'utf8'));
    }

    const accepted = scan('--defer-mysql-v1.2.1', 0);
    assert.equal(accepted.releaseDeferral, 'v1.2.1');
    assert.equal(accepted.deferredInCI, 44);
    assert.equal(scan('--defer-mysql-v1.2.2', 1).deferredInCI, 0);
    assert.equal(scan('--defer-mysql-v1.2.1', 1, ref('mysql:9.7.4')).deferredInCI, 0);

    const [existing] = report.Results[0].Vulnerabilities;
    report.Results[0].Vulnerabilities.push({ ...existing, VulnerabilityID: 'TEST-NEW' });
    const changed = scan('--defer-mysql-v1.2.1', 1);
    assert.equal(changed.deferredInCI, 44);
    assert.equal(changed.blocking, 1);
});

test('CI defers exact MySQL findings while keeping new advisories and changes blocking', () => {
    const { image, imageID } = mysqlCiDeferral;
    const known = { VulnerabilityID: 'CVE-2026-69247', PkgName: 'cryptography', InstalledVersion: '46.0.5', Severity: 'HIGH' };
    const changed = [
        { ...known, VulnerabilityID: 'TEST-NEW' },
        { ...known, PkgName: 'other-package' },
        { ...known, InstalledVersion: '46.0.6' },
        { ...known, Severity: 'CRITICAL' },
    ];
    const report = {
        SchemaVersion: 2,
        Metadata: { OS: { Family: 'oracle' }, ImageID: imageID },
        Results: [
            { Class: 'os-pkgs', Packages: [{}] },
            { Class: 'lang-pkgs', Target: 'Python', Vulnerabilities: [known, ...changed] },
            { Class: 'lang-pkgs', Target: 'another-target', Vulnerabilities: [known] },
        ],
    };
    const date = new Date('2026-11-30T00:00:00Z');
    const ci = evaluate(report, image, [], date, mysqlCiDeferral);
    assert.equal(ci.deferredInCI, 1);
    assert.equal(ci.blocking, 5);
    assert.deepEqual(ci.findings.filter((item) => item.deferredInCI), [{
        target: 'Python', advisory: known.VulnerabilityID, package: known.PkgName, version: known.InstalledVersion,
        severity: known.Severity, fix: null, evidence: null, deferredInCI: true,
    }]);

    for (const strict of [
        evaluate(report, image, []),
        evaluate(report, ref('mysql:9.7.4'), [], date, mysqlCiDeferral),
        evaluate(report, services.redis.image, [], date, mysqlCiDeferral),
        evaluate({ ...report, Metadata: { ...report.Metadata, ImageID: 'other-id' } }, image, [], date, mysqlCiDeferral),
    ]) {
        assert.equal(strict.blocking, 6);
        assert.equal(strict.deferredInCI, 0);
    }
    assert.throws(() => evaluate({ ...report, Results: [] }, image, [], date, mysqlCiDeferral), /Incomplete/u);
});
