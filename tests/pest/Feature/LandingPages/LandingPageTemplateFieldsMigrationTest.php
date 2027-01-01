<?php

declare(strict_types=1);

use App\Models\LandingPageTemplate;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Schema;

uses(RefreshDatabase::class);

it('adds nullable template overrides without changing existing layouts and rolls them back independently', function (): void {
    /** @var Migration $migration */
    $migration = require database_path('migrations/2026_12_12_000001_add_card_titles_and_igsn_field_layout_to_landing_page_templates.php');
    $template = LandingPageTemplate::factory()->igsn()->create(['left_column_order' => ['general']]);
    $migration->down();
    expect(Schema::hasColumn('landing_page_templates', 'card_titles'))->toBeFalse()
        ->and(Schema::hasColumn('landing_page_templates', 'igsn_field_layout'))->toBeFalse();
    $migration->up();
    $template->refresh();
    expect(Schema::hasColumns('landing_page_templates', ['card_titles', 'igsn_field_layout']))->toBeTrue()
        ->and($template->left_column_order)->toBe(['general'])
        ->and($template->card_titles)->toBeNull()
        ->and($template->igsn_field_layout)->toBeNull();
});

it('keeps N/A visible on existing templates and rolls the switch back independently', function (): void {
    /** @var Migration $migration */
    $migration = require database_path('migrations/2026_12_31_000001_add_show_missing_values_to_landing_page_templates.php');
    $template = LandingPageTemplate::factory()->igsn()->create(['card_titles' => ['general' => 'Sample']]);
    $migration->down();
    expect(Schema::hasColumn('landing_page_templates', 'show_missing_values'))->toBeFalse()
        ->and($template->fresh()?->showsMissingValues())->toBeTrue();
    LandingPageTemplate::ensureSystemTemplatesExist();
    $migration->up();
    expect($template->refresh()->show_missing_values)->toBeTrue()
        ->and($template->card_titles)->toBe(['general' => 'Sample']);
});
