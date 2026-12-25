<?php

declare(strict_types=1);

namespace App\Services\Citations;

use App\Models\IdentifierType;
use App\Models\RelatedIdentifier;
use App\Models\Resource;
use App\Models\User;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\OaiPmh\OaiPmhDatestampService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use JsonException;

/**
 * @phpstan-type Selection array{id: int, resourceId: int, sourceIndex: int, url: string, relationType: string, label: string, oldHash: string}
 */
final readonly class UrlLabelImportService
{
    private const PAGE_SIZE = 100;

    /** @param list<string> $urls
     * @return array{occurrences: list<array<string, mixed>>, nextCursor: int|null}
     */
    public function preview(User $user, array $urls, int $after): array
    {
        $typeId = IdentifierType::where('slug', 'URL')->value('id');
        $rows = RelatedIdentifier::query()
            ->with(['resource.titles.titleType', 'relationType'])
            ->where('identifier_type_id', $typeId)
            ->whereIn(DB::raw('TRIM(identifier)'), $urls)
            ->where('id', '>', $after)->orderBy('id')->limit(self::PAGE_SIZE + 1)->get();
        $page = $rows->take(self::PAGE_SIZE);
        $matches = array_fill_keys($urls, true);
        $occurrences = [];
        foreach ($page as $row) {
            $url = trim($row->identifier);
            // The database collation may match other paths differing only in case or accents.
            if (! isset($matches[$url]) || ! $user->can('view', $row->resource)) {
                continue;
            }

            $occurrences[] = [
                'id' => $row->id, 'resourceId' => $row->resource_id,
                'resourceTitle' => $row->resource->main_title ?? $row->resource->doi ?? 'Resource #'.$row->resource_id,
                'identifier' => $url, 'relationType' => $row->relationType->slug,
                'label' => $row->citation_label,
                'token' => $user->can('update', $row->resource) ? Crypt::encryptString(json_encode([
                    'user' => $user->id, 'id' => $row->id, 'resourceId' => $row->resource_id,
                    'urlHash' => hash('sha256', $url), 'relationType' => $row->relationType->slug,
                    'oldHash' => hash('sha256', (string) $row->citation_label),
                ], JSON_THROW_ON_ERROR)) : null,
            ];
        }

        return ['occurrences' => $occurrences, 'nextCursor' => $rows->count() > self::PAGE_SIZE ? $page->last()?->id : null];
    }

    /**
     * @param  list<array{token: string, sourceIndex: int}>  $updates
     * @param  array<int, array<string, mixed>>  $sources
     * @return list<Selection>
     */
    public function selections(?User $user, array $updates, array $sources, ?int $currentId): array
    {
        $selected = [];
        foreach ($updates as $update) {
            try {
                $proof = json_decode(Crypt::decryptString($update['token']), true, flags: JSON_THROW_ON_ERROR);
            } catch (DecryptException|JsonException) {
                $proof = null;
            }

            $index = (int) $update['sourceIndex'];
            $source = $sources[$index] ?? [];
            $url = trim((string) ($source['identifier'] ?? ''));
            $label = trim((string) ($source['citationLabel'] ?? ''));
            if ($user === null || ($proof['user'] ?? null) !== $user->id || ! is_int($proof['id'] ?? null)
                || ! is_int($proof['resourceId'] ?? null) || ! is_string($proof['oldHash'] ?? null)
                || ! is_string($proof['relationType'] ?? null) || $proof['relationType'] !== ($source['relationType'] ?? null)
                || $proof['resourceId'] === $currentId || isset($selected[$proof['id']])
                || ($source['identifierType'] ?? null) !== 'URL' || $label === '' || ($proof['urlHash'] ?? null) !== hash('sha256', $url)) {
                throw $this->conflict();
            }

            $selected[$proof['id']] = ['id' => $proof['id'], 'resourceId' => $proof['resourceId'], 'oldHash' => $proof['oldHash'],
                'sourceIndex' => $index, 'url' => $url, 'relationType' => $proof['relationType'], 'label' => $label];
        }

        return array_values($selected);
    }

    /** Apply inside the editor's transaction, after saving and locking the source resource.
     *
     * @param  list<Selection>  $selections
     */
    public function apply(User $user, Resource $source, array $selections): void
    {
        $resources = Resource::query()->with('landingPage')->whereKey(array_column($selections, 'resourceId'))
            ->orderBy('id')->lockForUpdate()->get()->keyBy('id');
        $rows = RelatedIdentifier::query()->with(['identifierType', 'relationType'])->whereKey(array_column($selections, 'id'))
            ->orderBy('id')->lockForUpdate()->get()->keyBy('id');
        $sourceRows = $source->relatedIdentifiers()->orderBy('position')->get()->values();
        $changed = [];
        foreach ($selections as $selection) {
            $resource = $resources->get($selection['resourceId']);
            $row = $rows->get($selection['id']);
            $origin = $sourceRows->get($selection['sourceIndex']);
            if ($resource === null || $row === null || $origin === null || $row->resource_id !== $resource->id
                || $row->identifierType?->slug !== 'URL' || trim($row->identifier) !== $selection['url']
                || $row->relationType->slug !== $selection['relationType'] || $origin->relation_type_id !== $row->relation_type_id
                || $origin->identifier_type_id !== $row->identifier_type_id || $origin->identifier !== $selection['url']
                || $origin->citation_label !== $selection['label']) {
                throw $this->conflict();
            }
            Gate::forUser($user)->authorize('update', $resource);
            if ($row->citation_label === $selection['label']) {
                continue;
            }
            if ($selection['oldHash'] !== hash('sha256', (string) $row->citation_label)) {
                throw $this->conflict();
            }
            $row->update(['citation_label' => $selection['label'], 'citation_label_parts' => null]);
            $changed[$resource->id] = $resource;
        }

        foreach ($changed as $resource) {
            app(OaiPmhDatestampService::class)->touchResource($resource->id);
            app(ResourceListingProjectionRefreshService::class)->schedule($resource->id);
            $pageId = $resource->landingPage?->id;
            if ($pageId !== null) {
                DB::afterCommit(fn () => app(LandingPageRenderDataCacheService::class)->forgetById($pageId));
            }
        }
    }

    private function conflict(): ValidationException
    {
        return ValidationException::withMessages(['relatedWorkLabelUpdates' => 'The selected URL labels changed. Review the current labels in Related Works before saving again.']);
    }
}
