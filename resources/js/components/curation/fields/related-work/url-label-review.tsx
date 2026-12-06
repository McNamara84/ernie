import { useEffect, useMemo, useState } from 'react';

import { previewUrls } from '@/actions/App/Http/Controllers/Api/RelatedIdentifierCitationLabelController';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { postCitationPreviewPage } from '@/lib/citation-preview';
import type { RelatedIdentifierFormData } from '@/types';

import type { RelatedWorkEditorEntry, ReviewedImportRow, UrlLabelOccurrence } from './types';

interface Props {
    rows: RelatedIdentifierFormData[];
    entries: RelatedWorkEditorEntry[];
    resourceId?: number | null;
    initiallyOpen?: boolean;
    onImport: (rows: ReviewedImportRow[]) => void;
    onClose: () => void;
}

interface UrlGroup {
    key: string;
    row: RelatedIdentifierFormData;
    local?: RelatedWorkEditorEntry;
    csv: string[];
    stored: string[];
    choices: string[];
    matches: UrlLabelOccurrence[];
}

function urlGroupKey(identifier: string, relationType: string) {
    return JSON.stringify([identifier.trim(), relationType]);
}

function OccurrenceList({
    matches,
    eligible,
    selected,
    groupKey,
    localById,
    onSelect,
}: {
    matches: UrlLabelOccurrence[];
    eligible: UrlLabelOccurrence[];
    selected: Record<number, string>;
    groupKey: string;
    localById: Map<number | undefined, RelatedWorkEditorEntry>;
    onSelect: (id: number, checked: boolean) => void;
}) {
    const [limit, setLimit] = useState(20);
    if (!matches.length) return null;
    const allowed = new Set(eligible.map((item) => item.id));
    return (
        <div className="space-y-2 border-t pt-2">
            <p className="text-sm font-medium">Existing occurrences</p>
            {matches.slice(0, limit).map((item) => {
                const local = localById.get(item.id)?.data;
                return (
                    <label className="flex items-start gap-2" key={item.id}>
                        <input
                            type="checkbox"
                            disabled={!allowed.has(item.id)}
                            checked={allowed.has(item.id) && selected[item.id] === groupKey}
                            onChange={(event) => onSelect(item.id, event.target.checked)}
                        />
                        <span className="min-w-0 break-words whitespace-pre-wrap">
                            {item.resourceTitle} (#{item.resourceId}) · {item.relationType} · {item.label || '(empty)'}
                            {local && (local.citation_label ?? '') !== (item.label ?? '') && (
                                <span className="block">Current card: {local.citation_label || '(empty)'}</span>
                            )}
                        </span>
                    </label>
                );
            })}
            {matches.length > limit && (
                <Button type="button" variant="outline" onClick={() => setLimit((value) => value + 20)}>
                    Show more occurrences
                </Button>
            )}
        </div>
    );
}

function readGroups(rows: RelatedIdentifierFormData[], entries: RelatedWorkEditorEntry[], occurrences: UrlLabelOccurrence[]) {
    const groups = new Map<string, UrlGroup>();
    const byUrl = Map.groupBy(occurrences, (item) => item.identifier);
    const localEntries = new Map(
        entries
            .filter(({ data }) => data.identifier_type === 'URL')
            .map((entry) => [urlGroupKey(entry.data.identifier, entry.data.relation_type), entry]),
    );
    for (const row of rows) {
        if (row.identifierType !== 'URL') continue;
        const key = urlGroupKey(row.identifier, row.relationType);
        let group = groups.get(key);
        if (!group) {
            const local = localEntries.get(key);
            const matches = byUrl.get(row.identifier) ?? [];
            const stored = [...new Set(matches.map((item) => item.label?.trim()).filter((text): text is string => !!text))];
            group = { key, row, local, csv: [], stored, choices: [], matches };
            groups.set(key, group);
        }
        const label = row.citationLabel?.trim();
        if (label && !group.csv.includes(label)) group.csv.push(label);
    }
    for (const group of groups.values()) {
        const local = group.local ? [group.local.data.citation_label?.trim() ?? ''] : [];
        group.choices = [...new Set([...group.csv, ...group.stored, ...local])];
    }
    return groups;
}

interface UrlLabelPage {
    occurrences: UrlLabelOccurrence[];
    nextCursor: number | null;
}

type UrlLookup = { urls: string[]; status: 'ready'; matches: UrlLabelOccurrence[] } | { urls: string[]; status: 'waiting' | 'failed' };

async function lookupUrls(urls: string[], signal: AbortSignal, setWaitingForLimit: (waiting: boolean) => void) {
    const matches: UrlLabelOccurrence[] = [];
    for (let start = 0; start < urls.length; start += 100) {
        const batch = urls.slice(start, start + 100);
        let after: number | null = 0;
        do {
            const page: UrlLabelPage = await postCitationPreviewPage<UrlLabelPage>(
                previewUrls.url(),
                { urls: batch, after },
                signal,
                setWaitingForLimit,
            );
            matches.push(...page.occurrences);
            after = page.nextCursor;
        } while (after !== null);
    }
    return matches;
}

export default function UrlLabelReview({ rows, entries, resourceId, initiallyOpen = false, onImport, onClose }: Props) {
    const urls = useMemo(() => [...new Set(rows.filter((item) => item.identifierType === 'URL').map((item) => item.identifier))], [rows]);
    const [lookup, setLookup] = useState<UrlLookup | null>(null);
    const [attempt, setAttempt] = useState(0);
    const [reviewOpen, setReviewOpen] = useState(false);
    const [{ choices, selected }, setSelection] = useState(() => {
        const choices: Record<string, string> = {};
        const selected: Record<number, string> = {};
        if (initiallyOpen) {
            for (const { data, labelTargets } of entries) {
                if (!labelTargets?.length || data.identifier_type !== 'URL') continue;
                const key = urlGroupKey(data.identifier, data.relation_type);
                choices[key] = data.citation_label?.trim() ?? '';
                for (const { id } of labelTargets) selected[id] = key;
            }
        }
        return { choices, selected };
    });

    useEffect(() => {
        if (!urls.length) return;
        const controller = new AbortController();
        lookupUrls(urls, controller.signal, (waiting) => setLookup(waiting ? { urls, status: 'waiting' } : null))
            .then((result) => {
                if (!controller.signal.aborted) setLookup({ urls, status: 'ready', matches: result });
            })
            .catch(() => {
                if (!controller.signal.aborted) setLookup({ urls, status: 'failed' });
            });
        return () => controller.abort();
    }, [urls, attempt]);

    const currentLookup = lookup?.urls === urls ? lookup : null;
    const occurrences = currentLookup?.status === 'ready' ? currentLookup.matches : null;
    const failure = currentLookup?.status === 'failed';
    const groups = useMemo(() => readGroups(rows, entries, occurrences ?? []), [rows, entries, occurrences]);
    const reviewable = [...groups.values()].filter((group) => group.matches.length || group.local || group.choices.length > 1);
    const conflicts = reviewable.some((group) => group.choices.length > 1);
    const ready = urls.length === 0 || occurrences !== null;
    const labelOf = (group: UrlGroup) =>
        group.choices.length > 1 ? (group.choices.includes(choices[group.key]) ? choices[group.key] : undefined) : (group.choices[0] ?? '');
    const needsChoice = reviewable.some((group) => labelOf(group) === undefined);
    const localById = new Map(entries.filter((entry) => entry.data.id !== undefined).map((entry) => [entry.data.id, entry]));
    const targetsFor = (group: UrlGroup, label: string) =>
        group.matches.filter((item) => {
            if (!label || !group.csv.includes(label) || !item.token || item.id === group.local?.data.id) return false;
            if (item.resourceId !== resourceId) return (item.label ?? '').trim() !== label;
            const local = localById.get(item.id)?.data;
            return (
                local?.identifier_type === 'URL' && local.identifier.trim() === group.row.identifier && (local.citation_label ?? '').trim() !== label
            );
        });
    const planned = new Map<number, string>();
    let inconsistent = false;
    function remember(id: number, label: string) {
        if (planned.has(id) && planned.get(id) !== label) inconsistent = true;
        planned.set(id, label);
    }
    for (const group of reviewable) {
        const label = labelOf(group);
        if (label === undefined) continue;
        if (group.local?.data.id !== undefined) remember(group.local.data.id, label);
        for (const target of targetsFor(group, label)) {
            if (selected[target.id] === group.key) remember(target.id, label);
        }
    }

    function confirm() {
        if (!ready || needsChoice || inconsistent) return;
        const result: ReviewedImportRow[] = [];
        for (const row of rows) {
            if (row.identifierType !== 'URL') {
                result.push(row);
                continue;
            }
            const group = groups.get(urlGroupKey(row.identifier, row.relationType))!;
            if (group.row !== row) continue;
            const label = labelOf(group) ?? '';
            const targets = targetsFor(group, label).filter((item) => selected[item.id] === group.key);
            result.push({
                ...row,
                citationLabel: label || undefined,
                ...(group.local || targets.length ? { review: { clientId: group.local?.clientId, targets } } : {}),
            });
        }
        onImport(result);
        onClose();
    }

    function choose(group: UrlGroup, label: string) {
        setSelection(({ choices, selected }) => ({
            choices: { ...choices, [group.key]: label },
            selected: Object.fromEntries(Object.entries(selected).filter(([, key]) => key !== group.key)),
        }));
    }

    function selectTarget(id: number, groupKey: string, checked: boolean) {
        setSelection((current) => {
            const selected = { ...current.selected };
            if (checked) selected[id] = groupKey;
            else delete selected[id];
            return { ...current, selected };
        });
    }

    const importButton = (
        <Button type="button" disabled={!ready || needsChoice || inconsistent} onClick={confirm}>
            Import {rows.length} {rows.length === 1 ? 'Item' : 'Items'}
        </Button>
    );
    return (
        <>
            {!ready && !failure && (
                <p role="status">
                    {currentLookup?.status === 'waiting'
                        ? 'Waiting for the lookup limit to reset. Your URL lookup will resume automatically.'
                        : 'Looking up stored URL labels…'}
                </p>
            )}
            {failure && (
                <div role="alert">
                    Could not load stored URL labels.{' '}
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                            setLookup(null);
                            setAttempt((value) => value + 1);
                        }}
                    >
                        Retry lookup
                    </Button>
                </div>
            )}
            {ready && reviewable.length > 0 && (
                <>
                    <div className="max-h-48 space-y-2 overflow-auto text-sm" aria-label="Stored URL labels">
                        {reviewable
                            .filter((group) => group.stored.length > 0)
                            .map((group) => (
                                <div key={group.key}>
                                    <strong className="break-all">
                                        {group.row.identifier} ({group.row.relationType})
                                    </strong>
                                    {group.stored.map((label) => (
                                        <p className="break-words whitespace-pre-wrap" key={label}>
                                            Stored label: {label}
                                        </p>
                                    ))}
                                </div>
                            ))}
                    </div>
                    <Button type="button" variant="outline" onClick={() => setReviewOpen(true)}>
                        Review URL labels
                    </Button>
                    <Dialog
                        open={reviewOpen || conflicts || initiallyOpen}
                        onOpenChange={(open) => {
                            if (!open) onClose();
                        }}
                    >
                        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
                            <DialogHeader>
                                <DialogTitle>Review URL labels</DialogTitle>
                                <DialogDescription>
                                    Choose the label for each relationship. Select individual occurrences to update on Save Draft or Validate.
                                </DialogDescription>
                            </DialogHeader>
                            {reviewable.map((group) => {
                                const label = labelOf(group);
                                const targets = targetsFor(group, label ?? '');
                                return (
                                    <fieldset key={group.key} className="min-w-0 space-y-2 rounded-md border p-3">
                                        <legend className="px-1 font-medium break-all">
                                            {group.row.identifier} ({group.row.relationType})
                                        </legend>
                                        {group.choices.map((option) => (
                                            <label key={option} className="flex items-start gap-2 break-words whitespace-pre-wrap">
                                                <input
                                                    type="radio"
                                                    name={group.key}
                                                    checked={label === option}
                                                    onChange={() => choose(group, option)}
                                                />
                                                <span>
                                                    <strong>
                                                        {[
                                                            group.csv.includes(option) && 'CSV',
                                                            group.stored.includes(option) && 'Stored',
                                                            group.local &&
                                                                (group.local.data.citation_label ?? '').trim() === option &&
                                                                'Current card',
                                                        ]
                                                            .filter(Boolean)
                                                            .join(' / ')}
                                                    </strong>{' '}
                                                    · {option || '(empty)'}
                                                </span>
                                            </label>
                                        ))}
                                        <OccurrenceList
                                            matches={group.matches}
                                            eligible={targets}
                                            selected={selected}
                                            groupKey={group.key}
                                            localById={localById}
                                            onSelect={(id, checked) => selectTarget(id, group.key, checked)}
                                        />
                                    </fieldset>
                                );
                            })}
                            {inconsistent && <p role="alert">Choose one label for each selected occurrence.</p>}
                            <div className="flex justify-end gap-2">
                                <Button type="button" variant="outline" onClick={onClose}>
                                    Cancel import
                                </Button>
                                {importButton}
                            </div>
                        </DialogContent>
                    </Dialog>
                </>
            )}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                    Cancel
                </Button>
                {importButton}
            </div>
        </>
    );
}
