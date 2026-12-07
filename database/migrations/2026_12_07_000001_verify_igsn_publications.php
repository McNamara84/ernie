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
            if (! Schema::hasColumn('igsn_metadata', 'registration_needs_verification')) {
                $table->boolean('registration_needs_verification')->default(false);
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
        DB::table('igsn_metadata')->where('upload_status', 'unverified')
            ->update(['upload_status' => 'uploaded', 'registration_needs_verification' => true]);
        Resource::igsns()->select('id')->chunkById(100,
            fn ($samples) => app(ResourceListingProjectorService::class)->refreshMany($samples->modelKeys()));
        app(ListingCountService::class)->scheduleInternalInvalidationAfterCommit();
    }

    public function down(): void
    {
        DB::table('igsn_metadata')->where('registration_needs_verification', true)->update(['upload_status' => 'unverified']);
        Schema::dropIfExists('igsn_publication_audit_items');
        Schema::table('igsn_metadata', fn (Blueprint $table) => $table->dropColumn(['registration_needs_verification', 'publication_check', 'publication_last_attempt']));
    }
};
