<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Models\ThesaurusSetting;
use App\Services\ElmoCacheRefreshDispatcherService;
use App\Services\Subjects\GemetConceptIdRepairService;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use RuntimeException;

#[Description('Audit and repair GEMET keywords and the GEMET vocabulary file that contain group IDs instead of concept IDs.')]
#[Signature('gemet:repair-concept-ids
    {--apply : Persist changes; without this option the command is a dry run}
    {--report= : Optional CSV report path}')]
final class RepairGemetConceptIds extends Command
{
    public function handle(GemetConceptIdRepairService $repair, ElmoCacheRefreshDispatcherService $elmo): int
    {
        $apply = (bool) $this->option('apply');

        try {
            $result = $repair->run($apply);
        } catch (RuntimeException $exception) {
            $this->error($exception->getMessage());

            return Command::FAILURE;
        }

        $this->info($apply ? 'GEMET concept ID repair applied.' : 'Dry run only; no data was changed.');
        $this->info(match (true) {
            ! $result['file_invalid'] => 'The vocabulary file contains no wrong concept IDs.',
            $apply => 'The vocabulary file was corrected.',
            default => 'The vocabulary file contains wrong concept IDs.',
        });
        $this->table(['Scanned', 'Changed', 'Skipped', 'Errors'], [[
            $result['scanned'],
            $result['changed'],
            $result['skipped'],
            $result['errors'],
        ]]);

        if ($apply && $result['file_invalid']) {
            $this->call('cache:clear-app', ['category' => 'vocabularies']);
            $setting = ThesaurusSetting::query()->where('type', ThesaurusSetting::TYPE_GEMET)->first();
            if ($setting !== null) {
                $elmo->dispatchForDataUpdate($setting);
            }
        }

        $reportPath = $this->option('report');
        if (is_string($reportPath) && trim($reportPath) !== '') {
            $this->writeCsv(trim($reportPath), $result['records']);
            $this->info('Repair report written to '.$reportPath);
        }

        return $result['errors'] > 0 ? Command::FAILURE : Command::SUCCESS;
    }

    /**
     * @param  list<array{subject_id: int, resource_id: int, doi: string, keyword: string, old_uri: string, new_uri: string, status: string, message: string}>  $rows
     */
    private function writeCsv(string $path, array $rows): void
    {
        $directory = dirname($path);
        if (! is_dir($directory) && ! mkdir($directory, 0775, true) && ! is_dir($directory)) {
            throw new RuntimeException('Unable to create report directory: '.$directory);
        }

        $stream = fopen($path, 'wb');
        if ($stream === false) {
            throw new RuntimeException('Unable to write report: '.$path);
        }

        try {
            fputcsv($stream, ['subject_id', 'resource_id', 'doi', 'keyword', 'old_uri', 'new_uri', 'status', 'message'], escape: '');
            foreach ($rows as $row) {
                fputcsv($stream, array_values($row), escape: '');
            }
        } finally {
            fclose($stream);
        }
    }
}
