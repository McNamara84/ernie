<?php

declare(strict_types=1);

namespace App\Services;

use App\Services\Igsn\IgsnDescriptionNormalizerService;
use App\Services\Igsn\IgsnVocabularyNormalizerService;
use App\Services\Igsn\WfoTaxonLookupService;
use App\Support\DataCiteDateNormalizer;
use App\Support\FunderIdentifierTypeDetector;
use App\Support\IgsnCsvDataCiteMapping;
use App\Support\IgsnIdentifier;
use Generator;
use Illuminate\Support\Str;
use RuntimeException;
use SplFileObject;
use stdClass;

/**
 * Service for parsing IGSN CSV files.
 *
 * Parses pipe-delimited (|) CSV files containing IGSN metadata and returns
 * structured data ready for storage. Handles multi-value fields separated
 * by semicolons (;) or commas (,).
 *
 * @phpstan-import-type DescriptionGroups from IgsnDescriptionNormalizerService
 *
 * @phpstan-type RowError array{row: int, message: string, field?: string, igsn?: string}
 * @phpstan-type ParsedRow array{data: array<string, mixed>, warnings: list<array{row: int, field: string, message: string}>, errors: list<RowError>}
 * @phpstan-type DescriptionColumns array{general: list<int>, numbered: array<int, list<int>>}
 * @phpstan-type DescriptionMetadata array{description_groups?: DescriptionGroups, material_descriptions?: list<string>, datacite_descriptions?: list<string>, grouped_description_indices?: list<int>, core_section_csv?: true}
 */
class IgsnCsvParserService
{
    public function __construct(
        private readonly IgsnVocabularyNormalizerService $vocabularyNormalizer = new IgsnVocabularyNormalizerService,
        private readonly IgsnDescriptionNormalizerService $descriptionNormalizer = new IgsnDescriptionNormalizerService,
    ) {}

    /**
     * CSV delimiter character.
     */
    private const DELIMITER = '|';

    /**
     * Separators that other programs write between the columns. They are only
     * named in the error message: cells contain unquoted commas and semicolons
     * between multiple values, so reading such a file could shift its columns.
     */
    private const UNSUPPORTED_DELIMITERS = [
        'commas' => ',',
        'semicolons' => ';',
        'tabs' => "\t",
    ];

    /**
     * Required fields that must be present and non-empty.
     */
    private const REQUIRED_FIELDS = [
        'igsn',
        'title',
        'name',
    ];

    /**
     * Recommended fields - warnings issued if missing.
     */
    private const RECOMMENDED_FIELDS = [
        'latitude',
        'longitude',
        'collector',
        'collection_start_date',
    ];

    /**
     * Highest absolute value in degrees.
     */
    private const COORDINATE_LIMITS = [
        'latitude' => 90,
        'longitude' => 180,
    ];

    /**
     * Fields that contain multiple values separated by semicolon and space.
     */
    private const SEMICOLON_MULTI_VALUE_FIELDS = [
        'sample_other_names',
        // contributor, contributorType, identifier, identifierType are intentionally
        // NOT listed here – they are processed by parseContributors() with proper
        // positional alignment to avoid index mismatches (Issue #485).
        'funderName',
        'funderIdentifier',
    ];

    /**
     * Fields that contain multiple values separated by comma and space.
     */
    private const COMMA_MULTI_VALUE_FIELDS = [
        'geological_age',
        'geological_unit',
    ];

    /**
     * Parse CSV content and return structured data.
     *
     * @param  string  $csvContent  Raw CSV file content
     * @return array{rows: list<array<string, mixed>>, warnings: list<array{row: int, field: string, message: string}>, errors: list<RowError>, headers: list<string>}
     */
    public function parse(string $csvContent): array
    {
        $rows = [];
        $warnings = [];
        $errors = [];
        $parsed = $this->parseRows($csvContent);
        foreach ($parsed as $row) {
            if ($row['errors'] !== []) {
                array_push($errors, ...$row['errors']);

                continue;
            }

            $rows[] = $row['data'];
            array_push($warnings, ...$row['warnings']);
        }

        return [
            'rows' => $rows,
            'warnings' => $warnings,
            'errors' => $errors,
            'headers' => $parsed->getReturn(),
        ];
    }

    /**
     * Read one physical CSV line at a time and provide a byte offset for resuming.
     *
     * @return Generator<int, array{data: array<string, mixed>, warnings: list<array{row: int, field: string, message: string}>, errors: list<RowError>, next_offset: int|null}, mixed, list<string>>
     */
    public function parseRows(
        string|SplFileObject $csvContent,
        ?int $offset = null,
        int $rowNumber = 2,
        ?WfoTaxonLookupService $taxa = null,
        ?int $dataCiteMappingVersion = IgsnCsvDataCiteMapping::VERSION,
    ): Generator {
        $header = $this->lines($csvContent, 0);
        [$headerLine, $firstDataOffset] = $header->valid() ? $header->current() : ['', null];
        if ($firstDataOffset === null) {
            yield 0 => [
                'data' => [], 'warnings' => [], 'next_offset' => null,
                'errors' => [['row' => 0, 'message' => 'CSV file must contain a header row and at least one data row.']],
            ];

            return [];
        }

        $headers = $this->parseHeaders($headerLine);
        $missingHeaders = $this->getMissingRequiredHeaders($headers);
        if ($missingHeaders !== []) {
            $separator = count($headers) === 1 ? $this->unsupportedSeparator($headerLine) : null;
            yield 1 => [
                'data' => [], 'warnings' => [], 'next_offset' => null,
                'errors' => [['row' => 1, 'message' => $separator === null
                    ? 'Missing required columns: '.implode(', ', $missingHeaders)
                    : "The columns are separated by {$separator}, but IGSN CSV files need | between the columns."]],
            ];

            return $headers;
        }

        $relatedColumns = $this->relatedIdentifierColumns($headers);
        $taxa ??= new WfoTaxonLookupService;
        $descriptionColumns = $this->descriptionColumns($headers);
        foreach ($this->lines($csvContent, $offset ?? $firstDataOffset) as [$line, $next]) {
            $line = trim($line);
            if ($line !== '') {
                yield $rowNumber => $this->parseRow($line, $headers, $relatedColumns, $descriptionColumns, $rowNumber, $taxa, $dataCiteMappingVersion) + ['next_offset' => $next];
            }
            $rowNumber++;
        }

        return $headers;
    }

    /**
     * Resume directly at the persisted byte position. A physical LF-delimited
     * line may also contain lone CR separators from older CSV exporters.
     *
     * @return Generator<int, array{string, int|null}>
     */
    private function lines(string|SplFileObject $content, int $offset): Generator
    {
        if ($content instanceof SplFileObject && $content->fseek($offset) !== 0) {
            throw new RuntimeException('Cannot resume the IGSN import file.');
        }
        $size = is_string($content) ? strlen($content) : $content->getSize();
        while ($offset < $size) {
            $buffer = is_string($content) ? substr($content, $offset) : $content->fgets();
            if ($buffer === '') {
                throw new RuntimeException('Unexpected end of the IGSN import file.');
            }
            $position = 0;
            $length = strlen($buffer);
            while ($position < $length) {
                $bytes = strcspn($buffer, "\r\n", $position);
                $end = $position + $bytes;
                $next = $end < $length ? $end + (substr($buffer, $end, 2) === "\r\n" ? 2 : 1) : null;
                yield [substr($buffer, $position, $bytes), $next === null ? null : $offset + $next];
                $position = $next ?? $length;
            }
            $offset += $length;
        }
    }

    /**
     * Parse a single CSV row.
     *
     * @param  list<string>  $headers
     * @param  array<string, list<int>>  $relatedColumns
     * @param  DescriptionColumns  $descriptionColumns
     * @return ParsedRow
     */
    private function parseRow(
        string $line,
        array $headers,
        array $relatedColumns,
        array $descriptionColumns,
        int $rowNumber,
        WfoTaxonLookupService $taxa,
        ?int $dataCiteMappingVersion,
    ): array {
        $warnings = [];
        $errors = [];
        $values = str_getcsv($line, self::DELIMITER, '"', '');
        $data = $this->rowFields($values, $headers);

        $data['title'] ??= $data['name'] ?? '';

        // Validate required fields
        foreach (self::REQUIRED_FIELDS as $field) {
            if (! isset($data[$field]) || $data[$field] === '') {
                $errors[] = [
                    'row' => $rowNumber,
                    'message' => "Missing required field: {$field}",
                ];
            }
        }

        if (count($errors) > 0) {
            return ['data' => [], 'warnings' => [], 'errors' => $errors];
        }

        $collectionDate = $this->collectionDateAttributes($data);
        $errors = $this->valueErrors($data, $collectionDate, $rowNumber);

        // Check recommended fields
        foreach (self::RECOMMENDED_FIELDS as $field) {
            if ($field === 'collection_start_date' && ($data['collection_end_date'] ?? '') !== '') {
                continue;
            }
            if (! isset($data[$field]) || $data[$field] === '') {
                $warnings[] = [
                    'row' => $rowNumber,
                    'field' => $field,
                    'message' => "Recommended field '{$field}' is empty.",
                ];
            }
        }

        // Parse multi-value fields
        $parsedData = $this->parseMultiValueFields($data);

        try {
            // Version 1 imports can still resume after the description mapping changes.
            if ($dataCiteMappingVersion >= IgsnCsvDataCiteMapping::SUBJECTS) {
                $parsedData = $this->vocabularyNormalizer->normalizeDataCiteImportData(
                    $parsedData,
                    $this->splitMultiValue($data['material'] ?? '', ';'),
                    $this->splitMultiValue($data['classification'] ?? '', ';'),
                    $taxa,
                );
            } else {
                $parsedData['classification'] = $this->splitMultiValue($data['classification'] ?? '', '; ');
                $parsedData = $this->vocabularyNormalizer->normalizeImportData($parsedData, $taxa);
            }
        } catch (\InvalidArgumentException $exception) {
            $errors[] = ['row' => $rowNumber, 'message' => $exception->getMessage()];
        }

        if ($errors !== []) {
            return ['data' => [], 'warnings' => $warnings, 'errors' => $errors];
        }

        foreach ($parsedData['_normalized_classifications'] as $entry) {
            $message = match (true) {
                $entry['ambiguous_vocabulary'] ?? false => "Classification '{$entry['value']}' matches multiple material vocabularies. Review the classification.",
                ($entry['taxon_reference']['status'] ?? null) === 'ambiguous' => "Plant name '{$entry['value']}' matches multiple WFO taxa. Review the taxon identification.",
                default => null,
            };
            if ($message !== null) {
                $warnings[] = [
                    'row' => $rowNumber,
                    'field' => 'classification',
                    'message' => $message,
                ];
            }
        }

        // Parse structured data
        $parsedData['_contributors'] = $this->parseContributors($data);
        $parsedData['_related_identifiers'] = $this->parseRelatedIdentifiers($data, $values, $relatedColumns);
        $parsedData['_funding_references'] = $this->parseFundingReferences($data);
        $parsedData['_creator'] = $this->parseCreator($data);
        $parsedData['_geo_location'] = $this->parseGeoLocation($data);
        $parsedData['_sizes'] = $this->parseSizes($parsedData);
        $parsedData['_collection_date'] = $collectionDate;
        $parsedData['_row_number'] = $rowNumber;

        if ($collectionDate === null && (($data['collection_start_date'] ?? '') !== '' || ($data['collection_end_date'] ?? '') !== '')) {
            $warnings[] = [
                'row' => $rowNumber,
                'field' => 'collection_date',
                'message' => 'An invalid collection date was omitted. Check the start and end values.',
            ];
        }

        $coreSection = $dataCiteMappingVersion >= IgsnCsvDataCiteMapping::CORE_SECTION_DESCRIPTIONS
            && IgsnCsvDataCiteMapping::isCoreSection($data['sample_type'] ?? null);
        if ($descriptionColumns['general'] !== [] || ($coreSection && $descriptionColumns['numbered'] !== [])) {
            $descriptions = $this->parseDescriptionColumns($values, $descriptionColumns, $coreSection);
            $parsedData['_description_metadata'] = $descriptions['metadata'];
            if ($descriptions['warning'] !== null) {
                $warnings[] = [
                    'row' => $rowNumber,
                    'field' => 'description',
                    'message' => $descriptions['warning'],
                ];
            }
        }

        return ['data' => $parsedData, 'warnings' => $warnings, 'errors' => []];
    }

    /**
     * Reject values that no sample can have. A parent that is missing in ERNIE
     * is no error, because it may be imported later.
     *
     * @param  array<string, string>  $data
     * @param  array{date_value: ?string, start_date: ?string, end_date: ?string}|null  $collectionDate
     * @return list<RowError>
     */
    private function valueErrors(array $data, ?array $collectionDate, int $rowNumber): array
    {
        $messages = [];
        if (! IgsnIdentifier::isRegistrable($data['igsn'])) {
            $messages['igsn'] = 'The value in column igsn is not a valid IGSN. Use letters without accents, digits, dots, hyphens and underscores, or a DOI such as 10.60510/ABC123.';
        }

        foreach (self::COORDINATE_LIMITS as $field => $limit) {
            $value = $data[$field] ?? '';
            if (is_numeric($value) && abs((float) $value) > $limit) {
                $messages[$field] = "The value {$value} in column {$field} must be between -{$limit} and {$limit}.";
            }
        }

        $minimum = $data['depth_min'] ?? '';
        $maximum = $data['depth_max'] ?? '';
        if (is_numeric($minimum) && is_numeric($maximum) && (float) $minimum > (float) $maximum) {
            $messages['depth_max'] = "The value {$maximum} in column depth_max must not be lower than {$minimum} in column depth_min.";
        }

        $start = $collectionDate['start_date'] ?? null;
        $end = $collectionDate['end_date'] ?? null;
        if ($start !== null && $end !== null && DataCiteDateNormalizer::isPeriodReversed($start, $end)) {
            $messages['collection_end_date'] = "The value {$data['collection_end_date']} in column collection_end_date must not be before {$data['collection_start_date']} in column collection_start_date.";
        }

        $errors = [];
        foreach ($messages as $field => $message) {
            $errors[] = ['row' => $rowNumber, 'message' => $message, 'field' => $field, 'igsn' => Str::substr($data['igsn'], 0, 255)];
        }

        return $errors;
    }

    /**
     * Read original values with physical row numbers for corrections to an earlier import.
     *
     * @return iterable<int, array<string, string>>
     */
    public function sourceRows(string $csv): iterable
    {
        $lines = $this->splitLines($csv);
        $headers = $this->parseHeaders(trim($lines[0] ?? ''));
        if (! in_array('igsn', $headers, true)) {
            throw new \InvalidArgumentException('The original CSV must contain an igsn column.');
        }

        foreach (array_slice($lines, 1, null, true) as $index => $line) {
            if (trim($line) !== '') {
                yield $index + 1 => $this->rowFields(str_getcsv($line, self::DELIMITER, '"', ''), $headers);
            }
        }
    }

    /**
     * @param  list<string|null>  $values
     * @param  list<string>  $headers
     * @return array<string, string>
     */
    private function rowFields(array $values, array $headers): array
    {
        $data = [];
        foreach ($headers as $index => $header) {
            $value = trim($values[$index] ?? '');
            // Repeated header groups retain the same order as in the original import.
            if (isset($data[$header]) && $value !== '') {
                $data[$header] .= '; '.$value;
            } else {
                $data[$header] = $data[$header] ?? $value;
            }
        }

        return $data;
    }

    /**
     * Parse multi-value fields into arrays.
     *
     * @param  array<string, string>  $data
     * @return array<string, mixed>
     */
    private function parseMultiValueFields(array $data): array
    {
        $result = $data;

        // Parse semicolon-separated fields
        foreach (self::SEMICOLON_MULTI_VALUE_FIELDS as $field) {
            if (isset($data[$field])) {
                $result[$field] = $data[$field] !== '' ? $this->splitMultiValue($data[$field], '; ') : [];
            }
        }

        // Parse comma-separated fields
        foreach (self::COMMA_MULTI_VALUE_FIELDS as $field) {
            if (isset($data[$field])) {
                $result[$field] = $data[$field] !== '' ? $this->splitMultiValue($data[$field], ', ') : [];
            }
        }

        return $result;
    }

    /**
     * Parse contributor data from CSV row.
     *
     * @param  array<string, string>  $data
     * @return list<array{name: string, type: string, identifier: string|null, identifierType: string|null}>
     */
    private function parseContributors(array $data): array
    {
        // All fields use splitMultiValuePreservePositions() to maintain positional
        // alignment between names, types, and identifiers (Issue #485).
        $names = $this->splitMultiValuePreservePositions($data['contributor'] ?? '', '; ');
        $types = $this->splitMultiValuePreservePositions($data['contributorType'] ?? '', '; ');
        $identifiers = $this->splitMultiValuePreservePositions($data['identifier'] ?? '', '; ');
        $identifierTypes = $this->splitMultiValuePreservePositions($data['identifierType'] ?? $data['identifiertype'] ?? '', '; ');

        $contributors = [];
        $count = max(count($names), 1);

        for ($i = 0; $i < $count; $i++) {
            $name = trim($names[$i] ?? '');
            if ($name === '') {
                continue;
            }

            $type = trim($types[$i] ?? '');
            $identifierType = trim($identifierTypes[$i] ?? '');

            $contributors[] = [
                'name' => $name,
                'type' => $type !== '' ? $type : 'Other',
                'identifier' => $this->normalizeIdentifier($identifiers[$i] ?? ''),
                'identifierType' => $identifierType !== '' ? $identifierType : null,
            ];
        }

        return $contributors;
    }

    /**
     * @param  list<string>  $headers
     * @return array<string, list<int>>
     */
    private function relatedIdentifierColumns(array $headers): array
    {
        $columns = [];
        foreach ($headers as $index => $header) {
            $key = strtolower($header);
            if (in_array($key, ['relatedidentifier', 'relatedidentifiertype', 'relationtype'], true)) {
                $columns[$key][] = $index;
            }
        }

        return $columns;
    }

    /**
     * @param  array<string, string>  $data
     * @param  list<string|null>  $values
     * @param  array<string, list<int>>  $columns
     * @return list<array{identifier: string, type: string, relationType: string}>
     */
    private function parseRelatedIdentifiers(array $data, array $values, array $columns): array
    {
        $result = [];

        // Handle parent_igsn as a relatedIdentifier with IsPartOf relation
        $parentIgsn = IgsnIdentifier::parentDeclaration($data['parent_igsn'] ?? null);
        if ($parentIgsn !== null) {
            $result[] = [
                'identifier' => $parentIgsn,
                'type' => 'IGSN',
                'relationType' => 'IsPartOf',
            ];
        }

        foreach ($columns['relatedidentifier'] ?? [] as $group => $column) {
            $identifiers = $this->splitMultiValuePreservePositions($values[$column] ?? '', '; ');
            $types = $this->splitMultiValuePreservePositions($values[$columns['relatedidentifiertype'][$group] ?? -1] ?? '', '; ');
            $relationTypes = $this->splitMultiValuePreservePositions($values[$columns['relationtype'][$group] ?? -1] ?? '', '; ');

            foreach ($identifiers as $position => $identifier) {
                $normalizedIdentifier = $this->normalizeIdentifier($identifier);
                if ($normalizedIdentifier === null) {
                    continue;
                }

                $result[] = [
                    'identifier' => $normalizedIdentifier,
                    'type' => ($types[$position] ?? '') !== '' ? $types[$position] : 'DOI',
                    'relationType' => $relationTypes[$position] ?? '',
                ];
            }
        }

        return $result;
    }

    /**
     * Parse funding references from CSV row.
     *
     * Automatically detects the funderIdentifierType based on the identifier URL pattern.
     *
     * @param  array<string, string>  $data
     * @return list<array{name: string, identifier: string|null, identifierType: string|null}>
     */
    private function parseFundingReferences(array $data): array
    {
        $names = $this->splitMultiValue($data['funderName'] ?? '', '; ');
        $identifiers = $this->splitMultiValuePreservePositions($data['funderIdentifier'] ?? '', '; ');

        $funders = [];
        $namesCount = count($names);
        for ($i = 0; $i < $namesCount; $i++) {
            $name = trim($names[$i]);
            if ($name === '') {
                continue;
            }

            $identifier = isset($identifiers[$i]) ? trim($identifiers[$i]) : '';
            $normalizedIdentifier = $identifier !== '' ? $this->normalizeIdentifier($identifier) : null;

            $funders[] = [
                'name' => $name,
                'identifier' => $normalizedIdentifier,
                'identifierType' => FunderIdentifierTypeDetector::detect($normalizedIdentifier),
            ];
        }

        return $funders;
    }

    /**
     * @param  array<string, string>  $data
     * @return array{name: string|null, familyName: string|null, givenName: string|null, orcid: string|null, affiliation: string|null, ror: string|null}
     */
    public function parseCreator(array $data): array
    {
        // Get ORCID from 'orcid' column (CSV actual column name) or 'collector_identifier' (unit test format)
        $orcid = $data['orcid'] ?? $data['collector_identifier'] ?? '';

        // Get affiliation from 'affiliation' (real CSV) or 'collector_affiliation' (unit test format)
        $affiliation = $data['affiliation'] ?? $data['collector_affiliation'] ?? '';

        return [
            'name' => trim($data['collector'] ?? '') ?: null,
            'familyName' => trim($data['familyName'] ?? '') ?: null,
            'givenName' => trim($data['givenName'] ?? '') ?: null,
            'orcid' => $this->normalizeIdentifier($orcid),
            'affiliation' => ! empty($affiliation) ? $affiliation : null,
            'ror' => $this->normalizeIdentifier($data['ror'] ?? $data['collector_affiliation_identifier'] ?? ''),
        ];
    }

    /**
     * Parse size data from CSV row into structured arrays.
     *
     * Decomposes size values and their corresponding units into numeric value, unit, and type.
     * Supports multiple size specifications separated by semicolons.
     *
     * Example: size="0.9; 146" + size_unit="Drilled Length [m]; Core Diameter [mm]"
     *   → [
     *       ['numeric_value' => '0.9', 'unit' => 'm', 'type' => 'Drilled Length'],
     *       ['numeric_value' => '146', 'unit' => 'mm', 'type' => 'Core Diameter'],
     *     ]
     *
     * @param  array<string, mixed>  $data  Parsed data (size/size_unit already split into arrays)
     * @return list<array{numeric_value: string, unit: string|null, type: string|null}>
     */
    private function parseSizes(array $data): array
    {
        $sizes = is_array($data['size'] ?? null)
            ? $data['size']
            : explode(';', (string) ($data['size'] ?? ''));

        $units = is_array($data['size_unit'] ?? null)
            ? $data['size_unit']
            : explode(';', (string) ($data['size_unit'] ?? ''));

        $result = [];
        $count = count($sizes);

        for ($i = 0; $i < $count; $i++) {
            $sizeValue = trim((string) ($sizes[$i] ?? ''));
            if ($sizeValue === '') {
                continue;
            }

            $unitString = trim((string) ($units[$i] ?? ''));
            $parsed = $this->parseUnitString($unitString);

            $result[] = [
                'numeric_value' => $sizeValue,
                'unit' => $parsed['unit'],
                'type' => $parsed['type'],
            ];
        }

        return $result;
    }

    /**
     * Parse a unit string like "Drilled Length [m]" into type and unit components.
     *
     * @return array{type: string|null, unit: string|null}
     */
    private function parseUnitString(string $unitString): array
    {
        if ($unitString === '') {
            return ['type' => null, 'unit' => null];
        }

        // Match pattern: "Type [unit]" e.g., "Drilled Length [m]"
        if (preg_match('/^(.+?)\s*\[([^\]]+)\]$/', $unitString, $matches)) {
            return [
                'type' => trim($matches[1]),
                'unit' => trim($matches[2]),
            ];
        }

        // No bracket pattern found — treat the whole string as type
        return ['type' => $unitString, 'unit' => null];
    }

    /**
     * Parse geo location data from CSV row.
     *
     * @param  array<string, string>  $data
     * @return array{latitude: float|null, longitude: float|null, elevation: float|null, elevationUnit: string|null, place: string|null, country: string|null, province: string|null, county: string|null, city: string|null, locationType: string|null, locationDescription: string|null}
     */
    public function parseGeoLocation(array $data): array
    {
        $placeParts = array_filter([
            $data['locality'] ?? $data['primary_location_name'] ?? null,
            $data['city'] ?? null,
            $data['province'] ?? null,
            $data['country'] ?? null,
        ]);

        // Handle both camelCase and snake_case for elevation unit
        $elevationUnit = $data['elevationUnit'] ?? $data['elevation_unit'] ?? null;

        return [
            'latitude' => $this->parseFloat($data['latitude'] ?? ''),
            'longitude' => $this->parseFloat($data['longitude'] ?? ''),
            'elevation' => $this->parseFloat($data['elevation'] ?? ''),
            'elevationUnit' => ! empty($elevationUnit) ? $elevationUnit : null,
            'place' => count($placeParts) > 0 ? implode(', ', $placeParts) : null,
            'country' => ($data['country'] ?? '') !== '' ? $data['country'] : null,
            'province' => ($data['province'] ?? '') !== '' ? $data['province'] : null,
            'county' => ($data['county'] ?? '') !== '' ? $data['county'] : null,
            'city' => ($data['city'] ?? '') !== '' ? $data['city'] : null,
            'locationType' => ($data['primary_location_type'] ?? '') !== '' ? $data['primary_location_type'] : null,
            'locationDescription' => ($data['location_description'] ?? '') !== '' ? $data['location_description'] : null,
        ];
    }

    /**
     * Split CSV content into lines, handling different line endings.
     *
     * @return list<string>
     */
    private function splitLines(string $content): array
    {
        // Normalize line endings
        $content = str_replace(["\r\n", "\r"], "\n", $content);

        return explode("\n", $content);
    }

    /**
     * Parse header row.
     *
     * @return list<string>
     */
    private function parseHeaders(string $headerLine): array
    {
        if (str_starts_with($headerLine, "\xEF\xBB\xBF")) {
            $headerLine = substr($headerLine, 3);
        }

        // PHP 8.4+ requires escape parameter to avoid deprecation
        $headers = str_getcsv($headerLine, self::DELIMITER, '"', '');

        $result = [];
        foreach ($headers as $value) {
            $header = trim($value ?? '');
            $normalized = strtolower($header);
            $result[] = in_array($normalized, self::REQUIRED_FIELDS, true) ? $normalized : $header;
        }

        return $result;
    }

    /**
     * Get missing required headers.
     *
     * @param  list<string>  $headers
     * @return list<string>
     */
    private function getMissingRequiredHeaders(array $headers): array
    {
        return array_values(array_diff(['igsn', 'name'], $headers));
    }

    /**
     * Name the separator that splits the header into the most columns.
     */
    private function unsupportedSeparator(string $headerLine): ?string
    {
        $columns = array_map(
            fn (string $delimiter): int => count(str_getcsv($headerLine, $delimiter, '"', '')),
            self::UNSUPPORTED_DELIMITERS,
        );
        arsort($columns);
        $separator = array_key_first($columns);

        return $columns[$separator] > 1 ? $separator : null;
    }

    /**
     * Split a multi-value string into an array, skipping empty values.
     *
     * Use this for primary fields (e.g., names, identifiers) where empty entries
     * should be excluded. For dependent/type fields that must maintain positional
     * alignment, use splitMultiValuePreservePositions() instead.
     *
     * @return list<string>
     */
    private function splitMultiValue(string $value, string $delimiter): array
    {
        if ($value === '' || $delimiter === '') {
            return [];
        }

        $parts = explode($delimiter, $value);

        $result = [];
        foreach ($parts as $v) {
            $trimmed = trim($v);
            if ($trimmed !== '') {
                $result[] = $trimmed;
            }
        }

        return $result;
    }

    /**
     * Split a multi-value string preserving empty positions.
     *
     * Unlike splitMultiValue(), this method preserves empty elements to maintain
     * positional alignment between parallel fields (e.g., funderName ↔ funderIdentifier).
     * Empty positions are represented as empty strings.
     *
     * Also handles trailing separator characters (e.g., "value;" where the input was
     * trimmed and lost the trailing space from "; ").
     *
     * @return list<string>
     */
    private function splitMultiValuePreservePositions(string $value, string $delimiter): array
    {
        if ($value === '' || $delimiter === '') {
            return [];
        }

        // Normalize trailing separator without space (e.g., "value;" → "value; ")
        // This happens when parseRow() trims the field, removing trailing spaces
        $separatorChar = trim($delimiter);
        if ($separatorChar !== '' && str_ends_with($value, $separatorChar) && ! str_ends_with($value, $delimiter)) {
            $value .= ' ';
        }

        $parts = explode($delimiter, $value);

        return array_map('trim', $parts);
    }

    /**
     * Normalize an identifier (URL, ORCID, ROR, DOI).
     */
    private function normalizeIdentifier(string $identifier): ?string
    {
        $identifier = trim($identifier);

        if ($identifier === '') {
            return null;
        }

        // Already a full URL
        if (Str::startsWith($identifier, ['http://', 'https://'])) {
            return $identifier;
        }

        // ORCID without URL
        if (preg_match('/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i', $identifier)) {
            return "https://orcid.org/{$identifier}";
        }

        return $identifier;
    }

    /**
     * Parse a string to float, returning null if invalid.
     */
    private function parseFloat(string $value): ?float
    {
        $value = trim($value);

        if ($value === '' || ! is_numeric($value)) {
            return null;
        }

        return (float) $value;
    }

    /**
     * Use physical cell positions so repeated headers never merge sections.
     *
     * @param  list<string>  $headers
     * @return DescriptionColumns
     */
    private function descriptionColumns(array $headers): array
    {
        $numbered = [];
        foreach ($headers as $index => $header) {
            if (preg_match('/^description_([1-9][0-9]*)$/D', $header, $match) === 1) {
                $numbered[(int) $match[1]][] = $index;
            }
        }
        ksort($numbered, SORT_NUMERIC);

        return ['general' => array_keys($headers, 'description', true), 'numbered' => $numbered];
    }

    /**
     * @param  list<string|null>  $values
     * @param  DescriptionColumns  $columns
     * @return array{metadata: DescriptionMetadata|null, warning: string|null}
     */
    private function parseDescriptionColumns(array $values, array $columns, bool $coreSection): array
    {
        $groups = [];
        $dataCiteDescriptions = [];
        $groupedDescriptionIndices = [];
        $invalid = false;
        foreach ($columns['general'] as $index) {
            $text = trim($values[$index] ?? '');
            if ($text === '') {
                continue;
            }

            $decoded = $text[0] === '[' || $text[0] === '{' ? json_decode($text, associative: false) : null;
            if (is_array($decoded) || $decoded instanceof stdClass) {
                $cellGroups = $this->descriptionNormalizer->normalizeImportedJson($decoded);
                if ($cellGroups === null) {
                    $invalid = true;

                    continue;
                }

                foreach ($cellGroups as $group) {
                    $groups[] = $group;
                    foreach ($group['entries'] as $entry) {
                        // Record the zero-based export position before identical plain text becomes indistinguishable.
                        $groupedDescriptionIndices[] = count($dataCiteDescriptions);
                        $dataCiteDescriptions[] = $entry['scheme'] === null ? $entry['value'] : $entry['scheme'].': '.$entry['value'];
                    }
                }

                continue;
            }

            // Detect broken JSON and PHP arrays while allowing prose such as "[Core] compact".
            if (preg_match('/^(?:\{|\[\s*[\[{"\']|\'\s*\[\s*\[)/', $text) === 1) {
                $invalid = true;

                continue;
            }

            array_push($dataCiteDescriptions, ...$this->descriptionNormalizer->splitCsvText($text, skipEmptyPairs: $coreSection));
        }

        $warnings = $invalid ? ['An invalid structured description was omitted. Use valid description JSON or plain text.'] : [];
        if ($coreSection) {
            $sections = $this->parseCoreSections($values, $columns);
            // Only lithology is grouped here. General JSON remains visible in the summary.
            $groups = $sections['groups'];
            $groupedDescriptionIndices = [];
            array_push($dataCiteDescriptions, ...$sections['summary']);
            if ($sections['review'] !== []) {
                $warnings[] = 'Check the core section data in '.implode(', ', $sections['review']).'. Only valid key-value pairs were kept as lithology.';
            }
        }

        $metadata = $groups === [] ? [] : $this->descriptionMetadata($groups);
        if ($dataCiteDescriptions !== []) {
            $metadata['datacite_descriptions'] = $dataCiteDescriptions;
        }
        if ($groupedDescriptionIndices !== []) {
            $metadata['grouped_description_indices'] = $groupedDescriptionIndices;
        }

        if ($coreSection && $metadata !== []) {
            $metadata['core_section_csv'] = true;
        }

        return ['metadata' => $metadata === [] ? null : $metadata, 'warning' => $warnings === [] ? null : implode(' ', $warnings)];
    }

    /**
     * Only the exact two-key DIVE summary may replace a missing description
     * header. An empty general cell never promotes a lithological section.
     *
     * @param  list<string|null>  $values
     * @param  DescriptionColumns  $columns
     * @return array{groups: DescriptionGroups, summary: list<string>, review: list<string>}
     */
    private function parseCoreSections(array $values, array $columns): array
    {
        $groups = [];
        $summary = [];
        $review = [];
        $summaryKeys = ['Curated length', 'Core catcher'];
        foreach ($columns['numbered'] as $number => $positions) {
            foreach ($positions as $position) {
                $section = $this->descriptionNormalizer->parseSection($values[$position] ?? '');
                $matchedKeys = $columns['general'] === [] && $number === 1 ? array_intersect($summaryKeys, $section['keys']) : [];
                if ($matchedKeys === $summaryKeys && count($section['keys']) === count($summaryKeys)
                    && count($positions) === 1 && ! $section['invalid']) {
                    foreach ($section['entries'] as $entry) {
                        $summary[] = $entry['scheme'].': '.$entry['value'];
                    }

                    continue;
                }
                if ($matchedKeys !== [] || $section['invalid']) {
                    $review[$number] = 'description_'.$number;
                }
                if ($section['entries'] !== []) {
                    $groups[] = ['entries' => $section['entries']];
                }
            }
        }

        return ['groups' => $groups, 'summary' => $summary, 'review' => array_values($review)];
    }

    /**
     * Read JSON from CSV rows prepared before the description import was added.
     *
     * @return array{description_groups: DescriptionGroups, material_descriptions: list<string>}|null
     */
    public function parseDescriptionJson(string $json): ?array
    {
        if ($json === '') {
            return null;
        }

        try {
            $decoded = json_decode($json, true, 512, JSON_THROW_ON_ERROR);
            $groups = $this->descriptionNormalizer->normalizeCsvPayload($decoded);

            return $groups !== [] ? $this->descriptionMetadata($groups) : null;
        } catch (\JsonException) {
            return null;
        }
    }

    /**
     * @param  DescriptionGroups  $groups
     * @return array{description_groups: DescriptionGroups, material_descriptions: list<string>}
     */
    private function descriptionMetadata(array $groups): array
    {
        return [
            'description_groups' => $groups,
            'material_descriptions' => $this->descriptionNormalizer->legacyValues($groups),
        ];
    }

    /**
     * Parse collection date range.
     *
     * Accepts an optional timezone string (e.g., "UTC+1", "UTC-5", "UTC") which
     * is used as a fallback when the date string contains a time component but
     * no timezone offset.
     *
     * @return array{start: string|null, end: string|null}
     */
    public function parseCollectionDates(string $startDate, string $endDate, string $timezone = ''): array
    {
        return [
            'start' => $this->normalizeDateWithTimezoneFallback($startDate, $timezone),
            'end' => $this->normalizeDateWithTimezoneFallback($endDate, $timezone),
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array{date_value: ?string, start_date: ?string, end_date: ?string}|null
     */
    public function collectionDateAttributes(array $data): ?array
    {
        $start = trim((string) ($data['collection_start_date'] ?? ''));
        $end = trim((string) ($data['collection_end_date'] ?? ''));
        $dates = $this->parseCollectionDates($start, $end, (string) ($data['collection_date_time_zone'] ?? ''));

        if (($start !== '' && $dates['start'] === null) || ($end !== '' && $dates['end'] === null)) {
            return null;
        }

        if ($dates['start'] === null && $dates['end'] === null) {
            return null;
        }

        return [
            'date_value' => $dates['start'] === null ? $dates['end'] : null,
            'start_date' => $dates['start'],
            'end_date' => $dates['start'] === null ? null : $dates['end'],
        ];
    }

    /**
     * Normalize a date string and apply timezone fallback if needed.
     *
     * If the normalized date contains a time component ("T") but no timezone offset,
     * the fallback timezone is appended. This handles CSV files where the timezone is
     * provided in a separate column (collection_date_time_zone).
     */
    private function normalizeDateWithTimezoneFallback(string $date, string $timezone): ?string
    {
        $normalized = $this->normalizeDate($date);

        if ($normalized === null || $timezone === '') {
            return $normalized;
        }

        // Only apply fallback if date has time but no timezone offset
        if (str_contains($normalized, 'T') && ! $this->hasTimezoneOffset($normalized)) {
            $offset = $this->parseTimezoneToOffset($timezone);
            if ($offset !== null) {
                return $normalized.$offset;
            }
        }

        return $normalized;
    }

    /**
     * Check if a datetime string already contains a timezone offset.
     */
    private function hasTimezoneOffset(string $datetime): bool
    {
        // Check for Z (UTC), +HH:MM, -HH:MM, +HHMM, -HHMM at end of string
        return (bool) preg_match('/(?:Z|[+-]\d{2}:?\d{2})$/', $datetime);
    }

    /**
     * Convert a timezone descriptor (e.g., "UTC+1", "UTC-05", "UTC") to ISO 8601 offset.
     *
     * @return string|null The ISO 8601 offset (e.g., "+01:00", "-05:00", "Z") or null if unparseable
     */
    private function parseTimezoneToOffset(string $timezone): ?string
    {
        $timezone = trim($timezone);

        if ($timezone === '') {
            return null;
        }

        // Already an ISO 8601 offset (e.g., "+01:00", "-05:00", "Z")
        if (preg_match('/^([+-])(\d{2}):(\d{2})$/', $timezone, $matches)) {
            $sign = $matches[1];
            $hours = (int) $matches[2];
            $minutes = (int) $matches[3];
            $maxHours = $sign === '-' ? 12 : 14;
            if ($hours > $maxHours || $minutes > 59) {
                return null;
            }
            if ($hours === $maxHours && $minutes !== 0) {
                return null;
            }

            return $timezone;
        }

        if ($timezone === 'Z' || strcasecmp($timezone, 'UTC') === 0 || strcasecmp($timezone, 'UTC+0') === 0 || strcasecmp($timezone, 'UTC-0') === 0) {
            return 'Z';
        }

        // Parse UTC±N or UTC±NN (e.g., "UTC+1", "UTC-05", "UTC+10")
        if (preg_match('/^UTC([+-])(\d{1,2})$/i', $timezone, $matches)) {
            $sign = $matches[1];
            $hours = (int) $matches[2];
            $maxHours = $sign === '-' ? 12 : 14;
            if ($hours > $maxHours) {
                return null;
            }

            return "{$sign}".str_pad((string) $hours, 2, '0', STR_PAD_LEFT).':00';
        }

        // Parse UTC±H:MM (e.g., "UTC+5:30", "UTC+5:45")
        if (preg_match('/^UTC([+-])(\d{1,2}):(\d{2})$/i', $timezone, $matches)) {
            $sign = $matches[1];
            $hours = (int) $matches[2];
            $minutes = (int) $matches[3];
            $maxHours = $sign === '-' ? 12 : 14;
            if ($hours > $maxHours || $minutes > 59) {
                return null;
            }
            // At the maximum boundary hours, only :00 minutes are valid
            // (ISO 8601: max is +14:00 and -12:00)
            if ($hours === $maxHours && $minutes !== 0) {
                return null;
            }

            return "{$sign}".str_pad((string) $hours, 2, '0', STR_PAD_LEFT).':'.$matches[3];
        }

        return null;
    }

    /**
     * Normalize a date string.
     *
     * Preserves YYYY, YYYY-MM, YYYY-MM-DD, and ISO 8601 datetime formats
     * including time and timezone offsets.
     */
    private function normalizeDate(string $date): ?string
    {
        $date = trim($date);

        if ($date === '') {
            return null;
        }

        // Year only (YYYY)
        if (preg_match('/^\d{4}$/', $date)) {
            return $date;
        }

        // Year-month (YYYY-MM)
        if (preg_match('/^\d{4}-\d{2}$/', $date)) {
            return $date;
        }

        // Full date (YYYY-MM-DD)
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
            return $date;
        }

        // ISO 8601 datetime with optional seconds, fractional seconds, and timezone
        // Matches: 2022-10-06T09:35+01:00, 2022-10-06T09:35:00+01:00,
        //          2022-10-06T09:35:00.000+01:00, 2022-10-06T09:35Z,
        //          2022-10-06T09:35 (no timezone – timezone fallback applied later)
        if (preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/', $date)) {
            return $date;
        }

        // Try to parse other formats (fallback: date-only)
        $timestamp = strtotime($date);
        if ($timestamp !== false) {
            return date('Y-m-d', $timestamp);
        }

        return null;
    }
}
