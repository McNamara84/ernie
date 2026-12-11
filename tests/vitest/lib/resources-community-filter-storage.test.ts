/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    clearStoredResourceCommunityFilter,
    persistResourceCommunityFilter,
    readStoredResourceCommunityFilter,
    RESOURCE_COMMUNITY_FILTER_STORAGE_KEY,
    storedResourceCommunityFilterToState,
} from '@/lib/resources-community-filter-storage';

describe('resource community filter storage', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it.each([
        { old: { version: 1, type: 'datacenter', datacenterId: 7 }, expected: { version: 1, type: 'community', communityId: 7 } },
        { old: { version: 1, type: 'without_datacenter' }, expected: { version: 1, type: 'without_community' } },
    ])('migrates the $old.type preference on first read', ({ old, expected }) => {
        const oldKey = 'ernie.resources.datacenter-filter.v1';
        localStorage.setItem(oldKey, JSON.stringify(old));
        expect(readStoredResourceCommunityFilter()).toEqual(expected);
        expect(JSON.parse(localStorage.getItem(RESOURCE_COMMUNITY_FILTER_STORAGE_KEY)!)).toEqual(expected);
        expect(localStorage.getItem(oldKey)).toBeNull();
    });

    it('retains the old preference when the browser cannot write the new key', () => {
        const oldKey = 'ernie.resources.datacenter-filter.v1';
        localStorage.setItem(oldKey, JSON.stringify({ version: 1, type: 'without_datacenter' }));
        vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Storage full'); });
        expect(readStoredResourceCommunityFilter()?.type).toBe('without_community');
        expect(localStorage.getItem(oldKey)).not.toBeNull();
        vi.restoreAllMocks();
    });

    it('round-trips a concrete community selection without persisting other filters', () => {
        persistResourceCommunityFilter({ community_id: 17, search: 'ignored', status: ['published'] });

        expect(readStoredResourceCommunityFilter()).toEqual({ version: 1, type: 'community', communityId: 17 });
        expect(localStorage.getItem(RESOURCE_COMMUNITY_FILTER_STORAGE_KEY)).not.toContain('ignored');
    });

    it('round-trips the resources-without-community selection', () => {
        persistResourceCommunityFilter({ without_community: true });
        const storedFilter = readStoredResourceCommunityFilter();

        expect(storedFilter).toEqual({ version: 1, type: 'without_community' });
        expect(storedFilter && storedResourceCommunityFilterToState(storedFilter)).toEqual({ without_community: true });
    });

    it('clears the preference when the community filter is removed', () => {
        persistResourceCommunityFilter({ community_id: 17 });
        persistResourceCommunityFilter({ search: 'another filter remains' });

        expect(readStoredResourceCommunityFilter()).toBeNull();
    });

    it.each([
        'not json',
        JSON.stringify({ version: 2, type: 'community', communityId: 17 }),
        JSON.stringify({ version: 1, type: 'community', communityId: -1 }),
    ])('rejects and removes invalid stored data: %s', (storedValue) => {
        localStorage.setItem(RESOURCE_COMMUNITY_FILTER_STORAGE_KEY, storedValue);

        expect(readStoredResourceCommunityFilter()).toBeNull();
        expect(localStorage.getItem(RESOURCE_COMMUNITY_FILTER_STORAGE_KEY)).toBeNull();
    });

    it('does not leak storage errors into the resource page', () => {
        const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
            throw new DOMException('Blocked');
        });

        expect(readStoredResourceCommunityFilter()).toBeNull();
        expect(() => persistResourceCommunityFilter({ community_id: 17 })).not.toThrow();
        expect(() => clearStoredResourceCommunityFilter()).not.toThrow();

        getItem.mockRestore();
    });
});
