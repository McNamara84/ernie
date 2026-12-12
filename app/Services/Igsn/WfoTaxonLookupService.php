<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use App\Exceptions\WfoPlantListUnavailable;

/**
 * One lookup per import pins the reference release and reuses matches across rows.
 *
 * @phpstan-import-type Release from WfoPlantListService
 * @phpstan-import-type Candidate from WfoPlantListService
 *
 * @phpstan-type ReleaseSnapshot array{release: Release|null}
 * @phpstan-type TaxonReference array{version: string, record_id: int, checksum: string, submitted_name: string, status: 'matched'|'ambiguous', name_id: ?string, taxon_id: ?string, rank: ?string, candidates: list<Candidate>}
 */
final class WfoTaxonLookupService
{
    private const array ALIASES = ['rubus spectablis' => 'Rubus spectabilis'];

    /** @var Release|null */
    private ?array $release = null;

    /** @var array<string, list<Candidate>> */
    private array $matches = [];

    /** @param ReleaseSnapshot|null $releaseSnapshot */
    public function __construct(
        private readonly WfoPlantListService $plantList = new WfoPlantListService,
        private readonly ?array $releaseSnapshot = null,
    ) {}

    /** @return array{value: string, taxon_reference: TaxonReference}|null */
    public function resolve(string $submittedName): ?array
    {
        $name = WfoPlantListService::cleanName($submittedName);
        $name = self::ALIASES[mb_strtolower($name)] ?? $name;

        // igsn_classifications.value is limited to 255 characters.
        if (mb_strlen($name) > 255) {
            return null;
        }

        $release = $this->release ??= (
            $this->releaseSnapshot === null ? $this->plantList->activeRelease() : $this->releaseSnapshot['release']
        ) ?? throw new WfoPlantListUnavailable('The World Flora Online reference is unavailable.');

        $genusOnly = preg_match('/^(\S+) sp\.$/iu', $name, $parts) === 1;
        $lookupName = $genusOnly ? $parts[1] : $name;
        $rank = $genusOnly ? 'genus' : null;
        $cacheKey = $rank.':'.WfoPlantListService::nameKey($lookupName);
        $candidates = $this->matches[$cacheKey] ??= $this->plantList->candidates($release['id'], $lookupName, $rank);

        if ($candidates === []) {
            return null;
        }

        $match = count($candidates) === 1 ? $candidates[0] : null;

        return [
            'value' => $name,
            'taxon_reference' => [
                'version' => $release['version'],
                'record_id' => $release['record_id'],
                'checksum' => $release['checksum'],
                'submitted_name' => $submittedName,
                'status' => $match === null ? 'ambiguous' : 'matched',
                'name_id' => $match['name_id'] ?? null,
                'taxon_id' => $match['taxon_id'] ?? null,
                'rank' => $match['rank'] ?? null,
                'candidates' => $match === null ? $candidates : [],
            ],
        ];
    }
}
