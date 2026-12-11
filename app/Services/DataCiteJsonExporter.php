<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\AccessLevel;
use App\Models\ContributorType;
use App\Models\IgsnMetadata;
use App\Models\Institution;
use App\Models\Person;
use App\Models\Publisher;
use App\Models\RelatedItemContributor;
use App\Models\RelatedItemCreator;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\Right;
use App\Services\Igsn\Export\IgsnParentExportService;
use App\Services\Rights\CustomRightCatalogService;
use App\Services\SizeFormat\SizeFormatFormatNormalizerService;
use App\Services\Spdx\SpdxLicenseLookup;
use App\Services\Traits\DataCiteExporterHelpers;
use App\Support\LanguageTag;
use App\Support\OrcidNormalizer;

/**
 * Service for exporting Resource data to DataCite JSON format (v4.7)
 *
 * Implements the DataCite Metadata Schema v4.7 JSON format.
 * Documentation: https://datacite-metadata-schema.readthedocs.io/en/4.7/
 *
 * DataCite 4.7 additions over 4.6:
 * - resourceTypeGeneral: Poster, Presentation
 * - relatedIdentifierType: RAiD, SWHID
 * - relationType: Other
 * - New sub-property: relationTypeInformation (12.g, 20.c)
 */
class DataCiteJsonExporter
{
    use DataCiteExporterHelpers;

    /**
     * Export a Resource to DataCite JSON format
     *
     * @param  Resource  $resource  The resource to export
     * @param  bool  $serializeDescriptionsForDataCite  Whether descriptions should use DataCite-safe markup
     * @return array{data: array{type: 'dois', attributes: array<string, mixed>}}
     */
    public function export(
        Resource $resource,
        bool $serializeDescriptionsForDataCite = true,
        bool $resolveIgsnParent = true,
        ?string $registrationParent = null,
        bool $registrationPreview = false,
    ): array {
        // Load only missing relationships to honor caller's eager-loading
        $resource->loadMissing($this->getRequiredRelations());

        return [
            'data' => [
                'type' => 'dois',
                'attributes' => $this->buildAttributes($resource, $serializeDescriptionsForDataCite, $resolveIgsnParent, $registrationParent, $registrationPreview),
            ],
        ];
    }

    /**
     * Build the attributes section of the DataCite JSON
     *
     * @return array<string, mixed>
     */
    private function buildAttributes(Resource $resource, bool $serializeDescriptionsForDataCite, bool $resolveIgsnParent, ?string $registrationParent, bool $registrationPreview): array
    {
        $attributes = $this->requiredAttributes($resource);

        // Add doi only if it has a value
        if ($resource->doi !== null) {
            $attributes['doi'] = $resource->doi;
        }

        // Add optional fields only if they have data
        if ($contributors = $this->buildContributors($resource)) {
            $attributes['contributors'] = $contributors;
        }

        if ($subjects = $this->buildSubjects($resource)) {
            $attributes['subjects'] = $subjects;
        }

        if ($descriptions = $this->buildDescriptions($resource, $serializeDescriptionsForDataCite)) {
            $attributes['descriptions'] = $descriptions;
        }

        if ($dates = $this->buildDates($resource)) {
            $attributes['dates'] = $dates;
        }

        // Language: use resource language if set, or default to 'en' for IGSN resources
        if ($resource->language) {
            $attributes['language'] = $resource->language->code ?? 'en';
        } elseif ($resource->igsnMetadata) {
            // IGSN resources default to English since IGSN CSV doesn't include language
            $attributes['language'] = 'en';
        }

        if ($resource->version !== null && $resource->version !== '') {
            $attributes['version'] = $resource->version;
        }

        if ($rightsList = $this->buildRightsList($resource)) {
            $attributes['rightsList'] = $rightsList;
        }

        if ($geoLocations = $this->buildGeoLocations($resource)) {
            $attributes['geoLocations'] = $geoLocations;
        }

        // For IGSN resources, export AlternativeTitles as alternateIdentifiers
        if ($alternateIdentifiers = $this->buildAlternateIdentifiers($resource)) {
            $attributes['alternateIdentifiers'] = $alternateIdentifiers;
        }

        if ($relatedIdentifiers = $this->buildRelatedIdentifiers($resource, $resolveIgsnParent, $registrationParent, $registrationPreview)) {
            $attributes['relatedIdentifiers'] = $relatedIdentifiers;
        }

        if ($relatedItems = $this->buildRelatedItems($resource)) {
            $attributes['relatedItems'] = $relatedItems;
        }

        if ($sizes = $this->buildSizes($resource)) {
            $attributes['sizes'] = $sizes;
        }

        if ($formats = $this->buildFormats($resource)) {
            $attributes['formats'] = $formats;
        }

        if ($fundingReferences = $this->buildFundingReferences($resource)) {
            $attributes['fundingReferences'] = $fundingReferences;
        }

        return $attributes;
    }

    /** @return array<string, mixed> */
    public function requiredAttributes(Resource $resource): array
    {
        return [
            'titles' => $this->buildTitles($resource),
            'publisher' => $this->buildPublisher($resource),
            'publicationYear' => (string) $resource->publication_year,
            'types' => $this->buildTypes($resource),
            'creators' => $this->buildCreators($resource),
        ];
    }

    /**
     * Build titles array
     *
     * @return array<int, array<string, mixed>>
     */
    private function buildTitles(Resource $resource): array
    {
        $titles = [];

        foreach ($resource->titles as $title) {
            $titleData = [
                'title' => $title->value,
            ];

            // Map title types to DataCite format - skip for MainTitle (no titleType attribute in XML)
            if (! $title->isMainTitle()) {
                // Convert slug format to DataCite TitleCase format
                // Use null-safe operator for legacy data where titleType may be null
                /** @phpstan-ignore nullsafe.neverNull (titleType may be null in legacy data before migration) */
                $slug = $title->titleType?->slug ?? 'Other';
                $titleData['titleType'] = $this->convertTitleType($slug);
            }

            $lang = LanguageTag::validOrNull($title->language)
            ?? LanguageTag::validOrNull($resource->language?->code)
            ?? ($resource->igsnMetadata ? 'en' : null);
            if ($lang !== null) {
                $titleData['lang'] = $lang;
            }

            $titles[] = $titleData;
        }

        return $titles;
    }

    /**
     * Convert title type slug to DataCite format
     */
    private function convertTitleType(string $slug): string
    {
        $mapping = [
            'subtitle' => 'Subtitle',
            'alternative-title' => 'AlternativeTitle',
            'translated-title' => 'TranslatedTitle',
            'other' => 'Other',
        ];

        return $mapping[$slug] ?? 'Other';
    }

    /**
     * Build publisher information according to DataCite Schema 4.6.
     *
     * Uses the resource's publisher if available, otherwise falls back
     * to the default publisher (GFZ Data Services).
     *
     * @return array<string, string|null>
     *
     * @see https://datacite-metadata-schema.readthedocs.io/en/4.7/properties/publisher/
     */
    private function buildPublisher(Resource $resource): array
    {
        $publisher = $resource->publisher ?? Publisher::getDefault();

        if (! $publisher) {
            // Ultimate fallback if no default publisher exists in database
            return [
                'name' => 'GFZ Data Services',
                'publisherIdentifier' => 'https://doi.org/10.17616/R3VQ0S',
                'publisherIdentifierScheme' => 're3data',
                'schemeUri' => 'https://re3data.org/',
                'lang' => 'en',
            ];
        }

        $data = [
            'name' => $publisher->name,
        ];

        if ($publisher->identifier) {
            $data['publisherIdentifier'] = $publisher->identifier;
            $data['publisherIdentifierScheme'] = $publisher->identifier_scheme ?? 'ROR';
            if ($publisher->scheme_uri) {
                $data['schemeUri'] = $publisher->scheme_uri;
            }
        }

        // Add language attribute (DataCite 4.6)
        if ($publisher->language) {
            $data['lang'] = $publisher->language;
        }

        return $data;
    }

    /**
     * Mapping from database resource type names to DataCite resourceTypeGeneral values.
     * DataCite requires PascalCase without spaces.
     *
     * @see https://datacite-metadata-schema.readthedocs.io/en/4.7/appendices/appendix-1/resourceTypeGeneral/
     *
     * @var array<string, string>
     */
    private const RESOURCE_TYPE_GENERAL_MAP = [
        'Audiovisual' => 'Audiovisual',
        'Award' => 'Award',
        'Book' => 'Book',
        'Book Chapter' => 'BookChapter',
        'Collection' => 'Collection',
        'Computational Notebook' => 'ComputationalNotebook',
        'Conference Paper' => 'ConferencePaper',
        'Conference Proceeding' => 'ConferenceProceeding',
        'Data Paper' => 'DataPaper',
        'Dataset' => 'Dataset',
        'Dissertation' => 'Dissertation',
        'Event' => 'Event',
        'Image' => 'Image',
        'Interactive Resource' => 'InteractiveResource',
        'Instrument' => 'Instrument',
        'Journal' => 'Journal',
        'Journal Article' => 'JournalArticle',
        'Model' => 'Model',
        'Output Management Plan' => 'OutputManagementPlan',
        'Peer Review' => 'PeerReview',
        'Physical Object' => 'PhysicalObject',
        'Preprint' => 'Preprint',
        'Project' => 'Project',
        'Report' => 'Report',
        'Service' => 'Service',
        'Software' => 'Software',
        'Sound' => 'Sound',
        'Standard' => 'Standard',
        'Study Registration' => 'StudyRegistration',
        'Text' => 'Text',
        'Workflow' => 'Workflow',
        'Other' => 'Other',
    ];

    /**
     * Build types (resource type) information.
     *
     * For IGSN resources (PhysicalObject), uses sample_type and/or material
     * from IGSN metadata as the specific resourceType value.
     *
     * @return array<string, string>
     */
    private function buildTypes(Resource $resource): array
    {
        $resourceType = $resource->resourceType;
        $typeName = $resourceType->name ?? 'Other';

        // Use explicit mapping for DataCite format
        // Fallback to removing spaces for any unmapped types
        $dataCiteType = self::RESOURCE_TYPE_GENERAL_MAP[$typeName]
            ?? str_replace(' ', '', $typeName);

        // For PhysicalObject (IGSN), build specific resourceType from sample_type and material
        $specificType = $typeName;
        if ($dataCiteType === 'PhysicalObject' && $resource->igsnMetadata) {
            $specificType = $this->buildIgsnResourceType($resource->igsnMetadata);
        }

        return [
            'resourceTypeGeneral' => $dataCiteType,
            'resourceType' => $specificType,
        ];
    }

    /**
     * Build specific resourceType value for IGSN from sample_type and material.
     *
     * Combines sample_type and material with a colon separator when both are available.
     * Returns "Physical Object" as fallback when neither is set.
     */
    private function buildIgsnResourceType(IgsnMetadata $igsnMetadata): string
    {
        $parts = array_filter([
            $igsnMetadata->sample_type,
            $igsnMetadata->material,
        ]);

        if (empty($parts)) {
            return 'Physical Object';
        }

        return implode(': ', $parts);
    }

    /**
     * Build creators array from authors.
     *
     * For IGSN resources, contributors are also included as creators to ensure
     * all contributing persons are prominently represented in the metadata.
     * Duplicates are avoided by checking both ORCID and normalized name.
     *
     * Unresolvable person relations are silently skipped. If no valid creators
     * exist, a single "Unknown" placeholder is returned to satisfy DataCite schema.
     *
     * @return array<int, array<string, mixed>>
     */
    private function buildCreators(Resource $resource): array
    {
        $creators = [];
        $seenIdentifiers = []; // Associative set for O(1) duplicate lookups
        $unresolved = $resource->igsnMetadata?->unresolvedCollectorName();
        $legacyCreator = $resource->igsnMetadata?->collector['legacy_creator_id'] ?? null;
        if ($unresolved !== null) {
            $creators[] = ['name' => $unresolved];
        }

        // 1. Build original creators
        foreach ($resource->creators as $creator) {
            if ($unresolved !== null && $creator->id === $legacyCreator) {
                continue;
            }
            if ($creator->creatorable_type === Person::class) {
                /** @var Person|null $person */
                $person = $creator->creatorable;

                // Skip unresolvable person relations
                if (! $person instanceof Person) {
                    continue;
                }

                $creators[] = $this->buildPersonCreatorData($creator, $person);

                // Mark identifiers as seen for duplicate detection
                foreach ($this->getPersonIdentifiers($person) as $identifier) {
                    $seenIdentifiers[$identifier] = true;
                }
            } elseif ($creator->creatorable_type === Institution::class) {
                $creators[] = $this->buildInstitutionCreator($creator);
            }
        }

        // 2. For IGSN resources: Add person contributors as creators (avoiding duplicates)
        if ($resource->igsnMetadata) {
            foreach ($resource->contributors as $contributor) {
                // Only process persons, skip institutions
                if ($contributor->contributorable_type !== Person::class) {
                    continue;
                }

                /** @var Person|null $person */
                $person = $contributor->contributorable;

                // Skip unresolvable person relations
                if (! $person instanceof Person) {
                    continue;
                }

                // Check for duplicates - if any identifier matches, it's a duplicate
                $identifiers = $this->getPersonIdentifiers($person);
                $isDuplicate = false;
                foreach ($identifiers as $identifier) {
                    if (isset($seenIdentifiers[$identifier])) {
                        $isDuplicate = true;
                        break;
                    }
                }

                if ($isDuplicate) {
                    continue;
                }

                $creators[] = $this->buildPersonCreatorData($contributor, $person);

                // Mark identifiers as seen
                foreach ($identifiers as $identifier) {
                    $seenIdentifiers[$identifier] = true;
                }
            }
        }

        // If no authors, return at least an empty creator to satisfy schema requirements
        if (empty($creators)) {
            $creators[] = [
                'name' => 'Unknown',
                'nameType' => 'Personal',
            ];
        }

        return $creators;
    }

    /**
     * Get unique identifiers for a person to detect duplicates.
     *
     * Returns both ORCID (if available) and normalized name to ensure
     * duplicates are detected even when one record has ORCID and another doesn't.
     *
     * @return array<int, string> Array of identifiers (always contains at least the name)
     */
    private function getPersonIdentifiers(Person $person): array
    {
        $identifiers = [];

        // Always include normalized name for matching
        $name = strtolower(trim(($person->family_name ?? '').','.($person->given_name ?? '')));
        $identifiers[] = 'name:'.$name;

        // Also include ORCID if available
        // Consistent with buildPersonNameIdentifier(): null scheme defaults to ORCID
        if (! empty($person->name_identifier)) {
            $scheme = $person->name_identifier_scheme ?? 'ORCID';
            if (strtoupper($scheme) === 'ORCID') {
                // Normalize ORCID: strip URL prefixes to get bare ID for consistent matching
                // ORCIDs may be stored as full URLs (https://orcid.org/0000-...) or bare IDs (0000-...)
                $normalizedOrcid = OrcidNormalizer::extractBareId($person->name_identifier);
                $identifiers[] = 'orcid:'.$normalizedOrcid;
            }
        }

        return $identifiers;
    }

    /**
     * Build an institution creator entry
     *
     * @return array<string, mixed>
     */
    private function buildInstitutionCreator(ResourceCreator $creator): array
    {
        /** @var Institution|null $institution */
        $institution = $creator->creatorable;

        if (! $institution instanceof Institution) {
            return [
                'name' => 'Unknown Institution',
                'nameType' => 'Organizational',
            ];
        }

        return $this->buildInstitutionCreatorData($creator, $institution);
    }

    /**
     * Build affiliations for a person or institution (delegates to trait)
     *
     * @return array<int, array<string, mixed>>|null
     */
    private function buildAffiliations(ResourceCreator|ResourceContributor $author): ?array
    {
        $affiliations = $this->transformAffiliations($author);

        return ! empty($affiliations) ? $affiliations : null;
    }

    /**
     * Build contributors array (excluding authors, including MSL labs)
     *
     * @return array<int, array<string, mixed>>|null
     */
    private function buildContributors(Resource $resource): ?array
    {
        $contributors = [];
        $fallbackOtherType = ContributorType::where('slug', 'Other')->first();

        foreach ($resource->contributors as $contributor) {
            // Check if this is an MSL Laboratory
            if ($contributor->contributorable_type === Institution::class) {
                /** @var Institution|null $institution */
                $institution = $contributor->contributorable;
                if ($institution instanceof Institution && $institution->isLaboratory()) {
                    // MSL Laboratory - add as HostingInstitution
                    $contributors[] = $this->buildMslLaboratoryContributor($contributor);

                    continue;
                }
            }

            // Regular contributor - emit one entry per role (DataCite allows only one contributorType per element)
            $types = $contributor->contributorTypes;
            if ($types->isEmpty()) {
                $types = $fallbackOtherType ? collect([$fallbackOtherType]) : collect();
            }

            // If still empty (no 'Other' type in DB), emit with hardcoded 'Other' fallback
            if ($types->isEmpty()) {
                $contributorType = 'Other';
                if ($contributor->contributorable_type === Person::class) {
                    $contributors[] = $this->buildPersonContributor($contributor, $contributorType);
                } elseif ($contributor->contributorable_type === Institution::class) {
                    $contributors[] = $this->buildInstitutionContributor($contributor, $contributorType);
                }

                continue;
            }

            foreach ($types as $type) {
                $contributorType = $type->slug ?? 'Other';

                if ($contributor->contributorable_type === Person::class) {
                    $contributors[] = $this->buildPersonContributor($contributor, $contributorType);
                } elseif ($contributor->contributorable_type === Institution::class) {
                    $contributors[] = $this->buildInstitutionContributor($contributor, $contributorType);
                }
            }
        }

        $operator = trim((string) $resource->igsnMetadata?->operator);
        if ($operator !== '' && ! collect($contributors)->contains(
            fn (array $entry): bool => $entry['contributorType'] === 'Other' && strcasecmp(trim((string) $entry['name']), $operator) === 0,
        )) {
            $contributors[] = ['name' => $operator, 'contributorType' => 'Other'];
        }

        return $contributors !== [] ? $contributors : null;
    }

    /**
     * Build MSL Laboratory contributor
     *
     * @return array<string, mixed>
     */
    private function buildMslLaboratoryContributor(ResourceContributor $contributor): array
    {
        /** @var Institution|null $institution */
        $institution = $contributor->contributorable;

        if (! $institution instanceof Institution) {
            return [
                'name' => 'Unknown Laboratory',
                'nameType' => 'Organizational',
                'contributorType' => 'HostingInstitution',
            ];
        }

        $contributorData = [
            'name' => $institution->name ?? 'Unknown Laboratory',
            'nameType' => 'Organizational',
            'contributorType' => 'HostingInstitution',
        ];

        // Add laboratory identifier if available
        if ($institution->name_identifier) {
            $contributorData['nameIdentifiers'] = [
                [
                    'nameIdentifier' => $institution->name_identifier,
                    'nameIdentifierScheme' => $institution->name_identifier_scheme ?? 'labid',
                ],
            ];
        }

        // Add affiliations
        if ($affiliations = $this->buildAffiliations($contributor)) {
            $contributorData['affiliation'] = $affiliations;
        }

        return $contributorData;
    }

    /**
     * Build a person contributor entry
     *
     * @return array<string, mixed>
     */
    private function buildPersonContributor(ResourceContributor $contributor, string $contributorType): array
    {
        /** @var Person|null $person */
        $person = $contributor->contributorable;

        if (! $person instanceof Person) {
            return [
                'name' => 'Unknown',
                'nameType' => 'Personal',
                'contributorType' => $contributorType,
            ];
        }

        return $this->buildPersonContributorData($contributor, $person, $contributorType);
    }

    /**
     * Build an institution contributor entry
     *
     * @return array<string, mixed>
     */
    private function buildInstitutionContributor(ResourceContributor $contributor, string $contributorType): array
    {
        /** @var Institution|null $institution */
        $institution = $contributor->contributorable;

        if (! $institution instanceof Institution) {
            return [
                'name' => 'Unknown Institution',
                'nameType' => 'Organizational',
                'contributorType' => $contributorType,
            ];
        }

        return $this->buildInstitutionContributorData($contributor, $institution, $contributorType);
    }

    /**
     * Build subjects array from subjects table
     *
     * @return array<int, array<string, mixed>>|null
     */
    private function buildSubjects(Resource $resource): ?array
    {
        $subjects = [];

        foreach ($resource->subjects as $subject) {
            $language = trim((string) $subject->language);
            $subjectData = [
                'subject' => $this->dataCiteSubjectValue($subject),
                'lang' => $language !== '' ? $language : 'en',
            ];

            if ($subject->subject_scheme) {
                $subjectData['subjectScheme'] = $subject->subject_scheme;
            }

            if ($subject->scheme_uri) {
                $subjectData['schemeUri'] = $subject->scheme_uri;
            }

            if ($subject->value_uri) {
                $subjectData['valueUri'] = $subject->value_uri;
            }

            if ($subject->classification_code !== null && $subject->classification_code !== '') {
                $subjectData['classificationCode'] = $subject->classification_code;
            }

            $subjects[] = $subjectData;
        }

        return ! empty($subjects) ? $subjects : null;
    }

    /**
     * Build descriptions array
     *
     * @return array<int, array<string, mixed>>|null
     */
    private function buildDescriptions(Resource $resource, bool $serializeForDataCite): ?array
    {
        $descriptions = [];

        foreach ($resource->descriptions as $description) {
            $descriptionData = [
                'description' => $serializeForDataCite
                    ? $this->dataCiteDescriptionMapper()->toJsonValue($description->value)
                    : $description->value,
                'descriptionType' => $description->descriptionType->slug ?? 'Other',
            ];

            $descriptionLanguage = LanguageTag::validOrNull($description->language);

            if ($descriptionLanguage !== null) {
                $descriptionData['lang'] = $descriptionLanguage;
            }

            $descriptions[] = $descriptionData;
        }

        foreach ($this->igsnLocationDescriptions($resource) as $text) {
            $entry = [
                'description' => $serializeForDataCite ? $this->dataCiteDescriptionMapper()->toJsonValue($text) : $text,
                'descriptionType' => 'Other',
            ];
            if (! collect($descriptions)->contains(fn (array $description): bool => $description['descriptionType'] === 'Other' && $description['description'] === $entry['description'])) {
                $descriptions[] = $entry;
            }
        }

        $methodDescription = $this->igsnCollectionMethodDescription($resource);
        if ($methodDescription !== null) {
            $descriptions[] = [
                'description' => $serializeForDataCite ? $this->dataCiteDescriptionMapper()->toJsonValue($methodDescription) : $methodDescription,
                'descriptionType' => 'Methods',
            ];
        }

        foreach ($this->igsnCsvDescriptions($resource) as $text) {
            $descriptions[] = [
                'description' => $serializeForDataCite ? $this->dataCiteDescriptionMapper()->toJsonValue($text) : $text,
                'descriptionType' => 'Other',
            ];
        }

        return ! empty($descriptions) ? $descriptions : null;
    }

    /**
     * Build dates array
     *
     * @return array<int, array<string, mixed>>|null
     */
    private function buildDates(Resource $resource): ?array
    {
        $dates = [];

        foreach ($resource->dates as $date) {
            // Skip if no date type (should not happen in normal usage)
            // @phpstan-ignore booleanNot.alwaysFalse
            if (! $date->dateType) {
                continue;
            }

            // Format date value using shared trait method
            $dateValue = $this->formatDateValue($date);

            // Skip dates where no value could be determined
            if ($dateValue === null) {
                continue;
            }

            $dateData = [
                'dateType' => $date->dateType->name,
                'date' => $dateValue,
            ];

            // Add date information if available
            $information = $this->dateInformation($resource, $date);
            if ($information !== null && $information !== '') {
                $dateData['dateInformation'] = $information;
            }

            $dates[] = $dateData;
        }

        $knownCoverageValues = array_fill_keys(array_map(
            static fn (array $date): string => $date['dateType'] === 'Coverage' ? $date['date'] : '',
            $dates,
        ), true);

        foreach ($resource->geoLocations as $geoLocation) {
            $dateValue = app(TemporalCoverageValueService::class)->toDataCiteValue([
                'startDate' => $geoLocation->start_date,
                'endDate' => $geoLocation->end_date,
                'startTime' => $geoLocation->start_time,
                'endTime' => $geoLocation->end_time,
                'timezone' => $geoLocation->timezone,
                'temporalMode' => $geoLocation->temporal_mode,
            ]);

            if ($dateValue === null || isset($knownCoverageValues[$dateValue])) {
                continue;
            }

            $dates[] = ['dateType' => 'Coverage', 'date' => $dateValue];
            $knownCoverageValues[$dateValue] = true;
        }

        return ! empty($dates) ? $dates : null;
    }

    /**
     * Build rights list from resource-right statements.
     *
     * Linked rows export the trusted catalog values. Unresolved rows export the
     * raw DataCite values that were imported. This lets a curator delay SPDX
     * enrichment without losing a valid `rightsList` in downstream exports.
     *
     * @return array<int, array<string, string>>|null
     */
    private function buildRightsList(Resource $resource): ?array
    {
        $rightsList = [];

        $resourceRights = $resource->resourceRights
            ->sortBy('id')
            ->values();

        foreach ($resourceRights as $resourceRight) {
            $right = $resourceRight->right;

            if ($right instanceof Right) {
                $rightsText = $right->name;
                $rightsUri = $right->uri ?? $resourceRight->rights_uri;
                $isSpdxRight = CustomRightCatalogService::isSpdxRight($right);
                $rightsIdentifier = $isSpdxRight ? $right->identifier : null;
                $identifierScheme = $isSpdxRight ? SpdxLicenseLookup::RIGHTS_IDENTIFIER_SCHEME : null;
                $schemeUri = $isSpdxRight ? ($right->scheme_uri ?? $resourceRight->scheme_uri) : null;
            } else {
                $rightsText = $resourceRight->rights_text;
                $rightsUri = $resourceRight->rights_uri;
                $rightsIdentifier = $resourceRight->rights_identifier;
                $identifierScheme = $resourceRight->rights_identifier_scheme;
                $schemeUri = $resourceRight->scheme_uri;
            }

            $exportedRightsText = $rightsText;
            if ($exportedRightsText === null || trim($exportedRightsText) === '') {
                $exportedRightsText = $rightsIdentifier;
            }

            if ($exportedRightsText === null || trim($exportedRightsText) === '') {
                continue;
            }

            $rightsData = [
                'rights' => $exportedRightsText,
            ];

            if ($rightsUri !== null && trim($rightsUri) !== '') {
                $rightsData['rightsUri'] = $rightsUri;
            }

            if ($rightsIdentifier !== null && trim($rightsIdentifier) !== '') {
                $rightsData['rightsIdentifier'] = $rightsIdentifier;

                if ($identifierScheme !== null && trim($identifierScheme) !== '') {
                    $rightsData['rightsIdentifierScheme'] = $identifierScheme;
                }

                if ($schemeUri !== null && trim($schemeUri) !== '') {
                    $rightsData['schemeUri'] = $schemeUri;
                }
            }

            $language = $resourceRight->language ?? $resource->language?->code;
            if ($language !== null && trim($language) !== '') {
                $rightsData['lang'] = $language;
            }

            $rightsList[] = $rightsData;
        }

        $accessLevel = app(ResourceAccessLevelResolverService::class)->resolve($resource);
        if ($accessLevel !== null) {
            $accessUri = $accessLevel->coarUri();
            $alreadyPresent = collect($rightsList)->contains(
                static fn (array $rights): bool => isset($rights['rightsUri'])
                    && strcasecmp(
                        preg_replace('#^https://#i', 'http://', $rights['rightsUri']) ?? '',
                        $accessUri,
                    ) === 0,
            );

            if (! $alreadyPresent) {
                $rightsList[] = [
                    'rights' => $accessLevel->label(),
                    'rightsUri' => $accessUri,
                    'rightsIdentifier' => $accessLevel->coarIdentifier(),
                    'rightsIdentifierScheme' => AccessLevel::coarScheme(),
                    'schemeUri' => AccessLevel::coarSchemeUri(),
                ];
            }
        }

        return ! empty($rightsList) ? $rightsList : null;
    }

    /**
     * Build geo locations from geoLocations table
     *
     * @return array<int, array<string, mixed>>|null
     */
    private function buildGeoLocations(Resource $resource): ?array
    {
        $geoLocationsData = [];

        foreach ($resource->geoLocations as $geoLocation) {
            $geoLocationData = [];

            // Add place name
            if ($geoLocation->place) {
                $geoLocationData['geoLocationPlace'] = $geoLocation->place;
            }

            // Add point if available
            if ($point = $this->transformGeoLocationPoint($geoLocation)) {
                $geoLocationData['geoLocationPoint'] = $point;
            }

            // Add bounding box if available
            if ($box = $this->transformGeoLocationBox($geoLocation)) {
                $geoLocationData['geoLocationBox'] = $box;
            }

            // Add polygons if available
            if ($geoLocation->hasPolygon()) {
                if ($polygon = $this->transformGeoLocationPolygon($geoLocation)) {
                    $geoLocationData['geoLocationPolygon'] = $polygon;
                }
            }

            // Add lines as polygons (DataCite has no native line element)
            if ($geoLocation->hasLine()) {
                if ($lineAsPolygon = $this->transformGeoLocationLine($geoLocation)) {
                    $geoLocationData['geoLocationPolygon'] = $lineAsPolygon;
                }
            }

            if (! empty($geoLocationData)) {
                $geoLocationsData[] = $geoLocationData;
            }
        }

        return ! empty($geoLocationsData) ? $geoLocationsData : null;
    }

    /**
     * Build alternate identifiers array.
     *
     * Exports AlternateIdentifier records associated with the resource.
     * For IGSN resources, this includes:
     * - 'name' field with type "Local accession number"
     * - 'sample_other_names' field with type "Local sample name"
     *
     * @return array<int, array{alternateIdentifier: string, alternateIdentifierType: string}>|null
     *
     * @see https://github.com/McNamara84/ernie/issues/465
     */
    private function buildAlternateIdentifiers(Resource $resource): ?array
    {
        if ($resource->alternateIdentifiers->isEmpty()) {
            return null;
        }

        $alternateIdentifiers = [];

        foreach ($resource->alternateIdentifiers as $altId) {
            $alternateIdentifiers[] = [
                'alternateIdentifier' => $altId->value,
                'alternateIdentifierType' => $altId->type,
            ];
        }

        return $alternateIdentifiers;
    }

    /**
     * Build related identifiers array
     *
     * Includes both manually added related identifiers and
     * PID4INST instrument PIDs (as relationType="IsCollectedBy").
     *
     * @return array<int, array<string, mixed>>|null
     */
    private function buildRelatedIdentifiers(Resource $resource, bool $resolveIgsnParent, ?string $registrationParent, bool $registrationPreview): ?array
    {
        $relatedIdentifiers = [];
        $relationships = app(IgsnParentExportService::class)->relationships($resource, $registrationParent, $registrationPreview, $resolveIgsnParent);
        $parent = $relationships['parent'];
        if ($parent !== null) {
            $relatedIdentifiers[] = [
                'relatedIdentifier' => $parent['identifier'],
                'relatedIdentifierType' => $parent['type'],
                'relationType' => 'IsPartOf',
                'resourceTypeGeneral' => 'PhysicalObject',
            ];
        }

        foreach ($relationships['related'] as $relatedIdentifier) {
            $relatedData = [
                'relatedIdentifier' => $relatedIdentifier->identifier,
                'relatedIdentifierType' => $relatedIdentifier->identifierType->name ?? 'DOI',
                // DataCite expects PascalCase values like "IsCitedBy" not "Is Cited By"
                'relationType' => $relatedIdentifier->relationType->slug ?? 'References',
            ];

            // Add resource type general if available
            if ($relatedIdentifier->resource_type_general) {
                $relatedData['resourceTypeGeneral'] = $relatedIdentifier->resource_type_general;
            }

            if ($relatedIdentifier->related_metadata_scheme) {
                $relatedData['relatedMetadataScheme'] = $relatedIdentifier->related_metadata_scheme;
            }

            if ($relatedIdentifier->scheme_uri) {
                $relatedData['schemeUri'] = $relatedIdentifier->scheme_uri;
            }

            if ($relatedIdentifier->scheme_type) {
                $relatedData['schemeType'] = $relatedIdentifier->scheme_type;
            }

            // Add relationTypeInformation if available (DataCite 4.7, property 12.g)
            if ($relatedIdentifier->relation_type_information !== null && $relatedIdentifier->relation_type_information !== '') {
                $relatedData['relationTypeInformation'] = $relatedIdentifier->relation_type_information;
            }

            $relatedIdentifiers[] = $relatedData;
        }

        // Append instrument PIDs as relatedIdentifiers with relationType="IsCollectedBy"
        foreach ($resource->instruments as $instrument) {
            $relatedIdentifiers[] = [
                'relatedIdentifier' => $instrument->instrument_pid,
                'relatedIdentifierType' => $instrument->instrument_pid_type,
                'relationType' => 'IsCollectedBy',
                'resourceTypeGeneral' => 'Instrument',
            ];
        }

        return ! empty($relatedIdentifiers) ? $relatedIdentifiers : null;
    }

    /**
     * Build relatedItems array (DataCite 4.7, property 22 — optional).
     *
     * Each relatedItem carries inline citation metadata (titles, creators,
     * publisher, volume, issue, pages, …).
     *
     * @return array<int, array<string, mixed>>|null
     */
    private function buildRelatedItems(Resource $resource): ?array
    {
        if ($resource->relatedItems->isEmpty()) {
            return null;
        }

        $result = [];
        foreach ($resource->relatedItems as $item) {
            $data = [
                'relatedItemType' => $item->related_item_type,
                'relationType' => $item->relationType->slug ?? 'References',
                'titles' => $item->titles->map(fn ($t): array => array_filter([
                    'title' => $t->title,
                    'titleType' => $t->title_type === 'MainTitle' ? null : $t->title_type,
                ], fn ($v) => $v !== null))->all(),
            ];

            if (is_string($item->relation_type_information) && $item->relation_type_information !== '') {
                $data['relationTypeInformation'] = $item->relation_type_information;
            }

            if (is_string($item->identifier) && $item->identifier !== ''
                && is_string($item->identifier_type) && $item->identifier_type !== ''
            ) {
                $idEntry = [
                    'relatedItemIdentifier' => $item->identifier,
                    'relatedItemIdentifierType' => $item->identifier_type,
                ];
                // DataCite 4.7 relatedItemIdentifier may carry optional
                // metadata-scheme attributes. Emit them when stored so the
                // payload round-trips through DataCite JSON imports/exports.
                if (is_string($item->related_metadata_scheme) && $item->related_metadata_scheme !== '') {
                    $idEntry['relatedMetadataScheme'] = $item->related_metadata_scheme;
                }
                if (is_string($item->scheme_uri) && $item->scheme_uri !== '') {
                    $idEntry['schemeUri'] = $item->scheme_uri;
                }
                if (is_string($item->scheme_type) && $item->scheme_type !== '') {
                    $idEntry['schemeType'] = $item->scheme_type;
                }
                $data['relatedItemIdentifier'] = $idEntry;
            }

            if ($item->creators->isNotEmpty()) {
                $data['creators'] = $item->creators->map(fn ($c): array => $this->buildRelatedItemPerson($c))->all();
            }
            if ($item->contributors->isNotEmpty()) {
                $data['contributors'] = $item->contributors->map(function ($c): array {
                    $arr = $this->buildRelatedItemPerson($c);
                    $arr['contributorType'] = $c->contributor_type;

                    return $arr;
                })->all();
            }

            if ($item->publication_year !== null) {
                $data['publicationYear'] = (string) $item->publication_year;
            }

            foreach (['volume', 'issue', 'number', 'publisher', 'edition', 'first_page', 'last_page'] as $field) {
                $value = $item->{$field};
                if (is_string($value) && $value !== '') {
                    $key = match ($field) {
                        'first_page' => 'firstPage',
                        'last_page' => 'lastPage',
                        default => $field,
                    };
                    $data[$key] = $value;
                }
            }
            if (is_string($item->number_type) && $item->number_type !== '' && isset($data['number'])) {
                $data['numberType'] = $item->number_type;
            }

            $result[] = $data;
        }

        return $result;
    }

    /**
     * Build a person entry (creator/contributor) for a related item.
     *
     * @param  RelatedItemCreator|RelatedItemContributor  $person
     * @return array<string, mixed>
     */
    private function buildRelatedItemPerson($person): array
    {
        $data = [
            'name' => $person->name,
            'nameType' => $person->name_type,
        ];

        if (is_string($person->given_name) && $person->given_name !== '') {
            $data['givenName'] = $person->given_name;
        }
        if (is_string($person->family_name) && $person->family_name !== '') {
            $data['familyName'] = $person->family_name;
        }

        return $data;
    }

    /**
     * Build funding references array
     *
     * @return array<int, array<string, mixed>>|null
     */
    private function buildFundingReferences(Resource $resource): ?array
    {
        $fundingReferences = [];

        foreach ($resource->fundingReferences as $funding) {
            $fundingReferences[] = $this->transformFundingReference($funding);
        }

        return ! empty($fundingReferences) ? $fundingReferences : null;
    }

    /**
     * Build sizes array
     *
     * DataCite sizes is a simple array of strings (e.g., "3 m", "87 mm").
     *
     * @return list<string>|null
     */
    private function buildSizes(Resource $resource): ?array
    {
        if ($resource->sizes->isEmpty()) {
            return null;
        }

        $sizes = [];

        foreach ($resource->sizes as $size) {
            $exportString = $size->export_string;
            if ($exportString !== '') {
                $sizes[] = $exportString;
            }
        }

        return $sizes !== [] ? $sizes : null;
    }

    /**
     * Build formats array.
     *
     * DataCite formats is a simple array of strings (e.g., "text/csv",
     * "application/zip").
     *
     * @return list<string>|null
     */
    private function buildFormats(Resource $resource): ?array
    {
        if ($resource->formats->isEmpty()) {
            return null;
        }

        $formats = [];

        foreach ($resource->formats as $format) {
            $value = SizeFormatFormatNormalizerService::normalize($format->value);
            if ($value !== '') {
                $formats[] = $value;
            }
        }

        return $formats !== [] ? array_values(array_unique($formats)) : null;
    }
}
