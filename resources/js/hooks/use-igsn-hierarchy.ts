import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { SortState } from '@/components/ui/sortable-table-header';
import { apiRequest } from '@/lib/api-client';

export type IgsnPageUnit = 'samples' | 'roots' | 'matches';

export interface IgsnListRow {
    id: number;
    igsn: string | null;
    title: string;
    sample_type: string | null;
    material: string | null;
    collection_date: string | null;
    latitude: number | null;
    longitude: number | null;
    upload_status: string;
    publicstatus: 'draft' | 'curation' | 'review' | 'published';
    published_doi?: string | null;
    review_url?: string | null;
    registration_operation?: 'register' | 'update' | 'verify';
    can_export_datacite: boolean;
    upload_error_message: string | null;
    parent_resource_id: number | null;
    community_id: number | null;
    collector: string | null;
    collector_review?: { name: string; orcid: string | null } | null;
    has_landing_page: boolean;
    landing_page_status?: 'published' | 'draft' | null;
    created_at: string | null;
    updated_at: string | null;
    hierarchy?: {
        parent_id: number | null;
        child_count: number;
        parent_unavailable: boolean;
        context: boolean;
    };
}

interface Branch {
    children: IgsnListRow[];
    nextPage: number;
    state: 'loading' | 'ready' | 'error';
    hasMore: boolean;
}

interface TreePosition {
    continuation: boolean[];
    last: boolean;
}

export interface IgsnSampleRow extends TreePosition {
    type: 'sample';
    sample: IgsnListRow;
    open: boolean;
    parent?: IgsnListRow;
}

interface IgsnBranchRow extends TreePosition {
    type: 'branch';
    parent: IgsnListRow;
    state: 'loading' | 'error' | 'more' | 'empty';
}

type VisibleRow = IgsnSampleRow | IgsnBranchRow;

function groupByParent(samples: IgsnListRow[]): Map<number | null, IgsnListRow[]> {
    const groups = new Map<number | null, IgsnListRow[]>();
    for (const sample of samples) {
        const parent = sample.hierarchy?.parent_id ?? null;
        const siblings = groups.get(parent);
        if (siblings) {
            siblings.push(sample);
        } else {
            groups.set(parent, [sample]);
        }
    }
    return groups;
}

function sampleRows(samples: IgsnListRow[], continuation: boolean[], parent?: IgsnListRow): IgsnSampleRow[] {
    return samples.map((sample, index) => ({ type: 'sample', sample, continuation, last: index === samples.length - 1, open: false, parent }));
}

function treeRows(samples: IgsnListRow[], unit: IgsnPageUnit, branches: ReadonlyMap<number, Branch>, expanded: ReadonlySet<number>): VisibleRow[] {
    if (unit === 'samples') return sampleRows(samples, []);

    const matchingChildren = unit === 'matches' ? groupByParent(samples) : new Map<number | null, IgsnListRow[]>();
    const roots = unit === 'matches' ? (matchingChildren.get(null) ?? []) : samples;
    const stack: VisibleRow[] = sampleRows(roots, []).reverse();
    const result: VisibleRow[] = [];
    const seen = new Set<number>();

    while (stack.length > 0) {
        const row = stack.pop()!;
        if (row.type === 'branch') {
            result.push(row);
            continue;
        }
        const { sample, continuation, last } = row;
        if (seen.has(sample.id)) continue;
        seen.add(sample.id);

        const branch = branches.get(sample.id);
        const matching = matchingChildren.get(sample.id) ?? [];
        const open = unit === 'matches' ? matching.length > 0 : expanded.has(sample.id);
        result.push({ ...row, open });
        if (!open) continue;

        const indent = continuation.length === 0 ? [false] : [...continuation, !last];
        const children = sampleRows(unit === 'matches' ? matching : (branch?.children ?? []), indent, sample);
        if (unit === 'roots' && branch) {
            const state = branch.state !== 'ready' ? branch.state : branch.hasMore ? 'more' : children.length === 0 ? 'empty' : null;
            if (state) {
                const lastChild = children.at(-1);
                if (lastChild) lastChild.last = false;
                stack.push({ type: 'branch', parent: sample, continuation: indent, last: true, state });
            }
        }
        stack.push(...children.reverse());
    }

    return result;
}

export function useIgsnHierarchy(samples: IgsnListRow[], unit: IgsnPageUnit, sort: SortState<string>, navigating: boolean, scope: string) {
    const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
    const [branches, setBranches] = useState<Map<number, Branch>>(() => new Map());
    const [refreshVersion, setRefreshVersion] = useState(0);
    const requests = useRef(new Map<number, AbortController>());
    const restore = useRef<{ scope: string; expanded: Set<number>; branches: Map<number, Branch> } | null>(null);
    const { key, direction } = sort;
    const enabled = unit === 'roots' && !navigating;

    const fetchPages = useCallback(
        async (id: number, pages: number, previous?: Branch) => {
            if (!enabled || requests.current.has(id)) return;
            const controller = new AbortController();
            requests.current.set(id, controller);
            let branch: Branch = previous ?? { children: [], nextPage: 1, hasMore: true, state: 'ready' };
            const setBranch = (value: Branch) => setBranches((all) => new Map(all).set(id, value));
            setBranch({ ...branch, state: 'loading' });
            try {
                for (let count = 0; count < pages && branch.hasMore; count++) {
                    const data = await apiRequest<{ igsns: IgsnListRow[]; has_more: boolean }>(`/igsns/${id}/children`, {
                        params: { sort: key, direction, page: branch.nextPage },
                        signal: controller.signal,
                    });
                    if (controller.signal.aborted) return;
                    const seen = new Set(branch.children.map((sample) => sample.id));
                    branch = {
                        children: branch.children.concat(data.igsns.filter((sample) => !seen.has(sample.id))),
                        nextPage: branch.nextPage + 1,
                        state: 'ready',
                        hasMore: data.has_more,
                    };
                }
                setBranch(branch);
            } catch {
                if (!controller.signal.aborted) setBranch({ ...branch, state: 'error' });
            } finally {
                if (requests.current.get(id) === controller) requests.current.delete(id);
            }
        },
        [enabled, key, direction],
    );

    useEffect(() => {
        const activeRequests = requests.current;
        const snapshot = restore.current;
        restore.current = null;
        setBranches(new Map());
        if (enabled && snapshot?.scope === scope) {
            setExpanded(snapshot.expanded);
            for (const id of snapshot.expanded) void fetchPages(id, Math.max(1, (snapshot.branches.get(id)?.nextPage ?? 2) - 1));
        } else {
            setExpanded(new Set());
        }
        return () => {
            for (const controller of activeRequests.values()) controller.abort();
            activeRequests.clear();
        };
    }, [samples, scope, enabled, fetchPages, refreshVersion]);

    const rememberBranches = useCallback(() => {
        restore.current = { scope, expanded, branches };
    }, [scope, expanded, branches]);
    const cancelBranchRestore = useCallback(() => {
        restore.current = null;
    }, []);
    const refreshRememberedBranches = useCallback(() => {
        if (restore.current) setRefreshVersion((version) => version + 1);
    }, []);
    const rows = useMemo(() => treeRows(samples, unit, branches, expanded), [samples, unit, branches, expanded]);
    const loadChildren = (id: number) => {
        void fetchPages(id, 1, branches.get(id));
    };

    const toggleBranch = (row: IgsnSampleRow) => {
        if (!enabled) return;
        const { id } = row.sample;
        setExpanded((previous) => {
            const next = new Set(previous);
            if (row.open) next.delete(id);
            else next.add(id);
            return next;
        });
        if (!row.open && !branches.has(id)) loadChildren(id);
    };

    return { rows, toggleBranch, loadChildren, rememberBranches, cancelBranchRestore, refreshRememberedBranches };
}
