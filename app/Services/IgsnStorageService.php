<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\AccessLevel;
use App\Models\AlternateIdentifier;
use App\Models\ContributorType;
use App\Models\DateType;
use App\Models\FunderIdentifierType;
use App\Models\FundingReference;
use App\Models\IdentifierType;
use App\Models\IgsnClassification;
use App\Models\IgsnGeologicalAge;
use App\Models\IgsnGeologicalUnit;
use App\Models\IgsnMetadata;
use App\Models\Person;
use App\Models\Publisher;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceDate;
use App\Models\ResourceType;
use App\Models\Size;
use App\Models\Title;
use App\Models\TitleType;
use App\Services\Entities\PersonService;
use App\Services\GeoLocations\GeoLocationWriterService;
use App\Services\Igsn\IgsnCollectorService;
use App\Services\Igsn\IgsnVocabularyNormalizerService;
use App\Services\Igsn\WfoTaxonLookupService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use InvalidArgumentException;
use PDOException;

/**
 * Service for storing IGSN data from parsed CSV.
 *
 * Creates Resource records with type "Physical Object" and all
 * related IGSN-specific metadata.
 */
class IgsnStorageService
{
    private ?int $physicalObjectTypeId = null;

    private ?int $mainTitleTypeId = null;

    private ?int $collectedDateTypeId = null;

    private ?int $defaultPublisherId = null;

    /** @var array<string, int> */
    private array $identifierTypeIds = [];

    /** @var array<string, int> */
    private array $relationTypeIds = [];

    /** @var array<string, int> */
    private array $contributorTypeIds = [];

    /** @var array<string, int> */
    private array $funderTypeIds = [];

    /** @var array<string, int> Exact contributor inputs resolved in this batch. */
    private array $contributorIds = [];

    public function __construct(
        protected IgsnCsvParserService $parser,
        protected PersonService $personService,
        protected IgsnCollectorService $collectors,
        protected IgsnVocabularyNormalizerService $vocabularyNormalizer,
    ) {}

    /**
     * Store multiple IGSNs from parsed CSV data.
     *
     * @param  list<array<string, mixed>>  $parsedRows  Parsed CSV rows from IgsnCsvParserService
     * @param  string  $filename  Original CSV filename
     * @param  int|null  $userId  ID of the user performing the upload
     * @param  string|null  $runId  Import run responsible for retries and the final activity summary
     * @return array{created: int, errors: list<array{row: int, igsn: string, message: string}>, warnings: list<array{row: int, field: string, message: string}>}
     */
    public function storeFromCsv(array $parsedRows, string $filename, ?int $userId = null, ?string $runId = null): array
    {
        $this->loadLookupIds();
        $operationId = $runId ?? (string) Str::uuid();
        $activities = app(UserActivityService::class);
        $actor = $activities->actor($userId);

        return DB::transaction(function () use ($parsedRows, $filename, $userId, $operationId, $activities, $actor, $runId): array {
            $this->contributorIds = [];
            $created = 0;
            $errors = [];
            $warnings = [];
            $taxa = new WfoTaxonLookupService;

            foreach ($parsedRows as $row) {
                try {
                    [$resource, $rowWarnings] = DB::transaction(fn () => $this->createIgsnResource($row, $filename, $userId, $taxa));
                    array_push($warnings, ...$rowWarnings);
                    $activities->recordIgsnImport($actor, $resource, $row['title'], $operationId);
                    $created++;
                } catch (\Exception $e) {
                    // A rolled-back savepoint can invalidate newly allocated person IDs.
                    $this->contributorIds = [];
                    $dataError = $e instanceof PDOException && in_array(substr((string) $e->getCode(), 0, 2), ['22', '23'], true);
                    if ($runId !== null && ! $dataError && ! ($e instanceof InvalidArgumentException)) {
                        throw $e;
                    }

                    $igsn = (string) ($row['igsn'] ?? 'unknown');
                    Log::error('IGSN storage failed', [
                        'igsn' => $igsn,
                        'row' => $row['_row_number'] ?? 0,
                        'error' => $e->getMessage(),
                    ]);

                    $message = $e->getMessage();
                    if ($runId !== null && $dataError) {
                        $message = Resource::where('doi', $igsn)->exists()
                            ? "IGSN '{$igsn}' already exists in the database."
                            : 'The sample could not be saved because one or more values failed a database constraint.';
                    }

                    $errors[] = [
                        'row' => (int) ($row['_row_number'] ?? 0),
                        'igsn' => $igsn,
                        'message' => $message,
                    ];
                }
            }

            if ($created > 0 && $runId === null) {
                $activities->summary($actor, 'IGSN CSV import', $operationId, ['created' => $created, 'failed' => count($errors)]);
            }

            return ['created' => $created, 'errors' => $errors, 'warnings' => $warnings];
        });
    }

    /**
     * Create a single IGSN Resource with all relations.
     *
     * @param  array<string, mixed>  $data  Parsed row data
     * @param  string  $filename  Original CSV filename
     * @param  int|null  $userId  User ID
     * @return array{Resource, list<array{row: int, field: string, message: string}>}
     */
    private function createIgsnResource(array $data, string $filename, ?int $userId, WfoTaxonLookupService $taxa): array
    {
        $data = $this->vocabularyNormalizer->normalizeImportData($data, $taxa);

        // Create the base Resource
        $resource = Resource::create([
            'doi' => $data['igsn'],
            'resource_type_id' => $this->physicalObjectTypeId,
            'publisher_id' => $this->defaultPublisherId,
            'created_by_user_id' => $userId,
            'access_level' => AccessLevel::fromSampleAccess(
                is_string($data['sampleAccess'] ?? null) ? $data['sampleAccess'] : null,
            ),
        ]);

        // Create main title only (name field is now stored as alternateIdentifier per Issue #465)
        $this->createTitles($resource, $data);

        // Create alternate identifiers for 'name' and 'sample_other_names' (Issue #465)
        $this->createAlternateIdentifiers($resource, $data);

        // Create IGSN metadata (1:1)
        $metadata = $this->createIgsnMetadata($resource, $data, $filename);
        $this->collectors->import($resource, $metadata, $data['_creator'] ?? []);

        // Create contributors
        $warnings = $this->createContributors($resource, $data);

        // Create geo location
        $this->createGeoLocation($resource, $data);

        // Create collection date
        $this->createCollectionDate($resource, $data);

        // Create related identifiers
        array_push($warnings, ...$this->createRelatedIdentifiers($resource, $data));

        // Create funding references
        $this->createFundingReferences($resource, $data);

        // Create size entries from parsed size/size_unit pairs
        $this->createSize($resource, $data);

        // Create IGSN-specific relations (classifications, geological ages/units)
        $this->createIgsnRelations($resource, $data);

        return [$resource, $warnings];
    }

    /**
     * Load lookup table IDs for reuse.
     */
    private function loadLookupIds(): void
    {
        $this->physicalObjectTypeId = ResourceType::where('slug', 'physical-object')->value('id');
        $this->mainTitleTypeId = TitleType::where('slug', 'MainTitle')->value('id');
        $this->collectedDateTypeId = DateType::where('slug', 'Collected')->value('id');
        $columns = ['id', 'slug', 'name'];
        $this->identifierTypeIds = $this->typeIds(IdentifierType::all($columns));
        $this->relationTypeIds = $this->typeIds(RelationType::all($columns));
        $this->contributorTypeIds = $this->typeIds(ContributorType::all($columns));
        $this->funderTypeIds = $this->typeIds(FunderIdentifierType::all($columns));

        // Always ensure the GFZ default publisher exists with all required fields.
        // This handles both the case where no default publisher exists (seeder not run)
        // and the case where an incomplete record exists from an older seed.
        $defaults = [
            'identifier' => 'https://doi.org/10.17616/R3VQ0S',
            'identifier_scheme' => 're3data',
            'scheme_uri' => 'https://re3data.org/',
            'language' => 'en',
            'is_default' => true,
        ];
        $defaultPublisher = Publisher::firstOrCreate(['name' => 'GFZ Data Services'], $defaults);
        if ($defaultPublisher->fill($defaults)->isDirty()) {
            $defaultPublisher->save();
        }

        $this->defaultPublisherId = $defaultPublisher->id;

        if ($this->physicalObjectTypeId === null) {
            throw new \RuntimeException('ResourceType "physical-object" not found. Please run seeders.');
        }

        if ($this->mainTitleTypeId === null) {
            throw new \RuntimeException('Required TitleType "MainTitle" not found. Please run seeders.');
        }
    }

    /**
     * @param  iterable<IdentifierType|RelationType|ContributorType|FunderIdentifierType>  $types
     * @return array<string, int>
     */
    private function typeIds(iterable $types): array
    {
        $ids = [];
        foreach ($types as $type) {
            $ids[strtolower($type->slug)] = $type->id;
            $ids[strtolower($type->name)] = $type->id;
        }

        return $ids;
    }

    /**
     * Create titles for the resource.
     *
     * Only creates the main title. The 'name' and 'sample_other_names' fields
     * are now stored as alternateIdentifiers per Issue #465.
     *
     * @param  array<string, mixed>  $data
     *
     * @see https://github.com/McNamara84/ernie/issues/465
     */
    private function createTitles(Resource $resource, array $data): void
    {
        // Main title from 'title' field
        Title::create([
            'resource_id' => $resource->id,
            'value' => $data['title'],
            'title_type_id' => $this->mainTitleTypeId,
        ]);
    }

    /**
     * Create alternate identifiers for the resource.
     *
     * Maps CSV fields to DataCite alternateIdentifier:
     * - 'name' → type "Local accession number"
     * - 'sample_other_names' → type "Local sample name"
     *
     * @param  array<string, mixed>  $data
     *
     * @see https://github.com/McNamara84/ernie/issues/465
     */
    private function createAlternateIdentifiers(Resource $resource, array $data): void
    {
        $identifiers = [];

        // 'name' field → "Local accession number"
        if (! empty($data['name'])) {
            $identifiers[] = [
                'resource_id' => $resource->id,
                'value' => $data['name'],
                'type' => 'Local accession number',
                'position' => count($identifiers),
            ];
        }

        // 'sample_other_names' → "Local sample name"
        $otherNames = $data['sample_other_names'] ?? [];
        if (is_array($otherNames)) {
            foreach ($otherNames as $name) {
                if (! empty($name)) {
                    $identifiers[] = [
                        'resource_id' => $resource->id,
                        'value' => $name,
                        'type' => 'Local sample name',
                        'position' => count($identifiers),
                    ];
                }
            }
        }
        AlternateIdentifier::query()->fillAndInsert($identifiers);
    }

    /**
     * Create IGSN metadata record.
     *
     * @param  array<string, mixed>  $data
     */
    private function createIgsnMetadata(Resource $resource, array $data, string $filename): IgsnMetadata
    {
        return IgsnMetadata::create([
            'resource_id' => $resource->id,
            'parent_resource_id' => null, // Set later if parent IGSN is specified
            'sample_type' => $data['sample_type'] ?? null,
            'material' => $data['material'] ?? null,
            'is_private' => ($data['is_private'] ?? '0') === '1',
            'depth_min' => is_numeric($data['depth_min'] ?? null) ? (float) $data['depth_min'] : null,
            'depth_max' => is_numeric($data['depth_max'] ?? null) ? (float) $data['depth_max'] : null,
            'depth_scale' => $data['depth_scale'] ?? null,
            'sample_purpose' => $data['sample_purpose'] ?? null,
            'collection_method' => $data['collection_method'] ?? null,
            'collection_method_description' => $data['collection_method_descr'] ?? null,
            'collection_date_precision' => $data['collection_date_precision'] ?? null,
            'cruise_field_program' => $data['cruise_field_prgrm'] ?? null,
            'platform_type' => $data['platform_type'] ?? null,
            'platform_name' => $data['platform_name'] ?? null,
            'platform_description' => $data['platform_descr'] ?? null,
            'current_archive' => $data['current_archive'] ?? null,
            'current_archive_contact' => $data['current_archive_contact'] ?? null,
            'sample_access' => $data['sampleAccess'] ?? null,
            'operator' => $data['operator'] ?? null,
            'coordinate_system' => $data['coordinate_system'] ?? null,
            'user_code' => $data['user_code'] ?? null,
            'description_json' => array_key_exists('_description_metadata', $data)
                ? $data['_description_metadata']
                : $this->parser->parseDescriptionJson($data['description'] ?? ''),
            'datacite_csv_metadata' => is_array($data['_datacite_csv_metadata'] ?? null) ? $data['_datacite_csv_metadata'] : null,
            'upload_status' => IgsnMetadata::STATUS_UPLOADED,
            'csv_filename' => $filename,
            'csv_row_number' => $data['_row_number'] ?? null,
        ]);
    }

    /**
     * Create contributors from parsed data.
     *
     * @param  array<string, mixed>  $data
     * @return list<array{row: int, field: string, message: string}>
     */
    private function createContributors(Resource $resource, array $data): array
    {
        $contributors = $data['_contributors'] ?? [];
        $warnings = [];

        foreach ($contributors as $index => $contributor) {
            $this->createContributor($resource, $contributor, $index);
            $type = strtolower($contributor['type']);
            if ($type !== 'other' && ! isset($this->contributorTypeIds[$type])) {
                $warnings[] = [
                    'row' => (int) ($data['_row_number'] ?? 0),
                    'field' => 'contributorType',
                    'message' => "Role '{$contributor['type']}' of contributor '{$contributor['name']}' is unknown and was saved as 'Other'.",
                ];
            }
        }

        return $warnings;
    }

    /**
     * Create a single contributor.
     *
     * @param  array{name: string, type: string, identifier: string|null, identifierType: string|null}  $contributor
     */
    private function createContributor(Resource $resource, array $contributor, int $position): void
    {
        // Parse name into given/family name
        $nameParts = $this->parseContributorName($contributor['name']);

        // Find contributor type
        $contributorTypeId = $this->contributorTypeIds[strtolower($contributor['type'])] ?? $this->contributorTypeIds['other'] ?? null;

        // Find or create person with name verification to prevent cross-linking
        // when CSV identifier columns are misaligned with contributor names (Issue #485)
        $key = serialize([$nameParts, $contributor['identifier']]);
        $personId = $this->contributorIds[$key] ??= $this->findPersonWithNameVerification(
            $nameParts['familyName'],
            $nameParts['givenName'],
            $contributor['identifier'],
        )->id;

        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $personId,
            'position' => $position,
        ])->contributorTypes()->sync(array_filter([$contributorTypeId]));
    }

    /**
     * Find or create a person with name verification.
     *
     * When an ORCID is provided, first verify that the ORCID-matched person
     * actually has the expected name. This prevents cross-linking when CSV
     * identifier columns are misaligned with contributor name columns.
     *
     * @return Person The matched or newly created person
     */
    private function findPersonWithNameVerification(string $familyName, ?string $givenName, ?string $orcid): Person
    {
        // 1. If ORCID provided, check if it matches a person with the correct name
        // Query without scheme filter to also catch records where scheme is NULL,
        // since PersonService::findOrCreate() searches by name_identifier without
        // scheme constraint. Name verification below prevents cross-linking.
        if (! empty($orcid)) {
            $personByOrcid = Person::where('name_identifier', $orcid)->first();

            if ($personByOrcid instanceof Person) {
                // Verify the found person matches the expected name (family + given)
                $familyMatch = mb_strtolower(trim($personByOrcid->family_name ?? ''), 'UTF-8')
                    === mb_strtolower(trim($familyName), 'UTF-8');
                $givenMatch = $givenName === null
                    || mb_strtolower(trim($personByOrcid->given_name ?? ''), 'UTF-8')
                        === mb_strtolower(trim($givenName), 'UTF-8');

                if ($familyMatch && $givenMatch) {
                    return $personByOrcid;
                }
                // ORCID found a different person → misaligned identifier, discard ORCID
                // to prevent PersonService from cross-linking via the same ORCID lookup
                $orcid = null;
            }
        }

        // 2. Use PersonService for name-based lookup (or create new person)
        // Normalize empty given name to null to avoid mismatches between '' and NULL
        $normalizedGivenName = ($givenName !== null && trim($givenName) !== '') ? $givenName : null;

        return $this->personService->findOrCreate([
            'lastName' => $familyName,
            'firstName' => $normalizedGivenName,
            'orcid' => $orcid,
        ]);
    }

    /**
     * Parse contributor name into given and family name.
     *
     * @return array{familyName: string, givenName: string|null}
     */
    private function parseContributorName(string $name): array
    {
        $name = trim($name);

        // Format: "FamilyName, GivenName"
        if (str_contains($name, ',')) {
            $parts = explode(',', $name, 2);

            return [
                'familyName' => trim($parts[0]),
                'givenName' => trim($parts[1] ?? ''),
            ];
        }

        // Format: "GivenName FamilyName" (assume last word is family name)
        $parts = explode(' ', $name);
        if (count($parts) > 1) {
            $familyName = array_pop($parts);

            return [
                'familyName' => $familyName,
                'givenName' => implode(' ', $parts),
            ];
        }

        return [
            'familyName' => $name,
            'givenName' => null,
        ];
    }

    /**
     * Create geo location from parsed data.
     *
     * @param  array<string, mixed>  $data
     */
    private function createGeoLocation(Resource $resource, array $data): void
    {
        $geo = $data['_geo_location'] ?? [];

        // Only create if we have some data
        if (! isset($geo['latitude']) && ! isset($geo['longitude'])
            && ! isset($geo['place']) && ! isset($geo['county']) && ! isset($geo['locationType']) && ! isset($geo['locationDescription'])) {
            return;
        }

        app(GeoLocationWriterService::class)->write($resource, [
            'resource_id' => $resource->id,
            'point_latitude' => $geo['latitude'] ?? null,
            'point_longitude' => $geo['longitude'] ?? null,
            'elevation' => $geo['elevation'] ?? null,
            'elevation_unit' => $geo['elevationUnit'] ?? null,
            'place' => $geo['place'] ?? null,
            'country' => $geo['country'] ?? null,
            'province' => $geo['province'] ?? null,
            'county' => $geo['county'] ?? null,
            'city' => $geo['city'] ?? null,
            'location_type' => $geo['locationType'] ?? null,
            'location_description' => $geo['locationDescription'] ?? null,
        ]);
    }

    /**
     * Create collection date from parsed data.
     *
     * @param  array<string, mixed>  $data
     */
    private function createCollectionDate(Resource $resource, array $data): void
    {
        $date = $data['_collection_date'] ?? $this->parser->collectionDateAttributes($data);
        if ($date === null) {
            return;
        }

        ResourceDate::create([
            'resource_id' => $resource->id,
            'date_type_id' => $this->collectedDateTypeId,
            ...$date,
        ]);
    }

    /**
     * Create related identifiers from parsed data.
     *
     * @param  array<string, mixed>  $data
     * @return list<array{row: int, field: string, message: string}>
     */
    private function createRelatedIdentifiers(Resource $resource, array $data): array
    {
        $identifiers = $data['_related_identifiers'] ?? [];
        $records = [];
        $warnings = [];
        foreach ($identifiers as $position => $ri) {
            $identifierTypeId = $this->identifierTypeIds[strtolower($ri['type'])] ?? null;
            $relationTypeId = $this->relationTypeIds[strtolower($ri['relationType'])] ?? null;
            if ($identifierTypeId === null || $relationTypeId === null) {
                $reason = match (true) {
                    $identifierTypeId === null => "unknown identifier type '{$ri['type']}'",
                    $ri['relationType'] === '' => 'missing relation type',
                    default => "unknown relation type '{$ri['relationType']}'",
                };
                $warnings[] = [
                    'row' => (int) ($data['_row_number'] ?? 0),
                    'field' => 'relatedIdentifier',
                    'message' => "Related identifier '{$ri['identifier']}' was omitted ({$reason}).",
                ];

                continue;
            }

            $records[] = [
                'resource_id' => $resource->id,
                'identifier' => $ri['identifier'],
                'identifier_type_id' => $identifierTypeId,
                'relation_type_id' => $relationTypeId,
                'position' => $position,
            ];
        }

        // The metadata insert already marked this new sample's hierarchy dirty.
        RelatedIdentifier::query()->fillAndInsert($records);

        return $warnings;
    }

    /**
     * Create funding references from parsed data.
     *
     * @param  array<string, mixed>  $data
     */
    private function createFundingReferences(Resource $resource, array $data): void
    {
        $funders = $data['_funding_references'] ?? [];
        $records = [];

        foreach ($funders as $funder) {
            if (empty($funder['name'])) {
                continue;
            }

            $records[] = [
                'resource_id' => $resource->id,
                'funder_name' => $funder['name'],
                'funder_identifier' => $funder['identifier'],
                'funder_identifier_type_id' => $this->funderTypeIds[strtolower($funder['identifierType'] ?? '')] ?? null,
            ];
        }
        FundingReference::query()->fillAndInsert($records);
    }

    /**
     * Create size entries from parsed size/size_unit pairs.
     *
     * Supports multiple size specifications per resource.
     * Each entry in the _sizes array is a structured array with
     * numeric_value, unit, and type.
     *
     * @param  array<string, mixed>  $data
     */
    private function createSize(Resource $resource, array $data): void
    {
        $sizes = $data['_sizes'] ?? [];

        if (! is_array($sizes)) {
            return;
        }

        $records = [];
        foreach ($sizes as $sizeEntry) {
            if (empty($sizeEntry) || ! is_array($sizeEntry)) {
                continue;
            }

            $records[] = [
                'resource_id' => $resource->id,
                'numeric_value' => is_numeric($sizeEntry['numeric_value'] ?? null) ? $sizeEntry['numeric_value'] : null,
                'unit' => $sizeEntry['unit'] ?? null,
                'type' => $sizeEntry['type'] ?? null,
            ];
        }
        Size::query()->fillAndInsert($records);
    }

    /**
     * Create IGSN-specific relations (classifications, geological ages/units).
     *
     * @param  array<string, mixed>  $data
     */
    private function createIgsnRelations(Resource $resource, array $data): void
    {
        $classificationType = $this->vocabularyNormalizer->classificationType(
            is_string($data['material'] ?? null) ? $data['material'] : null,
        );
        foreach ($data['_normalized_classifications'] as $index => $entry) {
            if (! empty($entry['value'])) {
                IgsnClassification::create([
                    'resource_id' => $resource->id,
                    'value' => $entry['value'],
                    'classification_type' => array_key_exists('classification_type', $entry) ? $entry['classification_type'] : $classificationType,
                    'position' => $index,
                    'taxon_reference' => $entry['taxon_reference'],
                ]);
            }
        }

        // Geological ages
        $ages = $data['geological_age'] ?? [];
        if (is_array($ages)) {
            foreach ($ages as $index => $value) {
                if (! empty($value)) {
                    IgsnGeologicalAge::create([
                        'resource_id' => $resource->id,
                        'value' => $value,
                        'position' => $index,
                    ]);
                }
            }
        }

        // Geological units
        $units = $data['geological_unit'] ?? [];
        if (is_array($units)) {
            foreach ($units as $index => $value) {
                if (! empty($value)) {
                    IgsnGeologicalUnit::create([
                        'resource_id' => $resource->id,
                        'value' => $value,
                        'position' => $index,
                    ]);
                }
            }
        }
    }
}
