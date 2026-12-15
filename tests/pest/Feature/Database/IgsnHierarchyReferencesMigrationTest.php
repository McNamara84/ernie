<?php

declare(strict_types=1);

use App\Models\IdentifierType;
use App\Models\IgsnMetadata;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Services\Resources\IgsnHierarchyReferenceService;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

uses()->group('database', 'mysql-sensitive');

it('supports the original hierarchy migration before the new table exists and recreates the index', function (): void {
    $migration = require database_path('migrations/2026_12_15_000001_create_igsn_hierarchy_references_table.php');
    $original = require database_path('migrations/2026_12_02_000002_create_igsn_listing_hierarchy_table.php');
    $mysql = DB::connection()->getDriverName() === 'mysql';
    if ($mysql) {
        // MySQL DDL commits implicitly. Keep Laravel's transaction depth in sync.
        DB::commit();
    }
    try {
        $migration->down();
        $original->up();
        expect(Schema::hasTable(IgsnHierarchyReferenceService::TABLE))->toBeFalse();
        $migration->up();
        expect(Schema::hasIndex(IgsnHierarchyReferenceService::TABLE, ['source_resource_id', 'kind', 'target_key'], 'primary'))->toBeTrue()
            ->and(Schema::hasIndex(IgsnHierarchyReferenceService::TABLE, ['kind', 'target_key', 'source_resource_id']))->toBeTrue();
    } finally {
        if (! Schema::hasTable(IgsnHierarchyReferenceService::TABLE)) {
            $migration->up();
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

    $migration = require database_path('migrations/2026_12_15_000001_create_igsn_hierarchy_references_table.php');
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
