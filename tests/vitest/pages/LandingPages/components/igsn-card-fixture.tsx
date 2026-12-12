import { buildIgsnFieldValues } from '@/pages/LandingPages/components/igsn-field-values';
import { IgsnMetadataCard } from '@/pages/LandingPages/components/IgsnMetadataCard';
import { DEFAULT_FIELD_LAYOUT } from '@/pages/LandingPages/lib/igsn-fields';
import type { IgsnField, IgsnFieldCard, LandingPageResource } from '@/types/landing-page';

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
}: Props) {
    const values = buildIgsnFieldValues(
        { igsn_metadata: igsn, igsn_classifications: classifications, contributors, funding_references: fundingReferences, dates, descriptions },
        datasetTitle,
    );
    return <IgsnMetadataCard card={card} fields={fields} values={values} />;
}
