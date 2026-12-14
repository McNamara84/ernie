import { useMemo } from 'react';

import type {
    CardTitles,
    LandingPageContributor,
    LandingPageCreator,
    LandingPageDescription,
    LandingPageDisplayLimits,
    LandingPageFundingReference,
    LandingPageMetadataLink,
    LandingPageSubject,
} from '@/types/landing-page';
import type { PortalBasePath } from '@/types/portal';

import { mergeLandingPageCredits } from '../lib/mergeLandingPageCredits';
import { expandMetadataOrder, filterDescriptionsBySection, isDescriptionSectionKey, type MetadataSectionKey } from '../lib/metadata-sections';
import { ContributorsSection } from './ContributorsSection';
import { CreatorsSection } from './CreatorsSection';
import { DescriptionSection } from './DescriptionSection';
import { DownloadMetadataSection } from './DownloadMetadataSection';
import { FundersSection } from './FundersSection';
import { hasVisibleKeywords, KeywordsSection } from './KeywordsSection';
import { LandingPageCard } from './LandingPageCard';

interface AbstractSectionProps {
    descriptions: LandingPageDescription[];
    creators: LandingPageCreator[];
    contributors: LandingPageContributor[];
    fundingReferences: LandingPageFundingReference[];
    subjects: LandingPageSubject[];
    resourceId: number;
    isPreview?: boolean;
    supportsIso19115?: boolean;
    supportsIso19115Json?: boolean;
    supportsIgsnCore?: boolean;
    igsnCoreMissingFields?: string[];
    supportsDcatAp?: boolean;
    supportsEposDcatAp?: boolean;
    /** Public JSON-LD export URL for landing pages (avoids auth-protected routes) */
    jsonLdExportUrl?: string;
    metadataLinks?: LandingPageMetadataLink[];
    sectionOrder?: MetadataSectionKey[];
    displayLimits?: LandingPageDisplayLimits;
    portalBasePath?: PortalBasePath;
    cardTitles?: CardTitles | null;
    creatorHeading?: string;
    funderHeading?: string;
}

/**
 * Metadata card composition root for the landing page right column.
 *
 * Wraps description modules, Creators, Contributors, Funders, Keywords,
 * and Download Metadata inside a single shared LandingPageCard.
 */
export function AbstractSection({
    descriptions,
    creators,
    contributors,
    fundingReferences,
    subjects,
    resourceId,
    isPreview = false,
    supportsIso19115 = false,
    supportsIso19115Json = false,
    supportsIgsnCore = false,
    igsnCoreMissingFields,
    supportsDcatAp = false,
    supportsEposDcatAp = false,
    jsonLdExportUrl,
    metadataLinks,
    sectionOrder = ['descriptions', 'creators', 'contributors', 'funders', 'keywords', 'metadata_download'],
    displayLimits = { creators: 50, contributors: 50, citationAuthors: 50 },
    portalBasePath = '/doi-search',
    cardTitles,
    creatorHeading,
    funderHeading,
}: AbstractSectionProps) {
    const expandedSectionOrder = expandMetadataOrder(sectionOrder);
    const displayCredits = useMemo(() => mergeLandingPageCredits(creators, contributors), [creators, contributors]);

    const renderedSections = expandedSectionOrder
        .map((sectionKey) => {
            if (isDescriptionSectionKey(sectionKey)) {
                if (filterDescriptionsBySection(descriptions, sectionKey).length === 0) {
                    return null;
                }

                return <DescriptionSection heading={cardTitles?.[sectionKey]} key={sectionKey} descriptions={descriptions} sectionKey={sectionKey} />;
            }

            switch (sectionKey) {
                case 'creators':
                    return displayCredits.creators.length > 0 ? (
                        <CreatorsSection
                            key="creators"
                            creators={displayCredits.creators}
                            displayLimit={displayLimits.creators}
                            heading={cardTitles?.creators ?? creatorHeading}
                        />
                    ) : null;
                case 'contributors':
                    return displayCredits.contributors.length > 0 ? (
                        <ContributorsSection
                            heading={cardTitles?.contributors}
                            key="contributors"
                            contributors={displayCredits.contributors}
                            displayLimit={displayLimits.contributors}
                        />
                    ) : null;
                case 'funders':
                    return fundingReferences.length > 0 ? (
                        <FundersSection key="funders" fundingReferences={fundingReferences} heading={cardTitles?.funders ?? funderHeading} />
                    ) : null;
                case 'keywords':
                    return hasVisibleKeywords(subjects) ? (
                        <KeywordsSection heading={cardTitles?.keywords} key="keywords" subjects={subjects} portalBasePath={portalBasePath} />
                    ) : null;
                case 'metadata_download':
                    return (
                        <DownloadMetadataSection
                            heading={cardTitles?.metadata_download}
                            key="metadata_download"
                            resourceId={resourceId}
                            isPreview={isPreview}
                            supportsIso19115={supportsIso19115}
                            supportsIso19115Json={supportsIso19115Json}
                            supportsIgsnCore={supportsIgsnCore}
                            igsnCoreMissingFields={igsnCoreMissingFields}
                            supportsDcatAp={supportsDcatAp}
                            supportsEposDcatAp={supportsEposDcatAp}
                            jsonLdExportUrl={jsonLdExportUrl}
                            metadataLinks={metadataLinks}
                        />
                    );
                default:
                    return null;
            }
        })
        .filter(Boolean);

    if (renderedSections.length === 0) {
        return null;
    }

    return (
        <LandingPageCard data-testid="metadata-section">
            <div className="[&>*:first-child]:mt-0">{renderedSections}</div>
        </LandingPageCard>
    );
}
