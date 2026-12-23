<?php

declare(strict_types=1);

namespace App\Contracts;

/**
 * Names the subject of a queue job in the background job history.
 */
interface DescribesBackgroundJob
{
    /**
     * Return identifiers only. Personal data, message texts and credentials
     * must not be part of the history.
     *
     * @return array<string, scalar>
     */
    public function backgroundJobContext(): array;
}
