<?php

declare(strict_types=1);

use App\Models\AlternateIdentifier;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Services\IgsnSampleFamilyService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

covers(IgsnSampleFamilyService::class);

/**
 * @return array{resource: Resource, metadata: IgsnMetadata, landingPage: LandingPage|null}
 */
function createIssue1127FamilyMember(
    string $handle,
    ?string $name = null,
    ?Resource $parent = null,
    bool $withLandingPage = true,
    bool $published = true,
    ?string $sampleType = null,
    bool $isPrivate = false,
    ?float $depthMin = null,
    ?float $depthMax = null,
): array {
    $resource = Resource::factory()->create([
        'resource_type_id' => ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object'])->id,
        'doi' => '10.60510/'.strtolower($handle),
        'identifier_type' => 'IGSN',
    ]);

    $metadata = IgsnMetadata::query()->create([
        'resource_id' => $resource->id,
        'parent_resource_id' => $parent?->id,
        'sample_type' => $sampleType,
        'is_private' => $isPrivate,
        'depth_min' => $depthMin,
        'depth_max' => $depthMax,
        'upload_status' => IgsnMetadata::STATUS_REGISTERED,
    ]);

    if ($name !== null) {
        AlternateIdentifier::query()->create([
            'resource_id' => $resource->id,
            'value' => $name,
            'type' => 'Local accession number',
            'position' => 0,
        ]);
    }

    $landingPage = null;
    if ($withLandingPage) {
        $landingPage = LandingPage::factory()->create([
            'resource_id' => $resource->id,
            'doi_prefix' => $resource->doi,
            'slug' => strtolower($handle),
            'template' => 'default_gfz_igsn',
            'is_published' => $published,
            'published_at' => $published ? now() : null,
        ]);
    }

    return compact('resource', 'metadata', 'landingPage');
}

it('returns the same complete sorted hierarchy from a root, intermediate node, or leaf', function () {
    $root = createIssue1127FamilyMember('GFROOT001', 'Station Alpha', sampleType: 'Hole');
    $coreB = createIssue1127FamilyMember('GFCORE002', 'Core B', $root['resource'], sampleType: 'Core');
    $coreA = createIssue1127FamilyMember('GFCORE001', 'Core A', $root['resource'], sampleType: 'Core');
    $sample = createIssue1127FamilyMember('GFSAMPLE01', 'Sample 1', $coreB['resource'], sampleType: 'Individual Sample');

    $service = new IgsnSampleFamilyService;
    $fromRoot = $service->forResource($root['resource']);
    $fromIntermediate = $service->forResource($coreB['resource']);
    $fromLeaf = $service->forResource($sample['resource']);

    expect($fromRoot)->not->toBeNull()
        ->and($fromIntermediate)->toBe($fromRoot)
        ->and($fromLeaf)->toBe($fromRoot)
        ->and($fromRoot['member_count'])->toBe(4)
        ->and($fromRoot['root']['name'])->toBe('Station Alpha')
        ->and($fromRoot['root']['igsn'])->toBe('GFROOT001')
        ->and($fromRoot['root']['sample_type'])->toBe('Hole')
        ->and(array_column($fromRoot['root']['children'], 'name'))->toBe(['Core A', 'Core B'])
        ->and(array_column($fromRoot['root']['children'], 'sample_type'))->toBe(['Core', 'Core'])
        ->and($fromRoot['root']['children'][1]['children'][0]['name'])->toBe('Sample 1')
        ->and($fromRoot['root']['children'][1]['children'][0]['igsn'])->toBe('GFSAMPLE01')
        ->and($fromRoot['root']['children'][1]['children'][0]['sample_type'])->toBe('Individual Sample');
});

it('uses the first positioned local accession number and exposes only published landing page URLs', function () {
    $root = createIssue1127FamilyMember('GFROOT002', null);

    AlternateIdentifier::query()->insert([
        [
            'resource_id' => $root['resource']->id,
            'value' => 'Later name',
            'type' => 'Local accession number',
            'position' => 5,
            'created_at' => now(),
            'updated_at' => now(),
        ],
        [
            'resource_id' => $root['resource']->id,
            'value' => 'Preferred name',
            'type' => 'Local accession number',
            'position' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ],
    ]);

    $published = createIssue1127FamilyMember('GFCHILD01', 'Published child', $root['resource'], true, true);
    $draft = createIssue1127FamilyMember('GFCHILD02', 'Draft child', $root['resource'], true, false);
    $withoutPage = createIssue1127FamilyMember('GFCHILD03', 'No page child', $root['resource'], false);

    $family = (new IgsnSampleFamilyService)->forResource($draft['resource']);

    expect($family)->not->toBeNull()
        ->and($family['root']['name'])->toBe('Preferred name')
        ->and($family['root']['landing_page']['public_url'])->toBe($root['landingPage']->public_url);

    $children = collect($family['root']['children'])->keyBy('resource_id');

    expect($children[$published['resource']->id]['landing_page']['public_url'])->toBe($published['landingPage']->public_url)
        ->and($children[$draft['resource']->id]['landing_page'])->toBeNull()
        ->and($children[$withoutPage['resource']->id]['landing_page'])->toBeNull();
});

it('shows and sorts every family member independently of the stored is_private flag', function () {
    $root = createIssue1127FamilyMember('GFHOLE01', 'Borehole', sampleType: 'Hole', isPrivate: true);
    $last = createIssue1127FamilyMember('GFCORE03', 'Core 10', $root['resource'], sampleType: 'Core', isPrivate: true);
    $second = createIssue1127FamilyMember('GFCORE02', 'Core 2', $root['resource'], isPrivate: true);
    $first = createIssue1127FamilyMember('GFCORE01', 'Core 2', $root['resource']);
    $descendant = createIssue1127FamilyMember('GFSPLIT01', 'Split', $last['resource'], sampleType: 'Individual Sample');
    $service = new IgsnSampleFamilyService;
    $family = $service->forResource($descendant['resource']);

    expect($family['member_count'])->toBe(5)
        ->and($family['root']['name'])->toBe('Borehole')
        ->and($family['root']['igsn'])->toBe('GFHOLE01')
        ->and($family['root']['sample_type'])->toBe('Hole')
        ->and($family['root']['landing_page']['public_url'])->toBe($root['landingPage']->public_url)
        ->and(array_column($family['root']['children'], 'igsn'))->toBe(['GFCORE01', 'GFCORE02', 'GFCORE03']);

    $node = $family['root']['children'][2];
    expect($node['name'])->toBe('Core 10')
        ->and($node['sample_type'])->toBe('Core')
        ->and($node['landing_page']['public_url'])->toBe($last['landingPage']->public_url)
        ->and($node['children'][0]['igsn'])->toBe('GFSPLIT01');

    foreach ([$root, $first, $second, $last, $descendant] as $member) {
        $member['metadata']->update(['is_private' => ! $member['metadata']->is_private]);
    }
    expect($service->forResource($root['resource']))->toBe($family);
});

it('sorts children by depth, then naturally by name, with children without depth last', function (): void {
    $borehole = createIssue1127FamilyMember('GFHOLE02', 'Borehole')['resource'];
    foreach ([
        ['Core 10', null, null],
        ['Core 2', null, null],
        ['Split 10', 200.0, 201.0],
        ['Split 2', 200.0, 201.0],
        ['Core A', 100.5, 103.0],
        ['Core B', null, 11.0],
        ['Core C', 10.0, null],
        ['Core D', 9.5, 12.0],
        ['Core E', 9.5, 10.0],
        ['Core F', 0.0, 9.5],
    ] as $index => [$name, $depthMin, $depthMax]) {
        createIssue1127FamilyMember("GFDEPTH{$index}", $name, $borehole, depthMin: $depthMin, depthMax: $depthMax);
    }

    $family = (new IgsnSampleFamilyService)->forResource($borehole);

    expect(array_column($family['root']['children'], 'name'))->toBe([
        'Core F', 'Core E', 'Core D', 'Core C', 'Core B', 'Core A', 'Split 2', 'Split 10', 'Core 2', 'Core 10',
    ]);
});

it('shows a flagged draft parent without linking to its draft page', function () {
    $root = createIssue1127FamilyMember('GFROOT01', 'Station', published: false, isPrivate: true);
    $child = createIssue1127FamilyMember('GFCHILD01', 'Child', $root['resource']);

    $family = (new IgsnSampleFamilyService)->forResource($child['resource']);

    expect($family['root']['name'])->toBe('Station')
        ->and($family['root']['igsn'])->toBe('GFROOT01')
        ->and($family['root']['landing_page'])->toBeNull()
        ->and($family['root']['children'][0]['resource_id'])->toBe($child['resource']->id);
});

it('returns null for standalone and non-IGSN resources', function () {
    $standalone = createIssue1127FamilyMember('GFSTAND001', 'Standalone');
    $regularResource = Resource::factory()->create(['doi' => '10.5880/regular-resource']);

    $service = new IgsnSampleFamilyService;

    expect($service->forResource($standalone['resource']))->toBeNull()
        ->and($service->forResource($regularResource))->toBeNull();
});

it('terminates cyclic metadata safely and emits every family member once', function () {
    Log::spy();

    $first = createIssue1127FamilyMember('GFCYCLE01', 'Cycle A');
    $second = createIssue1127FamilyMember('GFCYCLE02', 'Cycle B', $first['resource']);

    $first['metadata']->update(['parent_resource_id' => $second['resource']->id]);

    $family = (new IgsnSampleFamilyService)->forResource($second['resource']);

    expect($family)->not->toBeNull()
        ->and($family['member_count'])->toBe(2)
        ->and($family['root']['resource_id'])->toBe(min($first['resource']->id, $second['resource']->id))
        ->and($family['root']['children'])->toHaveCount(1)
        ->and($family['root']['children'][0]['children'])->toBe([]);

    Log::shouldHaveReceived('warning')
        ->withArgs(fn (string $message, array $context): bool => $message === 'Cycle detected while resolving IGSN sample family'
            && $context['seed_resource_id'] === $second['resource']->id)
        ->atLeast()->once();
});

it('chooses the stable root only from the cycle when a lower-ID leaf points into it', function () {
    $leaf = createIssue1127FamilyMember('GFCYCLELEAF', 'Lower-ID leaf');
    $firstCycleMember = createIssue1127FamilyMember('GFCYCLEA', 'Cycle A');
    $secondCycleMember = createIssue1127FamilyMember('GFCYCLEB', 'Cycle B', $firstCycleMember['resource']);

    $leaf['metadata']->update(['parent_resource_id' => $firstCycleMember['resource']->id]);
    $firstCycleMember['metadata']->update(['parent_resource_id' => $secondCycleMember['resource']->id]);

    $service = new IgsnSampleFamilyService;
    $fromLeaf = $service->forResource($leaf['resource']);
    $fromFirstCycleMember = $service->forResource($firstCycleMember['resource']);
    $fromSecondCycleMember = $service->forResource($secondCycleMember['resource']);

    expect($leaf['resource']->id)->toBeLessThan($firstCycleMember['resource']->id)
        ->and($fromLeaf)->not->toBeNull()
        ->and($fromFirstCycleMember)->toBe($fromLeaf)
        ->and($fromSecondCycleMember)->toBe($fromLeaf)
        ->and($fromLeaf['member_count'])->toBe(3)
        ->and($fromLeaf['root']['resource_id'])->toBe(min($firstCycleMember['resource']->id, $secondCycleMember['resource']->id))
        ->and($fromLeaf['root']['resource_id'])->not->toBe($leaf['resource']->id)
        ->and(collect($fromLeaf['root']['children'])->pluck('resource_id')->all())
        ->toEqualCanonicalizing([$leaf['resource']->id, $secondCycleMember['resource']->id]);
});

it('loads siblings in batches instead of issuing one query per sibling', function () {
    $root = createIssue1127FamilyMember('GFBATCH001', 'Batch root');

    foreach (range(1, 12) as $index) {
        createIssue1127FamilyMember('GFBATCH'.str_pad((string) ($index + 1), 3, '0', STR_PAD_LEFT), "Child {$index}", $root['resource']);
    }

    DB::flushQueryLog();
    DB::enableQueryLog();

    $family = (new IgsnSampleFamilyService)->forResource($root['resource']);
    $queries = DB::getQueryLog();
    DB::disableQueryLog();

    expect($family['member_count'])->toBe(13)
        ->and($family['root']['children'])->toHaveCount(12)
        ->and(collect($family['root']['children'])->pluck('resource_id')->unique())->toHaveCount(12)
        ->and(count($queries))->toBeLessThan(15);
});
