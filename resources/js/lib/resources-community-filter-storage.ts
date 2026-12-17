import type { ResourceFilterState } from '@/types/resources';

import { createCommunityFilterStorage } from './community-filter-storage';

export { communityFilterToState as storedResourceCommunityFilterToState } from './community-filter-storage';

export const RESOURCE_COMMUNITY_FILTER_STORAGE_KEY = 'ernie.resources.community-filter.v1';

export const {
    clear: clearStoredResourceCommunityFilter,
    read: readStoredResourceCommunityFilter,
    persist: persistResourceCommunityFilter,
} = createCommunityFilterStorage<ResourceFilterState>(RESOURCE_COMMUNITY_FILTER_STORAGE_KEY, 'ernie.resources.datacenter-filter.v1');
