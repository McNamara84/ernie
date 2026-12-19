<?php

declare(strict_types=1);

use App\Enums\UserRole;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\User;
use Database\Seeders\PlaywrightTestSeeder;
use Tests\TestCase;

/**
 * Pest v4 Visual Regression Tests
 *
 * Uses assertScreenshotMatches() for screenshot-based regression testing.
 * Baseline screenshots are stored in tests/Browser/Screenshots.
 *
 * When running for the first time, baseline screenshots are generated.
 * On subsequent runs, screenshots are compared against baselines.
 *
 * To update baselines after intentional UI changes:
 * ./vendor/bin/pest tests/pest/Browser/VisualRegressionTest.php --update-snapshots
 *
 * @see https://pestphp.com/docs/browser-testing#visual-regression
 */
describe('Welcome Page Visual Regression', function (): void {
    it('matches welcome page screenshot on desktop', function (): void {
        visit('/')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });

    it('matches welcome page screenshot on mobile', function (): void {
        visit('/')->on()
            ->mobile()
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });
});

describe('Changelog Visual Regression', function (): void {
    it('matches changelog page screenshot', function (): void {
        /** @var TestCase $this */
        $this->actingAs(User::factory()->create());

        visit('/changelog')
            ->wait(1) // Wait for Framer Motion animation
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });
});

describe('Public Pages Visual Regression', function (): void {
    it('matches about page screenshot', function (): void {
        visit('/about')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });

    it('matches legal notice page screenshot', function (): void {
        visit('/legal-notice')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });

    it('matches login page screenshot', function (): void {
        visit('/login')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });
});

describe('Landing Page Visual Regression', function (): void {
    beforeEach(function (): void {
        // Ensure test landing page exists
        /** @var TestCase $this */
        $this->seed(PlaywrightTestSeeder::class);
    });

    it('matches published landing page screenshot', function (): void {
        // Use the playwright-published landing page from seeder
        $landingPage = LandingPage::query()
            ->where('slug', 'playwright-published')
            ->first();

        if ($landingPage === null) {
            $this->markTestSkipped('Test landing page not available');
        }

        visit('/10.1234/playwright-published')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });
});

describe('Authenticated Pages Visual Regression', function (): void {
    it('matches dashboard screenshot', function (): void {
        /** @var TestCase $this */
        $user = User::factory()->create([
            'role' => UserRole::CURATOR,
        ]);
        $this->actingAs($user);

        visit('/dashboard')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });

    it('matches editor page screenshot', function (): void {
        /** @var TestCase $this */
        $user = User::factory()->create([
            'role' => UserRole::CURATOR,
        ]);
        $this->actingAs($user);

        visit('/editor')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });

    it('matches resources overview screenshot', function (): void {
        /** @var TestCase $this */
        $user = User::factory()->create([
            'role' => UserRole::CURATOR,
        ]);
        $this->actingAs($user);

        visit('/resources')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });

    it('matches settings page screenshot', function (): void {
        /** @var TestCase $this */
        $user = User::factory()->create([
            'role' => UserRole::CURATOR,
        ]);
        $this->actingAs($user);

        visit('/data-editor-settings')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });
});

describe('Admin Pages Visual Regression', function (): void {
    it('matches users management screenshot', function (): void {
        /** @var TestCase $this */
        $admin = User::factory()->create([
            'role' => UserRole::ADMIN,
        ]);
        $this->actingAs($admin);

        visit('/users')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });

    it('matches logs page screenshot', function (): void {
        /** @var TestCase $this */
        $admin = User::factory()->create([
            'role' => UserRole::ADMIN,
        ]);
        $this->actingAs($admin);

        visit('/logs')
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });
});

describe('Dark Mode Visual Regression', function (): void {
    it('matches welcome page in dark mode', function (): void {
        visit('/')
            ->inDarkMode()
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });

    it('matches changelog in dark mode', function (): void {
        /** @var TestCase $this */
        $this->actingAs(User::factory()->create());

        visit('/changelog')
            ->inDarkMode()
            ->wait(1)
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });

    it('matches login page in dark mode', function (): void {
        visit('/login')
            ->inDarkMode()
            ->assertNoSmoke()
            ->assertScreenshotMatches();
    });
});

describe('Sidebar resource count', function (): void {
    it('keeps the active Resources count readable in light mode and matches the screenshot baseline', function (): void {
        /** @var TestCase $this */
        $user = User::factory()->create([
            'email' => 'issue-842-curator@example.test',
            'name' => 'Issue 842 Curator',
            'role' => UserRole::CURATOR,
        ]);

        Resource::factory()->count(12)->create();

        $this->actingAs($user);

        $page = visit('/resources')
            ->waitForText('Resources')
            ->waitForText('12')
            ->assertNoSmoke();

        $resourceBadgeStyles = $page->script(<<<'JS'
            () => {
                const resourceLink = document.querySelector('[data-sidebar="menu-button"][href="/resources"]');
                const badge = resourceLink
                    ?.closest('[data-sidebar="menu-item"]')
                    ?.querySelector('[data-sidebar="menu-badge"]');

                if (!(badge instanceof HTMLElement)) {
                    return null;
                }

                const style = getComputedStyle(badge);

                const parseRgb = (value) => {
                    const channels = value.match(/\d+(\.\d+)?/g)?.slice(0, 3).map(Number) ?? [];

                    return channels.length === 3 ? channels.map(Math.round) : null;
                };

                const linearize = (channel) => {
                    const normalized = channel / 255;

                    return normalized <= 0.03928
                        ? normalized / 12.92
                        : Math.pow((normalized + 0.055) / 1.055, 2.4);
                };

                const luminance = (rgb) => {
                    const [red, green, blue] = rgb.map(linearize);

                    return (0.2126 * red) + (0.7152 * green) + (0.0722 * blue);
                };

                const textRgb = parseRgb(style.color);
                const backgroundRgb = parseRgb(style.backgroundColor);

                if (textRgb === null || backgroundRgb === null) {
                    return {
                        badgeText: badge.textContent?.trim() ?? '',
                        textRgb,
                        backgroundRgb,
                        rawColor: style.color,
                        rawBackgroundColor: style.backgroundColor,
                        contrastRatio: null,
                    };
                }

                const lighter = Math.max(luminance(textRgb), luminance(backgroundRgb));
                const darker = Math.min(luminance(textRgb), luminance(backgroundRgb));

                return {
                    badgeText: badge.textContent?.trim() ?? '',
                    textRgb,
                    backgroundRgb,
                    rawColor: style.color,
                    rawBackgroundColor: style.backgroundColor,
                    contrastRatio: Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2)),
                };
            }
            JS);

        expect($resourceBadgeStyles)->not->toBeNull();
        expect($resourceBadgeStyles['badgeText'])->toBe('12');
        expect($resourceBadgeStyles['textRgb'])->toBeArray()->toHaveCount(3);
        expect($resourceBadgeStyles['backgroundRgb'])->toBeArray()->toHaveCount(3);
        expect($resourceBadgeStyles['contrastRatio'])->not->toBeNull();
        expect($resourceBadgeStyles['contrastRatio'])->toBeGreaterThanOrEqual(4.5);

        // Keep the visual snapshot focused on the sidebar badge rather than random resource-table content.
        $page->script(<<<'JS'
            () => {
                const style = document.createElement('style');
                style.textContent = `
                    main[data-slot="sidebar-inset"] {
                        display: none !important;
                    }

                    [data-slot="sidebar-wrapper"] {
                        background: hsl(var(--sidebar)) !important;
                    }
                `;
                document.head.appendChild(style);
            }
            JS);

        $page->assertScreenshotMatches();
    });
})->group('browser', 'resources');
