import { buildIgsnFieldValues } from '@/pages/LandingPages/components/igsn-field-values';
import { IgsnMetadataCard } from '@/pages/LandingPages/components/IgsnMetadataCard';
import { DEFAULT_FIELD_LAYOUT } from '@/pages/LandingPages/lib/igsn-fields';
import type { IgsnField, IgsnFieldCard, LandingPageIgsnMetadata, LandingPageResource } from '@/types/landing-page';

export const metadata = (overrides: Partial<LandingPageIgsnMetadata> = {}): LandingPageIgsnMetadata => ({
    igsn: null,
    name: null,
    user_code: null,
    sample_type: null,
    material: null,
    cruise_field_program: null,
    sample_purpose: null,
    collection_method: null,
    collection_method_description: null,
    collection_date_precision: null,
    depth_min: null,
    depth_max: null,
    depth_scale: null,
    coordinate_system: null,
    sample_access: null,
    comments: [],
    current_archive: null,
    current_archive_contact: null,
    original_archive: null,
    original_archive_contact: null,
    sizes: [],
    geological_units: [],
    parent: null,
    ...overrides,
});

interface Props {
    card: IgsnFieldCard;
    fields?: IgsnField[];
    datasetTitle?: string;
    igsn: LandingPageResource['igsn_metadata'];
    classifications?: LandingPageResource['igsn_classifications'];
    contributors?: LandingPageResource['contributors'];
    fundingReferences?: LandingPageResource['funding_references'];
    dates?: LandingPageResource['dates'];
    descriptions?: LandingPageResource['descriptions'];
    showMissing?: boolean;
}

export function SampleCard({
    card,
    fields = DEFAULT_FIELD_LAYOUT[card],
    datasetTitle = 'Sample',
    igsn,
    classifications,
    contributors,
    fundingReferences,
    dates,
    descriptions,
    showMissing,
}: Props) {
    const values = buildIgsnFieldValues(
        { igsn_metadata: igsn, igsn_classifications: classifications, contributors, funding_references: fundingReferences, dates, descriptions },
        datasetTitle,
    );
    return <IgsnMetadataCard card={card} fields={fields} values={values} showMissing={showMissing} />;
}
