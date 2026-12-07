<?php

declare(strict_types=1);

use App\Enums\PortalCacheArea;
use App\Enums\PortalScope;
use App\Models\Community;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\PortalCacheInvalidationService;

beforeEach(function (): void {
    $this->admin = User::factory()->admin()->create();
    $this->defaults = LandingPageTemplate::ensureSystemTemplatesExist();
});

it('assigns multiple communities while cloning a regular template', function (string $field): void {
    $first = Community::factory()->create();
    $second = Community::factory()->create();

    $response = $this->actingAs($this->admin)->postJson('/landing-pages', [
        'name' => 'Community Template',
        'template_type' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
        $field => [$first->id, $second->id],
    ]);

    $response->assertCreated()
        ->assertJsonCount(2, 'template.communities');
    $templateId = $response->json('template.id');

    expect($first->fresh()->landing_page_template_id)->toBe($templateId)
        ->and($second->fresh()->landing_page_template_id)->toBe($templateId);
})->with(['community_ids', 'datacenter_ids']);

it('atomically moves a community from one regular template to another', function (string $field): void {
    $firstTemplate = LandingPageTemplate::factory()->create();
    $secondTemplate = LandingPageTemplate::factory()->create();
    $community = Community::factory()->create(['landing_page_template_id' => $firstTemplate->id]);

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$secondTemplate->id}", [
            $field => [$community->id],
        ])
        ->assertOk();

    expect($community->fresh()->landing_page_template_id)->toBe($secondTemplate->id)
        ->and($firstTemplate->communities()->exists())->toBeFalse();
})->with(['community_ids', 'datacenter_ids']);

it('flushes the portal payload cache when a community template assignment changes', function (): void {
    $template = LandingPageTemplate::factory()->create();
    $community = Community::factory()->create();
    $portalCache = Mockery::mock(PortalCacheInvalidationService::class);
    $portalCache->shouldReceive('schedule')->once()->with(PortalScope::cases(), [PortalCacheArea::PAGE]);
    app()->instance(PortalCacheInvalidationService::class, $portalCache);

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$template->id}", ['community_ids' => [$community->id]])
        ->assertOk();
});

it('does not flush the portal payload cache when community assignments are unchanged', function (): void {
    $template = LandingPageTemplate::factory()->create();
    $community = Community::factory()->create(['landing_page_template_id' => $template->id]);
    $portalCache = Mockery::mock(PortalCacheInvalidationService::class);
    $portalCache->shouldNotReceive('schedule');
    app()->instance(PortalCacheInvalidationService::class, $portalCache);

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$template->id}", ['community_ids' => [$community->id]])
        ->assertOk();
});

it('assigns communities to IGSN templates through the independent IGSN slot', function (): void {
    $template = LandingPageTemplate::factory()->igsn()->create();
    $community = Community::factory()->create();

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$template->id}", [
            'community_ids' => [$community->id],
        ])
        ->assertOk()
        ->assertJsonPath('template.communities.0.id', $community->id);

    expect($community->fresh()->igsn_landing_page_template_id)->toBe($template->id);
});

it('allows a custom resource template to take the GFZ assignment without changing its IGSN template', function (): void {
    $gfz = Community::factory()->create([
        'name' => Community::GFZ_NAME,
        'landing_page_template_id' => $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id,
        'igsn_landing_page_template_id' => $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]->id,
    ]);
    $custom = LandingPageTemplate::factory()->create();

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$custom->id}", [
            'community_ids' => [$gfz->id],
        ])
        ->assertOk()
        ->assertJsonPath('template.communities.0.id', $gfz->id);

    $gfz->refresh();
    expect($gfz->landing_page_template_id)->toBe($custom->id)
        ->and($gfz->igsn_landing_page_template_id)
        ->toBe($this->defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]->id);
});

it('allows a group leader to assign GFZ and other communities while cloning a resource template', function (): void {
    $groupLeader = User::factory()->groupLeader()->create();
    $gfz = Community::factory()->create([
        'name' => Community::GFZ_NAME,
        'landing_page_template_id' => $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id,
    ]);
    $other = Community::factory()->create();

    $response = $this->actingAs($groupLeader)
        ->postJson('/landing-pages', [
            'name' => 'Custom GFZ Resource Template',
            'template_type' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
            'community_ids' => [$gfz->id, $other->id],
        ]);

    $response->assertCreated()
        ->assertJsonCount(2, 'template.communities');
    $templateId = $response->json('template.id');

    expect($gfz->fresh()->landing_page_template_id)->toBe($templateId)
        ->and($other->fresh()->landing_page_template_id)->toBe($templateId);
});

it('keeps resource and IGSN template assignments independent on the same community', function (): void {
    $resourceTemplate = LandingPageTemplate::factory()->create();
    $igsnTemplate = LandingPageTemplate::factory()->igsn()->create();
    $community = Community::factory()->create([
        'landing_page_template_id' => $resourceTemplate->id,
    ]);

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$igsnTemplate->id}", [
            'community_ids' => [$community->id],
        ])
        ->assertOk();

    $community->refresh();
    expect($community->landing_page_template_id)->toBe($resourceTemplate->id)
        ->and($community->igsn_landing_page_template_id)->toBe($igsnTemplate->id);
});

it('allows a custom IGSN template to take the canonical GFZ assignment without changing its resource template', function (): void {
    $gfz = Community::factory()->create([
        'name' => Community::GFZ_NAME,
        'landing_page_template_id' => $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id,
        'igsn_landing_page_template_id' => $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]->id,
    ]);
    $custom = LandingPageTemplate::factory()->igsn()->create();

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$custom->id}", [
            'community_ids' => [$gfz->id],
        ])
        ->assertOk()
        ->assertJsonPath('template.communities.0.id', $gfz->id);

    $gfz->refresh();
    expect($gfz->igsn_landing_page_template_id)->toBe($custom->id)
        ->and($gfz->landing_page_template_id)
        ->toBe($this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id);
});

it('allows the IGSN copy template to keep an existing community assignment', function (): void {
    $igsnCopyTemplate = $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN];
    $community = Community::factory()->create([
        'igsn_landing_page_template_id' => $igsnCopyTemplate->id,
    ]);

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$igsnCopyTemplate->id}", [
            'community_ids' => [$community->id],
        ])
        ->assertOk();

    expect($community->fresh()->igsn_landing_page_template_id)->toBe($igsnCopyTemplate->id);
});

it('preserves existing assignments when a copy template is updated with an empty selection', function (string $type): void {
    $foreignKey = LandingPageTemplate::communityAssignmentColumnForType($type);
    $copyTemplate = $this->defaults[$type];
    $community = Community::factory()->create([
        $foreignKey => $copyTemplate->id,
    ]);

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$copyTemplate->id}", [
            'community_ids' => [],
        ])
        ->assertOk();

    expect($community->fresh()->getAttribute($foreignKey))->toBe($copyTemplate->id);
})->with([
    'resource' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
    'IGSN' => LandingPageTemplate::TEMPLATE_TYPE_IGSN,
]);

it('returns communities removed from a custom template to the matching copy template', function (string $type): void {
    $foreignKey = LandingPageTemplate::communityAssignmentColumnForType($type);
    $factory = LandingPageTemplate::factory();
    if ($type === LandingPageTemplate::TEMPLATE_TYPE_IGSN) {
        $factory = $factory->igsn();
    }
    $custom = $factory->create();
    $community = Community::factory()->create([$foreignKey => $custom->id]);

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$custom->id}", [
            'community_ids' => [],
        ])
        ->assertOk()
        ->assertJsonCount(0, 'template.communities');

    expect($community->fresh()->getAttribute($foreignKey))->toBe($this->defaults[$type]->id)
        ->and($custom->fresh()?->getCommunityUsageCount())->toBe(0);
})->with([
    'resource' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
    'IGSN' => LandingPageTemplate::TEMPLATE_TYPE_IGSN,
]);

it('allows a copy template to reclaim a community from a custom template', function (string $type): void {
    $foreignKey = LandingPageTemplate::communityAssignmentColumnForType($type);
    $factory = LandingPageTemplate::factory();
    if ($type === LandingPageTemplate::TEMPLATE_TYPE_IGSN) {
        $factory = $factory->igsn();
    }
    $custom = $factory->create();
    $community = Community::factory()->create([$foreignKey => $custom->id]);
    $copyTemplate = $this->defaults[$type];

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$copyTemplate->id}", [
            'community_ids' => [$community->id],
        ])
        ->assertOk();

    expect($community->fresh()->getAttribute($foreignKey))->toBe($copyTemplate->id)
        ->and($custom->fresh()?->getCommunityUsageCount())->toBe(0);
})->with([
    'resource' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
    'IGSN' => LandingPageTemplate::TEMPLATE_TYPE_IGSN,
]);

it('preserves the existing GFZ assignment when the IGSN copy template is updated with an empty selection', function (): void {
    $igsnCopyTemplate = $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN];
    $gfz = Community::factory()->create([
        'name' => Community::GFZ_NAME,
        'igsn_landing_page_template_id' => $igsnCopyTemplate->id,
    ]);

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$igsnCopyTemplate->id}", [
            'community_ids' => [],
        ])
        ->assertOk();

    expect($gfz->fresh()->igsn_landing_page_template_id)->toBe($igsnCopyTemplate->id);
});

it('allows a group leader to assign GFZ and other communities while cloning an IGSN template', function (): void {
    $groupLeader = User::factory()->groupLeader()->create();
    $gfz = Community::factory()->create([
        'name' => Community::GFZ_NAME,
        'landing_page_template_id' => $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id,
        'igsn_landing_page_template_id' => $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]->id,
    ]);
    $other = Community::factory()->create();

    $response = $this->actingAs($groupLeader)->postJson('/landing-pages', [
        'name' => 'GFZ Shared IGSN Template',
        'template_type' => LandingPageTemplate::TEMPLATE_TYPE_IGSN,
        'community_ids' => [$gfz->id, $other->id],
    ]);

    $response->assertCreated()
        ->assertJsonCount(2, 'template.communities');
    $templateId = $response->json('template.id');

    expect($gfz->fresh()->igsn_landing_page_template_id)->toBe($templateId)
        ->and($other->fresh()->igsn_landing_page_template_id)->toBe($templateId)
        ->and($gfz->fresh()->landing_page_template_id)
        ->toBe($this->defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id);
});

it('lets the IGSN copy template reclaim GFZ after a custom assignment', function (): void {
    $custom = LandingPageTemplate::factory()->igsn()->create();
    $gfz = Community::factory()->create([
        'name' => Community::GFZ_NAME,
        'igsn_landing_page_template_id' => $custom->id,
    ]);
    $igsnCopyTemplate = $this->defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN];

    $this->actingAs($this->admin)
        ->putJson("/landing-pages/{$igsnCopyTemplate->id}", [
            'community_ids' => [$gfz->id],
        ])
        ->assertOk();

    expect($gfz->fresh()->igsn_landing_page_template_id)->toBe($igsnCopyTemplate->id)
        ->and($custom->fresh()?->igsnCommunities()->exists())->toBeFalse();
});

it('inherits an IGSN template for a physical object resource', function (): void {
    $template = LandingPageTemplate::factory()->igsn()->create();
    $community = Community::factory()->create([
        'igsn_landing_page_template_id' => $template->id,
    ]);
    $resourceType = ResourceType::query()->firstOrCreate(
        ['slug' => 'physical-object'],
        ['name' => 'Physical Object', 'is_active' => true, 'is_elmo_active' => true],
    );
    $resource = Resource::factory()->create([
        'resource_type_id' => $resourceType->id,
        'community_id' => $community->id,
    ]);

    $this->actingAs($this->admin)
        ->getJson("/resources/{$resource->id}/landing-page/template-options")
        ->assertOk()
        ->assertJsonPath('community.id', $community->id)
        ->assertJsonPath('community_template.id', $template->id)
        ->assertJsonPath('automatic_template.id', $template->id)
        ->assertJsonPath('automatic_source', 'community')
        ->assertJsonPath('supports_community_inheritance', true);
});

it('blocks deleting an IGSN template assigned to a community', function (): void {
    $template = LandingPageTemplate::factory()->igsn()->create();
    Community::factory()->create(['igsn_landing_page_template_id' => $template->id]);

    $this->actingAs($this->admin)
        ->deleteJson("/landing-pages/{$template->id}")
        ->assertUnprocessable()
        ->assertJsonPath('error', 'template_assigned_to_communities');
});

it('blocks deleting a template assigned to a community', function (): void {
    $template = LandingPageTemplate::factory()->create();
    Community::factory()->create(['landing_page_template_id' => $template->id]);

    $this->actingAs($this->admin)
        ->deleteJson("/landing-pages/{$template->id}")
        ->assertUnprocessable()
        ->assertJsonPath('error', 'template_assigned_to_communities');
});

it('returns the automatic template context for a resource', function (): void {
    $template = LandingPageTemplate::factory()->create();
    $community = Community::factory()->create(['landing_page_template_id' => $template->id]);
    $resourceType = ResourceType::query()->firstOrCreate(
        ['slug' => 'dataset'],
        ['name' => 'Dataset', 'is_active' => true, 'is_elmo_active' => true],
    );
    $resource = Resource::factory()->create([
        'resource_type_id' => $resourceType->id,
        'community_id' => $community->id,
    ]);

    $this->actingAs($this->admin)
        ->getJson("/resources/{$resource->id}/landing-page/template-options")
        ->assertOk()
        ->assertJsonPath('community.id', $community->id)
        ->assertJsonPath('automatic_template.id', $template->id)
        ->assertJsonPath('automatic_source', 'community')
        ->assertJsonPath('supports_community_inheritance', true);
});
