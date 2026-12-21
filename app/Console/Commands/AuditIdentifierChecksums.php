<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Enums\IdentifierCheckStatus;
use App\Models\Institution;
use App\Models\Person;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Support\FunderIdentifierTypeDetector;
use App\Support\Identifiers\IdentifierChecksum;
use Generator;
use Illuminate\Console\Command;
use Illuminate\Database\Query\JoinClause;
use Illuminate\Support\Facades\DB;

/**
 * Read-only report of stored identifiers whose check digit, length or
 * characters are wrong. Run it before enforcing check digits on the final
 * save, so curators can fix existing records first.
 */
final class AuditIdentifierChecksums extends Command
{
    protected $signature = 'identifiers:audit-checksums
        {--format=table : table, json or csv}
        {--type=* : Only check these types (ISBN, ISSN, EISSN, LISSN, EAN13, UPC, ROR, ISNI, ORCID)}';

    protected $description = 'Read-only report of stored ISBN, ISSN, EAN-13, UPC, ROR, ISNI and ORCID values with a wrong check digit';

    private const CHUNK_SIZE = 500;

    private const CSV_HEADER = ['source', 'record_id', 'resource_ids', 'dois', 'type', 'value', 'message'];

    public function handle(): int
    {
        $format = $this->option('format');

        if (! in_array($format, ['table', 'json', 'csv'], true)) {
            $this->error('Supported formats: table, json, csv');

            return self::FAILURE;
        }

        $types = $this->selectedTypes();

        if ($types === null) {
            $this->error('Supported types: '.implode(', ', IdentifierChecksum::SUPPORTED_TYPES));

            return self::FAILURE;
        }

        /** @var array<string, array<string, int>> $summary */
        $summary = [];
        /** @var list<array{source: string, record_id: int, resource_ids: list<int>|null, owner: array{0: class-string, 1: int}|null, type: string, value: string, message: string}> $findings */
        $findings = [];

        foreach ($this->storedIdentifiers() as $row) {
            $type = IdentifierChecksum::canonicalType($row['type']);

            if ($type === null || ! in_array($type, $types, true) || trim($row['value']) === '') {
                continue;
            }

            $result = IdentifierChecksum::check($type, $row['value']);
            $summary[$type][$result->status->value] = ($summary[$type][$result->status->value] ?? 0) + 1;

            if ($result->isInvalid()) {
                $findings[] = [
                    'source' => $row['source'],
                    'record_id' => $row['record_id'],
                    'resource_ids' => $row['resource_ids'],
                    'owner' => $row['owner'],
                    'type' => $type,
                    'value' => $row['value'],
                    'message' => (string) $result->message,
                ];
            }
        }

        $findings = $this->withDois($this->withResourceIds($findings));
        $summary = $this->completeSummary($summary, $types);

        match ($format) {
            'json' => $this->writeJson($findings, $summary),
            'csv' => $this->writeCsv($findings),
            default => $this->writeTable($findings, $summary),
        };

        return self::SUCCESS;
    }

    /**
     * @return list<string>|null null when an unsupported type was requested
     */
    private function selectedTypes(): ?array
    {
        /** @var list<string> $requested */
        $requested = (array) $this->option('type');

        if ($requested === []) {
            return IdentifierChecksum::SUPPORTED_TYPES;
        }

        $types = [];

        foreach ($requested as $type) {
            $canonical = IdentifierChecksum::canonicalType($type);

            if ($canonical === null) {
                return null;
            }

            $types[] = $canonical;
        }

        return array_values(array_unique($types));
    }

    /**
     * Every stored identifier that may carry a check digit, lazily and in id order.
     *
     * @return Generator<int, array{source: string, record_id: int, resource_ids: list<int>|null, owner: array{0: class-string, 1: int}|null, type: string|null, value: string}>
     */
    private function storedIdentifiers(): Generator
    {
        $supported = IdentifierChecksum::SUPPORTED_TYPES;

        $relatedIdentifiers = DB::table('related_identifiers')
            ->join('identifier_types', 'identifier_types.id', '=', 'related_identifiers.identifier_type_id')
            ->whereIn('identifier_types.name', $supported)
            ->select('related_identifiers.id', 'related_identifiers.resource_id', 'related_identifiers.identifier as value', 'identifier_types.name as type');

        foreach ($relatedIdentifiers->lazyById(self::CHUNK_SIZE, 'related_identifiers.id', 'id') as $row) {
            yield $this->row('related_identifiers.identifier', $row, [(int) $row->resource_id]);
        }

        $relatedItems = DB::table('related_items')
            ->whereNotNull('identifier')
            ->select('id', 'resource_id', 'identifier as value', 'identifier_type as type');

        foreach ($relatedItems->lazyById(self::CHUNK_SIZE) as $row) {
            yield $this->row('related_items.identifier', $row, [(int) $row->resource_id]);
        }

        foreach (['related_item_creators', 'related_item_contributors'] as $table) {
            $parties = DB::table($table)
                ->join('related_items', 'related_items.id', '=', "{$table}.related_item_id")
                ->whereNotNull("{$table}.name_identifier")
                ->select("{$table}.id", 'related_items.resource_id', "{$table}.name_identifier as value", "{$table}.name_identifier_scheme as type");

            foreach ($parties->lazyById(self::CHUNK_SIZE, "{$table}.id", 'id') as $row) {
                yield $this->row("{$table}.name_identifier", $row, [(int) $row->resource_id]);
            }
        }

        foreach (['related_item_creator' => 'related_item_creators', 'related_item_contributor' => 'related_item_contributors'] as $owner => $parentTable) {
            $table = "{$owner}_affiliations";
            $affiliations = DB::table($table)
                ->join($parentTable, "{$parentTable}.id", '=', "{$table}.{$owner}_id")
                ->join('related_items', 'related_items.id', '=', "{$parentTable}.related_item_id")
                ->whereNotNull("{$table}.affiliation_identifier")
                ->select("{$table}.id", 'related_items.resource_id', "{$table}.affiliation_identifier as value", "{$table}.scheme as type");

            foreach ($affiliations->lazyById(self::CHUNK_SIZE, "{$table}.id", 'id') as $row) {
                yield $this->row("{$table}.affiliation_identifier", $row, [(int) $row->resource_id]);
            }
        }

        $affiliations = DB::table('affiliations')
            ->leftJoin('resource_creators', fn (JoinClause $join) => $join
                ->on('resource_creators.id', '=', 'affiliations.affiliatable_id')
                ->where('affiliations.affiliatable_type', '=', ResourceCreator::class))
            ->leftJoin('resource_contributors', fn (JoinClause $join) => $join
                ->on('resource_contributors.id', '=', 'affiliations.affiliatable_id')
                ->where('affiliations.affiliatable_type', '=', ResourceContributor::class))
            ->whereNotNull('affiliations.identifier')
            ->select('affiliations.id', 'affiliations.identifier as value', 'affiliations.identifier_scheme as type')
            ->selectRaw('coalesce(resource_creators.resource_id, resource_contributors.resource_id) as resource_id');

        foreach ($affiliations->lazyById(self::CHUNK_SIZE, 'affiliations.id', 'id') as $row) {
            yield $this->row('affiliations.identifier', $row, $row->resource_id === null ? [] : [(int) $row->resource_id]);
        }

        $fundingReferences = DB::table('funding_references')
            ->leftJoin('funder_identifier_types', 'funder_identifier_types.id', '=', 'funding_references.funder_identifier_type_id')
            ->whereNotNull('funding_references.funder_identifier')
            ->select('funding_references.id', 'funding_references.resource_id', 'funding_references.funder_identifier as value', 'funder_identifier_types.name as type');

        foreach ($fundingReferences->lazyById(self::CHUNK_SIZE, 'funding_references.id', 'id') as $row) {
            $row->type ??= FunderIdentifierTypeDetector::detect((string) $row->value);

            yield $this->row('funding_references.funder_identifier', $row, [(int) $row->resource_id]);
        }

        foreach ([Person::class => 'persons', Institution::class => 'institutions'] as $class => $table) {
            $entities = DB::table($table)
                ->whereNotNull('name_identifier')
                ->select('id', 'name_identifier as value', 'name_identifier_scheme as type');

            foreach ($entities->lazyById(self::CHUNK_SIZE) as $row) {
                // The editor loads every person identifier into the ORCID field and Validate checks it as an
                // ORCID, so legacy rows without a scheme are audited as ORCIDs as well.
                if ($class === Person::class && trim((string) $row->type) === '') {
                    $row->type = 'ORCID';
                }

                yield $this->row("{$table}.name_identifier", $row, null, [$class, (int) $row->id]);
            }
        }
    }

    /**
     * @param  list<int>|null  $resourceIds
     * @param  array{0: class-string, 1: int}|null  $owner
     * @return array{source: string, record_id: int, resource_ids: list<int>|null, owner: array{0: class-string, 1: int}|null, type: string|null, value: string}
     */
    private function row(string $source, object $row, ?array $resourceIds, ?array $owner = null): array
    {
        /** @var object{id: int|string, type: string|null, value: string|null} $row */
        return [
            'source' => $source,
            'record_id' => (int) $row->id,
            'resource_ids' => $resourceIds,
            'owner' => $owner,
            'type' => $row->type,
            'value' => (string) $row->value,
        ];
    }

    /**
     * Resources that list the shared people and institutions of the findings as creator or
     * contributor. One query per table, owner type and 1000 owners, not two per finding.
     *
     * @param  list<array{source: string, record_id: int, resource_ids: list<int>|null, owner: array{0: class-string, 1: int}|null, type: string, value: string, message: string}>  $findings
     * @return list<array{source: string, record_id: int, resource_ids: list<int>, type: string, value: string, message: string}>
     */
    private function withResourceIds(array $findings): array
    {
        /** @var array<class-string, list<int>> $ownerIds */
        $ownerIds = [];

        foreach ($findings as $finding) {
            if ($finding['resource_ids'] === null && $finding['owner'] !== null) {
                $ownerIds[$finding['owner'][0]][] = $finding['owner'][1];
            }
        }

        /** @var array<string, array<int, true>> $resourcesByOwner */
        $resourcesByOwner = [];

        foreach ($ownerIds as $class => $ids) {
            foreach (array_chunk(array_values(array_unique($ids)), 1000) as $chunk) {
                foreach (['resource_creators' => 'creatorable', 'resource_contributors' => 'contributorable'] as $table => $morph) {
                    $links = DB::table($table)
                        ->where("{$morph}_type", $class)
                        ->whereIn("{$morph}_id", $chunk)
                        ->select("{$morph}_id as owner_id", 'resource_id')
                        ->get();

                    foreach ($links as $link) {
                        /** @var object{owner_id: int|string, resource_id: int|string} $link */
                        $resourcesByOwner[$class.'#'.(int) $link->owner_id][(int) $link->resource_id] = true;
                    }
                }
            }
        }

        return array_map(static function (array $finding) use ($resourcesByOwner): array {
            $resourceIds = $finding['resource_ids'];

            if ($resourceIds === null) {
                $owner = $finding['owner'];
                $resourceIds = $owner === null ? [] : array_keys($resourcesByOwner[$owner[0].'#'.$owner[1]] ?? []);
                sort($resourceIds);
            }

            return [
                'source' => $finding['source'],
                'record_id' => $finding['record_id'],
                'resource_ids' => $resourceIds,
                'type' => $finding['type'],
                'value' => $finding['value'],
                'message' => $finding['message'],
            ];
        }, $findings);
    }

    /**
     * @param  list<array{source: string, record_id: int, resource_ids: list<int>, type: string, value: string, message: string}>  $findings
     * @return list<array{source: string, record_id: int, resource_ids: list<int>, dois: list<string>, type: string, value: string, message: string}>
     */
    private function withDois(array $findings): array
    {
        $resourceIds = array_values(array_unique(array_merge([], ...array_column($findings, 'resource_ids'))));
        /** @var array<int, string> $dois */
        $dois = [];

        foreach (array_chunk($resourceIds, 1000) as $chunk) {
            foreach (DB::table('resources')->whereIn('id', $chunk)->whereNotNull('doi')->pluck('doi', 'id') as $id => $doi) {
                $dois[(int) $id] = (string) $doi;
            }
        }

        return array_map(static function (array $finding) use ($dois): array {
            $findingDois = [];

            foreach ($finding['resource_ids'] as $resourceId) {
                if (isset($dois[$resourceId])) {
                    $findingDois[] = $dois[$resourceId];
                }
            }

            return [
                'source' => $finding['source'],
                'record_id' => $finding['record_id'],
                'resource_ids' => $finding['resource_ids'],
                'dois' => $findingDois,
                'type' => $finding['type'],
                'value' => $finding['value'],
                'message' => $finding['message'],
            ];
        }, $findings);
    }

    /**
     * @param  array<string, array<string, int>>  $summary
     * @param  list<string>  $types
     * @return array<string, array<string, int>>
     */
    private function completeSummary(array $summary, array $types): array
    {
        $complete = [];

        foreach ($types as $type) {
            foreach (IdentifierCheckStatus::cases() as $status) {
                $complete[$type][$status->value] = $summary[$type][$status->value] ?? 0;
            }
        }

        return $complete;
    }

    /**
     * @param  list<array{source: string, record_id: int, resource_ids: list<int>, dois: list<string>, type: string, value: string, message: string}>  $findings
     * @param  array<string, array<string, int>>  $summary
     */
    private function writeJson(array $findings, array $summary): void
    {
        $this->output->writeln(json_encode(
            ['findings' => $findings, 'summary' => $summary],
            JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR,
        ));
    }

    /**
     * @param  list<array{source: string, record_id: int, resource_ids: list<int>, dois: list<string>, type: string, value: string, message: string}>  $findings
     */
    private function writeCsv(array $findings): void
    {
        $stream = fopen('php://temp', 'r+');

        if ($stream === false) {
            throw new \RuntimeException('Cannot prepare the CSV output.');
        }

        fputcsv($stream, self::CSV_HEADER, ',', '"', '');

        foreach ($findings as $finding) {
            fputcsv($stream, [
                $finding['source'],
                $finding['record_id'],
                implode('|', $finding['resource_ids']),
                implode('|', $finding['dois']),
                $finding['type'],
                $finding['value'],
                $finding['message'],
            ], ',', '"', '');
        }

        rewind($stream);
        $this->output->write((string) stream_get_contents($stream));
        fclose($stream);
    }

    /**
     * @param  list<array{source: string, record_id: int, resource_ids: list<int>, dois: list<string>, type: string, value: string, message: string}>  $findings
     * @param  array<string, array<string, int>>  $summary
     */
    private function writeTable(array $findings, array $summary): void
    {
        if ($findings === []) {
            $this->info('No stored identifier has a wrong check digit.');
        } else {
            $this->table(
                ['Source', 'Record', 'Resources', 'DOIs', 'Type', 'Value', 'Problem'],
                array_map(static fn (array $finding): array => [
                    $finding['source'],
                    $finding['record_id'],
                    implode(', ', $finding['resource_ids']),
                    implode(', ', $finding['dois']),
                    $finding['type'],
                    $finding['value'],
                    $finding['message'],
                ], $findings),
            );
        }

        $this->table(
            ['Type', 'Valid', 'Invalid', 'Unchecked'],
            array_map(
                static fn (string $type, array $counts): array => [$type, $counts['valid'], $counts['invalid'], $counts['unchecked']],
                array_keys($summary),
                $summary,
            ),
        );
    }
}
