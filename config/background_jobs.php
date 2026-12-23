<?php

declare(strict_types=1);

return [
    // Switches the recording off without a code change. Jobs themselves are not affected.
    'enabled' => (bool) env('BACKGROUND_JOBS_ENABLED', true),

    // Finished entries are deleted after this period.
    'retention_days' => (int) env('BACKGROUND_JOBS_RETENTION_DAYS', 30),

    // A running job stores its progress at most once per interval.
    'progress_interval_seconds' => 2,

    // An active entry without a queue job counts as interrupted after this period.
    'interrupted_after_seconds' => 300,
];
