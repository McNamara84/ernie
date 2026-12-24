<?php

declare(strict_types=1);

namespace App\Exceptions;

use RuntimeException;

/** Stops a running queue job at a point where its stored results are complete. */
final class BackgroundJobCancelledException extends RuntimeException
{
    public function __construct()
    {
        parent::__construct('Cancelled by an administrator.');
    }
}
