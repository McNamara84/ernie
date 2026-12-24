<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Enums\BackgroundJobCancelMode;
use App\Enums\BackgroundJobRetryMode;

/** What an administrator can generally do with a type of job. */
final readonly class BackgroundJobControls
{
    /** @param string $note Shown instead of an action that is never available */
    public function __construct(
        public BackgroundJobCancelMode $cancel = BackgroundJobCancelMode::NEVER,
        public BackgroundJobRetryMode $retry = BackgroundJobRetryMode::NEVER,
        public string $cancelEffect = '',
        public string $retryEffect = 'The job is added to the queue again.',
        public string $note = 'Jobs of this type cannot be cancelled or retried here.',
    ) {}
}
