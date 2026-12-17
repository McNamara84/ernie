<?php

declare(strict_types=1);

namespace App\Enums;

enum IgsnCsvImportStatus: string
{
    case QUEUED = 'queued';
    case VALIDATING = 'validating';
    case IMPORTING = 'importing';
    case PAUSED = 'paused';
    case COMPLETED = 'completed';
    case FAILED = 'failed';

    public function isTerminal(): bool
    {
        return $this === self::COMPLETED || $this === self::FAILED;
    }
}
