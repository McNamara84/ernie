import { keepPreviousData, useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { useState } from 'react';

import { Input } from '@/components/ui/input';
import { useDebounce } from '@/hooks/use-debounce';
import { queryKeys } from '@/lib/query-keys';
import type { CurationUser } from '@/types/curation';

/** Colleagues that match the search field: eligible curators, or everyone who can be mentioned. */
export function useCurationUserSearch({ enabled, mentions = false }: { enabled: boolean; mentions?: boolean }) {
    const [search, setSearch] = useState('');
    const query = useDebounce(search, 200);
    const { data, isError, isFetching } = useQuery({
        queryKey: queryKeys.curation.users(mentions, query),
        queryFn: async ({ signal }) =>
            (await axios.get<CurationUser[]>('/curation/users', { params: { q: query, mentions: mentions ? 1 : 0 }, signal })).data,
        enabled,
        placeholderData: keepPreviousData,
        staleTime: 0,
    });

    return { users: data ?? [], search, setSearch, hasFailed: isError && !isFetching };
}

export function CurationUserSearch({
    search,
    setSearch,
    hasFailed,
}: Pick<ReturnType<typeof useCurationUserSearch>, 'search' | 'setSearch' | 'hasFailed'>) {
    return (
        <div className="space-y-1">
            <label className="text-sm">
                Search colleagues by name or email
                <Input value={search} maxLength={100} onChange={(event) => setSearch(event.target.value)} />
            </label>
            {hasFailed && <p role="alert">Could not search colleagues. Change the search to retry.</p>}
        </div>
    );
}
