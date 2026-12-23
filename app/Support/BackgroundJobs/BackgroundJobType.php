<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Enums\BackgroundJobKind;

final readonly class BackgroundJobType
{
    public function __construct(
        public string $key,
        public string $label,
        public BackgroundJobKind $kind,
    ) {}
}
