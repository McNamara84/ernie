<?php

declare(strict_types=1);

use App\Http\Controllers\CommunityController;
use App\Models\Community;
use App\Models\IgsnMetadata;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Models\User;
use App\Services\CommunityNameService;
use Illuminate\Support\Facades\DB;

covers(CommunityController::class);

uses()->group('communities');

beforeEach(function () {
    $this->admin = User::factory()->admin()->create();
    $this->groupLeader = User::factory()->groupLeader()->create();
    $this->curator = User::factory()->curator()->create();
    $this->beginner = User::factory()->beginner()->create();
});

describe('Community Listing', function () {
    test('authenticated users can list communities', function () {
        Community::factory()->withName('GFZ Potsdam')->create();
        Community::factory()->withName('AWI Bremerhaven')->create();

        $response = $this->actingAs($this->beginner)
            ->getJson('/api/communities');

        $response->assertOk()
            ->assertJsonCount(2)
            ->assertJsonStructure([['id', 'name']]);
    });

    test('communities are ordered alphabetically', function () {
        Community::factory()->withName('ZZZ Last')->create();
        Community::factory()->withName('AAA First')->create();

        $response = $this->actingAs($this->curator)
            ->getJson('/api/communities');

        $response->assertOk();
        $communities = $response->json();
        expect($communities[0]['name'])->toBe('AAA First');
        expect($communities[1]['name'])->toBe('ZZZ Last');
    });

    test('unauthenticated users cannot list communities', function () {
        $response = $this->getJson('/api/communities');

        $response->assertUnauthorized();
    });

    test('empty list returns empty array', function () {
        $response = $this->actingAs($this->beginner)
            ->getJson('/api/communities');

        $response->assertOk()
            ->assertJsonCount(0);
    });
});

describe('Community Creation', function () {
    test('admin can create a community', function () {
        $response = $this->actingAs($this->admin)
            ->postJson('/api/communities', [
                'name' => 'GFZ Potsdam',
            ]);

        $response->assertCreated()
            ->assertJson([
                'community' => [
                    'name' => 'GFZ Potsdam',
                    'resources_count' => 0,
                ],
                'message' => 'Community created successfully.',
            ]);

        expect(Community::where('name', 'GFZ Potsdam')->exists())->toBeTrue();
        $community = Community::where('name', 'GFZ Potsdam')->firstOrFail();
        $defaults = LandingPageTemplate::ensureSystemTemplatesExist();
        expect($community->landing_page_template_id)->toBe($defaults[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id)
            ->and($community->igsn_landing_page_template_id)->toBe($defaults[LandingPageTemplate::TEMPLATE_TYPE_IGSN]->id);
    });

    test('group leader can create a community', function () {
        $response = $this->actingAs($this->groupLeader)
            ->postJson('/api/communities', [
                'name' => 'AWI Bremerhaven',
            ]);

        $response->assertCreated();
        expect(Community::where('name', 'AWI Bremerhaven')->exists())->toBeTrue();
    });

    test('curator cannot create a community', function () {
        $response = $this->actingAs($this->curator)
            ->postJson('/api/communities', [
                'name' => 'Test Community',
            ]);

        $response->assertForbidden();
        expect(Community::count())->toBe(0);
    });

    test('beginner cannot create a community', function () {
        $response = $this->actingAs($this->beginner)
            ->postJson('/api/communities', [
                'name' => 'Test Community',
            ]);

        $response->assertForbidden();
        expect(Community::count())->toBe(0);
    });

    test('name is trimmed before validation', function () {
        $response = $this->actingAs($this->admin)
            ->postJson('/api/communities', [
                'name' => '  GFZ Potsdam  ',
            ]);

        $response->assertCreated();
        expect(Community::first()->name)->toBe('GFZ Potsdam');
    });

    test('duplicate name returns 422', function () {
        Community::factory()->withName('GFZ Potsdam')->create();

        $response = $this->actingAs($this->admin)
            ->postJson('/api/communities', [
                'name' => 'GFZ Potsdam',
            ]);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['name']);
    });

    test('trimmed duplicate name returns 422', function () {
        Community::factory()->withName('GFZ Potsdam')->create();

        $response = $this->actingAs($this->admin)
            ->postJson('/api/communities', [
                'name' => '  GFZ Potsdam  ',
            ]);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['name']);
    });

    test('empty name is rejected', function () {
        $response = $this->actingAs($this->admin)
            ->postJson('/api/communities', [
                'name' => '',
            ]);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['name']);
    });

    test('missing name is rejected', function () {
        $response = $this->actingAs($this->admin)
            ->postJson('/api/communities', []);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['name']);
    });

    test('name exceeding 255 characters is rejected', function () {
        $response = $this->actingAs($this->admin)
            ->postJson('/api/communities', [
                'name' => str_repeat('x', 256),
            ]);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['name']);
    });
});

describe('Community Renaming', function () {
    test('admin renames an assigned community without moving resources, IGSNs or template assignments', function () {
        $resourceTemplate = LandingPageTemplate::factory()->create();
        $igsnTemplate = LandingPageTemplate::factory()->igsn()->create();
        $community = Community::factory()->withName('Original name')->create([
            'landing_page_template_id' => $resourceTemplate->id,
            'igsn_landing_page_template_id' => $igsnTemplate->id,
        ]);
        $resource = Resource::factory()->create(['community_id' => $community->id]);
        $igsn = Resource::factory()->create(['community_id' => $community->id]);
        IgsnMetadata::create(['resource_id' => $igsn->id]);

        $this->actingAs($this->admin)
            ->patchJson("/api/communities/{$community->id}", ['name' => '  New name  '])
            ->assertOk()
            ->assertJsonPath('community.id', $community->id)
            ->assertJsonPath('community.name', 'New name')
            ->assertJsonPath('community.resources_count', 2);

        expect($resource->fresh()->community_id)->toBe($community->id)
            ->and($resource->fresh()->community?->name)->toBe('New name')
            ->and($igsn->fresh()->community_id)->toBe($community->id)
            ->and($igsn->fresh()->community?->name)->toBe('New name')
            ->and($community->fresh()->landing_page_template_id)->toBe($resourceTemplate->id)
            ->and($community->fresh()->igsn_landing_page_template_id)->toBe($igsnTemplate->id)
            ->and(app(CommunityNameService::class)->find('Original name')?->id)->toBe($community->id);
    });

    test('group leader can rename a community already assigned to a resource', function () {
        $community = Community::factory()->create();
        Resource::factory()->create(['community_id' => $community->id]);

        $this->actingAs($this->groupLeader)
            ->patchJson("/api/communities/{$community->id}", ['name' => 'Group leader name'])
            ->assertOk();

        expect($community->fresh()->name)->toBe('Group leader name');
    });

    test('unauthorized roles and guests cannot rename communities', function () {
        $community = Community::factory()->withName('Protected name')->create();

        foreach ([$this->curator, $this->beginner] as $user) {
            $this->actingAs($user)
                ->patchJson("/api/communities/{$community->id}", ['name' => 'Changed'])
                ->assertForbidden();
        }
        auth()->logout();
        $this->patchJson("/api/communities/{$community->id}", ['name' => 'Changed'])->assertUnauthorized();
        expect($community->fresh()->name)->toBe('Protected name');
    });

    test('empty, missing and overlong names are rejected', function () {
        $community = Community::factory()->withName('Original')->create();
        foreach ([[], ['name' => '   '], ['name' => str_repeat('x', 256)]] as $payload) {
            $this->actingAs($this->admin)
                ->patchJson("/api/communities/{$community->id}", $payload)
                ->assertUnprocessable()
                ->assertJsonValidationErrors('name');
        }
        expect($community->fresh()->name)->toBe('Original');
    });

    test('a renamed community reserves every earlier name against other communities', function () {
        $first = Community::factory()->withName('First name')->create();
        $second = Community::factory()->withName('Second name')->create();
        $this->actingAs($this->admin)
            ->patchJson("/api/communities/{$first->id}", ['name' => 'Third name'])
            ->assertOk();
        $this->patchJson("/api/communities/{$first->id}", ['name' => 'Fourth name'])->assertOk();

        $this->patchJson("/api/communities/{$second->id}", ['name' => ' first NAME '])
            ->assertUnprocessable()->assertJsonValidationErrors('name');
        $this->postJson('/api/communities', ['name' => 'third name'])
            ->assertUnprocessable()->assertJsonValidationErrors('name');

        expect($first->fresh()->name)->toBe('Fourth name')
            ->and($second->fresh()->name)->toBe('Second name')
            ->and(app(CommunityNameService::class)->find('First name')?->id)->toBe($first->id)
            ->and(app(CommunityNameService::class)->find('Third name')?->id)->toBe($first->id)
            ->and(Community::query()->count())->toBe(2);
    });

    test('source names resolve to the same community after renaming', function () {
        $community = Community::factory()->withName('Imported name')->create();
        $this->actingAs($this->admin)
            ->patchJson("/api/communities/{$community->id}", ['name' => 'Editorial name'])
            ->assertOk();

        $resolved = app(CommunityNameService::class)->findOrCreate('Imported name');
        expect($resolved->id)->toBe($community->id)
            ->and($resolved->fresh()->name)->toBe('Editorial name')
            ->and(Community::query()->count())->toBe(1)
            ->and(DB::table('community_name_aliases')->where('community_id', $community->id)->count())->toBe(2);
    });

    test('missing communities return 404', function () {
        $this->actingAs($this->admin)
            ->patchJson('/api/communities/99999', ['name' => 'New name'])
            ->assertNotFound();
    });
});

describe('Community Deletion', function () {
    test('admin can delete an unused community', function () {
        $community = Community::factory()->withName('Unused DC')->create();

        $response = $this->actingAs($this->admin)
            ->deleteJson("/api/communities/{$community->id}");

        $response->assertOk()
            ->assertJson(['message' => 'Community deleted successfully.']);

        expect(Community::find($community->id))->toBeNull();
    });

    test('group leader can delete an unused community', function () {
        $community = Community::factory()->create();

        $response = $this->actingAs($this->groupLeader)
            ->deleteJson("/api/communities/{$community->id}");

        $response->assertOk();
        expect(Community::find($community->id))->toBeNull();
    });

    test('cannot delete a community with assigned resources', function () {
        $community = Community::factory()->withName('Busy DC')->create();
        $resource = Resource::factory()->create();
        $resource->update(['community_id' => $community->id]);

        $response = $this->actingAs($this->admin)
            ->deleteJson("/api/communities/{$community->id}");

        $response->assertUnprocessable()
            ->assertJson(['message' => 'Cannot delete community with assigned resources.']);

        expect(Community::find($community->id))->not->toBeNull();
    });

    test('curator cannot delete a community', function () {
        $community = Community::factory()->create();

        $response = $this->actingAs($this->curator)
            ->deleteJson("/api/communities/{$community->id}");

        $response->assertForbidden();
        expect(Community::find($community->id))->not->toBeNull();
    });

    test('beginner cannot delete a community', function () {
        $community = Community::factory()->create();

        $response = $this->actingAs($this->beginner)
            ->deleteJson("/api/communities/{$community->id}");

        $response->assertForbidden();
        expect(Community::find($community->id))->not->toBeNull();
    });

    test('returns 404 for non-existent community', function () {
        $response = $this->actingAs($this->admin)
            ->deleteJson('/api/communities/99999');

        $response->assertNotFound();
    });
});

it('serves old management clients with their response keys and existing permissions', function (): void {
    $this->getJson('/api/datacenters')->assertUnauthorized();
    $this->actingAs($this->curator)->postJson('/api/datacenters', ['name' => 'Project'])->assertForbidden();
    $id = $this->actingAs($this->admin)->postJson('/api/datacenters', ['name' => 'Project'])
        ->assertCreated()->assertJsonMissingPath('community')->json('datacenter.id');
    $this->patchJson('/api/datacenters/'.$id, ['name' => 'Renamed project'])->assertOk()
        ->assertJsonPath('datacenter.name', 'Renamed project')->assertJsonPath('datacenter.id', $id);
    $this->actingAs($this->beginner);
    expect($this->getJson('/api/datacenters')->assertOk()->json())->toBe($this->getJson('/api/communities')->assertOk()->json());
    $this->deleteJson('/api/datacenters/'.$id)->assertForbidden();
    $this->actingAs($this->admin)->deleteJson('/api/datacenters/'.$id)->assertOk();
    $this->assertDatabaseMissing('communities', ['id' => $id]);
});
