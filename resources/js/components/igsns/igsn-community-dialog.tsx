import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { toast } from 'sonner';

import { getLandingPageRequestErrorMessage } from '@/components/landing-pages/modals/landing-page-modal-helpers';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { LoadingButton } from '@/components/ui/loading-button';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { IgsnListRow } from '@/hooks/use-igsn-hierarchy';
import { apiRequest } from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { queryKeys } from '@/lib/query-keys';

interface CommunityOption {
    id: number;
    name: string;
}

interface IgsnCommunityDialogProps {
    igsns: Pick<IgsnListRow, 'id' | 'igsn' | 'title' | 'community_id'>[];
    /** Communities that already contain IGSNs. They are listed first. */
    igsnCommunities: CommunityOption[];
    onClose: () => void;
    onAssigned: () => void;
}

/** Assigns one or more IGSNs to exactly one community. */
export function IgsnCommunityDialog({ igsns, igsnCommunities, onClose, onAssigned }: IgsnCommunityDialogProps) {
    const fieldId = useId();
    const [initial] = useState(() => {
        const assigned = new Set(igsns.map((igsn) => igsn.community_id));
        const [only] = assigned;
        return assigned.size === 1 && only ? String(only) : '';
    });
    const [selected, setSelected] = useState(initial);
    const communitiesQuery = useQuery({
        queryKey: queryKeys.communities.list(),
        queryFn: ({ signal }) => apiRequest<CommunityOption[]>('/api/communities', { signal }),
        // Communities change in the Data Editor Settings, so opening the dialog always checks for changes.
        staleTime: 0,
    });
    const assignment = useMutation({
        mutationFn: (communityId: number) =>
            apiRequest<{ message: string }>('/igsns/batch/community', {
                method: 'PATCH',
                body: {
                    ids: igsns.map((igsn) => igsn.id),
                    community_id: communityId,
                },
            }),
        onSuccess: ({ message }) => {
            toast.success(message);
            onAssigned();
        },
    });

    const usedIds = new Set(igsnCommunities.map((community) => community.id));
    const communities = communitiesQuery.data ?? [];
    const groups = [
        { label: 'Communities with IGSNs', options: communities.filter((community) => usedIds.has(community.id)) },
        { label: 'Other communities', options: communities.filter((community) => !usedIds.has(community.id)) },
    ].filter((group) => group.options.length > 0);
    const moved = selected === '' ? 0 : igsns.filter((igsn) => igsn.community_id !== null && String(igsn.community_id) !== selected).length;
    const single = igsns.length === 1 ? igsns[0] : null;
    const currentName = communities.find((community) => community.id === single?.community_id)?.name;

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (selected !== '' && !assignment.isPending) assignment.mutate(Number(selected));
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !assignment.isPending) onClose();
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Assign community</DialogTitle>
                    <DialogDescription>
                        Choose the community for {single ? (single.igsn ?? single.title) : `the ${formatNumber(igsns.length)} selected IGSNs`}. An
                        IGSN belongs to one community only.
                    </DialogDescription>
                </DialogHeader>
                <form className="min-w-0 space-y-4" onSubmit={submit}>
                    <div className="space-y-2">
                        <Label htmlFor={fieldId}>Community</Label>
                        <Select
                            value={selected}
                            onValueChange={(value) => {
                                assignment.reset();
                                setSelected(value);
                            }}
                            disabled={communities.length === 0 || assignment.isPending}
                        >
                            <SelectTrigger id={fieldId}>
                                <SelectValue placeholder={communitiesQuery.isPending ? 'Loading communities…' : 'Select a community'} />
                            </SelectTrigger>
                            <SelectContent
                                position="popper"
                                className="max-h-[min(24rem,var(--radix-select-content-available-height))] max-w-(--radix-select-content-available-width)"
                            >
                                {groups.map((group) => (
                                    <SelectGroup key={group.label}>
                                        <SelectLabel>{group.label}</SelectLabel>
                                        {group.options.map((community) => (
                                            <SelectItem key={community.id} value={String(community.id)}>
                                                {community.name}
                                            </SelectItem>
                                        ))}
                                    </SelectGroup>
                                ))}
                            </SelectContent>
                        </Select>
                        {communitiesQuery.isSuccess && communities.length === 0 && (
                            <p className="text-sm text-muted-foreground">No communities available.</p>
                        )}
                    </div>
                    {moved > 0 && (
                        <p role="status" className="text-sm text-muted-foreground">
                            {single
                                ? `This replaces the current community${currentName ? ` ${currentName}` : ''}.`
                                : `${formatNumber(moved)} of ${formatNumber(igsns.length)} IGSNs already ${moved === 1 ? 'belongs' : 'belong'} to another community. This replaces it.`}
                        </p>
                    )}
                    {communitiesQuery.isError && !communitiesQuery.isFetching && (
                        <div role="alert" className="space-y-2 text-sm text-destructive">
                            <p>Could not load the communities.</p>
                            <Button type="button" variant="outline" size="sm" onClick={() => void communitiesQuery.refetch()}>
                                Retry
                            </Button>
                        </div>
                    )}
                    {assignment.isError && (
                        <p role="alert" className="text-sm text-destructive">
                            {getLandingPageRequestErrorMessage(assignment.error, 'Could not assign the community.')}
                        </p>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" disabled={assignment.isPending} onClick={onClose}>
                            Cancel
                        </Button>
                        <LoadingButton type="submit" loading={assignment.isPending} disabled={selected === '' || selected === initial}>
                            Assign
                        </LoadingButton>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
