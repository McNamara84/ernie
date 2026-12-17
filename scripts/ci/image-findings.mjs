import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function isBlocking(finding) {
    return !finding.evidence;
}

export function evaluate(report, image, exceptions, now = new Date()) {
    if (report.SchemaVersion !== 2 || !report.Metadata?.OS?.Family || !report.Metadata?.ImageID
        || !report.Results?.some((result) => result.Class === 'os-pkgs' && result.Packages?.length)) throw new Error('Incomplete runtime image analysis.');
    const findings = [];
    for (const result of report.Results) {
        for (const issue of result.Vulnerabilities ?? []) {
            if (!['HIGH', 'CRITICAL'].includes(issue.Severity)) continue;
            const evidence = exceptions.find((entry) => entry.image === image && entry.target === result.Target
                && entry.advisory === issue.VulnerabilityID && entry.package === issue.PkgName && entry.version === issue.InstalledVersion
                && entry.owner?.trim() && entry.conditions?.trim() && /^https:\/\/\S+$/u.test(entry.source)
                && /^\d{4}-\d{2}-\d{2}$/u.test(entry.reviewBy) && Date.parse(entry.reviewBy + 'T23:59:59Z') >= now.getTime());
            findings.push({
                target: result.Target, advisory: issue.VulnerabilityID, package: issue.PkgName, version: issue.InstalledVersion,
                severity: issue.Severity, fix: issue.FixedVersion || null, evidence: evidence ?? null,
            });
        }
    }
    return {
        image,
        imageID: report.Metadata.ImageID,
        blocking: findings.filter(isBlocking).length,
        findings,
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const [raw, image, output, dbPath] = process.argv.slice(2);
    const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
    const db = json(dbPath);
    const age = Date.now() - Date.parse(db.UpdatedAt);
    if (!Number.isFinite(age) || age < -3600000 || age > 48 * 3600000) throw new Error('Vulnerability database missing or stale.');
    const result = evaluate(json(raw), image, json(new URL('./image-exceptions.json', import.meta.url)));
    writeFileSync(output, JSON.stringify({ ...result, database: db }, null, 2));
    for (const item of result.findings.filter(isBlocking)) console.error([image, item.advisory, item.package, item.version, item.severity, item.fix || 'no fix'].join(' '));
    if (result.blocking) process.exitCode = 1;
}
