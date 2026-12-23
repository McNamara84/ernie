<?php

declare(strict_types=1);

use App\Http\Controllers\BatchIgsnController;
use App\Http\Requests\Batch\AssignIgsnCommunityRequest;
use App\Models\Community;
use App\Models\IgsnMetadata;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use Illuminate\Support\Facades\Log;
use Inertia\Testing\AssertableInertia;

covers(BatchIgsnController::class, AssignIgsnCommunityRequest::class);

beforeEach(function (): void {
    // Create PhysicalObject resource type needed for IGSNs
    $resourceType = ResourceType::firstOrCreate(
        ['slug' => 'physical-object'],
        ['name' => 'Physical Object', 'is_active' => true],
    );

    $this->resourceType = $resourceType;
});

describe('DELETE /igsns/batch', function (): void {
    test('admin can batch delete IGSNs', function (): void {
        $admin = User::factory()->admin()->create();

        $resource1 = Resource::factory()->create(['resource_type_id' => $this->resourceType->id]);
        IgsnMetadata::create(['resource_id' => $resource1->id, 'status' => 'uploaded']);

        $resource2 = Resource::factory()->create(['resource_type_id' => $this->resourceType->id]);
        IgsnMetadata::create(['resource_id' => $resource2->id, 'status' => 'uploaded']);

        $this->actingAs($admin)
            ->delete('/igsns/batch', ['ids' => [$resource1->id, $resource2->id]])
            ->assertRedirect(route('igsns.index'));

        $this->assertDatabaseMissing('resources', ['id' => $resource1->id]);
        $this->assertDatabaseMissing('resources', ['id' => $resource2->id]);
    });

    test('non-admin cannot batch delete IGSNs', function (): void {
        $curator = User::factory()->curator()->create();

        $resource = Resource::factory()->create(['resource_type_id' => $this->resourceType->id]);
        IgsnMetadata::create(['resource_id' => $resource->id, 'status' => 'uploaded']);

        $this->actingAs($curator)
            ->delete('/igsns/batch', ['ids' => [$resource->id]])
            ->assertForbidden();
    });

    test('validates that ids are required', function (): void {
        $admin = User::factory()->admin()->create();

        $this->actingAs($admin)
            ->delete('/igsns/batch', ['ids' => []])
            ->assertSessionHasErrors('ids');
    });

    test('validates that ids exist in database', function (): void {
        $admin = User::factory()->admin()->create();

        $this->actingAs($admin)
            ->delete('/igsns/batch', ['ids' => [99999]])
            ->assertSessionHasErrors('ids.0');
    });

    test('rejects non-IGSN resources', function (): void {
        $admin = User::factory()->admin()->create();
        $resource = Resource::factory()->create(); // No IGSN metadata

        $this->actingAs($admin)
            ->delete('/igsns/batch', ['ids' => [$resource->id]])
            ->assertSessionHasErrors('ids');
    });
});

describe('PATCH /igsns/batch/community', function (): void {
    beforeEach(function (): void {
        $this->community = Community::factory()->withName('ICDP')->create();
        $this->sample = function (?Community $community = null): Resource {
            $sample = Resource::factory()->create([
                'resource_type_id' => $this->resourceType->id,
                'community_id' => $community?->id,
            ]);
            IgsnMetadata::create(['resource_id' => $sample->id, 'upload_status' => 'uploaded']);

            return $sample;
        };
    });

    test('every role can assign a single IGSN', function (string $role): void {
        $user = User::factory()->{$role}()->create();
        $sample = ($this->sample)();
        $other = ($this->sample)();

        $this->actingAs($user)
            ->patchJson('/igsns/batch/community', ['ids' => [$sample->id], 'community_id' => $this->community->id])
            ->assertOk()
            ->assertExactJson(['message' => '1 IGSN assigned to ICDP.']);

        expect($sample->fresh())
            ->community_id->toBe($this->community->id)
            ->updated_by_user_id->toBe($user->id)
            ->and($other->fresh()->community_id)->toBeNull();
    })->with(['admin', 'groupLeader', 'curator', 'beginner']);

    test('replaces previous communities and leaves already assigned IGSNs untouched', function (): void {
        Log::spy();
        $user = User::factory()->curator()->create();
        $previous = Community::factory()->create();
        $moved = ($this->sample)($previous);
        $unassigned = ($this->sample)();
        $kept = ($this->sample)($this->community);
        $keptBefore = $kept->fresh()->getAttributes();
        $this->travel(5)->minutes();

        $this->actingAs($user)
            ->patchJson('/igsns/batch/community', [
                'ids' => [$kept->id, $unassigned->id, $moved->id],
                'community_id' => $this->community->id,
            ])
            ->assertOk()
            ->assertExactJson(['message' => '3 IGSNs assigned to ICDP.']);

        expect($this->community->resources()->pluck('id')->sort()->values()->all())->toBe([$moved->id, $unassigned->id, $kept->id])
            ->and($previous->resources()->exists())->toBeFalse()
            ->and($kept->fresh()->getAttributes())->toBe($keptBefore);

        $logged = [];
        Log::shouldHaveReceived('info')->withArgs(function (string $message, array $context = []) use (&$logged): bool {
            if (isset($context['activity'])) {
                $logged[] = [$context['activity']['action'], $context['activity']['subject']['id'] ?? null];
            }

            return true;
        });
        expect($logged)->toBe([
            ['igsns.batch.community', $moved->id],
            ['igsns.batch.community', $unassigned->id],
            ['batch.completed', null],
        ]);
    });

    test('updates the community filter and count of the IGSN list', function (): void {
        $sample = ($this->sample)();
        $this->actingAs(User::factory()->curator()->create());
        $this->getJson('/igsns/count?without_community=1')->assertJsonPath('filtered_total', 1);

        $this->patchJson('/igsns/batch/community', ['ids' => [$sample->id], 'community_id' => $this->community->id])->assertOk();

        $this->getJson('/igsns/count?without_community=1')->assertJsonPath('filtered_total', 0);
        $this->get('/igsns?community_id='.$this->community->id)
            ->assertInertia(fn (AssertableInertia $page) => $page
                ->has('igsns', 1)
                ->where('igsns.0.id', $sample->id)
                ->where('igsns.0.community_id', $this->community->id)
                ->where('filterOptions.communities', [['id' => $this->community->id, 'name' => 'ICDP']]));
    });

    test('changes nothing if the selection contains another record', function (Closure $invalidId): void {
        $sample = ($this->sample)();

        $this->actingAs(User::factory()->curator()->create())
            ->patchJson('/igsns/batch/community', [
                'ids' => [$sample->id, $invalidId()],
                'community_id' => $this->community->id,
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['ids', 'ids.1']);

        expect($sample->fresh()->community_id)->toBeNull();
    })->with([
        'regular resource' => [fn (): int => Resource::factory()->create()->id],
        'missing record' => [fn (): int => 999999],
    ]);

    test('requires a valid selection and exactly one existing community', function (array $changes, string $field): void {
        $sample = ($this->sample)();

        $this->actingAs(User::factory()->curator()->create())
            ->patchJson('/igsns/batch/community', ['ids' => [$sample->id], 'community_id' => $this->community->id, ...$changes])
            ->assertUnprocessable()
            ->assertJsonValidationErrors($field);

        expect($sample->fresh()->community_id)->toBeNull();
    })->with([
        'no IGSNs' => [['ids' => []], 'ids'],
        'duplicate IGSNs' => [['ids' => [1, 1]], 'ids.0'],
        'too many IGSNs' => [['ids' => range(1, 1001)], 'ids'],
        'no community' => [['community_id' => null], 'community_id'],
        'several communities' => [['community_id' => [1, 2]], 'community_id'],
        'unknown community' => [['community_id' => 999999], 'community_id'],
    ]);

    test('requires a signed-in user', function (): void {
        $sample = ($this->sample)();

        $this->patchJson('/igsns/batch/community', ['ids' => [$sample->id], 'community_id' => $this->community->id])
            ->assertUnauthorized();

        expect($sample->fresh()->community_id)->toBeNull();
    });
});
