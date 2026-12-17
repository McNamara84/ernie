<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\Igsn\IgsnCsvMetadataRepairService;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use InvalidArgumentException;
use JsonException;

#[Description('Preview or apply repairs based on an original IGSN CSV.')]
#[Signature('igsn:repair-csv-metadata {csv : Original CSV file} {--apply= : Path to a previously generated JSON preview}')]
final class RepairIgsnCsvMetadata extends Command
{
    public function handle(IgsnCsvMetadataRepairService $repair): int
    {
        try {
            $path = (string) $this->argument('csv');
            $csv = $this->readFile($path);
            $previewPath = $this->option('apply');
            $preview = is_string($previewPath)
                ? json_decode($this->readFile($previewPath), true, flags: JSON_THROW_ON_ERROR)
                : null;
            if ($previewPath !== null && ! is_array($preview)) {
                throw new InvalidArgumentException('The preview must contain a JSON object.');
            }
            $report = $repair->run(basename($path), $csv, $preview);
            $this->line(json_encode($report, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
        } catch (InvalidArgumentException|JsonException $exception) {
            $this->error($exception->getMessage());

            return self::INVALID;
        }

        return self::SUCCESS;
    }

    private function readFile(string $path): string
    {
        $value = is_file($path) && is_readable($path) ? file_get_contents($path) : false;
        if ($value === false) {
            throw new InvalidArgumentException('The supplied file could not be read.');
        }

        return $value;
    }
}
