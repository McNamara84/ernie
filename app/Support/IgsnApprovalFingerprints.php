<?php

declare(strict_types=1);

namespace App\Support;

final readonly class IgsnApprovalFingerprints
{
    private function __construct(
        public string $current,
        private ?string $legacy = null,
    ) {}

    /** @param  list<mixed>  $inputs */
    public static function forPublication(array $inputs, bool $planned): self
    {
        if (! $planned) {
            return new self(self::hash($inputs));
        }

        // Planned approvals used to end with is_private. Always write false, but
        // accept either historical value regardless of the flag stored today.
        return new self(self::hash([...$inputs, false]), self::hash([...$inputs, true]));
    }

    /** @param  list<mixed>  $inputs */
    public function forPreview(array $inputs): self
    {
        return new self(
            self::hash([$this->current, ...$inputs]),
            $this->legacy === null ? null : self::hash([$this->legacy, ...$inputs]),
        );
    }

    public function matches(?string $saved): bool
    {
        return $saved !== null && ($saved === $this->current || $saved === $this->legacy);
    }

    /** @param  list<mixed>  $inputs */
    private static function hash(array $inputs): string
    {
        return hash('sha256', json_encode($inputs, JSON_THROW_ON_ERROR));
    }
}
