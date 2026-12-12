import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execPath } from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { evaluate } from '../../scripts/ci/image-findings.mjs';
import { infrastructureImages, pinInfrastructureImages, runtimeImages } from '../../scripts/ci/runtime-images.mjs';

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

test('scans and deploys the same patched infrastructure digests', () => {
    const overrides = { db: ref('ghcr.io/example/ernie-db'), redis: ref('ghcr.io/example/ernie-redis') };
    const templates = {
        db: { image: 'ghcr.io/example/ernie-db:deployment-template' },
        redis: { image: 'ghcr.io/example/ernie-redis:deployment-template' },
    };
    const source = { ...services, ...templates };
    const manifest = `services:\n  db:\n    image: ${templates.db.image}\n    volumes: [mysql-data:/var/lib/mysql]\n  redis:\n    image: ${templates.redis.image}\n`;
    assert.deepEqual(runtimeImages(source, overrides, 'example'), { ...runtimeImages(services, {}, 'example'), ...overrides });
    assert.equal(pinInfrastructureImages(manifest, overrides, 'example'), manifest.replace(templates.db.image, overrides.db).replace(templates.redis.image, overrides.redis));
    assert.deepEqual(infrastructureImages({ db: { image: overrides.db }, redis: { image: overrides.redis } }, {}, 'example'), overrides);
    for (const invalid of [{}, { ...overrides, redis: ref('ghcr.io/another/ernie-redis') }]) {
        assert.throws(() => runtimeImages(source, invalid, 'example'), /pinned/u);
        assert.throws(() => pinInfrastructureImages(manifest, invalid, 'example'), /validated digest/u);
    }
    assert.throws(() => runtimeImages(services, overrides, 'example'), /pinned/u);
    assert.throws(() => pinInfrastructureImages(manifest + templates.db.image, overrides, 'example'), /deployment template/u);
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

test('the runtime image gate writes MySQL findings and exits unsuccessfully', (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'ernie-image-policy-'));
    const script = fileURLToPath(new URL('../../scripts/ci/image-findings.mjs', import.meta.url));
    const raw = join(directory, 'db.json');
    const output = join(directory, 'db-policy.json');
    const database = join(directory, 'metadata.json');
    t.after(() => {
        for (const file of [raw, output, database]) rmSync(file, { force: true });
        rmdirSync(directory);
    });
    writeFileSync(database, JSON.stringify({ UpdatedAt: new Date().toISOString() }));

    const image = services.db.image;
    const findings = [
        { VulnerabilityID: 'TEST-1', PkgName: 'component', InstalledVersion: '1', Severity: 'HIGH', FixedVersion: '2' },
        { VulnerabilityID: 'TEST-2', PkgName: 'other-component', InstalledVersion: '1', Severity: 'CRITICAL' },
    ];
    const report = {
        SchemaVersion: 2,
        Metadata: { OS: { Family: 'oracle' }, ImageID: 'sample-id' },
        Results: [{ Class: 'os-pkgs', Packages: [{}], Target: 'package-set', Vulnerabilities: findings }],
    };

    writeFileSync(raw, JSON.stringify(report));
    const command = spawnSync(execPath, [script, raw, image, output, database], { encoding: 'utf8' });
    assert.equal(command.status, 1, command.stderr);
    assert.match(command.stderr, /TEST-1.*HIGH 2/u);
    assert.match(command.stderr, /TEST-2.*CRITICAL no fix/u);
    const assessment = JSON.parse(readFileSync(output, 'utf8'));
    assert.equal(assessment.blocking, 2);
    assert.deepEqual(assessment.findings.map((item) => item.advisory), ['TEST-1', 'TEST-2']);
});
