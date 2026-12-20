<?php

declare(strict_types=1);

namespace App\Support\Identifiers;

use App\Enums\IdentifierCheckStatus;

/**
 * Immutable result of {@see IdentifierChecksum::check()}.
 */
final readonly class IdentifierCheckResult
{
    private function __construct(
        public IdentifierCheckStatus $status,
        public string $type,
        public ?string $core,
        public ?string $message,
    ) {}

    public static function valid(string $type, string $core): self
    {
        return new self(IdentifierCheckStatus::VALID, $type, $core, null);
    }

    public static function invalid(string $type, string $core, string $message): self
    {
        return new self(IdentifierCheckStatus::INVALID, $type, $core, $message);
    }

    public static function unchecked(string $type): self
    {
        return new self(IdentifierCheckStatus::UNCHECKED, $type, null, null);
    }

    public function isValid(): bool
    {
        return $this->status === IdentifierCheckStatus::VALID;
    }

    public function isInvalid(): bool
    {
        return $this->status === IdentifierCheckStatus::INVALID;
    }

    /**
     * @return array{type: string, status: string, core: string|null, message: string|null}
     */
    public function toArray(): array
    {
        return [
            'type' => $this->type,
            'status' => $this->status->value,
            'core' => $this->core,
            'message' => $this->message,
        ];
    }
}
