<?php

declare(strict_types=1);

use App\Http\Controllers\IgsnController;
use App\Models\Community;
use App\Models\IdentifierType;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\TitleType;
use App\Models\User;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\IgsnSampleFamilyService;
use App\Services\Resources\IgsnHierarchyReferenceService;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use App\Services\Resources\IgsnListingHierarchyQueryService;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Storage;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\withoutVite;

uses(RefreshDatabase::class);
covers(IgsnController::class, IgsnListingHierarchyIndexService::class, IgsnListingHierarchyQueryService::class, IgsnHierarchyReferenceService::class);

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

function declareHierarchyRelation(Resource $source, string $identifier, string $kind = 'IsPartOf', string $identifierType = 'IGSN'): void
{
    $type = IdentifierType::query()->firstOrCreate(['slug' => $identifierType], ['name' => $identifierType]);
    $relation = RelationType::query()->firstOrCreate(['slug' => $kind], ['name' => $kind]);
    $source->relatedIdentifiers()->create([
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
    $family = app(IgsnSampleFamilyService::class)->forResource($root);
    expect(array_column($family['root']['children'], 'resource_id'))->toEqualCanonicalizing($children);
});

it('lists children by depth or name across pages and in the same order as Sample Family', function (string $sort): void {
    $root = hierarchySample($this->type, '10.60510/BOREHOLE');
    $expected = [];
    foreach (range(IgsnListingHierarchyQueryService::CHILDREN_PER_PAGE, 1) as $depth) {
        $core = hierarchySample($this->type, "10.60510/CORE-{$depth}", $root);
        $core->igsnMetadata->update(['depth_min' => $depth, 'depth_max' => $depth + 1]);
        array_unshift($expected, $core->id);
    }
    // The names contradict the order of the IGSNs and of the import.
    $tenth = hierarchySample($this->type, '10.60510/A', $root);
    $tenth->alternateIdentifiers()->create(['type' => 'Local accession number', 'value' => 'Cutting 10', 'position' => 0]);
    $second = hierarchySample($this->type, '10.60510/B', $root);
    $second->alternateIdentifiers()->create(['type' => 'Local accession number', 'value' => 'Cutting 2', 'position' => 0]);
    array_push($expected, $second->id, $tenth->id);

    $url = "/igsns/{$root->id}/children?{$sort}";
    $first = $this->actingAs($this->user)->getJson($url)->assertOk()->assertJsonPath('has_more', true);
    $next = $this->getJson($url.'&page=2')->assertOk()->assertJsonPath('has_more', false);
    $listed = [...array_column($first->json('igsns'), 'id'), ...array_column($next->json('igsns'), 'id')];
    expect($listed)->toBe($expected)
        ->and($first->json('igsns.0.hierarchy.parent_id'))->toBe($root->id)
        ->and(array_column(app(IgsnSampleFamilyService::class)->forResource($root)['root']['children'], 'resource_id'))->toBe($listed);
    $this->getJson($url.'&page=3')->assertOk()->assertJsonCount(0, 'igsns')->assertJsonPath('has_more', false);
})->with(['without a chosen column' => 'sort=updated_at&direction=desc', 'without sort parameters' => '']);

it('orders matching siblings by depth until a column is chosen', function (): void {
    $olderRoot = hierarchySample($this->type, '10.60510/OLDER');
    $newerRoot = hierarchySample($this->type, '10.60510/NEWER');
    $samples = [];
    foreach ([['deep', $olderRoot, 30], ['shallow', $olderRoot, 2], ['middle', $olderRoot, 10], ['other', $newerRoot, 50]] as $minutes => [$name, $root, $depth]) {
        $sample = hierarchySample($this->type, "10.60510/MATCH-{$name}", $root);
        $sample->igsnMetadata->update(['depth_min' => $depth]);
        Resource::query()->whereKey($sample->id)->toBase()->update(['updated_at' => now()->addMinutes($minutes)]);
        $samples[$name] = $sample->id;
    }
    $url = '/igsns?view=hierarchy&search=MATCH-';

    // Families stay in the order of their first match.
    $this->actingAs($this->user)->get($url.'&sort=updated_at&direction=desc')->assertOk()->assertInertia(fn (Assert $page) => $page
        ->where('igsns', fn ($rows): bool => collect($rows)->pluck('id')->all() === [
            $newerRoot->id, $samples['other'], $olderRoot->id, $samples['shallow'], $samples['middle'], $samples['deep'],
        ]));
    $this->get($url.'&sort=id&direction=asc')->assertOk()->assertInertia(fn (Assert $page) => $page
        ->where('igsns', fn ($rows): bool => collect($rows)->pluck('id')->all() === [
            $olderRoot->id, $samples['deep'], $samples['shallow'], $samples['middle'], $newerRoot->id, $samples['other'],
        ]));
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
    declareHierarchyRelation($child, ' https://dx.doi.org/10.70000/other ');
    declareHierarchyRelation($child, '10.70000/OTHER');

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
    declareHierarchyRelation($oldChild, 'REIMPORT.PARENT');
    declareHierarchyRelation($oldParent, 'REIMPORT.CHILD', 'HasPart');
    $this->assertDatabaseCount(IgsnHierarchyReferenceService::TABLE, 1);
    $this->actingAs($this->user)->getJson("/igsns/{$oldParent->id}/children")->assertOk()
        ->assertJsonPath('igsns.0.id', $oldChild->id);

    $this->delete(route('resources.destroy-all'), ['confirmation' => 'delete'])->assertRedirect(route('logs.index'));
    $this->assertDatabaseEmpty(IgsnListingHierarchyIndexService::TABLE);
    $this->assertDatabaseEmpty(IgsnHierarchyReferenceService::TABLE);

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
    declareHierarchyRelation($child, 'FALLBACK-PARENT');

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
    declareHierarchyRelation($child, 'AMBIGUOUS');

    $this->actingAs($this->user)->get('/igsns?view=hierarchy&sort=id&direction=asc')->assertInertia(
        fn (Assert $page) => $page->where('igsns.2.id', $child->id)->where('igsns.2.hierarchy.parent_unavailable', true),
    );
    $second->update(['doi' => '10.60510/RENAMED']);
    $this->getJson("/igsns/{$first->id}/children")->assertOk()->assertJsonPath('igsns.0.id', $child->id);
    declareHierarchyRelation($child, '10.99999/EXTERNAL');
    $this->getJson("/igsns/{$first->id}/children")->assertJsonCount(0, 'igsns');
    $child->relatedIdentifiers()->where('identifier', '10.99999/EXTERNAL')->sole()->delete();
    $this->getJson("/igsns/{$first->id}/children")->assertJsonPath('igsns.0.id', $child->id);
    $child->relatedIdentifiers()->sole()->update(['identifier' => 'https://doi.org/10.60510/RENAMED']);
    $this->getJson("/igsns/{$first->id}/children")->assertJsonCount(0, 'igsns');
    $this->getJson("/igsns/{$second->id}/children")->assertJsonPath('igsns.0.id', $child->id);
});

it('ignores non-structural relationships and rechecks explicit targets that enter the inventory', function (): void {
    $target = Resource::factory()->create(['resource_type_id' => $this->type->id, 'doi' => '10.60510/FUTURE']);
    $explicitChild = hierarchySample($this->type, '10.60510/EXPLICIT-CHILD', $target);
    $unrelated = hierarchySample($this->type, '10.60510/UNRELATED');
    declareHierarchyRelation($unrelated, $target->doi, 'IsDerivedFrom');
    declareHierarchyRelation($unrelated, $target->doi, 'IsSourceOf');
    declareHierarchyRelation($unrelated, '10.12345/external-publication', 'IsPartOf', 'DOI');
    declareHierarchyRelation($unrelated, 'FUTURE', 'IsPartOf', 'DOI');

    $this->actingAs($this->user)->get('/igsns?view=hierarchy&sort=id&direction=asc')->assertInertia(
        fn (Assert $page) => $page->has('igsns', 2)->where('igsns.0.id', $explicitChild->id)
            ->where('igsns.0.hierarchy.parent_unavailable', true)
            ->where('igsns.1.id', $unrelated->id)->where('igsns.1.hierarchy.parent_unavailable', false),
    );
    IgsnMetadata::query()->create(['resource_id' => $target->id]);
    $this->getJson("/igsns/{$target->id}/children")->assertOk()
        ->assertJsonCount(1, 'igsns')->assertJsonPath('igsns.0.id', $explicitChild->id);
    expect(app(IgsnSampleFamilyService::class)->forResource($unrelated))->toBeNull();
});

it('resolves mixed incoming and outgoing declarations once from any family member', function (): void {
    $root = hierarchySample($this->type, '10.60510/FAMILY');
    $core = hierarchySample($this->type, '10.60510/CORE', $root);
    declareHierarchyRelation($core, 'SECTION', 'HasPart');
    declareHierarchyRelation($core, 'https://doi.org/10.60510/section', 'HasPart', 'DOI');
    declareHierarchyRelation($core, '10.9999/second-section', 'HasPart', 'DOI');
    $section = hierarchySample($this->type, '10.60510/SECTION');
    $second = hierarchySample($this->type, '10.9999/second-section');
    $split = hierarchySample($this->type, 'SPLIT');
    declareHierarchyRelation($split, 'https://dx.doi.org/10.60510/section', 'IsPartOf', 'DOI');
    $family = app(IgsnSampleFamilyService::class);
    $result = $family->forResource($split);
    expect($result['member_count'])->toBe(5)
        ->and($result['root']['resource_id'])->toBe($root->id)
        ->and($family->forResource($root))->toBe($result)
        ->and($family->forResource($section))->toBe($result)
        ->and($family->forResource($second))->toBe($result)
        ->and($family->forResource($core))->toBe($result);
    $this->actingAs($this->user)->getJson("/igsns/{$core->id}/children?sort=id&direction=asc")->assertOk()
        ->assertJsonCount(2, 'igsns')->assertJsonPath('igsns.0.id', $section->id)->assertJsonPath('igsns.1.id', $second->id);

    declareHierarchyRelation($section, 'CORE');
    expect($family->forResource($split))->toBe($result)
        ->and($section->igsnMetadata()->sole()->parent_resource_id)->toBeNull()
        ->and($second->relatedIdentifiers()->count())->toBe(0)
        ->and($core->relatedIdentifiers()->count())->toBe(3);
});

it('resolves a legacy handle only in the absence of modern parent assertions', function (): void {
    $legacy = hierarchySample($this->type, '10273/OLDCORE');
    $current = hierarchySample($this->type, '10.60510/OLDCORE');
    $child = hierarchySample($this->type, 'CHILD');
    $child->igsnMetadata->update(['description_json' => ['parent_igsn_handle' => 'https://hdl.handle.net/10273/oldcore']]);
    $family = app(IgsnSampleFamilyService::class);
    expect($family->forResource($child)['root']['resource_id'])->toBe($legacy->id);

    declareHierarchyRelation($current, 'CHILD', 'HasPart');
    expect($family->forResource($child)['root']['resource_id'])->toBe($current->id);
    declareHierarchyRelation($child, '10273/OLDCORE');
    expect($family->forResource($child))->toBeNull();
    $child->igsnMetadata->update(['parent_resource_id' => $legacy->id]);
    expect($family->forResource($child)['root']['resource_id'])->toBe($legacy->id);
    $child->igsnMetadata->update(['parent_resource_id' => null]);
    $current->relatedIdentifiers()->sole()->delete();
    $child->relatedIdentifiers()->sole()->update(['identifier' => 'invalid parent']);
    expect($family->forResource($child))->toBeNull();
    $child->relatedIdentifiers()->sole()->update(['identifier' => '#N/A']);
    expect($family->forResource($child)['root']['resource_id'])->toBe($legacy->id);
    $child->igsnMetadata->update(['description_json' => ['parent_igsn_handle' => 'N/A']]);
    expect($family->forResource($child))->toBeNull();
});

it('rechecks DOI and legacy parent candidates as samples enter and leave the inventory', function (): void {
    $fallback = hierarchySample($this->type, 'FALLBACK');
    $child = hierarchySample($this->type, 'SPLIT');
    $child->igsnMetadata->update(['description_json' => ['parent_igsn_handle' => 'FALLBACK']]);
    declareHierarchyRelation($child, '10.60510/PARENT', 'IsPartOf', 'DOI');
    $family = app(IgsnSampleFamilyService::class);
    expect($family->forResource($child)['root']['resource_id'])->toBe($fallback->id);

    $parent = hierarchySample($this->type, 'PARENT');
    expect($family->forResource($child)['root']['resource_id'])->toBe($parent->id);
    $alias = hierarchySample($this->type, '10.60510/parent');
    expect($family->forResource($child))->toBeNull();
    $alias->igsnMetadata()->sole()->delete();
    expect($family->forResource($child)['root']['resource_id'])->toBe($parent->id);
    $parent->igsnMetadata()->sole()->delete();
    expect($family->forResource($child)['root']['resource_id'])->toBe($fallback->id);
    $fallback->update(['doi' => 'RENAMED']);
    expect($family->forResource($child))->toBeNull();
    $this->assertDatabaseHas(IgsnListingHierarchyIndexService::TABLE, ['resource_id' => $child->id, 'parent_unavailable' => true]);
});

it('rechecks HasPart targets on alias changes, conflicts, moves and deletion', function (): void {
    $first = hierarchySample($this->type, 'FIRST');
    $other = hierarchySample($this->type, 'OTHER');
    $child = hierarchySample($this->type, 'TARGET');
    $newChild = hierarchySample($this->type, 'NEXT');
    $family = app(IgsnSampleFamilyService::class);
    declareHierarchyRelation($first, 'TARGET', 'HasPart');
    $alias = hierarchySample($this->type, '10.60510/target');
    expect($family->forResource($first))->toBeNull();
    $alias->update(['doi' => '10.60510/distinct']);
    expect($family->forResource($child)['root']['resource_id'])->toBe($first->id);
    declareHierarchyRelation($other, 'TARGET', 'HasPart');
    expect($family->forResource($child))->toBeNull();
    $first->relatedIdentifiers()->sole()->update(['identifier' => 'NEXT']);
    expect($family->forResource($child)['root']['resource_id'])->toBe($other->id)
        ->and($family->forResource($first)['root']['children'][0]['resource_id'])->toBe($newChild->id);
    $other->delete();
    expect($family->forResource($child))->toBeNull();
    $this->assertDatabaseMissing(IgsnHierarchyReferenceService::TABLE, ['source_resource_id' => $other->id]);
});

it('invalidates both complete families only after a committed parent change', function (): void {
    config(['cache.default' => 'array', 'bot_protection.enabled' => true, 'bot_protection.landing_cache_ttl' => 600, 'dcatap.enabled' => false, 'dcatap.epos.enabled' => false]);
    $old = hierarchySample($this->type, '10.60510/OLD');
    $new = hierarchySample($this->type, '10.60510/NEW');
    $child = hierarchySample($this->type, '10.60510/CHILD');
    $leaf = hierarchySample($this->type, '10.60510/LEAF', $child);
    $oldSibling = hierarchySample($this->type, '10.60510/OLD.SIBLING', $old);
    $newSibling = hierarchySample($this->type, '10.60510/NEW.SIBLING', $new);
    $unrelated = hierarchySample($this->type, '10.60510/UNRELATED');
    declareHierarchyRelation($child, 'OLD');

    $cache = app(LandingPageRenderDataCacheService::class);
    $query = app(IgsnListingHierarchyQueryService::class);
    $pages = [];
    foreach ([$old, $new, $child, $leaf, $oldSibling, $newSibling, $unrelated] as $sample) {
        $pages[$sample->id] = LandingPage::factory()->published()->withDoi($sample->doi)->create(['resource_id' => $sample->id]);
    }
    $render = static fn (string $value): array => ['template' => 'default_gfz_igsn', 'props' => ['value' => $value]];
    foreach ($pages as $page) {
        $cache->remember($page, fn () => $render('warm'));
    }
    $generation = $query->familyGeneration($child->id);
    expect($generation)->toBeString()->and($query->familyGeneration($leaf->id))->toBe($generation);

    DB::beginTransaction();
    try {
        $child->relatedIdentifiers()->sole()->update(['identifier' => 'NEW']);
        expect($query->familyGeneration($child->id))->toBe($generation);
    } finally {
        DB::rollBack();
    }
    $family = app(IgsnSampleFamilyService::class);
    expect($family->forResource($leaf)['root']['resource_id'])->toBe($old->id);
    foreach ($pages as $page) {
        expect($cache->remember($page, fn () => $render('miss')))->toBe($render('warm'));
    }

    DB::transaction(function () use ($child, $query, $generation): void {
        $child->relatedIdentifiers()->sole()->update(['identifier' => 'NEW']);
        expect($query->familyGeneration($child->id))->toBe($generation);
    });
    foreach ($pages as $id => $page) {
        expect($cache->remember($page, fn () => $render('fresh')))->toBe($render($id === $unrelated->id ? 'warm' : 'fresh'));
    }
    expect($family->forResource($leaf)['root']['resource_id'])->toBe($new->id)
        ->and($family->forResource($newSibling)['member_count'])->toBe(4)
        ->and($family->forResource($oldSibling)['member_count'])->toBe(2);
});

it('reads each family generation once from any members without touching other families', function (): void {
    $root = hierarchySample($this->type, '10.60510/ROOT');
    $child = hierarchySample($this->type, '10.60510/CHILD', $root);
    $leaf = hierarchySample($this->type, '10.60510/LEAF', $child);
    $other = hierarchySample($this->type, '10.60510/OTHER');
    hierarchySample($this->type, '10.60510/UNRELATED');
    $dataset = Resource::factory()->create();
    $query = app(IgsnListingHierarchyQueryService::class);

    expect($query->familyGenerations([]))->toBe([])
        ->and($query->familyGenerations([$dataset->id]))->toBe([])
        ->and($query->familyGenerations([$leaf->id]))->toBe([$query->familyGeneration($root->id)])
        ->and($query->familyGenerations([$leaf->id, $root->id, $child->id, $dataset->id, $other->id]))
        ->toEqualCanonicalizing([$query->familyGeneration($root->id), $query->familyGeneration($other->id)]);
});

it('refreshes a page that shows a parent outside its own family', function (): void {
    config(['cache.default' => 'array', 'bot_protection.enabled' => true, 'bot_protection.landing_cache_ttl' => 600]);
    $declared = hierarchySample($this->type, '10.60510/DECLARED');
    $claiming = hierarchySample($this->type, '10.60510/CLAIMING');
    $child = hierarchySample($this->type, '10.60510/CHILD');
    $unrelated = hierarchySample($this->type, '10.60510/UNRELATED');
    // Conflicting declarations leave the child without a parent in the tree, while General shows the declared one.
    declareHierarchyRelation($child, 'DECLARED');
    declareHierarchyRelation($claiming, 'CHILD', 'HasPart');
    // A sample that left the inventory keeps its declaration but has no family.
    $dataset = hierarchySample($this->type, '10.60510/DATASET');
    declareHierarchyRelation($dataset, 'DECLARED');
    $dataset->update(['resource_type_id' => ResourceType::firstOrCreate(['slug' => 'dataset'], ['name' => 'Dataset'])->id]);

    $query = app(IgsnListingHierarchyQueryService::class);
    expect($query->familyGeneration($child->id))->toBeString()->not->toBe($query->familyGeneration($declared->id))
        ->and($query->familyGeneration($dataset->id))->toBeNull();
    $pages = [];
    foreach ([$declared, $child, $dataset, $unrelated] as $sample) {
        $pages[$sample->id] = LandingPage::factory()->published()->for($sample->fresh())->create();
    }
    $cache = app(LandingPageRenderDataCacheService::class);
    $render = static fn (string $value): array => ['template' => 'default_gfz_igsn', 'props' => ['value' => $value]];
    foreach ($pages as $page) {
        $cache->remember($page, fn () => $render('warm'));
    }

    DB::transaction(fn () => $cache->forgetForIgsnParentAfterCommit($declared));

    foreach ($pages as $id => $page) {
        expect($cache->remember($page, fn () => $render('fresh')))->toBe($render($id === $unrelated->id ? 'warm' : 'fresh'));
    }
});

it('recovers interrupted hierarchy writes before serving a warm public page', function (): void {
    config(['cache.default' => 'array', 'bot_protection.enabled' => true, 'bot_protection.landing_cache_ttl' => 600]);
    $root = hierarchySample($this->type, '10.60510/ROOT');
    $child = hierarchySample($this->type, '10.60510/CHILD');
    $page = LandingPage::factory()->published()->withDoi($root->doi)->create(['resource_id' => $root->id, 'template' => 'default_gfz_igsn']);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_sample_family', null));
    $warm = app(LandingPageRenderDataCacheService::class)->remember($page, fn () => throw new RuntimeException('Cache miss'));
    expect($warm['props']['resource']['id'])->toBe($root->id);

    DB::table('igsn_metadata')->where('resource_id', $child->id)->update(['parent_resource_id' => $root->id]);
    DB::table(IgsnListingHierarchyIndexService::TABLE)->where('resource_id', $child->id)->update(['dirty' => true]);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_sample_family.root.children.0.resource_id', $child->id));
    expect(app(IgsnListingHierarchyIndexService::class)->refreshPending())->toBeFalse();
});

it('recovers interrupted hierarchy writes for a session preview with no saved landing page', function (): void {
    $root = hierarchySample($this->type, '10.60510/ROOT');
    $child = hierarchySample($this->type, '10.60510/CHILD');
    DB::table('igsn_metadata')->where('resource_id', $child->id)->update(['parent_resource_id' => $root->id]);
    DB::table(IgsnListingHierarchyIndexService::TABLE)->where('resource_id', $child->id)->update(['dirty' => true]);
    $this->actingAs($this->user)->withSession([
        "landing_page_preview.{$root->id}" => ['template' => 'default_gfz_igsn', 'resource_id' => $root->id],
    ])->get("/resources/{$root->id}/landing-page/preview")->assertOk()
        ->assertInertia(fn (Assert $props) => $props->where('isPreview', true)
            ->where('resource.igsn_sample_family.root.children.0.resource_id', $child->id));
    expect(app(IgsnListingHierarchyIndexService::class)->refreshPending())->toBeFalse();
});

it('isolates an in-flight render from a generation committed before its cache write', function (): void {
    config(['cache.default' => 'array', 'bot_protection.enabled' => true, 'bot_protection.landing_cache_ttl' => 600]);
    $root = hierarchySample($this->type, '10.60510/ROOT');
    $child = hierarchySample($this->type, '10.60510/CHILD');
    $page = LandingPage::factory()->published()->for($root)->create();
    $cache = app(LandingPageRenderDataCacheService::class);
    $index = app(IgsnListingHierarchyIndexService::class);
    $render = static fn (int $count): array => ['template' => 'default_gfz_igsn', 'props' => ['count' => $count]];

    $result = $cache->remember($page, function () use ($root, $child, $cache, $page, $render, $index): array {
        // No cache eviction or application-level model events can help this write.
        DB::table('igsn_metadata')->where('resource_id', $child->id)->update(['parent_resource_id' => $root->id]);
        DB::table(IgsnListingHierarchyIndexService::TABLE)->where('resource_id', $child->id)->update(['dirty' => true]);
        expect($index->refreshPending())->toBeTrue();
        expect($cache->remember($page, fn () => $render(2)))->toBe($render(2));

        return $render(1);
    });
    expect($result)->toBe($render(1))
        ->and($index->refreshPending())->toBeFalse()
        ->and($cache->remember($page, fn () => $render(3)))->toBe($render(2));
});

it('reports failed refreshes, runs later callbacks and serves the committed tree until recovery succeeds', function (): void {
    config(['cache.default' => 'array', 'bot_protection.enabled' => true, 'bot_protection.landing_cache_ttl' => 600]);
    $root = hierarchySample($this->type, '10.60510/ROOT');
    $child = hierarchySample($this->type, '10.60510/CHILD', $root);
    $page = LandingPage::factory()->published()->withDoi($root->doi)->create(['resource_id' => $root->id, 'template' => 'default_gfz_igsn']);
    $query = app(IgsnListingHierarchyQueryService::class);
    $generation = $query->familyGeneration($root->id);
    Exceptions::fake();
    $fail = true;
    DB::listen(static function (QueryExecuted $event) use (&$fail): void {
        if ($fail && str_starts_with($event->sql, 'update') && str_contains($event->sql, 'family_generation')) {
            throw new RuntimeException('Interrupted index transaction');
        }
    });
    $called = false;
    DB::transaction(function () use ($child, &$called): void {
        $child->igsnMetadata()->sole()->update(['parent_resource_id' => null]);
        DB::afterCommit(static function () use (&$called): void {
            $called = true;
        });
    });

    expect($called)->toBeTrue()
        ->and($child->igsnMetadata()->sole()->parent_resource_id)->toBeNull()
        ->and($query->familyGeneration($root->id))->toBe($generation);
    Exceptions::assertReportedCount(1);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_sample_family.root.children.0.resource_id', $child->id));
    Exceptions::assertReportedCount(2);
    $this->assertDatabaseHas(IgsnListingHierarchyIndexService::TABLE, ['resource_id' => $child->id, 'parent_id' => $root->id, 'dirty' => true]);

    $fail = false;
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_sample_family', null));
    expect($query->familyGeneration($root->id))->not->toBe($generation);
    $this->assertDatabaseHas(IgsnListingHierarchyIndexService::TABLE, ['resource_id' => $child->id, 'parent_id' => null, 'dirty' => false]);
});

it('shows flagged family members across mixed relationships and cycles', function (): void {
    $root = hierarchySample($this->type, 'PUBLIC');
    $core = hierarchySample($this->type, 'CORE');
    $child = hierarchySample($this->type, 'SPLIT');
    $core->igsnMetadata->update(['is_private' => true, 'sample_type' => 'Drill core']);
    declareHierarchyRelation($core, 'PUBLIC');
    declareHierarchyRelation($core, 'SPLIT', 'HasPart');
    declareHierarchyRelation($root, 'SPLIT');
    $family = app(IgsnSampleFamilyService::class)->forResource($child);
    expect($family['member_count'])->toBe(3)
        ->and($family['root']['resource_id'])->toBe($root->id)
        ->and($family['root']['children'][0]['igsn'])->toBe('CORE')
        ->and($family['root']['children'][0]['sample_type'])->toBe('Drill core')
        ->and($family['root']['children'][0]['children'][0]['resource_id'])->toBe($child->id)
        ->and($family['root']['children'][0]['children'][0]['children'])->toBe([]);
});

it('chooses a stable root for cycles and restores the former root edge when the cycle is broken', function (): void {
    $leaf = hierarchySample($this->type, '10.60510/OUTSIDE');
    $root = hierarchySample($this->type, '10.60510/CYCLE-A');
    $other = hierarchySample($this->type, '10.60510/CYCLE-B', $root);
    $root->igsnMetadata()->sole()->update(['parent_resource_id' => $other->id]);
    $leaf->igsnMetadata()->sole()->update(['parent_resource_id' => $root->id]);
    $self = hierarchySample($this->type, '10.60510/SELF');
    declareHierarchyRelation($self, 'self');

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
