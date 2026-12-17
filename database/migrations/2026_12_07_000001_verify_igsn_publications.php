<?php

declare(strict_types=1);

use App\Models\Resource;
use App\Services\ListingCountService;
use App\Services\Resources\ResourceListingProjectorService;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // MySQL commits DDL independently. Resume the local backfill after an interrupted deployment.
        Schema::table('igsn_metadata', function (Blueprint $table): void {
            foreach (['registration_needs_verification', 'legacy_unverified_pending'] as $name) {
                if (! Schema::hasColumn('igsn_metadata', $name)) {
                    $table->boolean($name)->default(false);
                }
            }
            foreach (['publication_check', 'publication_last_attempt'] as $name) {
                if (! Schema::hasColumn('igsn_metadata', $name)) {
                    $table->json($name)->nullable();
                }
            }
        });
        if (! Schema::hasTable('igsn_publication_audit_items')) {
            Schema::create('igsn_publication_audit_items', function (Blueprint $table): void {
                $table->uuid('run_id');
                // Keep the original inventory even if a curator deletes a sample during a run.
                $table->unsignedBigInteger('resource_id');
                $table->json('observation')->nullable();
                $table->unsignedInteger('attempts')->default(0);
                $table->timestamp('retry_at')->nullable();
                $table->timestamp('applied_at')->nullable();
                $table->primary(['run_id', 'resource_id']);
            });
        }
        DB::table('igsn_metadata')->where('upload_status', 'unverified')->update([
            'upload_status' => 'uploaded',
            'registration_needs_verification' => true,
            'legacy_unverified_pending' => true,
        ]);
        Resource::igsns()->select('id')->chunkById(100,
            fn ($samples) => app(ResourceListingProjectorService::class)->refreshMany($samples->modelKeys()));
        app(ListingCountService::class)->scheduleInternalInvalidationAfterCommit();
    }

    public function down(): void
    {
        $columns = array_intersect(
            ['legacy_unverified_pending', 'registration_needs_verification', 'publication_check', 'publication_last_attempt'],
            Schema::getColumnListing('igsn_metadata'),
        );
        // Earlier revisions did not record which rows they converted.
        if (in_array('legacy_unverified_pending', $columns, true) && in_array('registration_needs_verification', $columns, true)) {
            DB::table('igsn_metadata')
                ->where('legacy_unverified_pending', true)
                ->where('registration_needs_verification', true)
                ->where('upload_status', 'uploaded')
                ->update(['upload_status' => 'unverified']);
        }
        Schema::dropIfExists('igsn_publication_audit_items');
        if ($columns !== []) {
            Schema::table('igsn_metadata', fn (Blueprint $table) => $table->dropColumn(array_values($columns)));
        }
    }
};
