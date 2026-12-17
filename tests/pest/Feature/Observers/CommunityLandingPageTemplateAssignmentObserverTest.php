<?php

declare(strict_types=1);

use App\Models\Community;
use App\Models\LandingPageTemplate;
use App\Observers\CommunityLandingPageTemplateAssignmentObserver;
use Illuminate\Support\Facades\Schema;

covers(CommunityLandingPageTemplateAssignmentObserver::class);

it('assigns both copy templates when a community is created', function (): void {
    $community = Community::factory()->create();
    $defaults = LandingPageTemplate::ensureSystemTemplatesExist();

    expect($community->landing_page_template_id)->toBe($defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id)
        ->and($community->igsn_landing_page_template_id)->toBe($defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]->id);
});

it('fills only the missing assignment when a community is created', function (string $type): void {
    $defaults = LandingPageTemplate::ensureSystemTemplatesExist();
    $factory = LandingPageTemplate::factory();
    if ($type === LandingPageTemplate::TEMPLATE_TYPE_IGSN) {
        $factory = $factory->igsn();
    }
    $custom = $factory->create();
    $foreignKey = LandingPageTemplate::communityAssignmentColumnForType($type);

    $community = Community::factory()->create([$foreignKey => $custom->id]);

    expect($community->getAttribute($foreignKey))->toBe($custom->id)
        ->and($community->landing_page_template_id)->not->toBeNull()
        ->and($community->igsn_landing_page_template_id)->not->toBeNull()
        ->and($community->getAttribute($foreignKey))->not->toBe($defaults[$type]->id);
})->with([
    'resource' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
    'IGSN' => LandingPageTemplate::TEMPLATE_TYPE_IGSN,
]);

it('applies defaults to communities created through firstOrCreate', function (): void {
    $community = Community::query()->firstOrCreate(['name' => 'New imported community']);
    $defaults = LandingPageTemplate::ensureSystemTemplatesExist();

    expect($community->landing_page_template_id)->toBe($defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id)
        ->and($community->igsn_landing_page_template_id)->toBe($defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]->id);
});

it('restores both copy templates when an existing community is saved without assignments', function (): void {
    $customResource = LandingPageTemplate::factory()->create();
    $customIgsn = LandingPageTemplate::factory()->igsn()->create();
    $community = Community::factory()->create([
        'landing_page_template_id' => $customResource->id,
        'igsn_landing_page_template_id' => $customIgsn->id,
    ]);

    $community->forceFill([
        'landing_page_template_id' => null,
        'igsn_landing_page_template_id' => null,
    ])->save();

    $defaults = LandingPageTemplate::ensureSystemTemplatesExist();

    expect($community->landing_page_template_id)->toBe($defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id)
        ->and($community->igsn_landing_page_template_id)->toBe($defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]->id);
});

it('checks each assignment column only once per process', function (): void {
    $columnCache = new ReflectionProperty(CommunityLandingPageTemplateAssignmentObserver::class, 'existingColumns');
    $columnCache->setValue(null, []);

    Schema::shouldReceive('hasColumn')
        ->once()
        ->with('communities', 'landing_page_template_id')
        ->andReturnTrue();
    Schema::shouldReceive('hasColumn')
        ->once()
        ->with('communities', 'igsn_landing_page_template_id')
        ->andReturnTrue();

    $observer = new CommunityLandingPageTemplateAssignmentObserver;
    $first = new Community(['name' => 'First community']);
    $second = new Community(['name' => 'Second community']);

    $observer->saving($first);
    $observer->saving($second);

    expect($first->landing_page_template_id)->not->toBeNull()
        ->and($first->igsn_landing_page_template_id)->not->toBeNull()
        ->and($second->landing_page_template_id)->toBe($first->landing_page_template_id)
        ->and($second->igsn_landing_page_template_id)->toBe($first->igsn_landing_page_template_id);
});
