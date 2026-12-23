<?php

declare(strict_types=1);

use App\Models\IdentifierType;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\IgsnSampleFamilyService;
use App\Services\Resources\IgsnHierarchyReferenceService;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use App\Services\Resources\IgsnListingHierarchyQueryService;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

uses()->group('database', 'mysql-sensitive');

it('supports the original hierarchy migration before the new table exists and recreates the index', function (): void {
    $migration = require database_path('migrations/2026_12_15_000001_create_igsn_hierarchy_references_table.php');
    $original = require database_path('migrations/2026_12_02_000002_create_igsn_listing_hierarchy_table.php');
    $version = require database_path('migrations/2026_12_16_000001_version_igsn_hierarchy_families.php');
    $mysql = DB::connection()->getDriverName() === 'mysql';
    if ($mysql) {
        // MySQL DDL commits implicitly. Keep Laravel's transaction depth in sync.
        DB::commit();
    }
    try {
        $version->down();
        $migration->down();
        $original->down();
        // A populated upgrade can save a sample during the November embargo
        // migration. Its own page must still be invalidated before either index exists.
        DB::beginTransaction();
        try {
            $sample = Resource::factory()->create();
            IgsnMetadata::create(['resource_id' => $sample->id]);
            $page = LandingPage::factory()->published()->for($sample)->create();
            $cache = Mockery::mock(LandingPageRenderDataCacheService::class.'[forgetById]', [new IgsnListingHierarchyQueryService]);
            $cache->shouldReceive('forgetById')->once()->with($page->id)->andReturnTrue();
            $cache->forgetForIgsnFamilies([$sample->id]);
            expect(app(IgsnSampleFamilyService::class)->forResource($sample))->toBeNull();
        } finally {
            DB::rollBack();
        }
        $original->up();
        expect(Schema::hasTable(IgsnHierarchyReferenceService::TABLE))->toBeFalse();
        expect(app(IgsnListingHierarchyQueryService::class)->familyParents([1]))->toBe([])
            ->and(app(IgsnListingHierarchyQueryService::class)->familyGenerations([1]))->toBe([]);
        $migration->up();
        expect(app(IgsnListingHierarchyIndexService::class)->tableIsAvailable())->toBeFalse();
        if ($mysql) {
            // Simulate an interrupted installation that created the original
            // primary key before failing to load accent-distinct references.
            Schema::table(IgsnHierarchyReferenceService::TABLE, function (Blueprint $table): void {
                $table->string('target_key', 255)->collation('utf8mb4_unicode_ci')->change();
            });
        }
        $version->up();
        expect(app(IgsnListingHierarchyIndexService::class)->tableIsAvailable())->toBeTrue();
        if ($mysql) {
            $columns = array_column(Schema::getColumns(IgsnHierarchyReferenceService::TABLE), 'collation', 'name');
            expect($columns['target_key'])->toBe('utf8mb4_bin');
        }
        expect(Schema::hasIndex(IgsnHierarchyReferenceService::TABLE, ['source_resource_id', 'kind', 'target_key'], 'primary'))->toBeTrue()
            ->and(Schema::hasIndex(IgsnHierarchyReferenceService::TABLE, ['kind', 'target_key', 'source_resource_id']))->toBeTrue();
    } finally {
        if (! Schema::hasTable(IgsnListingHierarchyIndexService::TABLE)) {
            $original->up();
        }
        if (! Schema::hasTable(IgsnHierarchyReferenceService::TABLE)) {
            $migration->up();
        }
        if (! Schema::hasColumn(IgsnListingHierarchyIndexService::TABLE, 'family_generation')) {
            $version->up();
        }
        if ($mysql) {
            DB::beginTransaction();
        }
    }
});

it('backfills existing samples idempotently and clears only the derived tables', function (): void {
    $type = ResourceType::factory()->create(['name' => 'Physical Object', 'slug' => 'physical-object']);
    $root = Resource::factory()->for($type)->create(['doi' => '10.60510/migration.hole']);
    $core = Resource::factory()->for($type)->create(['doi' => '10.60510/migration.core']);
    $split = Resource::factory()->for($type)->create(['doi' => '10.60510/migration.split']);
    IgsnMetadata::create(['resource_id' => $root->id]);
    IgsnMetadata::create(['resource_id' => $core->id]);
    IgsnMetadata::create(['resource_id' => $split->id, 'description_json' => ['parent_igsn_handle' => 'MIGRATION.CORE']]);
    $root->relatedIdentifiers()->create([
        'identifier' => 'MIGRATION.CORE',
        'identifier_type_id' => IdentifierType::firstOrCreate(['slug' => 'IGSN'], ['name' => 'IGSN'])->id,
        'relation_type_id' => RelationType::firstOrCreate(['slug' => 'HasPart'], ['name' => 'HasPart'])->id,
    ]);
    $index = app(IgsnListingHierarchyIndexService::class);
    $index->clear();
    $this->assertDatabaseEmpty(IgsnListingHierarchyIndexService::TABLE);
    $this->assertDatabaseEmpty(IgsnHierarchyReferenceService::TABLE);

    $migration = require database_path('migrations/2026_12_16_000001_version_igsn_hierarchy_families.php');
    $migration->up();
    $migration->up();
    $this->assertDatabaseCount(IgsnHierarchyReferenceService::TABLE, 2);
    $this->assertDatabaseHas(IgsnListingHierarchyIndexService::TABLE, ['resource_id' => $core->id, 'parent_id' => $root->id]);
    $this->assertDatabaseHas(IgsnListingHierarchyIndexService::TABLE, ['resource_id' => $split->id, 'parent_id' => $core->id]);
    expect($root->relatedIdentifiers()->sole()->identifier)->toBe('MIGRATION.CORE')
        ->and($core->igsnMetadata()->sole()->parent_resource_id)->toBeNull()
        ->and($split->igsnMetadata()->sole()->description_json)->toBe(['parent_igsn_handle' => 'MIGRATION.CORE'])
        ->and($index->refreshPending())->toBeFalse();
});

it('preserves accent-distinct HasPart targets during backfill and incremental refresh', function (): void {
    $type = ResourceType::factory()->create(['name' => 'Physical Object', 'slug' => 'physical-object']);
    $parent = Resource::factory()->for($type)->create(['doi' => '10.60510/parent']);
    $child = Resource::factory()->for($type)->create(['doi' => '10.60510/cafe']);
    IgsnMetadata::create(['resource_id' => $parent->id]);
    IgsnMetadata::create(['resource_id' => $child->id]);
    $identifierType = IdentifierType::firstOrCreate(['slug' => 'IGSN'], ['name' => 'IGSN']);
    $relationType = RelationType::firstOrCreate(['slug' => 'HasPart'], ['name' => 'HasPart']);
    $relations = [];
    foreach (['10.60510/cafe', '10.60510/café'] as $doi) {
        $relations[] = $parent->relatedIdentifiers()->create([
            'identifier' => $doi, 'identifier_type_id' => $identifierType->id, 'relation_type_id' => $relationType->id,
        ]);
    }

    $index = app(IgsnListingHierarchyIndexService::class);
    $index->clear();
    $index->rebuild();
    $refs = DB::table(IgsnHierarchyReferenceService::TABLE)->where('source_resource_id', $parent->id);
    $row = DB::table(IgsnListingHierarchyIndexService::TABLE)->where('resource_id', $child->id);
    expect($refs->count())->toBe(2)
        ->and((clone $refs)->where('target_key', '10.60510/café')->count())->toBe(1)
        ->and((clone $row)->where('identifier_key', '10.60510/café')->exists())->toBeFalse()
        ->and($row->value('parent_id'))->toBe($parent->id);

    $relations[0]->delete();
    expect($refs->sole()->target_key)->toBe('10.60510/café')
        ->and($row->value('parent_id'))->toBeNull();
    $relations[1]->update(['identifier' => '10.60510/cafe']);
    expect($row->value('parent_id'))->toBe($parent->id);

    if (DB::connection()->getDriverName() === 'mysql') {
        $columns = array_column(Schema::getColumns(IgsnListingHierarchyIndexService::TABLE), 'collation', 'name');
        expect($columns['identifier_key'])->toBe('utf8mb4_bin')
            ->and($columns['declared_parent_key'])->toBe('utf8mb4_bin');
    }
});
