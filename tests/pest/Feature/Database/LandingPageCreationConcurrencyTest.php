<?php

declare(strict_types=1);

use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\User;
use Illuminate\Support\Facades\DB;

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
