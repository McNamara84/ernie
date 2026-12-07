<?php

declare(strict_types=1);

namespace App\Support;

use App\Services\IgsnRegistrationDependenciesService;

/**
 * @phpstan-import-type ParentLinks from IgsnRegistrationDependenciesService
 *
 * @phpstan-type AdditionalParent array{id: int, identifier: string, title: ?string}
 */
final readonly class IgsnRegistrationPlan
{
    /**
     * @param  list<int>  $selectedIds
     * @param  list<int>  $orderedIds
     * @param  list<int>  $alreadyRegisteredIds
     * @param  ParentLinks  $parents
     * @param  list<AdditionalParent>  $additionalParents
     * @param  array<int, string>  $fingerprints
     */
    public function __construct(
        public array $selectedIds,
        public array $orderedIds,
        public array $parents,
        public array $additionalParents,
        public array $fingerprints,
        public bool $simulation,
        public string $context,
        public array $alreadyRegisteredIds = [],
    ) {}
}
