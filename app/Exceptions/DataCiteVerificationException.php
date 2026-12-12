<?php

declare(strict_types=1);

namespace App\Exceptions;

final class DataCiteVerificationException extends \RuntimeException
{
    public const IGSN_ALREADY_REGISTERED = 'igsn_already_registered';

    public static function igsnAlreadyRegistered(): self
    {
        return new self(self::IGSN_ALREADY_REGISTERED, 'This IGSN is already registered at DataCite. Use Update Metadata to change its metadata.');
    }

    public function __construct(
        public readonly string $reason,
        string $message,
        public readonly bool $retryable = false,
    ) {
        parent::__construct($message);
    }
}
