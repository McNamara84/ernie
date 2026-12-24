<?php

declare(strict_types=1);

namespace App\Contracts;

/**
 * A queue job that leaves something behind when an administrator cancels it.
 */
interface HandlesCancellation
{
    /**
     * Release locks and inform the page that started the job. This runs instead
     * of the job if it has not started yet, and otherwise when it stops.
     */
    public function cancelled(): void;
}
