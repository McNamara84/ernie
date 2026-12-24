<?php

declare(strict_types=1);

namespace App\Enums;

enum BackgroundJobRetryMode: string
{
    case NEVER = 'never';
    /** Laravel repeats the job that it stored after the failure. */
    case STORED_JOB = 'stored_job';
    /** The page that started the job would start it in the same way. */
    case NEW_JOB = 'new_job';
    /** The run repeats its failed items. */
    case RUN_ITEMS = 'run_items';
}
