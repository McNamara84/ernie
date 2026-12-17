<?php

declare(strict_types=1);

use App\Services\UserFeedbackScreenshotService;
use Illuminate\Filesystem\FilesystemAdapter;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

covers(UserFeedbackScreenshotService::class);

it('prunes expired feedback directories and preserves recent and unrelated files', function (): void {
    $disk = Storage::fake('local');
    $expired = 'feedback/'.Str::uuid();
    $recent = 'feedback/'.Str::uuid();
    $unrelated = 'feedback/other-files';

    foreach ([$expired, $recent, $unrelated] as $directory) {
        $disk->put("{$directory}/screenshot-1.png", 'test data');
    }

    $cutoff = now('UTC')->subDays(UserFeedbackScreenshotService::RETENTION_DAYS)->timestamp;
    touch($disk->path($expired), $cutoff);
    touch($disk->path($recent), $cutoff + 1);
    touch($disk->path($unrelated), $cutoff - 1);
    clearstatcache();

    app(UserFeedbackScreenshotService::class)->pruneExpired();

    $disk->assertMissing("{$expired}/screenshot-1.png");
    $disk->assertExists(["{$recent}/screenshot-1.png", "{$unrelated}/screenshot-1.png"]);
});

it('fails a read when a referenced file is missing so the send can be retried', function (): void {
    Storage::fake('local');

    expect(fn () => app(UserFeedbackScreenshotService::class)->read(Str::uuid()->toString(), 'screenshot-1.png'))
        ->toThrow(RuntimeException::class, 'Could not read a feedback screenshot.');
});

it('logs a failed deletion for the scheduler to retry', function (): void {
    Log::spy();
    $id = Str::uuid()->toString();
    $disk = Mockery::mock(FilesystemAdapter::class);
    $disk->shouldReceive('deleteDirectory')->with("feedback/{$id}")->once()->andReturnFalse();
    Storage::shouldReceive('disk')->with('local')->andReturn($disk);

    app(UserFeedbackScreenshotService::class)->delete($id);

    Log::shouldHaveReceived('warning')->with('Could not remove feedback screenshots', ['feedback_id' => $id])->once();
});
