<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Contracts\DescribesBackgroundJob;
use App\Exceptions\ResourceAlreadyExistsException;
use App\Models\IgsnLandingPageSetupItem;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\User;
use App\Services\LandingPageCreationService;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Throwable;

final class ProcessIgsnLandingPageSetupJob implements DescribesBackgroundJob, ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    public function __construct(public readonly string $runId) {}

    /** @return array<string, string> */
    public function backgroundJobContext(): array
    {
        return ['run_id' => $this->runId];
    }

    public function handle(LandingPageCreationService $creation): void
    {
        $run = IgsnLandingPageSetupRun::query()->find($this->runId);
        if ($run === null) {
            return;
        }
        $user = User::query()->find($run->user_id);
        if ($user === null || ! $user->is_active || $user->cannot('create', LandingPage::class)) {
            $this->failPending('The initiating user can no longer set up landing pages.');

            return;
        }

        $pending = $run->items()->where('status', 'pending');
        $ids = (clone $pending)->orderBy('id')->limit(20)->pluck('id');
        foreach ($ids as $id) {
            DB::transaction(function () use ($id, $run, $user, $creation): void {
                $item = IgsnLandingPageSetupItem::query()->whereKey($id)->lockForUpdate()->firstOrFail();
                if ($item->status !== 'pending') {
                    return;
                }
                try {
                    $creation->create($item->resource_id, [
                        'template' => LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_SLUG,
                        'landing_page_template_id' => $run->landing_page_template_id,
                        'is_published' => $run->publish,
                    ], $user, igsnSetup: true);
                    $item->update(['status' => 'created']);
                } catch (ResourceAlreadyExistsException) {
                    $item->update(['status' => 'skipped']);
                } catch (ModelNotFoundException) {
                    $item->update(['status' => 'failed', 'error' => 'The selected IGSN no longer exists.']);
                } catch (ValidationException $e) {
                    $item->update(['status' => 'failed', 'error' => $e->getMessage()]);
                } catch (UniqueConstraintViolationException $e) {
                    $constraint = $e->errorInfo[2] ?? '';
                    if (LandingPage::query()->where('resource_id', $item->resource_id)->exists()) {
                        $item->update(['status' => 'skipped']);
                    } elseif (str_contains($constraint, 'landing_pages_unique_url') || str_contains($constraint, 'landing_pages.doi_prefix, landing_pages.slug')) {
                        $item->update(['status' => 'failed', 'error' => 'The landing page URL is already in use.']);
                    } else {
                        throw $e;
                    }
                }
            }, attempts: 3);
        }
        if ($pending->exists()) {
            self::dispatch($run->id)->onQueue('default');
        }
    }

    public function failed(?Throwable $exception): void
    {
        $this->failPending('Setup was interrupted. Review the selection and try again.');
    }

    private function failPending(string $message): void
    {
        IgsnLandingPageSetupItem::query()->where('run_id', $this->runId)->where('status', 'pending')
            ->update(['status' => 'failed', 'error' => $message]);
    }
}
