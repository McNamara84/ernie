import { Head, usePage } from '@inertiajs/react';
import { type ReactNode, useMemo } from 'react';

import { TooltipProvider } from '@/components/ui/tooltip';
import type { LandingPageMapConfig } from '@/types/basemap';
import type {
    CardTitles,
    IgsnFieldCard,
    IgsnFieldLayout,
    IgsnSection,
    LandingPageCitationStyle,
    LandingPageConfig,
    LandingPageDisplayLimits,
    LandingPageMetadataLink,
    LandingPageResource,
    LandingPageTypeVisibility,
    SectionOrder,
} from '@/types/landing-page';

import { AbstractSection } from './components/AbstractSection';
import { CiteThisResourceSection } from './components/CiteThisResourceSection';
import { ContactSection } from './components/ContactSection';
import { DatesSection } from './components/DatesSection';
import { buildIgsnFieldValues } from './components/igsn-field-values';
import { IgsnMetadataCard } from './components/IgsnMetadataCard';
import { LandingPageShell } from './components/LandingPageShell';
import { LazyLocationSection } from './components/LazyLocationSection';
import { LicenseAndRightsSection } from './components/LicenseAndRightsSection';
import { ModelDescriptionSection } from './components/ModelDescriptionSection';
import { RelatedWorkSection } from './components/RelatedWorkSection';
import { ResourceHero } from './components/ResourceHero';
import { SampleFamilySection } from './components/SampleFamilySection';
import { SampleImageSection } from './components/SampleImageSection';
import { type UsageData, UsageSection } from './components/UsageSection';
import { VersionNotice } from './components/VersionNotice';
import { useSystemDarkMode } from './hooks/useSystemDarkMode';
import { DEFAULT_FIELD_LAYOUT } from './lib/igsn-fields';
import { getLandingPageTemplateData } from './lib/landing-page-template-data';
import { type MetadataSectionKey } from './lib/metadata-sections';
import { IGSN_HIDDEN_SECTIONS, IGSN_LEFT_COLUMN_SECTIONS, IGSN_RIGHT_COLUMN_SECTIONS, normalizeIgsnColumnOrders } from './lib/section-catalog';

/**
 * Props passed to IGSN landing page template via Inertia
 *
 * Uses centralized types from @/types/landing-page.ts
 */
interface DefaultGfzIgsnTemplatePageProps {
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
    cardTitles?: CardTitles | null;
    igsnFieldLayout?: IgsnFieldLayout | null;
    showMissingValues?: boolean;
    sectionOrder?: SectionOrder | null;
    customLogoUrl?: string | null;
    displayLimits?: LandingPageDisplayLimits;
    typeVisibility?: LandingPageTypeVisibility;
    citationStyles?: LandingPageCitationStyle[];
    metadataLinks?: LandingPageMetadataLink[];
    igsnCoreMissingFields?: string[] | null;
    /** Inertia PageProps requires index signature for dynamic SSR props */
    [key: string]: unknown;
}

const DEFAULT_DISPLAY_LIMITS: LandingPageDisplayLimits = {
    creators: 50,
    contributors: 50,
    citationAuthors: 50,
};

/**
 * Built-in GFZ IGSN Landing Page Copy Template
 *
 * Configurable two-column landing page for physical samples (IGSNs), with a
 * third persisted template zone for modules intentionally hidden from output.
 */
export default function DefaultGfzIgsnTemplate() {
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
        metadataLinks,
        igsnCoreMissingFields,
        cardTitles,
        igsnFieldLayout,
        showMissingValues,
        sectionOrder,
        customLogoUrl,
        displayLimits,
        citationStyles,
        typeVisibility,
    } = usePage<DefaultGfzIgsnTemplatePageProps>().props;
    const isDark = useSystemDarkMode();
    const peopleDisplayLimits = displayLimits ?? DEFAULT_DISPLAY_LIMITS;

    const templateData = getLandingPageTemplateData(resource, landingPage, isPreview, peopleDisplayLimits.citationAuthors);
    const localName = resource.igsn_metadata?.name?.trim();
    const mainTitle = templateData.mainTitle.trim().toLowerCase() === ':tba' && localName ? localName : templateData.mainTitle;
    const { citation, citationPresentation } = templateData;
    const { status, subtitle } = templateData;

    const orders = sectionOrder
        ? normalizeIgsnColumnOrders(sectionOrder.leftColumn, sectionOrder.rightColumn, sectionOrder.hiddenSections)
        : { left: IGSN_LEFT_COLUMN_SECTIONS as IgsnSection[], right: IGSN_RIGHT_COLUMN_SECTIONS, hidden: IGSN_HIDDEN_SECTIONS };

    const sectionRegistry = useMemo((): Record<IgsnSection, ReactNode> => {
        const jsonLdExportUrl = landingPage?.public_url ? `${landingPage.public_url}/jsonld` : undefined;
        const values = buildIgsnFieldValues(resource, mainTitle);
        const fieldCard = (card: IgsnFieldCard) => (
            <IgsnMetadataCard
                key={card}
                card={card}
                heading={cardTitles?.[card]}
                fields={(igsnFieldLayout ?? DEFAULT_FIELD_LAYOUT)[card]}
                values={values}
                showMissing={showMissingValues}
            />
        );
        const metadataSection = (key: MetadataSectionKey): ReactNode => (
            <AbstractSection
                cardTitles={cardTitles}
                key={key}
                descriptions={resource.descriptions || []}
                creators={resource.creators || []}
                contributors={resource.contributors || []}
                fundingReferences={resource.funding_references || []}
                subjects={resource.subjects || []}
                portalBasePath="/igsn-search"
                resourceId={resource.id}
                isPreview={isPreview}
                supportsIso19115={supportsIso19115}
                supportsIgsnCore
                igsnCoreMissingFields={igsnCoreMissingFields ?? undefined}
                jsonLdExportUrl={jsonLdExportUrl}
                metadataLinks={metadataLinks}
                sectionOrder={[key]}
                displayLimits={peopleDisplayLimits}
                creatorHeading={key === 'creators' ? 'Authors' : undefined}
                funderHeading={key === 'funders' ? 'Funding References' : undefined}
            />
        );

        return {
            usage: usage ? <UsageSection heading={cardTitles?.usage} key="usage" usage={usage} /> : null,
            licenses: <LicenseAndRightsSection heading={cardTitles?.licenses} key="licenses" licenses={resource.licenses || []} />,
            general: fieldCard('general'),
            sample_family: (
                <SampleFamilySection
                    heading={cardTitles?.sample_family}
                    key="sample_family"
                    family={resource.igsn_sample_family}
                    currentResourceId={resource.id}
                />
            ),
            acquisition: fieldCard('acquisition'),
            igsn_methods: fieldCard('igsn_methods'),
            igsn_drilling: fieldCard('igsn_drilling'),
            repositories: fieldCard('repositories'),
            citation: (
                <CiteThisResourceSection
                    key="citation"
                    resource={resource}
                    citationStyles={citationStyles}
                    citationAuthorLimit={peopleDisplayLimits.citationAuthors}
                    heading={cardTitles?.citation ?? 'Cite This Resource'}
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
            model_description: (
                <ModelDescriptionSection
                    heading={cardTitles?.model_description}
                    key="model_description"
                    relatedIdentifiers={resource.related_identifiers || []}
                    resourceType={resource.resource_type?.name}
                />
            ),
            related_work: (
                <RelatedWorkSection
                    heading={cardTitles?.related_work}
                    key="related_work"
                    relatedIdentifiers={resource.related_identifiers || []}
                    relatedItems={resource.related_items || []}
                    resource={resource}
                    useIgsnHandles
                    excludedRelationTypes={typeVisibility?.excludedRelationTypes}
                />
            ),
            abstract: metadataSection('abstract'),
            methods: metadataSection('methods'),
            technical_info: metadataSection('technical_info'),
            series_information: metadataSection('series_information'),
            table_of_contents: metadataSection('table_of_contents'),
            other: metadataSection('other'),
            creators: metadataSection('creators'),
            contributors: metadataSection('contributors'),
            funders: metadataSection('funders'),
            keywords: metadataSection('keywords'),
            metadata_download: metadataSection('metadata_download'),
            sample_image: <SampleImageSection heading={cardTitles?.sample_image} key="sample_image" igsn={resource.igsn_metadata} />,
            location: fieldCard('location'),
            map: (
                <LazyLocationSection
                    key="map"
                    basemap={mapConfig?.basemap}
                    geoLocations={resource.geo_locations || []}
                    isDark={isDark}
                    content="map"
                    heading={cardTitles?.map ?? 'Map'}
                />
            ),
            version_notice: (
                <VersionNotice
                    key="version_notice"
                    relatedIdentifiers={resource.related_identifiers || []}
                    relatedItems={resource.related_items || []}
                />
            ),
        };
    }, [
        cardTitles,
        mapConfig,
        usage,
        resource,
        landingPage,
        isPreview,
        supportsIso19115,
        isDark,
        peopleDisplayLimits,
        metadataLinks,
        igsnCoreMissingFields,
        mainTitle,
        citationStyles,
        typeVisibility,
        igsnFieldLayout,
        showMissingValues,
    ]);

    return (
        <TooltipProvider>
            <Head title={documentTitle}>{isPreview && <meta head-key="landing-page-robots" name="robots" content="noindex, nofollow" />}</Head>
            <LandingPageShell
                isPreview={isPreview}
                feedbackResourceId={feedbackResourceId}
                isDark={isDark}
                mainAriaLabel="Sample details"
                defaultLogo={{ src: '/images/gfz-igsn-header-2026.webp', alt: 'IGSN and GFZ Data Services' }}
                customLogoUrl={customLogoUrl}
                hero={
                    <ResourceHero
                        resourceType="IGSN"
                        status={embargoPending && embargoDate ? 'embargo' : status}
                        mainTitle={mainTitle}
                        subtitle={
                            !resource.doi && resource.igsn_metadata?.igsn
                                ? [subtitle, 'IGSN ' + resource.igsn_metadata.igsn].filter(Boolean).join(' · ')
                                : subtitle
                        }
                        citation={citation}
                        citationPresentation={citationPresentation}
                        useIgsnIcon={true}
                    />
                }
                notice={
                    embargoPending ? (
                        <div
                            role="status"
                            className="mx-4 rounded-lg border-2 border-purple-500 bg-purple-50 p-4 text-center font-semibold text-purple-900 sm:mx-0 dark:bg-purple-950 dark:text-purple-100"
                        >
                            {!embargoDate
                                ? 'The data remains under embargo; the Available date needs correction.'
                                : embargoDue
                                  ? `The data embargo expired on ${embargoDate}; data is awaiting manual release.`
                                  : `The data is under embargo until ${embargoDate}.`}
                        </div>
                    ) : undefined
                }
                rightColumnSections={orders.right.map((key) => sectionRegistry[key]).filter(Boolean)}
                leftColumnSections={orders.left.map((key) => sectionRegistry[key]).filter(Boolean)}
            />
        </TooltipProvider>
    );
}
