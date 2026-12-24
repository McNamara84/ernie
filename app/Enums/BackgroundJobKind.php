<?php

declare(strict_types=1);

namespace App\Enums;

enum BackgroundJobKind: string
{
    /** One entry per queue job. */
    case QUEUE = 'queue';

    /** One entry per run; the run table is the source of truth. */
    case RUN = 'run';

    /** One entry per type and hour for small jobs that run once per resource. */
    case AGGREGATE = 'aggregate';

    /** One entry per execution of a scheduled task. */
    case TASK = 'task';
}
