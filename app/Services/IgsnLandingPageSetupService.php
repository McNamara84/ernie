<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\CacheKey;
use App\Jobs\ProcessIgsnLandingPageSetupJob;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\User;
use App\Services\Resources\IgsnListingQueryService;
use App\Support\IgsnBulkOperation;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Throwable;

/**
 * @phpstan-type SetupItem array{resource_id: int, identifier: string, status: 'pending'|'skipped'}
 * @phpstan-type SetupPlan array{user_id: int, publish: bool, template_id: ?int, items: list<SetupItem>}
 */
final class IgsnLandingPageSetupService
{
    /** @param list<int> $ids
     * @return array{total: int, missing: int, skipped: int, preview_id: ?string}
     */
    public function preview(User $user, array $ids, bool $publish, ?int $templateId): array
    {
        $items = [];
        $skipped = 0;
        $query = app(IgsnListingQueryService::class)->baseQuery()->select(['id', 'doi'])->withExists('landingPage');
        foreach (array_chunk($ids, IgsnBulkOperation::DATABASE_CHUNK_SIZE) as $chunk) {
            $samples = (clone $query)->whereKey($chunk)->get()->keyBy('id');
            foreach ($chunk as $id) {
                $sample = $samples->get($id);
                if ($sample === null) {
                    throw ValidationException::withMessages([
                        'ids.'.count($items) => "Resource {$id} does not exist or is not an IGSN.",
                    ]);
                }
                $exists = (bool) $sample->getAttribute('landing_page_exists');
                $items[] = ['resource_id' => $id, 'identifier' => $sample->doi ?: "#{$id}", 'status' => $exists ? 'skipped' : 'pending'];
                $skipped += (int) $exists;
            }
        }

        $missing = count($ids) - $skipped;
        $previewId = null;
        if ($missing > 0) {
            $previewId = (string) Str::uuid7();
            Cache::put(CacheKey::IGSN_LANDING_PAGE_SETUP_PREVIEW->key($previewId), [
                'user_id' => $user->id, 'publish' => $publish, 'template_id' => $templateId, 'items' => $items,
            ], CacheKey::IGSN_LANDING_PAGE_SETUP_PREVIEW->ttl());
        }

        return ['total' => count($ids), 'missing' => $missing, 'skipped' => $skipped, 'preview_id' => $previewId];
    }

    public function start(User $user, string $previewId, bool $confirmPublish): IgsnLandingPageSetupRun
    {
        return DB::transaction(function () use ($user, $previewId, $confirmPublish): IgsnLandingPageSetupRun {
            // Serialize simultaneous submissions of this user's preview, including its initial dispatch.
            User::query()->lockForUpdate()->findOrFail($user->id);
            $accepted = IgsnLandingPageSetupRun::query()->find($previewId);
            if ($accepted !== null && $accepted->user_id === $user->id) {
                return $accepted;
            }
            /** @var SetupPlan|null $plan */
            $plan = Cache::get(CacheKey::IGSN_LANDING_PAGE_SETUP_PREVIEW->key($previewId));
            if ($plan === null || $plan['user_id'] !== $user->id) {
                throw ValidationException::withMessages(['preview_id' => 'This preview is no longer available. Review the selection again.']);
            }
            if ($plan['publish'] && ! $confirmPublish) {
                throw ValidationException::withMessages(['confirm_publish' => 'Confirm publication of the new landing pages in ERNIE.']);
            }
            if (! app(DataCiteQueueService::class)->isPersistent()) {
                throw ValidationException::withMessages(['queue' => 'A persistent queue connection is required for bulk landing page setup.']);
            }

            $run = IgsnLandingPageSetupRun::create([
                'id' => $previewId, 'user_id' => $user->id, 'publish' => $plan['publish'], 'landing_page_template_id' => $plan['template_id'],
            ]);
            foreach (array_chunk($plan['items'], IgsnBulkOperation::DATABASE_CHUNK_SIZE) as $chunk) {
                $run->items()->insert(array_map(static fn (array $item): array => ['run_id' => $run->id, ...$item], $chunk));
            }
            DB::afterCommit(static function () use ($run): void {
                try {
                    ProcessIgsnLandingPageSetupJob::dispatch($run->id)->onQueue('default');
                } catch (Throwable $e) {
                    report($e);
                    $run->items()->where('status', 'pending')->update(['status' => 'failed', 'error' => 'Could not queue setup. Review the selection and try again.']);
                }
            });

            return $run;
        }, attempts: 3);
    }

    /** @return array{id: string, total: int, pending: int, created: int, skipped: int, failed: int} */
    public function progress(IgsnLandingPageSetupRun $run): array
    {
        $counts = $run->items()->selectRaw('status, count(*) as amount')->groupBy('status')->pluck('amount', 'status');

        return [
            'id' => $run->id, 'total' => (int) $counts->sum(),
            'pending' => (int) $counts->get('pending', 0), 'created' => (int) $counts->get('created', 0),
            'skipped' => (int) $counts->get('skipped', 0), 'failed' => (int) $counts->get('failed', 0),
        ];
    }
}
