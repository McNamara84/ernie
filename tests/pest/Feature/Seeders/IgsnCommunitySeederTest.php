<?php

declare(strict_types=1);

use App\Models\Community;
use App\Models\LandingPageTemplate;
use App\Services\CommunityNameService;
use App\Support\LegacyIgsnCommunityCatalog;
use Database\Seeders\CommunitySeeder;
use Database\Seeders\LandingPageTemplateSeeder;
use Illuminate\Support\Facades\DB;

it('seeds every canonical legacy IGSN community without a duplicate GFZ Potsdam entry', function (): void {
    $this->seed(CommunitySeeder::class);

    foreach (LegacyIgsnCommunityCatalog::canonicalNames() as $name) {
        expect(Community::query()->where('name', $name)->count())->toBe(1);
    }

    expect(Community::query()->where('name', 'GFZ Potsdam')->exists())->toBeFalse();
});

it('keeps renamed seeded communities on the same ID when seeding again', function (): void {
    $this->seed(CommunitySeeder::class);
    $names = app(CommunityNameService::class);
    $original = $names->find('ICDP');
    expect($original)->not->toBeNull();
    $count = Community::query()->count();
    $names->rename($original, 'ICDP Editorial Name');

    $this->seed(CommunitySeeder::class);

    expect(Community::query()->count())->toBe($count)
        ->and($names->find('ICDP')?->id)->toBe($original->id)
        ->and($original->fresh()->name)->toBe('ICDP Editorial Name');
});

it('assigns both system templates to every seeded community', function (): void {
    $this->seed(CommunitySeeder::class);

    DB::table('communities')->update([
        'landing_page_template_id' => null,
        'igsn_landing_page_template_id' => null,
    ]);

    $this->seed(LandingPageTemplateSeeder::class);

    $defaults = LandingPageTemplate::ensureSystemTemplatesExist();

    Community::query()->each(function (Community $community) use ($defaults): void {
        expect($community->landing_page_template_id)->toBe($defaults['resource']->id)
            ->and($community->igsn_landing_page_template_id)->toBe($defaults['igsn']->id);
    });
});

it('initializes a missing GFZ IGSN assignment when its resource slot already exists', function (): void {
    $this->seed(CommunitySeeder::class);
    $this->seed(LandingPageTemplateSeeder::class);

    $defaults = LandingPageTemplate::ensureSystemTemplatesExist();
    $gfz = Community::query()->where('name', Community::GFZ_NAME)->firstOrFail();
    DB::table('communities')->where('id', $gfz->id)->update([
        'landing_page_template_id' => $defaults['resource']->id,
        'igsn_landing_page_template_id' => null,
    ]);

    $this->seed(LandingPageTemplateSeeder::class);

    $gfz->refresh();
    expect($gfz->landing_page_template_id)->toBe($defaults['resource']->id)
        ->and($gfz->igsn_landing_page_template_id)->toBe($defaults['igsn']->id);
});

it('preserves custom Resource and IGSN assignments when the template seeder runs again', function (): void {
    $this->seed(CommunitySeeder::class);
    $this->seed(LandingPageTemplateSeeder::class);

    $customResourceTemplate = LandingPageTemplate::factory()->create();
    $customIgsnTemplate = LandingPageTemplate::factory()->igsn()->create();
    $gfz = Community::query()->where('name', Community::GFZ_NAME)->firstOrFail();
    $gfz->update([
        'landing_page_template_id' => $customResourceTemplate->id,
        'igsn_landing_page_template_id' => $customIgsnTemplate->id,
    ]);

    $this->seed(LandingPageTemplateSeeder::class);

    $gfz->refresh();
    expect($gfz->landing_page_template_id)->toBe($customResourceTemplate->id)
        ->and($gfz->igsn_landing_page_template_id)->toBe($customIgsnTemplate->id);
});

it('repairs only missing assignments for every existing community', function (): void {
    $this->seed(CommunitySeeder::class);
    $this->seed(LandingPageTemplateSeeder::class);

    $defaults = LandingPageTemplate::ensureSystemTemplatesExist();
    $customResourceTemplate = LandingPageTemplate::factory()->create();
    $customIgsnTemplate = LandingPageTemplate::factory()->igsn()->create();
    $resourceMissing = Community::factory()->create([
        'igsn_landing_page_template_id' => $customIgsnTemplate->id,
    ]);
    $igsnMissing = Community::factory()->create([
        'landing_page_template_id' => $customResourceTemplate->id,
    ]);
    DB::table('communities')->where('id', $resourceMissing->id)->update(['landing_page_template_id' => null]);
    DB::table('communities')->where('id', $igsnMissing->id)->update(['igsn_landing_page_template_id' => null]);

    $this->seed(LandingPageTemplateSeeder::class);

    expect($resourceMissing->fresh()?->landing_page_template_id)->toBe($defaults['resource']->id)
        ->and($resourceMissing->fresh()?->igsn_landing_page_template_id)->toBe($customIgsnTemplate->id)
        ->and($igsnMissing->fresh()?->landing_page_template_id)->toBe($customResourceTemplate->id)
        ->and($igsnMissing->fresh()?->igsn_landing_page_template_id)->toBe($defaults['igsn']->id);
});
