import { useMemo } from 'react';

import { PortalValueFacetFilter } from '@/components/portal/PortalValueFacetFilter';
import type { CommunityFacet } from '@/types/portal';

interface PortalCommunityFilterProps {
    facets: CommunityFacet[];
    selectedNames: string[];
    onSelectionChange: (names: string[]) => void;
}

export function PortalCommunityFilter({ facets, selectedNames, onSelectionChange }: PortalCommunityFilterProps) {
    const options = useMemo(() => facets.map((facet) => ({ value: facet.name, label: facet.name, count: facet.count })), [facets]);

    return (
        <PortalValueFacetFilter
            options={options}
            selectedValues={selectedNames}
            onSelectionChange={onSelectionChange}
            ariaLabel="Communities"
            emptyMessage="No communities available."
            helperText="A result may match any selected community."
            searchable
            searchPlaceholder="Search communities..."
            wrapLabels
        />
    );
}
