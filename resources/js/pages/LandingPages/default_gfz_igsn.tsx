import { Head, usePage } from '@inertiajs/react';
import { type ReactNode, useMemo } from 'react';

import type {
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
import { AcquisitionSection } from './components/AcquisitionSection';
import { CiteThisResourceSection } from './components/CiteThisResourceSection';
import { ContactSection } from './components/ContactSection';
import { DatesSection } from './components/DatesSection';
import { GeneralSection } from './components/GeneralSection';
import { IgsnDrillingSection } from './components/IgsnDrillingSection';
import { IgsnMethodsSection } from './components/IgsnMethodsSection';
import { LandingPageShell } from './components/LandingPageShell';
import { LicenseAndRightsSection } from './components/LicenseAndRightsSection';
import { LocationSection } from './components/LocationSection';
import { ModelDescriptionSection } from './components/ModelDescriptionSection';
import { RelatedWorkSection } from './components/RelatedWorkSection';
import { RepositoriesSection } from './components/RepositoriesSection';
import { ResourceHero } from './components/ResourceHero';
import { SampleFamilySection } from './components/SampleFamilySection';
import { SampleImageSection } from './components/SampleImageSection';
import { type UsageData, UsageSection } from './components/UsageSection';
import { VersionNotice } from './components/VersionNotice';
import { useSystemDarkMode } from './hooks/useSystemDarkMode';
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
    usage?: UsageData;
    documentTitle: string;
    landingPage: LandingPageConfig | null;
    isPreview: boolean;
    feedbackResourceId?: number;
    embargoDate?: string | null;
    embargoPending?: boolean;
    embargoDue?: boolean;
    supportsIso19115?: boolean;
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
    const isIcdp = resource.datacenter?.name === 'ICDP';

    const orders = sectionOrder
        ? normalizeIgsnColumnOrders(sectionOrder.leftColumn, sectionOrder.rightColumn, sectionOrder.hiddenSections)
        : { left: IGSN_LEFT_COLUMN_SECTIONS as IgsnSection[], right: IGSN_RIGHT_COLUMN_SECTIONS, hidden: IGSN_HIDDEN_SECTIONS };

    const sectionRegistry = useMemo((): Record<IgsnSection, ReactNode> => {
        const jsonLdExportUrl = landingPage?.public_url ? `${landingPage.public_url}/jsonld` : undefined;
        const metadataSection = (key: MetadataSectionKey): ReactNode => (
            <AbstractSection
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
            usage: usage ? <UsageSection key="usage" usage={usage} /> : null,
            licenses: <LicenseAndRightsSection key="licenses" licenses={resource.licenses || []} />,
            general: <GeneralSection key="general" igsn={resource.igsn_metadata} dates={resource.dates || []} />,
            sample_family: <SampleFamilySection key="sample_family" family={resource.igsn_sample_family} currentResourceId={resource.id} />,
            acquisition: (
                <AcquisitionSection
                    key="acquisition"
                    igsn={resource.igsn_metadata}
                    classifications={resource.igsn_classifications || []}
                    descriptions={resource.descriptions || []}
                    contributors={resource.contributors || []}
                    fundingReferences={resource.funding_references || []}
                    dates={resource.dates || []}
                    separateDrillingMetadata={isIcdp}
                />
            ),
            igsn_methods: <IgsnMethodsSection key="igsn_methods" igsn={resource.igsn_metadata} />,
            igsn_drilling: isIcdp ? (
                <IgsnDrillingSection
                    key="igsn_drilling"
                    igsn={resource.igsn_metadata}
                    contributors={resource.contributors || []}
                    fundingReferences={resource.funding_references || []}
                    dates={resource.dates || []}
                />
            ) : null,
            repositories: <RepositoriesSection key="repositories" igsn={resource.igsn_metadata} datasetTitle={mainTitle} />,
            citation: (
                <CiteThisResourceSection
                    key="citation"
                    resource={resource}
                    citationStyles={citationStyles}
                    citationAuthorLimit={peopleDisplayLimits.citationAuthors}
                    heading="Cite This Resource"
                />
            ),
            dates: <DatesSection key="dates" dates={resource.dates || []} excludedDateTypes={typeVisibility?.excludedDateTypes} />,
            contact: <ContactSection key="contact" contactPersons={resource.contact_persons || []} datasetTitle={mainTitle} />,
            model_description: (
                <ModelDescriptionSection
                    key="model_description"
                    relatedIdentifiers={resource.related_identifiers || []}
                    resourceType={resource.resource_type?.name}
                />
            ),
            related_work: (
                <RelatedWorkSection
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
            sample_image: <SampleImageSection key="sample_image" igsn={resource.igsn_metadata} />,
            location: (
                <LocationSection
                    key="location"
                    geoLocations={resource.geo_locations || []}
                    isDark={isDark}
                    samplingLocation
                    igsn={resource.igsn_metadata}
                    content="details"
                    heading="Location"
                />
            ),
            map: <LocationSection key="map" geoLocations={resource.geo_locations || []} isDark={isDark} content="map" heading="Map" />,
            version_notice: (
                <VersionNotice
                    key="version_notice"
                    relatedIdentifiers={resource.related_identifiers || []}
                    relatedItems={resource.related_items || []}
                />
            ),
        };
    }, [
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
        isIcdp,
    ]);

    return (
        <>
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
                                  ? `The data embargo expired on ${embargoDate.split('-').reverse().join('.')}; data is awaiting manual release.`
                                  : `The data is under embargo until ${embargoDate.split('-').reverse().join('.')}.`}
                        </div>
                    ) : undefined
                }
                rightColumnSections={orders.right.map((key) => sectionRegistry[key]).filter(Boolean)}
                leftColumnSections={orders.left.map((key) => sectionRegistry[key]).filter(Boolean)}
            />
        </>
    );
}
