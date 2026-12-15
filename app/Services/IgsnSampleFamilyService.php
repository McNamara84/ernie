<?php

declare(strict_types=1);

namespace App\Services;

use App\Models\AlternateIdentifier;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use App\Services\Resources\IgsnListingHierarchyQueryService;
use App\Support\IgsnIdentifier;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;

final class IgsnSampleFamilyService
{
    private const PRIVATE_SAMPLE_NAME = 'Private sample';

    public function __construct(private readonly IgsnListingHierarchyQueryService $hierarchy = new IgsnListingHierarchyQueryService) {}

    /**
     * Build the complete locally known sample family for an IGSN resource.
     *
     * @return array{
     *     root: array{
     *         resource_id: int,
     *         name: string|null,
     *         igsn: string|null,
     *         sample_type: string|null,
     *         landing_page: array{public_url: string}|null,
     *         children: array<mixed>
     *     },
     *     member_count: int
     * }|null
     */
    public function forResource(Resource $resource): ?array
    {
        if (! $resource->exists) {
            return null;
        }
        if ($resource->relationLoaded('igsnMetadata')) {
            $metadata = $resource->getRelation('igsnMetadata');
            if (! $metadata instanceof IgsnMetadata || ! $metadata->exists) {
                return null;
            }
        }

        // Retry any work left by an interrupted post-commit refresh before
        // constructing a cacheable response, even if nobody opened the list.
        app(IgsnListingHierarchyIndexService::class)->refreshPending();
        $id = (int) $resource->getKey();
        $parents = $this->hierarchy->familyParents([$id], logCycles: true);
        if (count($parents) < 2 || ! array_key_exists($id, $parents)) {
            return null;
        }

        $family = [];
        foreach (array_chunk(array_keys($parents), 500) as $batch) {
            foreach ($this->metadataQuery()->whereIntegerInRaw('resource_id', $batch)->get() as $member) {
                $family[(int) $member->resource_id] = $member;
            }
        }
        // A concurrent deletion can invalidate the graph between reads.
        if (count($family) !== count($parents)) {
            return null;
        }

        $root = $family[array_key_first($parents)];
        $rendered = [];

        return [
            'root' => $this->buildNode($root, $this->childrenByParent($family, $parents), $rendered),
            'member_count' => count($family),
        ];
    }

    /** @return list<int> */
    public function resourceIdsForResourceId(int $resourceId): array
    {
        return $this->resourceIdsForResources([$resourceId]);
    }

    /**
     * @param  list<int>  $resourceIds
     * @return list<int>
     */
    public function resourceIdsForResources(array $resourceIds): array
    {
        return array_keys($this->hierarchy->familyParents($resourceIds));
    }

    /**
     * @param  array<int, IgsnMetadata>  $family
     * @param  array<int, ?int>  $parents
     * @return array<int, list<IgsnMetadata>>
     */
    private function childrenByParent(array $family, array $parents): array
    {
        $childrenByParent = [];
        foreach ($parents as $id => $parentId) {
            if ($parentId !== null) {
                $childrenByParent[$parentId][] = $family[$id];
            }
        }

        foreach ($childrenByParent as $parentResourceId => $children) {
            usort($children, fn (IgsnMetadata $left, IgsnMetadata $right): int => $this->compareNodes($left, $right));
            $childrenByParent[$parentResourceId] = $children;
        }

        return $childrenByParent;
    }

    /**
     * @param  array<int, list<IgsnMetadata>>  $childrenByParent
     * @param  array<int, true>  $rendered
     * @return array{
     *     resource_id: int,
     *     name: string|null,
     *     igsn: string|null,
     *     sample_type: string|null,
     *     landing_page: array{public_url: string}|null,
     *     children: array<mixed>
     * }
     */
    private function buildNode(IgsnMetadata $metadata, array $childrenByParent, array &$rendered): array
    {
        $rendered[(int) $metadata->resource_id] = true;

        $children = [];
        foreach ($childrenByParent[(int) $metadata->resource_id] ?? [] as $child) {
            if (isset($rendered[(int) $child->resource_id])) {
                continue;
            }

            $children[] = $this->buildNode($child, $childrenByParent, $rendered);
        }

        // Keep the structural placeholder so public descendants remain reachable,
        // but never serialize identifying metadata or links for a private sample.
        if ($metadata->is_private) {
            return [
                'resource_id' => (int) $metadata->resource_id,
                'name' => self::PRIVATE_SAMPLE_NAME,
                'igsn' => null,
                'sample_type' => null,
                'landing_page' => null,
                'children' => $children,
            ];
        }

        $resource = $metadata->resource;
        $landingPage = $resource->landingPage;

        return [
            'resource_id' => (int) $resource->id,
            'name' => $this->sampleName($resource),
            'igsn' => is_string($resource->doi) ? IgsnIdentifier::handleFromDoi($resource->doi) : null,
            'sample_type' => is_string($metadata->sample_type) && trim($metadata->sample_type) !== ''
                ? trim($metadata->sample_type)
                : null,
            'landing_page' => $landingPage instanceof LandingPage && $landingPage->isPublished()
                ? ['public_url' => $landingPage->public_url]
                : null,
            'children' => $children,
        ];
    }

    private function compareNodes(IgsnMetadata $left, IgsnMetadata $right): int
    {
        $leftResource = $left->resource;
        $rightResource = $right->resource;
        $leftName = $left->is_private ? self::PRIVATE_SAMPLE_NAME : ($this->sampleName($leftResource) ?? '');
        $rightName = $right->is_private ? self::PRIVATE_SAMPLE_NAME : ($this->sampleName($rightResource) ?? '');
        $nameComparison = strnatcasecmp($leftName, $rightName);

        if ($nameComparison !== 0) {
            return $nameComparison;
        }

        $leftIgsn = ! $left->is_private && is_string($leftResource->doi) ? (IgsnIdentifier::handleFromDoi($leftResource->doi) ?? '') : '';
        $rightIgsn = ! $right->is_private && is_string($rightResource->doi) ? (IgsnIdentifier::handleFromDoi($rightResource->doi) ?? '') : '';
        $igsnComparison = strnatcasecmp($leftIgsn, $rightIgsn);

        return $igsnComparison !== 0
            ? $igsnComparison
            : ((int) $leftResource->id <=> (int) $rightResource->id);
    }

    private function sampleName(Resource $resource): ?string
    {
        $alternateIdentifiers = $resource->relationLoaded('alternateIdentifiers')
            ? $resource->alternateIdentifiers
            : new Collection;

        $name = $alternateIdentifiers
            ->sortBy('position')
            ->first(static fn (AlternateIdentifier $identifier): bool => strcasecmp($identifier->type, 'Local accession number') === 0)
            ?->value;

        if (! is_string($name)) {
            return null;
        }

        $name = trim($name);

        return $name !== '' ? $name : null;
    }

    /**
     * @return Builder<IgsnMetadata>
     */
    private function metadataQuery(): Builder
    {
        return IgsnMetadata::query()->with([
            'resource.alternateIdentifiers',
            'resource.landingPage.externalDomain',
        ]);
    }
}
