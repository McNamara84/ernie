<?php

declare(strict_types=1);

use App\Jobs\ProcessIgsnLandingPageSetupJob;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\IgsnLandingPageSetupService;
use App\Services\LandingPageCreationService;
use Illuminate\Database\DeadlockException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;

uses()->group('mysql-sensitive');

it('allows two resources to receive their first landing page concurrently', function (): void {
    $actor = User::factory()->curator()->create();
    $resource = Resource::factory()->create(['created_by_user_id' => $actor->id]);
    config(['database.connections.other_landing_page_writer' => DB::connection()->getConfig()]);
    $writer = DB::connection('other_landing_page_writer');
    $writer->statement('SET SESSION innodb_lock_wait_timeout = 2');
    $writer->beginTransaction();

    try {
        $otherId = $writer->table('resources')->insertGetId(['identifier_type' => 'DOI']);

        // Insert the other draft after the controller has checked for an existing page,
        // while the first request still holds its locks and has yet to insert its own draft.
        LandingPage::creating(static function () use ($writer, $otherId): void {
            $writer->table('landing_pages')->insert(['resource_id' => $otherId, 'slug' => 'other-draft']);
        });

        $this->actingAs($actor)->postJson("/resources/{$resource->id}/landing-page", [
            'template' => 'default_gfz',
            'status' => 'draft',
        ])->assertCreated()->assertJsonPath('landing_page.resource_id', $resource->id);

        expect($writer->table('landing_pages')->where('resource_id', $otherId)->count())->toBe(1);
    } finally {
        $writer->rollBack();
        DB::purge('other_landing_page_writer');
    }
})->skip(fn () => DB::connection()->getDriverName() !== 'mysql', 'Requires the pinned MySQL 9.7 server.');

it('waits for the single setup writer and skips its committed draft when bulk publication retries', function (): void {
    $original = DB::getDefaultConnection();
    $connection = config("database.connections.{$original}");
    config(['database.connections.single_setup' => $connection, 'database.connections.bulk_setup' => $connection, 'queue.default' => 'database']);
    Queue::fake();
    DB::setDefaultConnection('single_setup');

    try {
        $actor = User::factory()->curator()->create();
        $type = ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object']);
        $sample = Resource::factory()->create(['resource_type_id' => $type->id]);
        IgsnMetadata::create(['resource_id' => $sample->id, 'sample_type' => 'Rock']);
        $setup = app(IgsnLandingPageSetupService::class);
        $id = $setup->preview($actor, [$sample->id], true, null)['preview_id'];
        $run = $setup->start($actor, $id, true);

        DB::beginTransaction();
        $this->actingAs($actor)->postJson("/resources/{$sample->id}/landing-page", ['template' => 'default_gfz_igsn'])->assertCreated();
        DB::setDefaultConnection('bulk_setup');
        DB::statement('SET SESSION innodb_lock_wait_timeout = 1');
        $job = new ProcessIgsnLandingPageSetupJob($id);
        expect(fn () => $job->handle(app(LandingPageCreationService::class)))->toThrow(DeadlockException::class, 'Lock wait timeout exceeded');
        expect($setup->progress($run)['pending'])->toBe(1);
        DB::connection('single_setup')->commit();

        $job->handle(app(LandingPageCreationService::class));
        expect($setup->progress($run)['skipped'])->toBe(1)
            ->and(LandingPage::where('resource_id', $sample->id)->sole()->is_published)->toBeFalse();
    } finally {
        DB::setDefaultConnection('single_setup');
        DB::rollBack();
        if (isset($run)) {
            IgsnLandingPageSetupRun::whereKey($run->id)->delete();
        }
        if (isset($sample)) {
            $sample->delete();
        }
        if (isset($actor)) {
            $actor->delete();
        }
        DB::setDefaultConnection($original);
        DB::purge('single_setup');
        DB::purge('bulk_setup');
    }
})->skip(fn () => DB::connection()->getDriverName() !== 'mysql', 'Requires the pinned MySQL 9.7 server.');
