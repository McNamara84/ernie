<?php

declare(strict_types=1);

namespace App\Services\DcatAp;

use App\Enums\DcatApFormat;
use App\Models\LandingPage;
use App\Models\OaiPmhFormatRecord;
use App\Models\OaiPmhHarvest;
use App\Models\Resource;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\OaiPmh\OaiPmhSetService;
use App\Support\IdentifierUrl;
use Illuminate\Database\DatabaseTransactionRecord;
use Illuminate\Database\DatabaseTransactionsManager;
use Illuminate\Support\Facades\DB;
use WeakMap;

/** Maintains the public history of a format whose availability depends on metadata quality. */
final class DcatApRecordService
{
    /** @var WeakMap<DatabaseTransactionRecord, WeakMap<DatabaseTransactionRecord, array<int, bool>>> */
    private readonly WeakMap $pending;

    public function __construct(
        private readonly DcatApResourceProfileService $profile,
        private readonly DcatApReadinessService $readiness,
        private readonly OaiPmhSetService $sets,
    ) {
        $this->pending = new WeakMap;
    }

    public function schedule(int $resourceId, bool $touch = true): void
    {
        if (DcatApFormat::enabledFormats() === []) {
            return;
        }
        /** @var DatabaseTransactionsManager $manager */
        $manager = app('db.transactions');
        $connection = DB::connection()->getName();
        $transactions = $manager->callbackApplicableTransactions()
            ->filter(fn (DatabaseTransactionRecord $transaction): bool => $transaction->connection === $connection);
        $root = $transactions->first();
        $current = $transactions->last();
        if ($root === null || $current === null) {
            $this->reconcile($resourceId, $touch);

            return;
        }

        // One callback per outer transaction; retain each savepoint's requests
        // separately so rolling it back also discards its touch flags.
        if (! isset($this->pending[$root])) {
            /** @var WeakMap<DatabaseTransactionRecord, array<int, bool>> $batch */
            $batch = new WeakMap;
            $this->pending[$root] = $batch;
            $root->addCallback(function () use ($batch): void {
                $resources = [];
                foreach ($batch as $requests) {
                    foreach ($requests as $id => $requestedTouch) {
                        $resources[$id] = ($resources[$id] ?? false) || $requestedTouch;
                    }
                }
                foreach (array_chunk($resources, 500, true) as $chunk) {
                    $this->reconcileBatch($chunk);
                }
            });
        }
        $batch = $this->pending[$root];
        if (! isset($batch[$current])) {
            $batch[$current] = [];
            $current->addCallbackForRollback(static function () use ($batch, $current): void {
                unset($batch[$current]);
            });
        }
        $requests = $batch[$current];
        $requests[$resourceId] = ($requests[$resourceId] ?? false) || $touch;
        $batch[$current] = $requests;
    }

    /** @param array<int, bool> $resources */
    private function reconcileBatch(array $resources): void
    {
        // Check the committed aggregate once, including metadata added after Resource::created.
        // Keep former datasets with harvest history and pages with cached downloads in the normal path.
        $unpublishedSamples = DB::table('igsn_metadata as samples')
            ->whereIn('samples.resource_id', array_keys($resources))
            ->whereNotExists(DB::table('landing_pages')->selectRaw('1')->whereColumn('resource_id', 'samples.resource_id'))
            ->whereNotExists(DB::table('oai_pmh_format_records')->selectRaw('1')->whereColumn('resource_id', 'samples.resource_id'))
            ->pluck('samples.resource_id');
        foreach ($unpublishedSamples as $id) {
            unset($resources[$id]);
        }
        foreach ($resources as $id => $touch) {
            $this->reconcile($id, $touch);
        }
    }

    public function reconcile(int $resourceId, bool $touch = false, ?DcatApFormat $format = null): void
    {
        $formats = $format === null ? DcatApFormat::enabledFormats() : ($format->enabled() ? [$format] : []);
        if ($formats === []) {
            return;
        }
        $this->readiness->validateConfiguration();
        DB::transaction(function () use ($resourceId, $touch, $formats): void {
            $resource = Resource::query()->lockForUpdate()->find($resourceId);
            $relations = in_array(DcatApFormat::Epos, $formats, true) ? DcatApFormat::Epos : DcatApFormat::Eu;
            $resource?->loadMissing($this->profile->requiredRelations($relations));
            $available = $resource !== null && $this->readiness->errors($resource) === [];
            $doi = $resource === null ? null : IdentifierUrl::doi($resource->doi);
            $identifier = $doi === null ? null : config('oaipmh.identifier_prefix').':'.$doi;
            if ($resource !== null && $available && $touch && ($resource->updated_at === null || $resource->updated_at->lessThan(now()->startOfSecond()))) {
                $resource->updated_at = now()->startOfSecond();
                Resource::query()->whereKey($resourceId)->update(['updated_at' => $resource->updated_at]);
            }
            $sets = $resource !== null && $available ? $this->sets->getSetsForResource($resource) : [];
            foreach ($formats as $activeFormat) {
                $this->reconcileFormat($activeFormat, $resourceId, $resource, $available, $doi, $identifier, $sets);
            }
        });
        $landing = LandingPage::where('resource_id', $resourceId)->first();
        if ($landing !== null) {
            app(LandingPageRenderDataCacheService::class)->forget($landing);
        }
    }

    /** @param list<string> $sets */
    private function reconcileFormat(DcatApFormat $format, int $resourceId, ?Resource $resource, bool $available, ?string $doi, ?string $identifier, array $sets): void
    {
        $records = OaiPmhFormatRecord::query()->where('metadata_prefix', $format->value)
            ->where('resource_id', $resourceId)->lockForUpdate()->get();
        foreach ($records as $record) {
            if ((! $available || $record->oai_identifier !== $identifier) && $record->status !== 'deleted') {
                $this->retire($record);
            }
        }
        if ($resource === null || ! $available || $doi === null || $identifier === null) {
            return;
        }
        $fingerprint = hash('sha256', $format->exporter()->export($resource, forOaiPmh: true).json_encode($sets, JSON_THROW_ON_ERROR));
        $record = OaiPmhFormatRecord::query()->where('metadata_prefix', $format->value)->where('oai_identifier', $identifier)->lockForUpdate()->first();
        if ($record !== null && $record->resource_id === $resourceId && $record->status === 'active' && $record->fingerprint === $fingerprint
            && $record->export_revision === (int) config($format->configKey().'.revision')) {
            return;
        }
        if ($record !== null && ($record->resource_id !== $resourceId || $record->status !== 'active' || $record->sets !== $sets)) {
            $this->invalidate($record->id);
        }
        $datestamp = now()->startOfSecond();
        foreach ([$resource->updated_at, $resource->landingPage?->published_at, $record?->datestamp] as $time) {
            if ($time !== null && $time->greaterThan($datestamp)) {
                $datestamp = $time->copy();
            }
        }
        OaiPmhFormatRecord::updateOrCreate(['metadata_prefix' => $format->value, 'oai_identifier' => $identifier], [
            'doi' => $doi, 'resource_id' => $resourceId, 'status' => 'active',
            'first_available_at' => $record->first_available_at ?? $datestamp,
            'datestamp' => $datestamp, 'sets' => $sets, 'resource_type' => $resource->resourceType?->slug,
            'is_igsn' => false, 'export_revision' => (int) config($format->configKey().'.revision'), 'fingerprint' => $fingerprint,
        ]);
    }

    public function retireOrphan(int $recordId, DcatApFormat $format = DcatApFormat::Eu): void
    {
        if (! $format->enabled()) {
            return;
        }
        DB::transaction(function () use ($recordId, $format): void {
            // Recheck under the history lock: another reconciliation may have
            // restored the link since the caller discovered this orphan.
            $record = OaiPmhFormatRecord::query()->where('metadata_prefix', $format->value)->where('status', 'active')
                ->whereDoesntHave('resource')->lockForUpdate()->find($recordId);
            if ($record !== null) {
                $this->retire($record);
            }
        });
    }

    private function retire(OaiPmhFormatRecord $record): void
    {
        $record->update(['status' => 'deleted', 'datestamp' => now()->startOfSecond()]);
        $this->invalidate($record->id);
    }

    private function invalidate(int $recordId): void
    {
        OaiPmhHarvest::query()->whereIn('id', DB::table('oai_pmh_harvest_items')->select('harvest_id')
            ->where('kind', 'format')->where('identity_id', $recordId))->update(['expires_at' => now()]);
    }
}
