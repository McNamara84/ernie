import { Head, usePage } from '@inertiajs/react';
import { Fragment, type ReactNode, useMemo } from 'react';

import type { LandingPageMapConfig } from '@/types/basemap';
import type {
    CardTitles,
    LandingPageCitationStyle,
    LandingPageConfig,
    LandingPageDisplayLimits,
    LandingPageMetadataLink,
    LandingPageResource,
    LandingPageTypeVisibility,
    ResourceSection,
    SectionOrder,
} from '@/types/landing-page';

import { AbstractSection } from './components/AbstractSection';
import { CiteThisResourceSection } from './components/CiteThisResourceSection';
import { ContactSection } from './components/ContactSection';
import { DataRequestSection } from './components/DataRequestSection';
import { DatesSection } from './components/DatesSection';
import { FilesSection } from './components/FilesSection';
import { LandingPageShell } from './components/LandingPageShell';
import { LazyLocationSection } from './components/LazyLocationSection';
import { LicenseAndRightsSection } from './components/LicenseAndRightsSection';
import { RelatedWorkSection } from './components/RelatedWorkSection';
import { ResourceHero } from './components/ResourceHero';
import { ResourceRelationHighlightSections } from './components/ResourceRelationHighlightSections';
import { TombstoneNotice } from './components/TombstoneNotice';
import { type UsageData, UsageSection } from './components/UsageSection';
import { VersionNotice } from './components/VersionNotice';
import { useSystemDarkMode } from './hooks/useSystemDarkMode';
import { getLandingPageTemplateData } from './lib/landing-page-template-data';
import { type MetadataSectionKey } from './lib/metadata-sections';
import { partitionResourceRelatedWork } from './lib/resource-related-work';
import {
    normalizeResourceColumnOrders,
    RESOURCE_LEFT_COLUMN_SECTIONS,
    RESOURCE_METADATA_SECTIONS,
    RIGHT_COLUMN_SECTIONS,
} from './lib/section-catalog';

/**
 * Props passed to landing page templates via Inertia
 *
 * Uses centralized types from @/types/landing-page.ts
 *
 * Note: The index signature is required because Inertia's usePage<T>() generic
 * expects T to be assignable to PageProps, which includes dynamic properties.
 * This is a known Inertia.js pattern - see SharedData in @/types for the same approach.
 */
interface DefaultGfzTemplatePageProps {
    resource: LandingPageResource;
    mapConfig: LandingPageMapConfig;
    usage?: UsageData;
    documentTitle: string;
    landingPage: LandingPageConfig | null;
    isPreview: boolean;
    feedbackResourceId?: number;
    embargoDate?: string | null;
    embargoPending?: boolean;
    embargoDue?: boolean;
    supportsIso19115?: boolean;
    supportsIso19115Json?: boolean;
    supportsDcatAp?: boolean;
    supportsEposDcatAp?: boolean;
    cardTitles?: CardTitles | null;
    sectionOrder?: SectionOrder | null;
    customLogoUrl?: string | null;
    displayLimits?: LandingPageDisplayLimits;
    typeVisibility?: LandingPageTypeVisibility;
    citationStyles?: LandingPageCitationStyle[];
    metadataLinks?: LandingPageMetadataLink[];
    hasDataPublicationTeamRecipient?: boolean;
    /** Inertia PageProps requires index signature for dynamic SSR props */
    [key: string]: unknown;
}

const DEFAULT_DISPLAY_LIMITS: LandingPageDisplayLimits = {
    creators: 50,
    contributors: 50,
    citationAuthors: 50,
};

const RESOURCE_METADATA_SECTION_SET = new Set<ResourceSection>(RESOURCE_METADATA_SECTIONS);
type ResourceMetadataSectionKey = Exclude<MetadataSectionKey, 'descriptions'>;

function metadataOrderForColumn(order: readonly ResourceSection[]): ResourceMetadataSectionKey[] {
    return order.filter((key): key is ResourceMetadataSectionKey => RESOURCE_METADATA_SECTION_SET.has(key));
}

function composeResourceColumn(
    order: readonly ResourceSection[],
    standaloneSections: Partial<Record<ResourceSection, ReactNode>>,
    metadataSection: ReactNode,
): ReactNode[] {
    let metadataAdded = false;

    return order
        .map((key) => {
            if (RESOURCE_METADATA_SECTION_SET.has(key)) {
                if (metadataAdded) return null;
                metadataAdded = true;

                return metadataSection;
            }

            return standaloneSections[key] ?? null;
        })
        .filter((section): section is ReactNode => section !== null && section !== undefined && section !== false);
}

export default function DefaultGfzTemplate() {
    const {
        resource,
        mapConfig,
        usage,
        documentTitle,
        landingPage,
        isPreview,
        feedbackResourceId,
        embargoDate = null,
        embargoPending = false,
        embargoDue = false,
        supportsIso19115 = false,
        supportsIso19115Json = false,
        supportsDcatAp = false,
        supportsEposDcatAp = false,
        metadataLinks,
        cardTitles,
        sectionOrder,
        customLogoUrl,
        displayLimits,
        citationStyles,
        typeVisibility,
        hasDataPublicationTeamRecipient = false,
    } = usePage<DefaultGfzTemplatePageProps>().props;
    const isDark = useSystemDarkMode();
    const peopleDisplayLimits = displayLimits ?? DEFAULT_DISPLAY_LIMITS;

    const resourceType = resource.resource_type?.name || 'Other';
    const { status, mainTitle, subtitle, citation, citationPresentation } = getLandingPageTemplateData(
        resource,
        landingPage,
        isPreview,
        peopleDisplayLimits.citationAuthors,
    );

    const orders = sectionOrder
        ? normalizeResourceColumnOrders(sectionOrder.leftColumn, sectionOrder.rightColumn, sectionOrder.hiddenSections)
        : {
              left: RESOURCE_LEFT_COLUMN_SECTIONS as ResourceSection[],
              right: RIGHT_COLUMN_SECTIONS as ResourceSection[],
          };
    const downloadsUnavailable = landingPage?.downloads_unavailable === true;
    const isTombstone = landingPage?.is_tombstone === true;
    const leftMetadataOrder = metadataOrderForColumn(orders.left);
    const rightMetadataOrder = metadataOrderForColumn(orders.right);
    const partitionedRelatedWork = useMemo(
        () => partitionResourceRelatedWork(resource.related_identifiers || [], resource.related_items || []),
        [resource.related_identifiers, resource.related_items],
    );

    const metadataSections = useMemo((): { left: ReactNode; right: ReactNode } => {
        const jsonLdExportUrl = landingPage?.public_url ? `${landingPage.public_url}/jsonld` : undefined;
        const renderMetadataSection = (key: string, metadataOrder: MetadataSectionKey[]): ReactNode =>
            metadataOrder.length === 0 ? null : (
                <AbstractSection
                    cardTitles={cardTitles}
                    key={key}
                    descriptions={resource.descriptions || []}
                    creators={resource.creators || []}
                    contributors={resource.contributors || []}
                    fundingReferences={resource.funding_references || []}
                    subjects={resource.subjects || []}
                    resourceId={resource.id}
                    isPreview={isPreview}
                    supportsIso19115={supportsIso19115}
                    supportsIso19115Json={supportsIso19115Json}
                    supportsDcatAp={supportsDcatAp}
                    supportsEposDcatAp={supportsEposDcatAp}
                    jsonLdExportUrl={jsonLdExportUrl}
                    metadataLinks={metadataLinks}
                    sectionOrder={metadataOrder}
                    displayLimits={peopleDisplayLimits}
                />
            );

        return {
            left: renderMetadataSection('left-metadata', leftMetadataOrder),
            right: renderMetadataSection('right-metadata', rightMetadataOrder),
        };
    }, [
        cardTitles,
        resource,
        landingPage,
        isPreview,
        supportsIso19115,
        supportsIso19115Json,
        supportsDcatAp,
        supportsEposDcatAp,
        leftMetadataOrder,
        rightMetadataOrder,
        peopleDisplayLimits,
        metadataLinks,
    ]);

    const standaloneSectionRegistry = useMemo((): Partial<Record<ResourceSection, ReactNode>> => {
        return {
            files:
                isTombstone || embargoPending ? null : downloadsUnavailable ? (
                    <DataRequestSection
                        heading={cardTitles?.data_request}
                        key="files"
                        contactPersons={resource.contact_persons || []}
                        datasetTitle={mainTitle}
                        hasDataPublicationTeamRecipient={hasDataPublicationTeamRecipient}
                    />
                ) : (
                    <FilesSection
                        heading={cardTitles?.files}
                        requestHeading={cardTitles?.data_request}
                        key="files"
                        downloadUrl={landingPage?.ftp_url}
                        trackedDownloadUrl={landingPage?.tracked_ftp_url}
                        downloadLabel={landingPage?.primary_download_label}
                        downloadFiles={landingPage?.files}
                        contactPersons={resource.contact_persons || []}
                        datasetTitle={mainTitle}
                        hasDataPublicationTeamRecipient={hasDataPublicationTeamRecipient}
                        additionalLinks={landingPage?.links}
                    />
                ),
            usage: usage ? <UsageSection heading={cardTitles?.usage} key="usage" usage={usage} /> : null,
            licenses: (
                <Fragment key="licenses">
                    <LicenseAndRightsSection heading={cardTitles?.licenses} licenses={resource.licenses || []} />
                    <ResourceRelationHighlightSections
                        publicationHeading={cardTitles?.key_publication}
                        descriptionHeading={cardTitles?.dataset_description}
                        keyPublications={partitionedRelatedWork.keyPublications}
                        datasetDescriptions={partitionedRelatedWork.datasetDescriptions}
                    />
                </Fragment>
            ),
            citation: (
                <CiteThisResourceSection
                    heading={cardTitles?.citation}
                    key="citation"
                    resource={resource}
                    citationStyles={citationStyles}
                    citationAuthorLimit={peopleDisplayLimits.citationAuthors}
                />
            ),
            dates: (
                <DatesSection
                    heading={cardTitles?.dates}
                    key="dates"
                    dates={resource.dates || []}
                    excludedDateTypes={typeVisibility?.excludedDateTypes}
                />
            ),
            contact: (
                <ContactSection
                    heading={cardTitles?.contact}
                    key="contact"
                    contactPersons={resource.contact_persons || []}
                    datasetTitle={mainTitle}
                />
            ),
            related_work: (
                <RelatedWorkSection
                    heading={cardTitles?.related_work}
                    key="related_work"
                    relatedIdentifiers={partitionedRelatedWork.remaining.relatedIdentifiers}
                    relationBrowserRelatedIdentifiers={resource.related_identifiers || []}
                    relatedItems={partitionedRelatedWork.remaining.relatedItems}
                    resource={resource}
                    excludedRelationTypes={typeVisibility?.excludedRelationTypes}
                />
            ),
            location: (
                <LazyLocationSection
                    heading={cardTitles?.location}
                    key="location"
                    basemap={mapConfig?.basemap}
                    geoLocations={resource.geo_locations || []}
                    isDark={isDark}
                />
            ),
        };
    }, [
        cardTitles,
        mapConfig,
        usage,
        resource,
        landingPage,
        mainTitle,
        downloadsUnavailable,
        isTombstone,
        embargoPending,
        citationStyles,
        peopleDisplayLimits.citationAuthors,
        isDark,
        typeVisibility,
        hasDataPublicationTeamRecipient,
        partitionedRelatedWork,
    ]);

    const leftColumnSections = composeResourceColumn(orders.left, standaloneSectionRegistry, metadataSections.left);
    const rightColumnSections = composeResourceColumn(orders.right, standaloneSectionRegistry, metadataSections.right);

    return (
        <>
            <Head title={documentTitle}>{isPreview && <meta head-key="landing-page-robots" name="robots" content="noindex, nofollow" />}</Head>
            <LandingPageShell
                isPreview={isPreview}
                feedbackResourceId={feedbackResourceId}
                isDark={isDark}
                mainAriaLabel="Dataset details"
                defaultLogo={{ src: '/images/gfz-resource-header-2026.webp', alt: 'GFZ Data Services' }}
                customLogoUrl={customLogoUrl}
                hero={
                    <ResourceHero
                        resourceType={resourceType}
                        status={isTombstone ? 'dead' : embargoPending && embargoDate ? 'embargo' : status}
                        mainTitle={mainTitle}
                        subtitle={subtitle}
                        citation={citation}
                        citationPresentation={citationPresentation}
                    />
                }
                notice={
                    <>
                        {isTombstone && landingPage && <TombstoneNotice landingPage={landingPage} isPreview={isPreview} />}
                        {embargoPending && (
                            <div
                                role="status"
                                className="mx-4 rounded-lg border-2 border-purple-500 bg-purple-50 p-4 text-center font-semibold text-purple-900 sm:mx-0 dark:bg-purple-950 dark:text-purple-100"
                            >
                                {!embargoDate
                                    ? 'The data remains under embargo; the Available date needs correction.'
                                    : embargoDue
                                      ? `The data embargo expired on ${embargoDate.split('-').reverse().join('.')}; data is awaiting manual release.`
                                      : `The data is under embargo until ${embargoDate.split('-').reverse().join('.')}.`}
                            </div>
                        )}
                        <VersionNotice relatedIdentifiers={resource.related_identifiers || []} relatedItems={resource.related_items || []} />
                    </>
                }
                rightColumnSections={rightColumnSections}
                leftColumnSections={leftColumnSections}
            />
        </>
    );
}
