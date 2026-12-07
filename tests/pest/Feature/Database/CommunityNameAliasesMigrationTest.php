<?php

declare(strict_types=1);

use App\Models\Community;
use App\Models\Resource;
use App\Services\CommunityNameService;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

it('backfills existing community names and preserves their resource assignments', function (): void {
    $first = Community::factory()->withName('Existing Centre')->create();
    $second = Community::factory()->withName('Other Centre')->create();
    $resource = Resource::factory()->create(['community_id' => $first->id]);

    communityRenameMigration()->down();
    Schema::drop('datacenter_name_aliases');
    /** @var Migration $migration */
    $migration = require database_path('migrations/2026_09_30_000001_create_datacenter_name_aliases_table.php');
    $migration->up();
    communityRenameMigration()->up();

    expect(DB::table('community_name_aliases')->count())->toBe(2)
        ->and(DB::table('community_name_aliases')->where('name_key', 'existing centre')->value('community_id'))->toBe($first->id)
        ->and(DB::table('community_name_aliases')->where('name_key', 'other centre')->value('community_id'))->toBe($second->id);

    $names = app(CommunityNameService::class);
    $names->rename($first, 'Renamed Centre');
    expect($names->find('Existing Centre')?->id)->toBe($first->id)
        ->and($resource->fresh()->community_id)->toBe($first->id)
        ->and($resource->fresh()->community?->name)->toBe('Renamed Centre');

    communityRenameMigration()->down();
    $migration->down();
    expect(Schema::hasTable('datacenter_name_aliases'))->toBeFalse();
    $migration->up();
    communityRenameMigration()->up();
});
