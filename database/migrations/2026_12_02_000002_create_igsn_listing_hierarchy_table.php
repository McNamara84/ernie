<?php

declare(strict_types=1);

use App\Services\Resources\IgsnListingHierarchyIndexService;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // MySQL commits DDL independently of the backfill. Allow a retry
        // after an interrupted backfill without dropping the existing index.
        if (! Schema::hasTable('igsn_listing_hierarchy')) {
            Schema::create('igsn_listing_hierarchy', function (Blueprint $table): void {
                // Keep the previous identifier and edges until a deleted sample has been reconciled.
                $table->unsignedBigInteger('resource_id')->primary();
                $table->string('identifier_key')->nullable()->index();
                $table->string('declared_parent_key')->nullable()->index();
                $table->unsignedBigInteger('declared_parent_id')->nullable()->index();
                $table->unsignedBigInteger('candidate_parent_id')->nullable();
                $table->unsignedBigInteger('parent_id')->nullable();
                $table->boolean('has_parent_declaration')->default(false);
                $table->boolean('parent_unavailable')->default(false);
                $table->boolean('indexed')->default(false);
                $table->boolean('dirty')->default(true);

                $table->index(['parent_id', 'indexed', 'resource_id'], 'igsn_hierarchy_children_idx');
                $table->index(['dirty', 'resource_id'], 'igsn_hierarchy_dirty_idx');
            });
        }

        $index = app(IgsnListingHierarchyIndexService::class);
        $index->resetTableAvailability();
        $index->rebuild();
    }

    public function down(): void
    {
        Schema::dropIfExists('igsn_listing_hierarchy');
        app(IgsnListingHierarchyIndexService::class)->resetTableAvailability();
    }
};
