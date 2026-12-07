<?php

declare(strict_types=1);

namespace App\Support;

final readonly class ResourceImpactFilter
{
    public function __construct(
        public ?string $doi = null,
        public ?int $communityId = null,
    ) {}

    public function isActive(): bool
    {
        return $this->doi !== null || $this->communityId !== null;
    }

    /**
     * @return array{doi: string|null, community_id: int|null}
     */
    public function toArray(): array
    {
        return [
            'doi' => $this->doi,
            'community_id' => $this->communityId,
        ];
    }
}
