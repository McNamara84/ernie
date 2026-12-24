<?php

declare(strict_types=1);

use App\Enums\BackgroundJobStatus;
use App\Enums\EditorContext;
use App\Jobs\RefreshElmoCacheJob;
use App\Models\BackgroundJobRecord;
use App\Models\User;
use App\Services\BackgroundJobs\BackgroundJobControlService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

uses()->group('mysql-sensitive');

beforeEach(function (): void {
    if (DB::connection()->getDriverName() !== 'mysql') {
        $this->markTestSkipped('Requires the MySQL 9.7 test server.');
    }

    // Independent connections only see committed rows, so this test cleans up itself.
    config([
        'database.connections.mysql_worker' => config('database.connections.mysql'),
        'queue.connections.elmo_worker' => [...config('queue.connections.elmo'), 'connection' => 'mysql_worker'],
    ]);
    $this->admin = User::factory()->admin()->create();
    RefreshElmoCacheJob::dispatch(EditorContext::ELMO, 'test', (string) Str::uuid());
    $this->record = BackgroundJobRecord::query()->latest('id')->firstOrFail();
    DB::commit();
});

afterEach(function (): void {
    if (! isset($this->record)) {
        return;
    }
    DB::table('jobs')->where('queue', 'elmo-cache-refresh')->delete();
    $this->record->delete();
    $this->admin->delete();
    DB::purge('mysql_worker');
    DB::beginTransaction();
});

it('hides a job from the workers while it is being cancelled', function (): void {
    $taken = 'nothing tried';
    DB::connection()->beforeExecuting(function (string $query) use (&$taken): void {
        if (str_starts_with($query, 'delete from `jobs`') && $taken === 'nothing tried') {
            $taken = Queue::connection('elmo_worker')->pop('elmo-cache-refresh');
        }
    });

    app(BackgroundJobControlService::class)->cancel($this->record, $this->admin);

    expect($taken)->toBeNull()
        ->and(DB::table('jobs')->where('queue', 'elmo-cache-refresh')->count())->toBe(0)
        ->and($this->record->refresh()->status)->toBe(BackgroundJobStatus::CANCELLED);
});

it('leaves the job to a worker that takes it at the same moment', function (): void {
    DB::disconnect();
    $pair = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
    if ($pair === false || ($pid = pcntl_fork()) === -1) {
        throw new RuntimeException('Could not start a concurrent worker.');
    }
    if ($pid === 0) {
        fclose($pair[0]);
        try {
            DB::purge();
            // The same statements as in a queue worker, but slow enough to be overtaken.
            DB::transaction(function () use ($pair): void {
                $id = DB::table('jobs')->where('queue', 'elmo-cache-refresh')->lockForUpdate()->value('id');
                fwrite($pair[1], "locked\n");
                usleep(700_000);
                DB::table('jobs')->where('id', $id)->update(['reserved_at' => now()->getTimestamp(), 'attempts' => 1]);
            });
            exit(0);
        } catch (Throwable $exception) {
            fwrite($pair[1], $exception->getMessage()."\n");
            exit(1);
        }
    }

    fclose($pair[1]);
    stream_set_timeout($pair[0], 15);
    try {
        expect(trim((string) fgets($pair[0])))->toBe('locked');
        DB::purge();
        $started = microtime(true);

        expect(fn () => app(BackgroundJobControlService::class)->cancel($this->record, $this->admin))->toThrow(ConflictHttpException::class);

        expect(microtime(true) - $started)->toBeGreaterThan(0.3)
            ->and(DB::table('jobs')->where('queue', 'elmo-cache-refresh')->value('reserved_at'))->not->toBeNull()
            ->and($this->record->refresh()->status)->toBe(BackgroundJobStatus::QUEUED);
    } finally {
        fclose($pair[0]);
        pcntl_waitpid($pid, $status);
    }
    expect(pcntl_wexitstatus($status))->toBe(0);
});
