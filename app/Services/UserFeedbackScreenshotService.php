<?php

declare(strict_types=1);

namespace App\Services;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;

final class UserFeedbackScreenshotService
{
    public const RETENTION_DAYS = 7;

    private const DIRECTORY = 'feedback';

    /**
     * @param  list<UploadedFile>  $screenshots
     * @return list<string>
     */
    public function store(string $feedbackId, array $screenshots): array
    {
        $disk = Storage::disk('local');
        $names = [];

        foreach ($screenshots as $index => $screenshot) {
            $extension = $screenshot->getMimeType() === 'image/png' ? 'png' : 'jpg';
            $name = 'screenshot-'.($index + 1).'.'.$extension;
            $encrypted = Crypt::encryptString($screenshot->getContent());

            if (! $disk->put(self::DIRECTORY.'/'.$feedbackId.'/'.$name, $encrypted, 'private')) {
                throw new RuntimeException('Could not store a feedback screenshot.');
            }

            $names[] = $name;
        }

        return $names;
    }

    public function read(string $feedbackId, string $name): string
    {
        $encrypted = Storage::disk('local')->get(self::DIRECTORY.'/'.$feedbackId.'/'.$name);
        if ($encrypted === null) {
            throw new RuntimeException('Could not read a feedback screenshot.');
        }

        return Crypt::decryptString($encrypted);
    }

    public function delete(string $feedbackId): void
    {
        if (! Storage::disk('local')->deleteDirectory(self::DIRECTORY.'/'.$feedbackId)) {
            Log::warning('Could not remove feedback screenshots', ['feedback_id' => $feedbackId]);
        }
    }

    public function pruneExpired(): void
    {
        $disk = Storage::disk('local');
        $cutoff = now('UTC')->subDays(self::RETENTION_DAYS)->getTimestamp();

        foreach ($disk->directories(self::DIRECTORY) as $directory) {
            // A successful delivery can remove the directory during this scan.
            $modifiedAt = @filemtime($disk->path($directory));
            $id = basename($directory);
            if ($modifiedAt !== false && $modifiedAt <= $cutoff && Str::isUuid($id)) {
                $this->delete($id);
            }
        }
    }
}
