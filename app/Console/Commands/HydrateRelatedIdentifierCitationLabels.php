<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Models\IdentifierType;
use App\Models\RelatedIdentifier;
use App\Services\Citations\CitationLabelHydrationService;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;

#[Description('Hydrate missing citation labels for existing DOI and URL related identifiers.')]
#[Signature('related-identifiers:hydrate-citation-labels
                            {--limit=0 : Maximum number of missing related identifiers to process (0 = all)}
                            {--after-id=0 : Process only related identifiers with an ID greater than this cursor}')]
class HydrateRelatedIdentifierCitationLabels extends Command
{
    public function __construct(
        private readonly CitationLabelHydrationService $hydration,
    ) {
        parent::__construct();
    }

    public function handle(): int
    {
        $identifierTypeIds = IdentifierType::query()
            ->whereIn('slug', ['DOI', 'URL'])
            ->pluck('id', 'slug');

        if (! $identifierTypeIds->has('DOI') || ! $identifierTypeIds->has('URL')) {
            $this->error('DOI and URL identifier types not found. Seed identifier types before running this command.');

            return self::FAILURE;
        }

        $afterId = max(0, (int) $this->option('after-id'));

        $baseQuery = $this->hydration->missing()->where('id', '>', $afterId);

        $limit = max(0, (int) $this->option('limit'));

        $query = clone $baseQuery;

        if ($limit > 0) {
            $query = RelatedIdentifier::query()
                ->with('identifierType')
                ->whereKey(
                    (clone $baseQuery)
                        ->orderBy('id')
                        ->limit($limit)
                        ->pluck('id'),
                );
        }

        $total = (clone $query)->count();

        if ($total === 0) {
            $this->info('No missing DOI or URL citation labels found.');

            return self::SUCCESS;
        }

        $processed = 0;
        $updated = 0;
        $unresolved = 0;
        $lastProcessedId = $afterId;

        $this->info("Hydrating missing citation labels for {$total} DOI or URL related identifier(s)...");

        $query->orderBy('id')->chunkById(100, function ($relatedIdentifiers) use (&$lastProcessedId, &$processed, &$unresolved, &$updated): void {
            $processed += $relatedIdentifiers->count();
            $lastProcessedId = (int) $relatedIdentifiers->max('id');
            $result = $this->hydration->hydrate($relatedIdentifiers);
            $updated += $result['updated'];
            $unresolved += $result['unresolved'];
        });

        $this->info("Processed {$processed} missing DOI or URL related identifier(s).");
        $this->info("Hydrated {$updated} citation label(s).");

        if ($limit > 0 && (clone $baseQuery)->where('id', '>', $lastProcessedId)->exists()) {
            $this->line(
                "Continue with: php artisan related-identifiers:hydrate-citation-labels --limit={$limit} --after-id={$lastProcessedId}",
            );
        }

        if ($unresolved > 0) {
            $this->warn("{$unresolved} related identifier(s) remain without a citation label.");
        }

        return self::SUCCESS;
    }
}
