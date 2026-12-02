<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use Illuminate\Support\Facades\DB;

/**
 * @phpstan-type Release array{id: int, version: string, record_id: int, checksum: string}
 * @phpstan-type Candidate array{name_id: string, taxon_id: string, rank: string, authorship: string}
 */
final class WfoPlantListService
{
    /** @return Release|null */
    public function activeRelease(): ?array
    {
        $release = DB::table('igsn_wfo_releases')
            ->whereNotNull('activated_at')
            ->orderByDesc('version')
            ->orderByDesc('record_id')
            ->orderByDesc('id')
            ->first();

        return $release === null ? null : [
            'id' => (int) $release->id,
            'version' => (string) $release->version,
            'record_id' => (int) $release->record_id,
            'checksum' => (string) $release->checksum,
        ];
    }

    public static function cleanName(string $value): string
    {
        return trim(preg_replace('/\s+/u', ' ', $value) ?? $value);
    }

    public static function nameKey(string $value): string
    {
        // A digest keeps exact comparisons independent of database collation.
        return hash('sha256', mb_strtolower(self::cleanName($value)));
    }

    /** @return list<Candidate> */
    public function candidates(int $releaseId, string $name, ?string $rank): array
    {
        $key = self::nameKey($name);
        $usages = DB::table('igsn_wfo_names as names')
            ->join('igsn_wfo_usages as usages', function ($join): void {
                $join->on('names.release_id', '=', 'usages.release_id')
                    ->on('names.name_id', '=', 'usages.name_id');
            })
            ->where('names.release_id', $releaseId)
            ->where(function ($query) use ($key): void {
                $query->where('names.name_key', $key)->orWhere('names.authored_key', $key);
            })
            ->when($rank !== null, fn ($query) => $query->where('names.rank', $rank))
            ->orderBy('names.name_id')
            ->orderBy('usages.taxon_id')
            ->get(['names.name_id', 'usages.taxon_id', 'names.rank', 'names.authorship']);

        // Different spellings or name records may denote the same concept.
        $candidates = [];
        foreach ($usages as $usage) {
            $taxonId = (string) $usage->taxon_id;
            $candidates[$taxonId] ??= [
                'name_id' => (string) $usage->name_id,
                'taxon_id' => $taxonId,
                'rank' => (string) $usage->rank,
                'authorship' => (string) $usage->authorship,
            ];
        }

        return array_values($candidates);
    }
}
