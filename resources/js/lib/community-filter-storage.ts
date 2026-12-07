export interface CommunityFilterState {
    community_id?: number;
    without_community?: boolean;
}

type StoredCommunityFilter = { version: 1; type: 'community'; communityId: number } | { version: 1; type: 'without_community' };

function validId(id: unknown): id is number {
    return typeof id === 'number' && Number.isInteger(id) && id > 0;
}

function decode(raw: string, legacy: boolean): StoredCommunityFilter | null {
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return null;
    }
    if (typeof value !== 'object' || value === null || !('version' in value) || value.version !== 1 || !('type' in value)) return null;
    if (value.type === (legacy ? 'without_datacenter' : 'without_community')) return { version: 1, type: 'without_community' };
    const record: Record<string, unknown> = value;
    const id = record[legacy ? 'datacenterId' : 'communityId'];
    if (value.type === (legacy ? 'datacenter' : 'community') && validId(id)) return { version: 1, type: 'community', communityId: id };
    return null;
}

export function communityFilterToState(filter: StoredCommunityFilter): CommunityFilterState {
    return filter.type === 'without_community' ? { without_community: true } : { community_id: filter.communityId };
}

export function createCommunityFilterStorage<Filters extends CommunityFilterState>(key: string, legacyKey: string) {
    function clear(): void {
        try {
            window.localStorage.removeItem(legacyKey);
            window.localStorage.removeItem(key);
        } catch {
            // Browser storage is optional.
        }
    }

    function write(filter: StoredCommunityFilter): void {
        try {
            window.localStorage.setItem(key, JSON.stringify(filter));
            window.localStorage.removeItem(legacyKey);
        } catch {
            // A failed migration can be retried on the next visit.
        }
    }

    function read(): StoredCommunityFilter | null {
        try {
            const current = window.localStorage.getItem(key);
            const raw = current ?? window.localStorage.getItem(legacyKey);
            if (raw === null) return null;
            const filter = decode(raw, current === null);
            if (filter === null) clear();
            else if (current === null) write(filter);
            return filter;
        } catch {
            return null;
        }
    }

    function persist(filters: Filters): void {
        if (filters.without_community === true) write({ version: 1, type: 'without_community' });
        else if (validId(filters.community_id)) write({ version: 1, type: 'community', communityId: filters.community_id });
        else clear();
    }

    return { clear, read, persist };
}
