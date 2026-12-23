<?php

declare(strict_types=1);

namespace Tests\Fixtures\BackgroundJobs;

use App\Contracts\DescribesBackgroundJob;
use Closure;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

/** A queue job whose behavior is defined by each test. */
class ProbeJob implements DescribesBackgroundJob, ShouldQueue
{
    use Queueable;

    /** @var Closure(self): void|null */
    public static ?Closure $handler = null;

    public int $tries = 2;

    public function __construct(public readonly string $secret = 'curator@example.org') {}

    /** @return array<string, string> */
    public function backgroundJobContext(): array
    {
        return ['probe' => 'visible'];
    }

    public function handle(): void
    {
        if (self::$handler !== null) {
            (self::$handler)($this);
        }
    }
}
