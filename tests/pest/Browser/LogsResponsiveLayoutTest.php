<?php

declare(strict_types=1);

use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Enums\UserRole;
use App\Models\BackgroundJobRecord;
use App\Models\SystemMetricSample;
use App\Models\User;
use Illuminate\Foundation\Vite;
use Illuminate\Support\Str;
use Tests\TestCase;

uses()->group('browser', 'logs', 'responsive');

describe('Logs responsive layout', function (): void {
    beforeEach(function (): void {
        app(Vite::class)
            ->useHotFile(storage_path('framework/testing-vite.hot'))
            ->useBuildDirectory('build');

        config()->set('system_metrics.enabled', true);

        /** @var TestCase $this */
        $this->actingAs(User::factory()->create([
            'role' => UserRole::ADMIN,
        ]));
    });

    it('keeps VM metrics inside a smartphone viewport', function (): void {
        SystemMetricSample::query()->create([
            'recorded_at' => now('UTC')->startOfMinute(),
            'cpu_usage_percent' => 42.5,
            'memory_usage_percent' => 60,
            'memory_used_bytes' => 10_307_921_510,
            'memory_total_bytes' => 17_179_869_184,
            'cpu_total_ticks' => 1_000_000,
            'cpu_idle_ticks' => 575_000,
        ]);

        $page = visit('/logs?tab=system')
            ->resize(393, 852)
            ->waitForText('Server utilization')
            ->waitForText('42.5%')
            ->waitForText('60.0%')
            ->wait(0.5)
            ->assertNoSmoke();

        $layout = $page->script(<<<'JS'
            () => {
                const viewportWidth = window.innerWidth;
                const metricsSection = document.querySelector('[aria-labelledby="server-utilization-title"]');
                const metricCards = Array.from(metricsSection?.querySelectorAll('[data-slot="card"]') ?? []);
                const currentReadings = [
                    document.querySelector('[aria-label="CPU utilization: 42.5 percent"]'),
                    document.querySelector('[aria-label="Memory utilization: 60.0 percent"]'),
                ];
                const elements = [metricsSection, ...metricCards, ...currentReadings]
                    .filter((element) => element instanceof HTMLElement || element instanceof SVGElement);

                return {
                    viewportWidth,
                    documentWidth: document.documentElement.scrollWidth,
                    currentReadingsPresent: currentReadings.every((element) => element instanceof HTMLElement),
                    elementsStayInsideViewport: elements.every((element) => {
                        const bounds = element.getBoundingClientRect();

                        return bounds.left >= -0.5 && bounds.right <= viewportWidth + 0.5;
                    }),
                };
            }
            JS);

        expect($layout['documentWidth'])->toBeLessThanOrEqual($layout['viewportWidth']);
        expect($layout['currentReadingsPresent'])->toBeTrue();
        expect($layout['elementsStayInsideViewport'])->toBeTrue();
    });

    it('keeps tabs, controls and lists inside narrow viewports', function (string $url, string $text, int $width): void {
        foreach ([BackgroundJobStatus::RUNNING, BackgroundJobStatus::FAILED] as $status) {
            BackgroundJobRecord::query()->create([
                'kind' => BackgroundJobKind::QUEUE,
                'type' => 'elmo_cache_refresh',
                'name' => 'App\Jobs\RefreshElmoCacheJob',
                'job_uuid' => (string) Str::uuid(),
                'status' => $status,
                'attempts' => 2,
                'max_tries' => 3,
                'processed' => 840,
                'total' => 2000,
                'progress_message' => 'Refreshing https://elmo.example.org/api/v2/resources/with/a/very/long/address/without/any/break',
                'error_message' => $status === BackgroundJobStatus::FAILED ? 'cURL_error_28_Operation_timed_out_after_30001_milliseconds_with_0_bytes' : null,
                'queued_at' => now()->subHour(),
                'started_at' => now()->subHour(),
                'finished_at' => $status->isTerminal() ? now() : null,
                'last_seen_at' => now(),
            ]);
        }

        $layout = visit($url)
            ->resize($width, 852)
            ->waitForText($text)
            ->wait(0.5)
            ->assertNoSmoke()
            ->script(<<<'JS'
                () => {
                    const elements = Array.from(document.querySelectorAll(
                        '[role="tablist"], [role="tab"], [role="tabpanel"], [role="tabpanel"] [data-slot="card"], [role="tabpanel"] [data-slot="card-header"] button, [role="tabpanel"] li, [role="progressbar"]',
                    ));

                    return {
                        count: elements.length,
                        documentWidth: document.documentElement.scrollWidth,
                        viewportWidth: window.innerWidth,
                        outside: elements
                            .filter((element) => {
                                const bounds = element.getBoundingClientRect();

                                return bounds.left < -0.5 || bounds.right > window.innerWidth + 0.5;
                            })
                            .map((element) => `${element.tagName} ${element.textContent?.trim().slice(0, 40)}`),
                    };
                }
                JS);

        expect($layout['count'])->toBeGreaterThan(5)
            ->and($layout['documentWidth'])->toBeLessThanOrEqual($layout['viewportWidth'])
            ->and($layout['outside'])->toBe([]);
    })->with([
        'log entries' => ['/logs?search=__responsive_layout_no_log_match__', '0 log entries found', 393],
        'background jobs' => ['/logs?tab=jobs', '840 of 2,000', 393],
        'background jobs at 320 px' => ['/logs?tab=jobs', '840 of 2,000', 320],
    ]);
});
