import { basename } from 'node:path';

export const ticketReference = /\b(?:issues?|bugs?|fix(?:es)?|pr|pull request|ticket)[\s:#-]*\d+\b|\bgh[-#]\d+\b/i;

export function namingProblems(path, source) {
    const name = basename(path);
    const problems = [];
    if (ticketReference.test(name.replace(/([a-z0-9])([A-Z])/g, '$1 $2')) || (/\.spec\.ts$/.test(name) && /^\d+-/.test(name))) {
        problems.push(path);
    }
    const titles =
        /^\s*(?:it|test|describe)(?:\.(?:skip|only|todo|describe|serial|parallel|concurrent|fails))*\(\s*(?<quote>['"\x60])(?<title>(?:\\.|(?!\k<quote>)[^\r\n])*)\k<quote>/gm;
    for (const {
        groups: { title },
    } of source.matchAll(titles)) {
        if (ticketReference.test(title)) problems.push(path + ' > ' + title);
    }
    return problems;
}
