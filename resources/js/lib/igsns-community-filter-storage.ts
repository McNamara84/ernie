import { type CommunityFilterState, createCommunityFilterStorage } from './community-filter-storage';

export { communityFilterToState as storedIgsnCommunityFilterToState } from './community-filter-storage';

export const IGSNS_COMMUNITY_FILTER_STORAGE_KEY = 'ernie.igsns.community-filter.v1';

export const {
    clear: clearStoredIgsnCommunityFilter,
    read: readStoredIgsnCommunityFilter,
    persist: persistIgsnCommunityFilter,
} = createCommunityFilterStorage<CommunityFilterState>(IGSNS_COMMUNITY_FILTER_STORAGE_KEY, 'ernie.igsns.datacenter-filter.v1');
