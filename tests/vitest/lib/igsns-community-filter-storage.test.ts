/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    clearStoredIgsnCommunityFilter,
    IGSNS_COMMUNITY_FILTER_STORAGE_KEY,
    persistIgsnCommunityFilter,
    readStoredIgsnCommunityFilter,
    storedIgsnCommunityFilterToState,
} from '@/lib/igsns-community-filter-storage';

describe('IGSN community filter storage', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it.each([
        { old: { version: 1, type: 'datacenter', datacenterId: 7 }, expected: { version: 1, type: 'community', communityId: 7 } },
        { old: { version: 1, type: 'without_datacenter' }, expected: { version: 1, type: 'without_community' } },
    ])('migrates the $old.type preference on first read', ({ old, expected }) => {
        const oldKey = 'ernie.igsns.datacenter-filter.v1';
        localStorage.setItem(oldKey, JSON.stringify(old));
        expect(readStoredIgsnCommunityFilter()).toEqual(expected);
        expect(JSON.parse(localStorage.getItem(IGSNS_COMMUNITY_FILTER_STORAGE_KEY)!)).toEqual(expected);
        expect(localStorage.getItem(oldKey)).toBeNull();
    });

    it('retains the old preference when the browser cannot write the new key', () => {
        const oldKey = 'ernie.igsns.datacenter-filter.v1';
        localStorage.setItem(oldKey, JSON.stringify({ version: 1, type: 'without_datacenter' }));
        vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Storage full'); });
        expect(readStoredIgsnCommunityFilter()?.type).toBe('without_community');
        expect(localStorage.getItem(oldKey)).not.toBeNull();
        vi.restoreAllMocks();
    });

    it('round-trips a concrete community without persisting unrelated filters', () => {
        persistIgsnCommunityFilter({ community_id: 17 });

        expect(readStoredIgsnCommunityFilter()).toEqual({ version: 1, type: 'community', communityId: 17 });
        expect(storedIgsnCommunityFilterToState(readStoredIgsnCommunityFilter()!)).toEqual({ community_id: 17 });
        expect(localStorage.getItem(IGSNS_COMMUNITY_FILTER_STORAGE_KEY)).not.toContain('search');
    });

    it('round-trips the IGSNs-without-community selection', () => {
        persistIgsnCommunityFilter({ without_community: true });
        const storedFilter = readStoredIgsnCommunityFilter();

        expect(storedFilter).toEqual({ version: 1, type: 'without_community' });
        expect(storedFilter && storedIgsnCommunityFilterToState(storedFilter)).toEqual({ without_community: true });
    });

    it('prefers the unassigned selection when defensive input contains both choices', () => {
        persistIgsnCommunityFilter({ community_id: 17, without_community: true });

        expect(readStoredIgsnCommunityFilter()).toEqual({ version: 1, type: 'without_community' });
    });

    it('clears the preference when the community filter is removed', () => {
        persistIgsnCommunityFilter({ community_id: 17 });
        persistIgsnCommunityFilter({});

        expect(readStoredIgsnCommunityFilter()).toBeNull();
    });

    it.each([
        'not json',
        JSON.stringify({ version: 2, type: 'community', communityId: 17 }),
        JSON.stringify({ version: 1, type: 'community', communityId: -1 }),
        JSON.stringify({ version: 1, type: 'community', communityId: 2.5 }),
        JSON.stringify({ version: 1, type: 'community', communityId: '17' }),
        JSON.stringify({ version: 1, type: 'unknown' }),
    ])('rejects and removes invalid stored data: %s', (storedValue) => {
        localStorage.setItem(IGSNS_COMMUNITY_FILTER_STORAGE_KEY, storedValue);

        expect(readStoredIgsnCommunityFilter()).toBeNull();
        expect(localStorage.getItem(IGSNS_COMMUNITY_FILTER_STORAGE_KEY)).toBeNull();
    });

    it('does not leak storage errors into the IGSN page', () => {
        const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
            throw new DOMException('Blocked');
        });

        expect(readStoredIgsnCommunityFilter()).toBeNull();
        expect(() => persistIgsnCommunityFilter({ community_id: 17 })).not.toThrow();
        expect(() => clearStoredIgsnCommunityFilter()).not.toThrow();

        getItem.mockRestore();
    });
});
