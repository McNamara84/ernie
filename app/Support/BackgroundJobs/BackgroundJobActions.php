<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

/** What an administrator can do with one entry now. */
final readonly class BackgroundJobActions
{
    /**
     * @param  string|null  $cancelEffect  Null if the job cannot be cancelled
     * @param  string|null  $retryEffect  Null if the job cannot be retried
     * @param  string|null  $hint  Why an action that one would expect is not available
     */
    public function __construct(
        public ?string $cancelEffect = null,
        public ?string $retryEffect = null,
        public ?string $hint = null,
    ) {}
}
