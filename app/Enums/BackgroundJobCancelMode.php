<?php

declare(strict_types=1);

namespace App\Enums;

enum BackgroundJobCancelMode: string
{
    case NEVER = 'never';
    /** The job is removed from its queue. */
    case BEFORE_START = 'before_start';
    /** A running job also stops, because it regularly checks for a cancellation. */
    case ANY_TIME = 'any_time';
}
