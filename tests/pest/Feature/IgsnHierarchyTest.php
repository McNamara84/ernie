<?php

declare(strict_types=1);

use App\Http\Controllers\IgsnController;
use App\Models\Community;
use App\Models\IdentifierType;
use App\Models\IgsnMetadata;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\TitleType;
use App\Models\User;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use App\Services\Resources\IgsnListingHierarchyQueryService;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\withoutVite;

uses(RefreshDatabase::class);
covers(IgsnController::class, IgsnListingHierarchyIndexService::class, IgsnListingHierarchyQueryService::class);

beforeEach(function (): void {
    Storage::fake('local');
    withoutVite();
    config(['datacite.production.igsn_prefix' => '10.60510']);
    $this->type = ResourceType::factory()->create(['name' => 'Physical Object', 'slug' => 'physical-object']);
    $this->titleType = TitleType::factory()->create(['name' => 'Main Title', 'slug' => 'MainTitle']);
    $this->user = User::factory()->admin()->create();
});

function hierarchySample(ResourceType $type, string $igsn, ?Resource $parent = null, ?Community $community = null): Resource
{
    $resource = Resource::factory()->create([
        'resource_type_id' => $type->id,
        'doi' => $igsn,
        'community_id' => $community?->id,
    ]);
    IgsnMetadata::query()->create(['resource_id' => $resource->id, 'parent_resource_id' => $parent?->id]);

    return $resource;
}

function declareHierarchyParent(Resource $child, string $identifier): void
{
    $type = IdentifierType::query()->firstOrCreate(['slug' => 'IGSN'], ['name' => 'IGSN']);
    $relation = RelationType::query()->firstOrCreate(['slug' => 'IsPartOf'], ['name' => 'IsPartOf']);
    $child->relatedIdentifiers()->create([
        'identifier' => $identifier,
        'identifier_type_id' => $type->id,
        'relation_type_id' => $relation->id,
    ]);
}

it('pages top-level samples and serves direct children independently', function (): void {
    $root = hierarchySample($this->type, '10.60510/ROOT');
    $section = hierarchySample($this->type, '10.60510/SECTION', $root);
    $leaf = hierarchySample($this->type, '10.60510/LEAF', $section);
    $sibling = hierarchySample($this->type, '10.60510/SIBLING', $root);
    $single = hierarchySample($this->type, '10.60510/SINGLE');
    foreach (range(1, 9) as $index) {
        hierarchySample($this->type, "10.60510/SAMPLE-{$index}");
    }

    $url = '/igsns?view=hierarchy&per_page=10&sort=id&direction=asc';
    $this->actingAs($this->user)->get($url)->assertOk()
        ->assertInertia(fn (Assert $page) => $page->where('view', 'hierarchy')->where('pagination.unit', 'roots')
            ->where('pagination.has_more', true)->has('igsns', 10)
            ->where('igsns.0.id', $root->id)->where('igsns.0.hierarchy.child_count', 2)
            ->where('igsns.1.id', $single->id)->where('igsns.1.hierarchy.child_count', 0));
    $this->get($url.'&page=2')->assertInertia(fn (Assert $page) => $page->has('igsns', 1)
        ->where('pagination.from', 11)->where('pagination.has_more', false));

    $this->getJson("/igsns/{$root->id}/children?sort=id&direction=desc")->assertOk()
        ->assertJsonCount(2, 'igsns')
        ->assertJsonPath('igsns.0.id', $sibling->id)
        ->assertJsonPath('igsns.1.id', $section->id)
        ->assertJsonPath('igsns.1.hierarchy.parent_id', $root->id)
        ->assertJsonPath('igsns.1.hierarchy.child_count', 1)
        ->assertJsonPath('has_more', false);
    $this->getJson("/igsns/{$section->id}/children")->assertOk()->assertJsonPath('igsns.0.id', $leaf->id);
    $this->getJson("/igsns/{$leaf->id}/children")->assertOk()->assertJsonCount(0, 'igsns');

    $tree = $this->getJson('/igsns/count?view=hierarchy&per_page=10')->assertOk()
        ->assertJsonPath('inventory_total', 14)->assertJsonPath('filtered_total', 14)
        ->assertJsonPath('pagination_total', 11)->assertJsonPath('last_page', 2);
    $flat = $this->getJson('/igsns/count?view=list&per_page=10')->assertOk()->assertJsonPath('pagination_total', 14);
    expect($tree->json('filter_fingerprint'))->not->toBe($flat->json('filter_fingerprint'));
    $this->get('/igsns?sort=id&direction=asc')->assertInertia(fn (Assert $page) => $page->where('view', 'list')
        ->where('pagination.unit', 'samples')->has('igsns', 14)->where('igsns.1.parent_resource_id', $root->id)
        ->missing('igsns.0.hierarchy'));
});

it('advertises DataCite downloads for confirmed registrations with valid years in list and child responses', function (): void {
    $root = hierarchySample($this->type, '10.60510/EXPORT-ROOT');
    $root->update(['publication_year' => 2026]);
    $root->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);

    $pending = hierarchySample($this->type, '10.60510/EXPORT-PENDING', $root);
    $pending->update(['publication_year' => 2026]);

    $unverified = hierarchySample($this->type, '10.60510/EXPORT-UNVERIFIED', $root);
    $unverified->update(['publication_year' => 2026]);
    $unverified->igsnMetadata->update(['upload_status' => IgsnMetadata::STATUS_REGISTERED, 'registration_needs_verification' => true]);

    $missingYear = hierarchySample($this->type, '10.60510/EXPORT-MISSING-YEAR', $root);
    $missingYear->update(['publication_year' => null]);
    $missingYear->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);

    $invalidYear = hierarchySample($this->type, '10.60510/EXPORT-INVALID-YEAR', $root);
    $invalidYear->update(['publication_year' => 999]);
    $invalidYear->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);

    $verified = hierarchySample($this->type, '10.60510/EXPORT-VERIFIED', $root);
    $verified->update(['publication_year' => 2026]);
    $verified->igsnMetadata->forceFill([
        'publication_check' => ['environment' => 'production', 'owned' => true, 'state' => 'findable', 'doi' => $verified->doi],
    ])->save();

    $this->actingAs($this->user)->get('/igsns?sort=id&direction=asc')->assertInertia(fn (Assert $page) => $page
        ->where('igsns.0.can_export_datacite', true)
        ->where('igsns.1.can_export_datacite', false)
        ->where('igsns.2.can_export_datacite', false)
        ->where('igsns.3.can_export_datacite', false)
        ->where('igsns.4.can_export_datacite', false)
        ->where('igsns.5.can_export_datacite', true));

    $this->getJson("/igsns/{$root->id}/children?sort=id&direction=asc")->assertOk()
        ->assertJsonPath('igsns.0.can_export_datacite', false)
        ->assertJsonPath('igsns.1.can_export_datacite', false)
        ->assertJsonPath('igsns.2.can_export_datacite', false)
        ->assertJsonPath('igsns.3.can_export_datacite', false)
        ->assertJsonPath('igsns.4.can_export_datacite', true);
});

it('limits large branches to one page and keeps tied sibling order stable', function (): void {
    $root = hierarchySample($this->type, '10.60510/WIDE');
    $children = [];
    foreach (range(1, IgsnListingHierarchyQueryService::CHILDREN_PER_PAGE + 1) as $index) {
        $children[] = hierarchySample($this->type, "10.60510/CHILD-{$index}", $root)->id;
    }

    $base = "/igsns/{$root->id}/children?sort=material&direction=asc";
    $first = $this->actingAs($this->user)->getJson($base)->assertOk()->assertJsonPath('has_more', true);
    $next = $this->getJson($base.'&page=2')->assertOk()->assertJsonPath('has_more', false);
    expect(array_merge(array_column($first->json('igsns'), 'id'), array_column($next->json('igsns'), 'id')))->toBe($children);
});

it('keeps ancestors across community and prefix filters as context and orders families by the first match', function (): void {
    $target = Community::factory()->create();
    $other = Community::factory()->create();
    $firstRoot = hierarchySample($this->type, '10.70000/A', null, $other);
    $section = hierarchySample($this->type, '10.70000/SECTION', $firstRoot, $other);
    $thirdMatch = hierarchySample($this->type, '10.60510/LEAF-C', $section, $target);
    $secondRoot = hierarchySample($this->type, '10.80000/B', null, $other);
    $firstMatch = hierarchySample($this->type, '10.60510/LEAF-A', $secondRoot, $target);
    $secondMatch = hierarchySample($this->type, '10.60510/LEAF-B', $section, $target);
    $excluded = hierarchySample($this->type, '10.60510/LEAF-D', $section, $other);
    foreach ([[$firstMatch, 'Match A'], [$secondMatch, 'Match B'], [$thirdMatch, 'Match C'], [$excluded, 'Match D']] as [$resource, $title]) {
        $resource->titles()->create(['title_type_id' => $this->titleType->id, 'value' => $title]);
    }

    $filter = "?view=hierarchy&search=Match&prefix=10.60510&community_id={$target->id}&sort=title&direction=asc";
    $this->actingAs($this->user)->get('/igsns'.$filter)->assertOk()
        ->assertInertia(fn (Assert $page) => $page->has('igsns', 6)->where('pagination.unit', 'matches')
            ->where('pagination.from', 1)->where('pagination.to', 3)
            ->where('igsns.0.id', $secondRoot->id)->where('igsns.0.hierarchy.context', true)
            ->where('igsns.1.id', $firstMatch->id)->where('igsns.1.hierarchy.context', false)
            ->where('igsns.2.id', $firstRoot->id)->where('igsns.2.hierarchy.context', true)
            ->where('igsns.3.id', $section->id)->where('igsns.3.hierarchy.context', true)
            ->where('igsns.3.hierarchy.child_count', 2)
            ->where('igsns.4.id', $secondMatch->id)->where('igsns.5.id', $thirdMatch->id));
    $this->getJson('/igsns/count'.$filter)->assertOk()
        ->assertJsonPath('filtered_total', 3)->assertJsonPath('pagination_total', 3)->assertJsonPath('inventory_total', 7);
});

it('treats a matching ancestor from another page as context on this page', function (): void {
    $root = hierarchySample($this->type, '10.60510/PAGE-SAMPLE');
    foreach (range(1, 10) as $index) {
        $leaf = hierarchySample($this->type, "10.60510/PAGE-SAMPLE-{$index}", $root);
    }

    $this->actingAs($this->user)->get('/igsns?view=hierarchy&search=PAGE-SAMPLE&sort=id&direction=asc&per_page=10&page=2')
        ->assertInertia(fn (Assert $page) => $page->has('igsns', 2)->where('pagination.from', 11)->where('pagination.to', 11)
            ->where('igsns.0.id', $root->id)->where('igsns.0.hierarchy.context', true)
            ->where('igsns.1.id', $leaf->id)->where('igsns.1.hierarchy.context', false));
});

it('keeps explicit parents authoritative and recognizes equivalent local declarations', function (): void {
    $explicit = hierarchySample($this->type, '10.60510/EXPLICIT');
    $other = hierarchySample($this->type, '10.70000/OTHER');
    $child = hierarchySample($this->type, '10.60510/TARGET', $explicit);
    declareHierarchyParent($child, ' https://dx.doi.org/10.70000/other ');
    declareHierarchyParent($child, '10.70000/OTHER');

    $this->actingAs($this->user)->getJson("/igsns/{$explicit->id}/children")->assertJsonPath('igsns.0.id', $child->id);
    $this->getJson("/igsns/{$other->id}/children")->assertJsonCount(0, 'igsns');

    $this->delete('/igsns/batch?view=hierarchy&prefix=10.70000', ['ids' => [$explicit->id]])
        ->assertRedirect('/igsns?view=hierarchy&prefix=10.70000');
    $this->getJson("/igsns/{$other->id}/children")->assertOk()->assertJsonPath('igsns.0.id', $child->id);
    expect($child->igsnMetadata()->sole()->parent_resource_id)->toBeNull();
});

it('clears deleted hierarchy entries so reimported samples can be linked', function (): void {
    config(['datacite.test_mode' => true]);
    $oldParent = hierarchySample($this->type, 'REIMPORT.PARENT');
    $oldChild = hierarchySample($this->type, 'REIMPORT.CHILD');
    declareHierarchyParent($oldChild, 'REIMPORT.PARENT');
    $this->actingAs($this->user)->getJson("/igsns/{$oldParent->id}/children")->assertOk()
        ->assertJsonPath('igsns.0.id', $oldChild->id);

    $this->delete(route('resources.destroy-all'), ['confirmation' => 'delete'])->assertRedirect(route('logs.index'));
    $this->assertDatabaseEmpty(IgsnListingHierarchyIndexService::TABLE);

    $childFile = UploadedFile::fake()->createWithContent('child.csv', <<<'CSV'
igsn|name|title|parent_igsn|material|collector
REIMPORT.CHILD|AS-1|Archive split|REIMPORT.PARENT|Rock|Fixture, Jo
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $childFile])->assertOk()->assertJsonPath('created', 1);
    $child = Resource::where('doi', 'REIMPORT.CHILD')->sole();
    $this->get('/igsns?view=hierarchy')->assertInertia(fn (Assert $page) => $page->has('igsns', 1)
        ->where('igsns.0.id', $child->id)->where('igsns.0.hierarchy.parent_unavailable', true));

    $parentFile = UploadedFile::fake()->createWithContent('parent.csv', <<<'CSV'
igsn|name|title|parent_igsn|material|collector
REIMPORT.PARENT|CORE-1|Core section||Rock|Fixture, Jo
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $parentFile])->assertOk()->assertJsonPath('created', 1);
    $parent = Resource::where('doi', 'REIMPORT.PARENT')->sole();
    $this->getJson("/igsns/{$parent->id}/children")->assertOk()->assertJsonCount(1, 'igsns')
        ->assertJsonPath('igsns.0.id', $child->id)->assertJsonPath('igsns.0.hierarchy.parent_id', $parent->id);
});

it('resolves a fallback when a deleted explicit parent had no hierarchy entry', function (): void {
    $explicit = Resource::factory()->create();
    $fallback = hierarchySample($this->type, '10.60510/FALLBACK-PARENT');
    $child = hierarchySample($this->type, '10.60510/FALLBACK-CHILD', $explicit);
    declareHierarchyParent($child, 'FALLBACK-PARENT');

    $this->actingAs($this->user)->get('/igsns?view=hierarchy&sort=id&direction=asc')->assertInertia(
        fn (Assert $page) => $page->has('igsns', 2)->where('igsns.1.id', $child->id)
            ->where('igsns.1.hierarchy.parent_unavailable', true),
    );
    $this->assertDatabaseMissing(IgsnListingHierarchyIndexService::TABLE, ['resource_id' => $explicit->id]);

    $this->delete(route('resources.destroy', $explicit))->assertRedirect(route('resources'));
    expect($child->igsnMetadata()->sole()->parent_resource_id)->toBeNull();

    $this->getJson("/igsns/{$fallback->id}/children")->assertOk()->assertJsonCount(1, 'igsns')
        ->assertJsonPath('igsns.0.id', $child->id)->assertJsonPath('igsns.0.hierarchy.parent_id', $fallback->id);
});

it('rejects ambiguous declarations and aliases, then re-resolves affected samples after a change', function (): void {
    $first = hierarchySample($this->type, 'AMBIGUOUS');
    $second = hierarchySample($this->type, '10.60510/AMBIGUOUS');
    $child = hierarchySample($this->type, '10.60510/CHILD');
    declareHierarchyParent($child, 'AMBIGUOUS');

    $this->actingAs($this->user)->get('/igsns?view=hierarchy&sort=id&direction=asc')->assertInertia(
        fn (Assert $page) => $page->where('igsns.2.id', $child->id)->where('igsns.2.hierarchy.parent_unavailable', true),
    );
    $second->update(['doi' => '10.60510/RENAMED']);
    $this->getJson("/igsns/{$first->id}/children")->assertOk()->assertJsonPath('igsns.0.id', $child->id);
    declareHierarchyParent($child, '10.99999/EXTERNAL');
    $this->getJson("/igsns/{$first->id}/children")->assertJsonCount(0, 'igsns');
    $child->relatedIdentifiers()->where('identifier', '10.99999/EXTERNAL')->sole()->delete();
    $this->getJson("/igsns/{$first->id}/children")->assertJsonPath('igsns.0.id', $child->id);
    $child->relatedIdentifiers()->sole()->update(['identifier' => 'https://doi.org/10.60510/RENAMED']);
    $this->getJson("/igsns/{$first->id}/children")->assertJsonCount(0, 'igsns');
    $this->getJson("/igsns/{$second->id}/children")->assertJsonPath('igsns.0.id', $child->id);
});

it('uses only IGSN IsPartOf declarations and rechecks explicit targets that enter the inventory', function (): void {
    $target = Resource::factory()->create(['resource_type_id' => $this->type->id, 'doi' => '10.60510/FUTURE']);
    $explicitChild = hierarchySample($this->type, '10.60510/EXPLICIT-CHILD', $target);
    $unrelated = hierarchySample($this->type, '10.60510/UNRELATED');
    $igsn = IdentifierType::query()->create(['name' => 'IGSN', 'slug' => 'IGSN']);
    $doi = IdentifierType::query()->create(['name' => 'DOI', 'slug' => 'DOI']);
    $part = RelationType::query()->create(['name' => 'IsPartOf', 'slug' => 'IsPartOf']);
    $hasPart = RelationType::query()->create(['name' => 'HasPart', 'slug' => 'HasPart']);
    foreach ([[$igsn, $hasPart], [$doi, $part]] as [$type, $relation]) {
        $unrelated->relatedIdentifiers()->create([
            'identifier' => $target->doi,
            'identifier_type_id' => $type->id,
            'relation_type_id' => $relation->id,
        ]);
    }

    $this->actingAs($this->user)->get('/igsns?view=hierarchy&sort=id&direction=asc')->assertInertia(
        fn (Assert $page) => $page->has('igsns', 2)->where('igsns.0.id', $explicitChild->id)
            ->where('igsns.0.hierarchy.parent_unavailable', true)
            ->where('igsns.1.id', $unrelated->id)->where('igsns.1.hierarchy.parent_unavailable', false),
    );
    IgsnMetadata::query()->create(['resource_id' => $target->id]);
    $this->getJson("/igsns/{$target->id}/children")->assertOk()
        ->assertJsonCount(1, 'igsns')->assertJsonPath('igsns.0.id', $explicitChild->id);
});

it('chooses a stable root for cycles and restores the former root edge when the cycle is broken', function (): void {
    $leaf = hierarchySample($this->type, '10.60510/OUTSIDE');
    $root = hierarchySample($this->type, '10.60510/CYCLE-A');
    $other = hierarchySample($this->type, '10.60510/CYCLE-B', $root);
    $root->igsnMetadata()->sole()->update(['parent_resource_id' => $other->id]);
    $leaf->igsnMetadata()->sole()->update(['parent_resource_id' => $root->id]);
    $self = hierarchySample($this->type, '10.60510/SELF');
    declareHierarchyParent($self, 'self');

    $this->actingAs($this->user)->get('/igsns?view=hierarchy&sort=id&direction=asc')->assertOk()
        ->assertInertia(fn (Assert $page) => $page->has('igsns', 2)->where('igsns.0.id', $root->id)
            ->where('igsns.0.hierarchy.parent_unavailable', true)->where('igsns.0.hierarchy.child_count', 2)
            ->where('igsns.1.id', $self->id)->where('igsns.1.hierarchy.child_count', 0));
    $other->igsnMetadata()->sole()->update(['parent_resource_id' => null]);
    $this->getJson("/igsns/{$other->id}/children")->assertJsonPath('igsns.0.id', $root->id)
        ->assertJsonPath('igsns.0.hierarchy.parent_unavailable', false);
});

it('rebuilds older topology idempotently and rolls back pending markers with source changes', function (): void {
    $root = hierarchySample($this->type, '10.60510/BACKFILL-ROOT');
    $child = hierarchySample($this->type, '10.60510/BACKFILL-CHILD');
    $index = app(IgsnListingHierarchyIndexService::class);
    $index->refreshPending();
    DB::table('igsn_metadata')->where('resource_id', $child->id)->update(['parent_resource_id' => $root->id]);
    $migration = require database_path('migrations/2026_12_02_000002_create_igsn_listing_hierarchy_table.php');
    $migration->up();
    $this->actingAs($this->user)->getJson("/igsns/{$root->id}/children")->assertJsonPath('igsns.0.id', $child->id);
    $this->artisan('igsns:rebuild-listing-hierarchy')->assertSuccessful();
    $this->artisan('igsns:rebuild-listing-hierarchy')->assertSuccessful();
    expect($index->refreshPending())->toBeFalse();

    DB::beginTransaction();
    $child->igsnMetadata()->sole()->update(['parent_resource_id' => null]);
    DB::rollBack();
    expect($index->refreshPending())->toBeFalse();
    $this->getJson("/igsns/{$root->id}/children")->assertJsonPath('igsns.0.id', $child->id);
});

it('checks hierarchy table availability once for a multi-sample CSV import', function (): void {
    IdentifierType::query()->create(['name' => 'IGSN', 'slug' => 'IGSN']);
    IdentifierType::query()->create(['name' => 'DOI', 'slug' => 'DOI']);
    RelationType::query()->create(['name' => 'IsPartOf', 'slug' => 'IsPartOf']);
    RelationType::query()->create(['name' => 'IsRelatedTo', 'slug' => 'IsRelatedTo']);

    $schemaChecks = 0;
    DB::listen(static function (QueryExecuted $query) use (&$schemaChecks): void {
        if (str_starts_with($query->sql, 'select exists') && str_contains($query->sql, "'".IgsnListingHierarchyIndexService::TABLE."'")) {
            $schemaChecks++;
        }
    });

    $file = UploadedFile::fake()->createWithContent('hierarchy.csv', <<<'CSV'
igsn|name|title|parent_igsn|material|collector|relatedIdentifier|relatedIdentifierType|relationtype
CHECKS.PARENT|CORE-1|Core section||Rock|Fixture, Jo|||
CHECKS.CHILD|AS-1|Archive split|CHECKS.PARENT|Rock|Fixture, Jo|10.5880/fixture|DOI|IsRelatedTo
CSV);
    uploadIgsnCsvAndReadResult($this->actingAs($this->user), ['file' => $file])
        ->assertOk()->assertJsonPath('created', 2);

    $child = Resource::where('doi', 'CHECKS.CHILD')->sole();
    $parent = Resource::where('doi', 'CHECKS.PARENT')->sole();
    expect($child->relatedIdentifiers()->count())->toBe(2)
        ->and($schemaChecks)->toBe(1);
    $this->getJson("/igsns/{$parent->id}/children")->assertOk()->assertJsonPath('igsns.0.id', $child->id);

    app()->forgetScopedInstances();
    app(IgsnListingHierarchyIndexService::class)->markDirty($child->id);
    expect($schemaChecks)->toBe(2);
});

it('batches hierarchy metadata queries as the page size grows', function (): void {
    foreach (range(1, 12) as $index) {
        $root = hierarchySample($this->type, "10.60510/ROOT-{$index}");
        hierarchySample($this->type, "10.60510/BRANCH-{$index}", $root);
    }
    app(IgsnListingHierarchyIndexService::class)->refreshPending();
    $this->actingAs($this->user)->get('/igsns?view=hierarchy&per_page=10')->assertOk();

    $queries = [];
    DB::listen(static function (QueryExecuted $query) use (&$queries): void {
        $queries[] = $query->sql;
    });
    $this->get('/igsns?view=hierarchy&per_page=10')->assertOk()->assertInertia(fn (Assert $page) => $page->has('igsns', 10));
    $small = count($queries);
    $queries = [];
    $this->get('/igsns?view=hierarchy&per_page=100')->assertOk()->assertInertia(fn (Assert $page) => $page->has('igsns', 12));
    expect(count($queries) - $small)->toBeLessThanOrEqual(2);
});

it('requires authentication and scopes branch reads to IGSNs', function (): void {
    $ordinary = Resource::factory()->create();
    $this->getJson("/igsns/{$ordinary->id}/children")->assertUnauthorized();
    $this->actingAs($this->user)->getJson("/igsns/{$ordinary->id}/children")->assertNotFound();
    $this->getJson('/igsns/count?view=unrecognized')->assertUnprocessable();
});
