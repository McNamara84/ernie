<?php

declare(strict_types=1);

namespace App\Enums;

enum BackgroundJobStatus: string
{
    case QUEUED = 'queued';
    case RUNNING = 'running';
    case PAUSED = 'paused';
    case CANCEL_REQUESTED = 'cancel_requested';
    case COMPLETED = 'completed';
    case FAILED = 'failed';
    case CANCELLED = 'cancelled';
    case INTERRUPTED = 'interrupted';

    /** @return list<self> */
    public static function activeCases(): array
    {
        return [self::QUEUED, self::RUNNING, self::PAUSED, self::CANCEL_REQUESTED];
    }

    /** @return list<self> */
    public static function terminalCases(): array
    {
        return [self::COMPLETED, self::FAILED, self::CANCELLED, self::INTERRUPTED];
    }

    public function isActive(): bool
    {
        return in_array($this, self::activeCases(), true);
    }

    public function isTerminal(): bool
    {
        return ! $this->isActive();
    }
}
