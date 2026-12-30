<?php

declare(strict_types=1);

namespace App\Services\Traits;

use App\Models\Affiliation;
use App\Models\Description;
use App\Models\FundingReference;
use App\Models\GeoLocation;
use App\Models\Institution;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\ResourceDate;
use App\Models\Subject;
use App\Models\Title;
use App\Services\DataCite\Mapping\DataCiteDescriptionMappingService;
use App\Services\DataCite\Mapping\DataCiteFundingReferenceMappingService;
use App\Services\DataCite\Mapping\DataCitePartyMappingService;
use App\Services\DescriptionFormattingService;
use App\Support\IgsnCsvDataCiteMapping;
use App\Support\LanguageTag;
use App\Support\SubjectBreadcrumbPath;
use Illuminate\Support\Str;

/**
 * Shared helper methods for DataCite XML and JSON exporters.
 *
 * This trait consolidates ~350 lines of duplicated code between
 * DataCiteXmlExporter and DataCiteJsonExporter.
 */
trait DataCiteExporterHelpers
{
    /**
     * Fallback order: valid Title.language, Resource.language, then English for IGSN exports.
     * A translated title is in another language than the resource, so it stays without a language.
     */
    protected function titleLanguage(Title $title, Resource $resource): ?string
    {
        $language = LanguageTag::validOrNull($title->language);
        if ($language !== null || Str::kebab((string) $title->titleType?->slug) === 'translated-title') {
            return $language;
        }

        return LanguageTag::validOrNull($resource->language?->code)
            ?? ($resource->igsnMetadata ? 'en' : null);
    }

    /** @return list<array{subject: string, lang: string, subjectScheme?: string, schemeUri?: string, valueUri?: string, classificationCode?: string}> */
    protected function dataCiteSubjects(Resource $resource): array
    {
        $subjects = [];

        foreach ($resource->subjects as $subject) {
            $language = trim((string) $subject->language);
            $entry = [
                'subject' => $this->dataCiteSubjectValue($subject),
                'lang' => $language !== '' ? $language : 'en',
            ];

            if ($subject->subject_scheme) {
                $entry['subjectScheme'] = $subject->subject_scheme;
            }
            if ($subject->scheme_uri) {
                $entry['schemeUri'] = $subject->scheme_uri;
            }
            if ($subject->value_uri) {
                $entry['valueUri'] = $subject->value_uri;
            }
            if ($subject->classification_code !== null && $subject->classification_code !== '') {
                $entry['classificationCode'] = $subject->classification_code;
            }

            $subjects[] = $entry;
        }

        foreach ($this->igsnSubjects($resource) as $subject) {
            // JSON object keys can come back in a different order from MySQL.
            $entry = ['subject' => $subject['subject'], 'lang' => $subject['lang']];
            if (isset($subject['valueUri'])) {
                $entry['valueUri'] = $subject['valueUri'];
            }
            if (! in_array($entry, $subjects, true)) {
                $subjects[] = $entry;
            }
        }

        return $subjects;
    }

    /** @return list<array{subject: string, lang: 'en', valueUri?: string}> */
    private function igsnSubjects(Resource $resource): array
    {
        $metadata = $resource->igsnMetadata;
        if ($metadata === null || ! $resource->isIgsn()) {
            return [];
        }

        // Only the original CSV mapping preserves multiple materials, spelling and ODM2 URIs.
        $subjects = $metadata->datacite_csv_metadata['subjects'] ?? [];
        if ($subjects !== []) {
            return $subjects;
        }

        // Earlier imports and non-CSV samples retain the material and ordered classifications.
        foreach ([$metadata->material, ...$resource->igsnClassifications->pluck('value')] as $value) {
            foreach (explode(';', (string) $value) as $token) {
                if (! IgsnCsvDataCiteMapping::isMissing($token)) {
                    $subjects[] = ['subject' => trim($token), 'lang' => 'en'];
                }
            }
        }

        return $subjects;
    }

    protected function dataCiteSubjectValue(Subject $subject): string
    {
        $isUnresolvedControlledSubject = trim((string) $subject->subject_scheme) !== ''
            && trim((string) $subject->value_uri) === ''
            && trim((string) $subject->classification_code) === '';

        if ($isUnresolvedControlledSubject) {
            return SubjectBreadcrumbPath::normalize($subject->breadcrumb_path)
                ?? (string) $subject->value;
        }

        return (string) $subject->value;
    }

    protected function dataCiteDescriptionMapper(): DataCiteDescriptionMappingService
    {
        return app(DataCiteDescriptionMappingService::class);
    }

    protected function dataCitePartyMapper(): DataCitePartyMappingService
    {
        return app(DataCitePartyMappingService::class);
    }

    protected function dataCiteFundingReferenceMapper(): DataCiteFundingReferenceMappingService
    {
        return app(DataCiteFundingReferenceMappingService::class);
    }

    /**
     * Required relationships to eager load for DataCite export.
     *
     * @return array<int, string>
     */
    protected function getRequiredRelations(): array
    {
        return [
            'resourceType',
            'language',
            'publisher',
            'titles.titleType',
            'creators.creatorable',
            'creators.affiliations',
            'contributors.contributorable',
            'contributors.contributorTypes',
            'contributors.affiliations',
            'descriptions.descriptionType',
            'dates.dateType',
            'subjects',
            'geoLocations',
            'resourceRights.right',
            'relatedIdentifiers.identifierType',
            'relatedIdentifiers.relationType',
            'fundingReferences.funderIdentifierType',
            'alternateIdentifiers',
            'sizes',
            'formats',
            'igsnMetadata', // For IGSN-specific creator/contributor handling
            'igsnClassifications',
            'instruments', // For PID4INST instrument PIDs (IsCollectedBy)
        ];
    }

    /**
     * Format a person's name for DataCite export.
     *
     * Format: "FamilyName, GivenName" (DataCite preferred format)
     */
    protected function formatPersonName(Person $person): string
    {
        return $this->dataCitePartyMapper()->formatPersonName($person);
    }

    /**
     * Format an institution's name for DataCite export.
     */
    protected function formatInstitutionName(Institution $institution): string
    {
        return $this->dataCitePartyMapper()->formatInstitutionName($institution);
    }

    /**
     * Build name identifier data for a person (typically ORCID).
     *
     * @return array{nameIdentifier: string, nameIdentifierScheme: string, schemeUri: string}|null
     */
    protected function buildPersonNameIdentifier(Person $person): ?array
    {
        return $this->dataCitePartyMapper()->buildPersonNameIdentifier($person);
    }

    /**
     * Build name identifier data for an institution (typically ROR).
     *
     * @return array{nameIdentifier: string, nameIdentifierScheme: string, schemeUri: string}|null
     */
    protected function buildInstitutionNameIdentifier(Institution $institution): ?array
    {
        return $this->dataCitePartyMapper()->buildInstitutionNameIdentifier($institution);
    }

    /**
     * Get the scheme URI for a given identifier scheme.
     */
    protected function getSchemeUri(string $scheme): string
    {
        return $this->dataCitePartyMapper()->getSchemeUri($scheme);
    }

    /**
     * Transform an affiliation to DataCite format.
     *
     * Includes defense-in-depth:
     * - Always emits schemeUri for known identifier schemes, even if not persisted.
     * - Detects legacy records where a ROR URL was stored in the name field and
     *   attempts to resolve the correct organization name from the ROR data dump.
     *
     * @return array<string, string|null>
     */
    protected function transformAffiliation(Affiliation $affiliation): array
    {
        return $this->dataCitePartyMapper()->transformAffiliation($affiliation);
    }

    /**
     * Transform all affiliations for a creator or contributor.
     *
     * @return array<int, array<string, string|null>>
     */
    protected function transformAffiliations(ResourceCreator|ResourceContributor $author): array
    {
        return $this->dataCitePartyMapper()->transformAffiliations($author);
    }

    /**
     * Format a date value according to DataCite schema.
     *
     * - Single date: use date_value or start_date
     * - Closed range: start_date/end_date
     * - Open-ended range: exported as single date (DataCite doesn't support trailing slash)
     */
    protected function formatDateValue(ResourceDate $date): ?string
    {
        if ($date->isRange()) {
            // Closed range with both dates
            return $date->start_date.'/'.$date->end_date;
        }

        if ($date->isOpenEndedRange()) {
            // Open-ended range - exported as single date
            return $date->start_date;
        }

        // Single date
        $value = $date->date_value ?? $date->start_date;

        return $value !== null && $value !== '' ? $value : null;
    }

    protected function dateInformation(Resource $resource, ResourceDate $date): ?string
    {
        $information = $date->date_information;
        if ($resource->igsnMetadata?->csv_filename !== null && $date->isCollected() && $date->isOpenEndedRange()) {
            return implode('; ', array_unique(array_filter([$information, 'Collection ongoing'])));
        }

        return $information;
    }

    protected function igsnCollectionMethodDescription(Resource $resource): ?string
    {
        $storedText = $resource->igsnMetadata?->collection_method_description;
        if ($storedText === null) {
            return null;
        }

        $text = app(DescriptionFormattingService::class)->formatForStorage($storedText)['plainText'];
        if ($text === '') {
            return null;
        }

        $mapper = $this->dataCiteDescriptionMapper();
        $segments = $mapper->segments($text);
        $alreadyIncluded = $resource->descriptions->contains(
            static fn (Description $description): bool => $description->descriptionType->slug === 'Methods'
                && $mapper->segments($description->value) === $segments,
        );

        return $alreadyIncluded ? null : $text;
    }

    protected function igsnSamplePurposeDescription(Resource $resource): ?string
    {
        $metadata = $resource->igsnMetadata;
        if ($metadata === null || ! $resource->isIgsn()
            || ($metadata->datacite_csv_metadata === null && trim((string) $metadata->csv_filename) === '')) {
            return null;
        }

        $purpose = trim((string) $metadata->sample_purpose);
        if (IgsnCsvDataCiteMapping::isMissing($purpose)) {
            return null;
        }

        $text = 'Sample Purpose: '.$purpose;
        $mapper = $this->dataCiteDescriptionMapper();
        $segments = $mapper->segments($text);
        $alreadyIncluded = $resource->descriptions->contains(
            static fn (Description $description): bool => $description->descriptionType->slug === 'Other'
                && LanguageTag::validOrNull($description->language) === 'en'
                && $mapper->segments($description->value) === $segments,
        );

        return $alreadyIncluded ? null : $text;
    }

    /** @return list<array{description: string, descriptionType: 'Other', lang?: 'en'}> */
    protected function igsnCsvDescriptions(Resource $resource): array
    {
        $descriptions = $resource->igsnMetadata?->description_json['datacite_descriptions'] ?? null;
        if (! is_array($descriptions)) {
            return [];
        }

        $coreSection = $resource->hasCoreSectionCsvDescriptions();
        $entries = [];
        foreach ($descriptions as $text) {
            if (is_string($text) && trim($text) !== '') {
                $entry = ['description' => $text, 'descriptionType' => 'Other'];
                if ($coreSection) {
                    $entry['lang'] = 'en';
                }
                $entries[] = $entry;
            }
        }

        return $entries;
    }

    /** @return list<string> */
    protected function igsnLocationDescriptions(Resource $resource): array
    {
        if ($resource->igsnMetadata === null) {
            return [];
        }

        $descriptions = $resource->geoLocations->pluck('location_description')
            ->map(static fn (?string $value): string => trim((string) $value))
            ->filter(static fn (string $value): bool => $value !== '')
            ->unique()->map(static fn (string $value): string => 'location_description: '.$value);

        return array_values($descriptions->all());
    }

    /**
     * Transform a GeoLocation point to DataCite format.
     *
     * Note: Coordinates must be floats for DataCite JSON schema.
     * Laravel's decimal cast returns strings, so we explicitly cast to float.
     *
     * @return array{pointLongitude: float, pointLatitude: float}|null
     */
    protected function transformGeoLocationPoint(GeoLocation $geoLocation): ?array
    {
        if ($geoLocation->point_longitude === null || $geoLocation->point_latitude === null) {
            return null;
        }

        return [
            'pointLongitude' => (float) $geoLocation->point_longitude,
            'pointLatitude' => (float) $geoLocation->point_latitude,
        ];
    }

    /**
     * Transform a GeoLocation box to DataCite format.
     *
     * Note: Coordinates must be floats for DataCite JSON schema.
     * Laravel's decimal cast returns strings, so we explicitly cast to float.
     *
     * @return array{westBoundLongitude: float, eastBoundLongitude: float, southBoundLatitude: float, northBoundLatitude: float}|null
     */
    protected function transformGeoLocationBox(GeoLocation $geoLocation): ?array
    {
        if ($geoLocation->west_bound_longitude === null ||
            $geoLocation->east_bound_longitude === null ||
            $geoLocation->south_bound_latitude === null ||
            $geoLocation->north_bound_latitude === null) {
            return null;
        }

        return [
            'westBoundLongitude' => (float) $geoLocation->west_bound_longitude,
            'eastBoundLongitude' => (float) $geoLocation->east_bound_longitude,
            'southBoundLatitude' => (float) $geoLocation->south_bound_latitude,
            'northBoundLatitude' => (float) $geoLocation->north_bound_latitude,
        ];
    }

    /**
     * Transform a GeoLocation polygon to DataCite format.
     *
     * Uses the polygon_points JSON column from geo_locations table,
     * which stores an array of {longitude, latitude} points.
     *
     * Note: Coordinates must be floats for DataCite JSON schema.
     *
     * @return list<array{polygonPoint?: array{pointLongitude: float, pointLatitude: float}, inPolygonPoint?: array{pointLongitude: float, pointLatitude: float}}>|null
     */
    protected function transformGeoLocationPolygon(GeoLocation $geoLocation): ?array
    {
        $points = $geoLocation->polygon_points;

        if ($points === null || count($points) < 3) {
            return null;
        }

        $firstPoint = $points[0];
        $lastPoint = $points[array_key_last($points)];
        if ((float) $firstPoint['longitude'] !== (float) $lastPoint['longitude']
            || (float) $firstPoint['latitude'] !== (float) $lastPoint['latitude']) {
            $points[] = $firstPoint;
        }

        $polygon = array_values(array_map(fn (array $point) => [
            'polygonPoint' => [
                'pointLongitude' => (float) $point['longitude'],
                'pointLatitude' => (float) $point['latitude'],
            ],
        ], $points));

        // Check for in-polygon-point from geo_locations columns
        if ($geoLocation->in_polygon_point_longitude !== null && $geoLocation->in_polygon_point_latitude !== null) {
            $polygon[] = [
                'inPolygonPoint' => [
                    'pointLongitude' => (float) $geoLocation->in_polygon_point_longitude,
                    'pointLatitude' => (float) $geoLocation->in_polygon_point_latitude,
                ],
            ];
        }

        return $polygon;
    }

    /**
     * Convert line points to a thin polygon for DataCite export.
     *
     * Since DataCite has no native line element, lines are exported as thin polygons.
     * A minimal latitude offset (~0.00000001°) is applied to the return path to create
     * a valid closed polygon with near-zero area.
     *
     * Example: Line A→B→C becomes polygon A→B→C→C'→B'→A where primed points
     * have a small latitude offset.
     *
     * @param  array<int, array{longitude: float, latitude: float}>  $linePoints
     * @return array<int, array{longitude: float, latitude: float}>
     */
    protected function convertLineToPolygonPoints(array $linePoints): array
    {
        if (count($linePoints) < 2) {
            return $linePoints;
        }

        $offset = 0.00000001;
        $result = $linePoints;

        // Add return path in reverse order with a minimal latitude offset
        $reversed = array_reverse($linePoints);

        // Skip the first reversed point (= last forward point) to avoid duplication
        for ($i = 1, $count = count($reversed); $i < $count; $i++) {
            $lat = $reversed[$i]['latitude'];

            // Choose offset direction to stay within valid [-90, 90] range
            $adjustedLat = ($lat + $offset > 90.0)
                ? $lat - $offset
                : $lat + $offset;

            $result[] = [
                'longitude' => $reversed[$i]['longitude'],
                'latitude' => $adjustedLat,
            ];
        }

        // Close the polygon: last point = first point
        $result[] = $linePoints[0];

        return $result;
    }

    /**
     * Transform a GeoLocation line to DataCite polygon format.
     *
     * Converts line points to a thin polygon and delegates to polygon format.
     *
     * @return list<array{polygonPoint: array{pointLongitude: float, pointLatitude: float}}>|null
     */
    protected function transformGeoLocationLine(GeoLocation $geoLocation): ?array
    {
        $points = $geoLocation->polygon_points;

        if ($points === null || count($points) < 2) {
            return null;
        }

        $polygonPoints = $this->convertLineToPolygonPoints($points);

        return array_values(array_map(fn (array $point) => [
            'polygonPoint' => [
                'pointLongitude' => (float) $point['longitude'],
                'pointLatitude' => (float) $point['latitude'],
            ],
        ], $polygonPoints));
    }

    /**
     * Transform a funding reference to DataCite format.
     *
     * @return array<string, mixed>
     */
    protected function transformFundingReference(FundingReference $funding): array
    {
        return $this->dataCiteFundingReferenceMapper()->toArray($funding);
    }

    /**
     * Build creator data structure from a Person for DataCite format.
     *
     * Accepts both ResourceCreator and ResourceContributor to support
     * exporting contributors as creators for IGSN resources.
     *
     * @return array<string, mixed>
     */
    protected function buildPersonCreatorData(ResourceCreator|ResourceContributor $author, Person $person): array
    {
        return $this->dataCitePartyMapper()->buildPersonCreatorData($author, $person);
    }

    /**
     * Build creator data structure from an Institution for DataCite format.
     *
     * Accepts both ResourceCreator and ResourceContributor to support
     * exporting contributors as creators for IGSN resources.
     *
     * @return array<string, mixed>
     */
    protected function buildInstitutionCreatorData(ResourceCreator|ResourceContributor $author, Institution $institution): array
    {
        return $this->dataCitePartyMapper()->buildInstitutionCreatorData($author, $institution);
    }

    /**
     * Build contributor data structure from a Person for DataCite format.
     *
     * @return array<string, mixed>
     */
    protected function buildPersonContributorData(ResourceContributor $contributor, Person $person, ?string $contributorType = null): array
    {
        return $this->dataCitePartyMapper()->buildPersonContributorData($contributor, $person, $contributorType);
    }

    /**
     * Build contributor data structure from an Institution for DataCite format.
     *
     * @return array<string, mixed>
     */
    protected function buildInstitutionContributorData(ResourceContributor $contributor, Institution $institution, ?string $contributorType = null): array
    {
        return $this->dataCitePartyMapper()->buildInstitutionContributorData($contributor, $institution, $contributorType);
    }
}
