<?php

declare(strict_types=1);

namespace Tests\Support;

use Illuminate\Support\Facades\Http;

use function Tests\Helpers\sizeFormatZipFixtureData;

require_once __DIR__.'/../Helpers/ZipFixture.php';

final class WfoPlantListFixture
{
    public const string LATEST_URL = 'https://zenodo.org/api/records/7460141/versions/latest';

    /** @param array<string, string|null> $overrides */
    public static function archive(array $overrides = []): string
    {
        $entries = array_replace([
            'name.tsv' => implode("\n", [
                "ID\tscientificName\tauthorship\trank",
                "wfo-9000000001\t\"Picea glauca\"\t(Moench) Voss\tspecies",
                "wfo-9000000002\tPicea fixtureana\tExample\tspecies",
                "wfo-9000000003\tPicea\tA.Dietr.\tgenus",
                "wfo-9000000004\tRubus spectabilis\tPursh\tspecies",
                "wfo-9000000005\tRubus spectabilis\tMercier\tspecies",
                "wfo-9000000006\tRubus mercieri\tGenev.\tspecies",
                "wfo-9000000007\tTestflora unplaced\tFixture\tspecies",
                "wfo-9000000008\tPicea glauca\tFixture\tspecies",
                "wfo-9000000009\tTestflora borealis\tFixture\tspecies",
            ]),
            'taxon.tsv' => implode("\n", [
                "ID\tnameID",
                "wfo-9000000101\twfo-9000000001",
                "wfo-9000000103\twfo-9000000003",
                "wfo-9000000104\twfo-9000000004",
                "wfo-9000000106\twfo-9000000006",
                "wfo-9000000109\twfo-9000000009",
            ]),
            'synonym.tsv' => implode("\n", [
                "nameID\ttaxonID",
                "wfo-9000000002\twfo-9000000101",
                "wfo-9000000005\twfo-9000000106",
                "wfo-9000000008\twfo-9000000101",
                "wfo-9000000008\twfo-9000000101",
                '',
                '',
            ]),
        ], $overrides);

        return sizeFormatZipFixtureData(array_filter($entries, is_string(...)));
    }

    /** @return array<string, mixed> */
    public static function record(string $archive, string $version = '2026-06', int $record = 1629001): array
    {
        return [
            'id' => $record,
            'conceptrecid' => '7460141',
            'metadata' => ['version' => $version],
            'files' => [
                ['key' => 'families_dwc.tar.gz'],
                [
                    'key' => "wfo_plantlist_{$version}.zip",
                    'size' => strlen($archive),
                    'checksum' => 'md5:'.md5($archive),
                ],
            ],
        ];
    }

    public static function archiveUrl(string $version = '2026-06', int $record = 1629001): string
    {
        return "https://zenodo.org/api/records/{$record}/files/wfo_plantlist_{$version}.zip/content";
    }

    public static function fakeRelease(?string $archive = null): void
    {
        $archive ??= self::archive();
        Http::preventStrayRequests()->fake([
            self::LATEST_URL => Http::response(self::record($archive)),
            self::archiveUrl() => Http::response($archive),
        ]);
    }
}
