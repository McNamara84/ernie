import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function isBlocking(finding) {
    return !finding.evidence && !finding.deferredInCI;
}

export function evaluate(report, image, exceptions, now = new Date(), mysqlCiDeferral = null) {
    if (report.SchemaVersion !== 2 || !report.Metadata?.OS?.Family || !report.Metadata?.ImageID
        || !report.Results?.some((result) => result.Class === 'os-pkgs' && result.Packages?.length)) throw new Error('Incomplete runtime image analysis.');
    const sameMysqlImage = mysqlCiDeferral?.image === image && mysqlCiDeferral?.imageID === report.Metadata.ImageID;
    const deferredPackages = sameMysqlImage ? mysqlCiDeferral.packages : [];
    const findings = [];
    for (const result of report.Results) {
        for (const issue of result.Vulnerabilities ?? []) {
            if (!['HIGH', 'CRITICAL'].includes(issue.Severity)) continue;
            const evidence = exceptions.find((entry) => entry.image === image && entry.target === result.Target
                && entry.advisory === issue.VulnerabilityID && entry.package === issue.PkgName && entry.version === issue.InstalledVersion
                && entry.owner?.trim() && entry.conditions?.trim() && /^https:\/\/\S+$/u.test(entry.source)
                && /^\d{4}-\d{2}-\d{2}$/u.test(entry.reviewBy) && Date.parse(entry.reviewBy + 'T23:59:59Z') >= now.getTime());
            const deferredInCI = !evidence && deferredPackages.some((entry) =>
                entry.target === result.Target && entry.package === issue.PkgName && entry.version === issue.InstalledVersion
                && entry.severity === issue.Severity && entry.advisories.includes(issue.VulnerabilityID));
            findings.push({
                target: result.Target, advisory: issue.VulnerabilityID, package: issue.PkgName, version: issue.InstalledVersion,
                severity: issue.Severity, fix: issue.FixedVersion || null, evidence: evidence ?? null, deferredInCI,
            });
        }
    }
    return {
        image,
        imageID: report.Metadata.ImageID,
        blocking: findings.filter(isBlocking).length,
        deferredInCI: findings.filter((item) => item.deferredInCI).length,
        findings,
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const [raw, image, output, dbPath, policyOption] = process.argv.slice(2);
    const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
    const db = json(dbPath);
    const age = Date.now() - Date.parse(db.UpdatedAt);
    if (!Number.isFinite(age) || age < -3600000 || age > 48 * 3600000) throw new Error('Vulnerability database missing or stale.');
    const releaseTag = policyOption === '--defer-mysql-v1.2.1' ? 'v1.2.1' : null;
    const deferralFile = releaseTag ? './mysql-v1.2.1-deferral.json' : './mysql-ci-deferral.json';
    const mysqlDeferral = releaseTag || policyOption === '--defer-known-mysql' ? json(new URL(deferralFile, import.meta.url)) : null;
    const result = evaluate(json(raw), image, json(new URL('./image-exceptions.json', import.meta.url)), new Date(), mysqlDeferral);
    const assessment = { ...result, database: db };
    if (releaseTag && result.deferredInCI) assessment.releaseDeferral = releaseTag;
    writeFileSync(output, JSON.stringify(assessment, null, 2));
    if (result.deferredInCI) {
        const scope = releaseTag ? `Release ${releaseTag}` : 'CI';
        console.log(`${scope} deferred ${result.deferredInCI} known findings in ${image}. ${mysqlDeferral.reason}`);
    }
    for (const item of result.findings.filter(isBlocking)) console.error([image, item.advisory, item.package, item.version, item.severity, item.fix || 'no fix'].join(' '));
    if (result.blocking) process.exitCode = 1;
}
