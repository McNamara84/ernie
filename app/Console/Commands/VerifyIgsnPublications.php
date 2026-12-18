<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Models\Resource;
use App\Services\Igsn\IgsnPublicationCheckService;
use Illuminate\Console\Command;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

final class VerifyIgsnPublications extends Command
{
    protected $signature = 'igsn:verify-publication
        {--dry-run : Record a report without applying workflow changes (default)}
        {--apply : Apply verified observations to the local IGSN inventory}
        {--resume= : Resume a run by its UUID, including a previous dry run}
        {--limit= : Limit the initial inventory to this many samples}
        {--report= : Write the run as a CSV report}';

    protected $description = 'Verify production DataCite state and anonymous DOI resolution for IGSNs';

    public function handle(IgsnPublicationCheckService $checks): int
    {
        $apply = (bool) $this->option('apply');
        $resume = $this->option('resume');
        $limit = $this->option('limit');
        if (config('datacite.test_mode') || ($apply && $this->option('dry-run'))) {
            $this->error('Select either dry-run or apply and configure production DataCite mode.');

            return self::FAILURE;
        }
        if (($resume !== null && (! Str::isUuid($resume) || $limit !== null))
            || ($limit !== null && (! ctype_digit((string) $limit) || (int) $limit < 1))) {
            $this->error('Use a positive limit for a new run or the UUID of an existing run.');

            return self::FAILURE;
        }
        $run = $resume ?? (string) Str::uuid();
        $items = DB::table('igsn_publication_audit_items')->where('run_id', $run);
        if ($resume === null) {
            $inventory = Resource::igsns()->selectRaw('? AS run_id, resources.id AS resource_id', [$run])->orderBy('resources.id');
            if ($limit !== null) {
                $inventory->limit((int) $limit);
            }
            DB::table('igsn_publication_audit_items')->insertUsing(['run_id', 'resource_id'], $inventory);
        } elseif (! $items->exists()) {
            $this->error('The requested IGSN audit run was not found.');

            return self::FAILURE;
        }
        $this->info("Run {$run}: ".$items->count().' samples. Resume with --resume='.$run.($apply ? ' --apply' : ' --dry-run'));
        $query = (clone $items)->where(fn ($q) => $q->whereNull('retry_at')->orWhere('retry_at', '<=', now()));
        $query->chunkById(100, function (Collection $rows) use ($checks, $items, $apply): void {
            $samples = Resource::with([
                'igsnMetadata',
                'landingPage.externalDomain',
                'resourceType',
                'titles.titleType',
                'language',
                'publisher',
                'creators.creatorable',
                'creators.affiliations',
                'contributors.contributorable',
                'contributors.affiliations',
            ])->whereKey($rows->pluck('resource_id')->all())->get()->keyBy('id');
            foreach ($rows as $item) {
                $sample = $samples->get($item->resource_id);
                $previous = $item->observation === null ? null : json_decode($item->observation, true, flags: JSON_THROW_ON_ERROR);
                $alreadyProcessed = $item->applied_at !== null || ! $apply;
                if ($sample?->igsnMetadata === null || ! $sample->isIgsn()) {
                    $result = match (true) {
                        $sample === null => 'removed',
                        ! $sample->isIgsn() => 'no_longer_igsn',
                        default => 'missing_metadata',
                    };
                    if ($alreadyProcessed && ($previous['result'] ?? null) === $result) {
                        continue;
                    }
                    $check = ['result' => $result, 'doi' => $sample?->doi, 'workflow_status' => $sample?->publicStatus()];
                } else {
                    $current = $previous !== null && ($previous['result'] ?? null) !== 'retry'
                        && ($previous['fingerprint'] ?? null) === $sample->igsnPublicationFingerprint();
                    if ($current && $alreadyProcessed) {
                        continue;
                    }
                    $reuse = $current && ($previous['checked_at'] ?? '') >= now()->utc()->subDay()->format('Y-m-d H:i:s.u');
                    $check = $reuse ? $previous : $checks->observe($sample, priorAttempt: $previous);
                }
                // A concurrent resume can finish this sample during the HTTP requests.
                // Claim its checkpoint and apply the observation in one transaction.
                $row = (clone $items)->where('resource_id', $item->resource_id);
                DB::transaction(function () use ($row, $item, $sample, $checks, $check, $apply): void {
                    if ((clone $row)->where('attempts', $item->attempts)->increment('attempts') !== 1) {
                        return;
                    }
                    if ($sample?->igsnMetadata !== null && isset($check['fingerprint'])) {
                        if ($apply && ! $checks->apply($sample->id, $check)) {
                            $check = [...$check, 'result' => 'retry', 'reason' => 'sample_changed'];
                        }
                        $sample->igsnMetadata->recordPublicationCheck($check);
                        $check['workflow_status'] = $sample->publicStatus();
                    }
                    $retry = $check['result'] === 'retry';
                    $row->update([
                        'observation' => json_encode($check, JSON_THROW_ON_ERROR),
                        'retry_at' => $retry ? now()->addSeconds(max((int) ($check['retry_after'] ?? 0), min(3600, 60 * 2 ** min(6, $item->attempts)))) : null,
                        'applied_at' => $apply && ! $retry ? now() : null,
                    ]);
                });
            }
            $this->output->write('.');
        }, 'resource_id');
        $this->newLine();
        $path = $this->option('report');
        if (is_string($path) && $path !== '' && ! $this->writeReport($items, $path)) {
            return self::FAILURE;
        }
        $open = (clone $items)->where(fn ($q) => $q->whereNotNull('retry_at')->orWhereNull('observation'))->count();
        $published = (clone $items)->where('observation->result', 'published')->count();
        $other = $items->count() - $published - $open;
        $this->info("Published: {$published}. Other definitive results: {$other}.");
        $this->info('Checked: '.(clone $items)->whereNotNull('observation')->count().'. Applied: '.(clone $items)->whereNotNull('applied_at')->count().". Open: {$open}.");

        if ($nextRetry = (clone $items)->min('retry_at')) {
            $this->line("Next retry at {$nextRetry} (".config('app.timezone').').');
        }

        return $open === 0 ? self::SUCCESS : self::FAILURE;
    }

    private function writeReport(Builder $items, string $path): bool
    {
        $stream = fopen($path, 'wb');
        if ($stream === false) {
            $this->error('Could not open the report.');

            return false;
        }
        try {
            $fields = ['doi', 'previous_status', 'workflow_status', 'previous_upload_status', 'state', 'datacite_url', 'expected', 'reached', 'result', 'reason', 'error', 'checked_at', 'duration_ms'];
            fputcsv($stream, ['resource_id', ...$fields], escape: '');
            foreach ((clone $items)->orderBy('resource_id')->lazyById(100, 'resource_id') as $item) {
                $values = json_decode($item->observation ?? '{}', true, flags: JSON_THROW_ON_ERROR);
                fputcsv($stream, [$item->resource_id, ...array_map(fn ($field) => $values[$field] ?? '', $fields)], escape: '');
            }
        } finally {
            fclose($stream);
        }

        return true;
    }
}
