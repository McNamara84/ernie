<?php

declare(strict_types=1);

use App\Models\Community;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Services\LandingPageTemplateResolverService;
use Illuminate\Support\Facades\DB;

covers(LandingPageTemplateResolverService::class);

beforeEach(function (): void {
    $this->resolver = app(LandingPageTemplateResolverService::class);
    $this->datasetType = ResourceType::query()->firstOrCreate(
        ['slug' => 'dataset'],
        ['name' => 'Dataset', 'is_active' => true, 'is_elmo_active' => true],
    );
    $this->physicalObjectType = ResourceType::query()->firstOrCreate(
        ['slug' => 'physical-object'],
        ['name' => 'Physical Object', 'is_active' => true, 'is_elmo_active' => true],
    );
    $this->defaults = LandingPageTemplate::ensureSystemTemplatesExist();
});

it('inherits a regular template from the resource community', function (): void {
    $template = LandingPageTemplate::factory()->create();
    $community = Community::factory()->create(['landing_page_template_id' => $template->id]);
    $resource = Resource::factory()->create([
        'resource_type_id' => $this->datasetType->id,
        'community_id' => $community->id,
    ]);

    $resolved = $this->resolver->automatic($resource);

    expect($resolved['template']->is($template))->toBeTrue()
        ->and($resolved['source'])->toBe(LandingPageTemplateResolverService::SOURCE_COMMUNITY);
});

it('prefers an explicit custom template over the community template', function (): void {
    $inherited = LandingPageTemplate::factory()->create();
    $explicit = LandingPageTemplate::factory()->create();
    $community = Community::factory()->create(['landing_page_template_id' => $inherited->id]);
    $resource = Resource::factory()->create([
        'resource_type_id' => $this->datasetType->id,
        'community_id' => $community->id,
    ]);
    $landingPage = LandingPage::factory()->for($resource)->create([
        'template' => LandingPageTemplate::DEFAULT_TEMPLATE_SLUG,
        'landing_page_template_id' => $explicit->id,
    ]);

    $resolved = $this->resolver->forLandingPage($resource, $landingPage);

    expect($resolved['template']->is($explicit))->toBeTrue()
        ->and($resolved['source'])->toBe(LandingPageTemplateResolverService::SOURCE_EXPLICIT);
});

it('allows the explicit resource system default to override community inheritance', function (): void {
    $inherited = LandingPageTemplate::factory()->create();
    $community = Community::factory()->create(['landing_page_template_id' => $inherited->id]);
    $resource = Resource::factory()->create([
        'resource_type_id' => $this->datasetType->id,
        'community_id' => $community->id,
    ]);

    $resolved = $this->resolver->resolve(
        $resource,
        $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE],
    );

    expect($resolved['template']->is($this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]))->toBeTrue()
        ->and($resolved['source'])->toBe(LandingPageTemplateResolverService::SOURCE_EXPLICIT);
});

it('inherits the persisted resource system default from the community', function (): void {
    $community = Community::factory()->create();
    $resource = Resource::factory()->create([
        'resource_type_id' => $this->datasetType->id,
        'community_id' => $community->id,
    ]);

    $resolved = $this->resolver->automatic($resource);

    expect($resolved['template']->is($this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]))->toBeTrue()
        ->and($resolved['source'])->toBe(LandingPageTemplateResolverService::SOURCE_COMMUNITY);
});

it('ignores the resource assignment and inherits the persisted IGSN default for physical objects', function (): void {
    $resourceTemplate = LandingPageTemplate::factory()->create();
    $community = Community::factory()->create(['landing_page_template_id' => $resourceTemplate->id]);
    $resource = Resource::factory()->create([
        'resource_type_id' => $this->physicalObjectType->id,
        'community_id' => $community->id,
    ]);

    $resolved = $this->resolver->automatic($resource);

    expect($resolved['template']->is($this->defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]))->toBeTrue()
        ->and($resolved['source'])->toBe(LandingPageTemplateResolverService::SOURCE_COMMUNITY);
});

it('retains the defensive resource fallback for an inconsistent null assignment', function (): void {
    $community = Community::factory()->create();
    DB::table('communities')->where('id', $community->id)->update(['landing_page_template_id' => null]);
    $resource = Resource::factory()->create([
        'resource_type_id' => $this->datasetType->id,
        'community_id' => $community->id,
    ]);

    $resolved = $this->resolver->automatic($resource);

    expect($resolved['template']->is($this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]))->toBeTrue()
        ->and($resolved['source'])->toBe(LandingPageTemplateResolverService::SOURCE_DEFAULT);
});

it('retains the defensive IGSN fallback for an inconsistent null assignment', function (): void {
    $community = Community::factory()->create();
    DB::table('communities')->where('id', $community->id)->update(['igsn_landing_page_template_id' => null]);
    $resource = Resource::factory()->create([
        'resource_type_id' => $this->physicalObjectType->id,
        'community_id' => $community->id,
    ]);

    $resolved = $this->resolver->automatic($resource);

    expect($resolved['template']->is($this->defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]))->toBeTrue()
        ->and($resolved['source'])->toBe(LandingPageTemplateResolverService::SOURCE_DEFAULT);
});
