<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use App\Models\DateType;
use App\Models\GeoLocation;
use App\Models\IgsnMetadata;
use App\Models\Resource;
use App\Models\ResourceDate;
use App\Services\DataCiteJsonExporter;
use App\Services\GeoLocations\GeoLocationWriterService;
use App\Services\IgsnCsvParserService;
use App\Support\IgsnIdentifier;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;

final class IgsnCsvMetadataRepairService
{
    public function __construct(
        private readonly IgsnCsvParserService $parser,
        private readonly GeoLocationWriterService $locations,
        private readonly DataCiteJsonExporter $dataCite,
    ) {}

    /**
     * @param  array<string, mixed>|null  $preview
     * @return array<string, mixed>
     */
    public function run(string $filename, string $csv, ?array $preview = null): array
    {
        $hash = hash('sha256', $csv);
        if ($preview !== null && (($preview['sha256'] ?? null) !== $hash || ($preview['filename'] ?? null) !== $filename
            || ! is_array($preview['rows'] ?? null))) {
            throw new InvalidArgumentException('Use a preview generated for this exact CSV.');
        }

        $sourceRows = iterator_to_array($this->parser->sourceRows($csv));
        $counts = array_count_values(array_map(fn (array $row): string => $this->key($row['igsn']), $sourceRows));
        $approved = $preview === null ? collect() : collect($preview['rows'])->keyBy('resource_id');
        $collected = DateType::where('slug', 'Collected')->firstOrFail();
        $results = [];

        $ids = IgsnMetadata::where('csv_filename', $filename)->orderBy('resource_id')->pluck('resource_id');
        foreach ($ids as $id) {
            $results[] = DB::transaction(function () use ($id, $filename, $sourceRows, $counts, $collected, $preview, $approved): array {
                $resource = Resource::query()->whereKey($id)->lockForUpdate()->first();
                $metadata = $resource?->igsnMetadata()->lockForUpdate()->first();
                $line = $metadata?->csv_row_number;
                $result = ['resource_id' => $id, 'line' => $line];
                $row = $line === null ? null : ($sourceRows[$line] ?? null);
                $key = $row === null ? '' : $this->key($row['igsn'] ?? '');

                if ($resource === null || $metadata === null || $row === null
                    || $metadata->csv_filename !== $filename || $key === '' || ($counts[$key] ?? 0) !== 1
                    || $this->key((string) $resource->doi) !== $key || $resource->landingPage?->is_tombstone) {
                    return $result + ['status' => 'review', 'conflicts' => ['source']];
                }

                $resource->setRelation('igsnMetadata', $metadata);
                $resource->loadMissing(['dates.dateType', 'geoLocations', 'creators.creatorable']);
                $conflicts = [];
                $date = $this->dateChange($resource, $row, $collected, $conflicts);
                $location = $this->locationChange($resource, $row, $conflicts);
                $collector = $this->collectorChange($resource, $metadata, $row, $conflicts);
                $changes = array_filter(compact('date', 'location', 'collector'), fn ($value): bool => $value !== null);
                if ($changes === []) {
                    return $result + ['status' => $conflicts === [] ? 'unchanged' : 'review', 'conflicts' => $conflicts];
                }

                $version = hash('sha256', json_encode([
                    $resource->doi, $line, $changes, $conflicts, $metadata->getRawOriginal('collector'),
                    $resource->dates->map->getRawOriginal()->all(),
                    $resource->geoLocations->map->getRawOriginal()->all(),
                ], JSON_THROW_ON_ERROR));
                $result += [
                    'status' => 'ready',
                    'conflicts' => $conflicts,
                    'changes' => $changes,
                    'version' => $version,
                    'datacite_diff' => $metadata->isRegistered() ? $this->dataCiteDiff($resource, $metadata, $collected, $changes) : [],
                ];

                if ($preview === null) {
                    return $result;
                }
                if (data_get($approved->get($id), 'version') !== $version) {
                    return array_replace($result, ['status' => 'review', 'conflicts' => [...$conflicts, 'preview_changed']]);
                }

                if ($date !== null) {
                    $resource->dates()->create($date + ['date_type_id' => $collected->id]);
                }
                if ($location !== null) {
                    $this->locations->write($resource, $location, $resource->geoLocations->first());
                }
                if ($collector !== null) {
                    $metadata->update(['collector' => $collector]);
                }
                $this->locations->metadataChanged($resource);

                return array_replace($result, ['status' => 'applied']);
            });
        }

        return ['filename' => $filename, 'sha256' => $hash, 'rows' => $results];
    }

    private function key(string $value): string
    {
        return strtolower(IgsnIdentifier::completeDoi($value) ?? IgsnIdentifier::normalizeInputToDoi($value) ?? '');
    }

    /**
     * @param  array<string, string>  $row
     * @param  list<string>  $conflicts
     * @return array<string, ?string>|null
     */
    private function dateChange(Resource $resource, array $row, DateType $type, array &$conflicts): ?array
    {
        if (($row['collection_start_date'] ?? '') !== '' || ($row['collection_end_date'] ?? '') === '') {
            return null;
        }
        $date = $this->parser->collectionDateAttributes($row);
        $existing = $resource->dates->where('date_type_id', $type->id);
        if ($date !== null && $existing->isEmpty()) {
            return $date;
        }
        if ($date === null || $existing->count() !== 1 || $existing->first()?->only(array_keys($date)) !== $date) {
            $conflicts[] = 'collection_date';
        }

        return null;
    }

    /**
     * @param  array<string, string>  $row
     * @param  list<string>  $conflicts
     * @return array<string, mixed>|null
     */
    private function locationChange(Resource $resource, array $row, array &$conflicts): ?array
    {
        $geo = $this->parser->parseGeoLocation($row);
        if ($geo['locationType'] === null && $geo['locationDescription'] === null) {
            return null;
        }
        $current = $resource->geoLocations->first();
        $oldPlace = implode(', ', array_filter([$geo['place'], $geo['locationDescription']])) ?: null;
        $oldHadLocation = $oldPlace !== null || ! empty($geo['latitude']) || ! empty($geo['longitude']);
        $expected = ['place' => $geo['place'], 'location_type' => $geo['locationType'], 'location_description' => $geo['locationDescription']];
        if ($current?->only(array_keys($expected)) === $expected) {
            return null;
        }
        if ($resource->geoLocations->count() > 1 || ($current === null && $oldHadLocation)
            || ($current !== null && (
                ! in_array($current->place, [$oldPlace, $geo['place']], true)
                || $this->coordinate($current->point_latitude) !== $this->coordinate($geo['latitude'])
                || $this->coordinate($current->point_longitude) !== $this->coordinate($geo['longitude'])
                || ($current->location_type !== null && $current->location_type !== $geo['locationType'])
                || ($current->location_description !== null && $current->location_description !== $geo['locationDescription'])
            ))) {
            $conflicts[] = 'location';

            return null;
        }

        return $current === null ? $expected + [
            'point_latitude' => $geo['latitude'],
            'point_longitude' => $geo['longitude'],
            'elevation' => $geo['elevation'],
            'elevation_unit' => $geo['elevationUnit'],
        ] : $expected;
    }

    private function coordinate(string|float|null $value): ?float
    {
        return $value === null ? null : round((float) $value, 8);
    }

    /**
     * @param  array<string, string>  $row
     * @param  list<string>  $conflicts
     * @return array<string, mixed>|null
     */
    private function collectorChange(Resource $resource, IgsnMetadata $metadata, array $row, array &$conflicts): ?array
    {
        $original = $this->parser->parseCreator($row);
        if ($original['name'] === null || $metadata->collector !== null) {
            return null;
        }
        $collector = array_filter(array_intersect_key($original, array_flip(['name', 'orcid', 'affiliation', 'ror'])));
        [$family, $given] = $this->legacyNames($original['name'], $original['familyName'], $original['givenName']);
        $snapshot = implode(', ', array_filter([$family, $given]));
        $creator = $resource->creators->first();
        if ($creator === null || ! $creator->isPerson() || $creator->position !== 0
            || $creator->name_snapshot !== $snapshot || $creator->family_name_snapshot !== $family || $creator->given_name_snapshot !== $given
            || $creator->getRawOriginal('created_at') !== $creator->getRawOriginal('updated_at')) {
            $conflicts[] = 'collector';

            return null;
        }
        if ($original['givenName'] !== null || $original['familyName'] !== null) {
            return $collector + ['type' => 'Personal'];
        }

        return $collector + ['legacy_creator_id' => $creator->id, 'legacy_creator_version' => IgsnCollectorService::creatorVersion($creator)];
    }

    /** @return array{?string, ?string} */
    private function legacyNames(string $name, ?string $family, ?string $given): array
    {
        if ($family !== null || $given !== null) {
            return [$family, $given];
        }
        if (str_contains($name, ',')) {
            [$family, $given] = explode(',', $name, 2);

            return [trim($family) ?: null, trim($given) ?: null];
        }
        $words = explode(' ', $name);
        $last = array_pop($words);

        return [$last, trim(implode(' ', $words)) ?: null];
    }

    /**
     * @param  array<string, mixed>  $changes
     * @return array<string, mixed>
     */
    private function dataCiteDiff(Resource $resource, IgsnMetadata $currentMetadata, DateType $type, array $changes): array
    {
        $before = $this->dataCite->export($resource)['data']['attributes'];
        $snapshot = clone $resource;
        if (isset($changes['date'])) {
            $date = new ResourceDate($changes['date']);
            $date->setRelation('dateType', $type);
            $snapshot->setRelation('dates', $resource->dates->concat([$date]));
        }
        if (isset($changes['location'])) {
            $location = clone ($resource->geoLocations->first() ?? new GeoLocation);
            $location->fill($changes['location']);
            $snapshot->setRelation('geoLocations', new Collection([$location]));
        }
        if (isset($changes['collector'])) {
            $metadata = clone $currentMetadata;
            $metadata->collector = $changes['collector'];
            $snapshot->setRelation('igsnMetadata', $metadata);
        }
        $after = $this->dataCite->export($snapshot)['data']['attributes'];
        $diff = [];
        foreach (array_unique([...array_keys($before), ...array_keys($after)]) as $field) {
            if (($before[$field] ?? null) !== ($after[$field] ?? null)) {
                $diff[$field] = ['before' => $before[$field] ?? null, 'after' => $after[$field] ?? null];
            }
        }

        return $diff;
    }
}
