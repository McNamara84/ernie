<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use Generator;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\LazyCollection;
use RuntimeException;
use Throwable;
use ZipArchive;

final class WfoPlantListSyncService
{
    private const int CONCEPT_RECORD_ID = 7460141;

    private const string ZENODO_RECORDS_URL = 'https://zenodo.org/api/records';

    private const int BATCH_SIZE = 500;

    public function __construct(private readonly WfoPlantListService $plantList) {}

    public function sync(): string
    {
        $result = Cache::lock('igsn:wfo-plant-list-sync', 7200)->get(fn (): string => $this->syncLatestRelease());

        return is_string($result) ? $result : 'A WFO Plant List sync is already running.';
    }

    private function syncLatestRelease(): string
    {
        $release = $this->latestRelease();
        $active = $this->plantList->activeRelease();
        if ($active !== null && ($active['version'] > $release['version']
            || ($active['version'] === $release['version'] && $active['record_id'] > $release['record_id'])
            || ($active['version'] === $release['version'] && $active['checksum'] === $release['checksum']))) {
            return "WFO Plant List {$active['version']} is current.";
        }

        $path = tempnam(sys_get_temp_dir(), 'ernie-wfo-');
        if ($path === false) {
            throw new RuntimeException('Unable to allocate a temporary file for the WFO Plant List.');
        }

        try {
            $url = self::ZENODO_RECORDS_URL."/{$release['record_id']}/files/{$release['file']}/content";
            Http::connectTimeout(10)->timeout(300)->sink($path)->get($url)->throw();
            clearstatcache(true, $path);
            $checksum = hash_file('md5', $path);
            if (filesize($path) !== $release['size'] || $checksum === false || 'md5:'.$checksum !== $release['checksum']) {
                throw new RuntimeException('The downloaded WFO Plant List does not match the published size and checksum.');
            }

            $this->installRelease($path, $release['version'], $release['record_id'], $release['checksum']);
        } finally {
            unlink($path);
        }

        return "Activated WFO Plant List {$release['version']}.";
    }

    /** @return array{version: string, record_id: int, file: string, size: int, checksum: string} */
    private function latestRelease(): array
    {
        $url = self::ZENODO_RECORDS_URL.'/'.self::CONCEPT_RECORD_ID.'/versions/latest';
        $record = Http::acceptJson()->connectTimeout(10)->timeout(30)->get($url)->throw()->json();
        $version = data_get($record, 'metadata.version');
        $recordId = data_get($record, 'id');
        $conceptId = data_get($record, 'conceptrecid');
        $files = data_get($record, 'files');

        if (! is_string($version) || ! preg_match('/\A\d{4}-(?:0[1-9]|1[0-2])\z/', $version)
            || ! is_int($recordId) || $recordId < 1
            || ! in_array($conceptId, [self::CONCEPT_RECORD_ID, (string) self::CONCEPT_RECORD_ID], true)
            || ! is_array($files)) {
            throw new RuntimeException('The WFO Plant List release metadata is invalid.');
        }

        $file = "wfo_plantlist_{$version}.zip";
        foreach ($files as $item) {
            if (! is_array($item) || ($item['key'] ?? null) !== $file) {
                continue;
            }
            $checksum = $item['checksum'] ?? null;
            $size = $item['size'] ?? null;
            if (is_string($checksum) && preg_match('/\Amd5:[a-f0-9]{32}\z/i', $checksum) && is_int($size) && $size > 0) {
                return ['version' => $version, 'record_id' => $recordId, 'file' => $file, 'size' => $size, 'checksum' => strtolower($checksum)];
            }
        }

        throw new RuntimeException('The WFO Plant List release is missing a verifiable ColDP archive.');
    }

    private function installRelease(string $path, string $version, int $recordId, string $checksum): void
    {
        $archive = new ZipArchive;
        if ($archive->open($path, ZipArchive::RDONLY | ZipArchive::CHECKCONS) !== true) {
            throw new RuntimeException('The WFO Plant List is not a readable ZIP archive.');
        }

        try {
            $releaseId = (int) DB::table('igsn_wfo_releases')->insertGetId([
                'version' => $version,
                'record_id' => $recordId,
                'checksum' => $checksum,
            ]);

            try {
                $this->importNames($archive, $releaseId);
                $this->importUsages($archive, $releaseId);
                DB::table('igsn_wfo_releases')->where('id', $releaseId)->update(['activated_at' => now()]);
            } catch (Throwable $exception) {
                DB::table('igsn_wfo_releases')->where('id', $releaseId)->delete();

                throw $exception;
            }
        } finally {
            $archive->close();
        }
    }

    private function importNames(ZipArchive $archive, int $releaseId): void
    {
        $names = LazyCollection::make(fn (): Generator => $this->nameRows($archive, $releaseId));
        foreach ($names->chunk(self::BATCH_SIZE) as $batch) {
            DB::table('igsn_wfo_names')->insert($batch->values()->all());
        }
    }

    /** @return Generator<int, array{release_id: int, name_id: string, rank: string, scientific_name: string, authorship: string, name_key: string, authored_key: ?string}> */
    private function nameRows(ZipArchive $archive, int $releaseId): Generator
    {
        foreach ($this->readTsv($archive, 'name.tsv', ['ID', 'scientificName', 'authorship', 'rank']) as $row) {
            $name = $row['scientificName'];
            $authorship = $row['authorship'];
            if ($name === '') {
                throw new RuntimeException('A WFO name is missing its scientific name.');
            }

            yield [
                'release_id' => $releaseId,
                'name_id' => $this->identifier($row['ID']),
                'rank' => strtolower($row['rank']),
                'scientific_name' => $name,
                'authorship' => $authorship,
                'name_key' => WfoPlantListService::nameKey($name),
                'authored_key' => $authorship === '' ? null : WfoPlantListService::nameKey($name.' '.$authorship),
            ];
        }
    }

    private function importUsages(ZipArchive $archive, int $releaseId): void
    {
        $usages = LazyCollection::make(fn (): Generator => $this->usageRows($archive, $releaseId));
        foreach ($usages->chunk(self::BATCH_SIZE) as $batch) {
            DB::table('igsn_wfo_usages')->upsert($batch->values()->all(), ['release_id', 'name_id', 'taxon_id'], ['taxon_id']);
        }
    }

    /** @return Generator<int, array{release_id: int, name_id: string, taxon_id: string}> */
    private function usageRows(ZipArchive $archive, int $releaseId): Generator
    {
        $accepted = [];
        foreach ($this->readTsv($archive, 'taxon.tsv', ['ID', 'nameID']) as $row) {
            $taxonId = $this->identifier($row['ID']);
            $accepted[$taxonId] = true;

            yield ['release_id' => $releaseId, 'name_id' => $this->identifier($row['nameID']), 'taxon_id' => $taxonId];
        }
        if ($accepted === []) {
            throw new RuntimeException('The WFO Plant List is missing accepted taxa.');
        }

        foreach ($this->readTsv($archive, 'synonym.tsv', ['nameID', 'taxonID']) as $row) {
            $taxonId = $this->identifier($row['taxonID']);
            if (! isset($accepted[$taxonId])) {
                throw new RuntimeException('A WFO synonym references an unknown accepted taxon.');
            }

            yield ['release_id' => $releaseId, 'name_id' => $this->identifier($row['nameID']), 'taxon_id' => $taxonId];
        }
    }

    /**
     * @param  list<string>  $columns
     * @return Generator<int, array<string, string>>
     */
    private function readTsv(ZipArchive $archive, string $filename, array $columns): Generator
    {
        $stream = $archive->getStream($filename);
        if ($stream === false) {
            throw new RuntimeException("The WFO Plant List is missing {$filename}.");
        }

        try {
            $headers = fgetcsv($stream, separator: "\t", escape: '') ?: [];
            $positions = [];
            foreach ($columns as $column) {
                $position = array_search($column, $headers, true);
                if ($position === false) {
                    throw new RuntimeException("The WFO Plant List is missing the {$column} column in {$filename}.");
                }
                $positions[$column] = $position;
            }

            while (($fields = fgetcsv($stream, separator: "\t", escape: '')) !== false) {
                if ($fields === [null]) {
                    continue;
                }

                $row = [];
                foreach ($positions as $column => $position) {
                    $row[$column] = trim($fields[$position] ?? '');
                }

                yield $row;
            }
        } finally {
            fclose($stream);
        }
    }

    private function identifier(string $value): string
    {
        if (! preg_match('/\Awfo-\d{10}\z/', $value)) {
            throw new RuntimeException('The WFO Plant List contains an invalid WFO identifier.');
        }

        return $value;
    }
}
