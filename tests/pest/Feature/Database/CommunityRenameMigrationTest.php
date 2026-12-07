<?php

declare(strict_types=1);

use App\Models\Community;
use App\Models\IgsnMetadata;
use App\Models\LandingPageTemplate;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Models\ResourceType;
use App\Models\Title;
use App\Services\CommunityNameService;
use App\Services\DataCiteXmlExporter;
use App\Services\Igsn\Export\IgsnCoreXmlExporter;
use App\Services\Resources\ResourceListingProjectorService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

it('preserves assignments, projections, aliases, template IDs and constraints through a reversible community rename', function (): void {
    $names = app(CommunityNameService::class);
    $community = $names->create('ArboDat 2016 Data Centre');
    $community->update([
        'landing_page_template_id' => LandingPageTemplate::factory()->create()->id,
        'igsn_landing_page_template_id' => LandingPageTemplate::factory()->igsn()->create()->id,
    ]);
    $names->rename($community, 'Renamed project');
    $original = Community::query()->findOrFail($community->id)->getAttributes();
    $resource = Resource::factory()->create(['community_id' => $community->id]);
    $sample = Resource::factory()->create([
        'community_id' => $community->id,
        'resource_type_id' => ResourceType::factory()->create(['slug' => 'physical-object'])->id,
    ]);
    IgsnMetadata::create(['resource_id' => $sample->id, 'sample_type' => 'Rock', 'material' => 'Granite']);
    $creator = Person::factory()->create();
    foreach ([$resource, $sample] as $record) {
        Title::factory()->create(['resource_id' => $record->id, 'value' => 'Migration export example', 'language' => 'en']);
        ResourceCreator::factory()->forPerson($creator)->create(['resource_id' => $record->id]);
    }
    $export = static fn (): array => [
        app(DataCiteXmlExporter::class)->export($resource->fresh()),
        app(IgsnCoreXmlExporter::class)->export($sample->fresh())->xml,
    ];
    $draft = Resource::factory()->create(['community_id' => null]);
    $ids = [$resource->id, $sample->id, $draft->id];
    $projector = app(ResourceListingProjectorService::class);
    $projector->refreshMany($ids);

    $snapshot = static function (string $table, string $key) use ($community, $ids): array {
        return [
            (array) DB::table($table)->find($community->id),
            DB::table($key.'_name_aliases')->orderBy('id')->get(['id', 'name', 'name_key', $key.'_id as owner'])->all(),
            DB::table('resources')->whereIn('id', $ids)->orderBy('id')->pluck($key.'_id', 'id')->all(),
            DB::table('resource_listing_projections')->whereIn('resource_id', $ids)->orderBy('resource_id')->pluck($key.'_id', 'resource_id')->all(),
        ];
    };
    $expected = $snapshot('communities', 'community');
    expect($expected[2])->toEqual([$resource->id => $community->id, $sample->id => $community->id, $draft->id => null])
        ->and($expected[3])->toBe($expected[2])->and($expected[1])->toHaveCount(2);

    $rename = communityRenameMigration();
    $rename->down();
    $beforeUpgradeXml = $export();
    expect($beforeUpgradeXml[0])->toContain('Migration export example')
        ->and($beforeUpgradeXml[1])->toContain('Granite');
    expect($snapshot('datacenters', 'datacenter'))->toEqual($expected);
    // This backfill is also called by migrations preceding the rename.
    $projector->refreshMany($ids);
    expect($snapshot('datacenters', 'datacenter'))->toEqual($expected);
    // Resume after the first DDL statement, then retry the completed migration.
    Schema::rename('datacenters', 'communities');
    $rename->up();
    $rename->up();

    expect($export())->toBe($beforeUpgradeXml)
        ->and($snapshot('communities', 'community'))->toEqual($expected)
        ->and($community->fresh()?->getAttributes())->toEqual($original)
        ->and($names->find('ArboDat 2016 Data Centre')?->id)->toBe($community->id)
        ->and(Schema::hasTable('datacenters'))->toBeFalse()
        ->and(Schema::hasIndex('communities', ['name'], 'unique'))->toBeTrue()
        ->and(Schema::hasIndex('community_name_aliases', ['name_key'], 'unique'))->toBeTrue()
        ->and(collect(Schema::getIndexes('resource_listing_projections'))->firstWhere('name', 'rlp_community_idx')['columns'])
        ->toBe(['is_igsn', 'community_id', 'updated_sort', 'resource_id']);
    foreach (['resources' => 'restrict', 'community_name_aliases' => 'cascade'] as $table => $onDelete) {
        $key = collect(Schema::getForeignKeys($table))->firstWhere('foreign_table', 'communities');
        expect($key['columns'])->toBe(['community_id'])->and($key['on_delete'])->toBe($onDelete);
        if (DB::connection()->getDriverName() === 'mysql') {
            expect($key['name'])->toBe($table.'_community_id_foreign');
        }
    }
});
