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
        // MySQL commits DDL separately. Retrying an interrupted backfill is safe.
        if (! Schema::hasTable('igsn_hierarchy_references')) {
            Schema::create('igsn_hierarchy_references', function (Blueprint $table): void {
                // Retain old targets until a deletion has been reconciled.
                $table->unsignedBigInteger('source_resource_id');
                $table->string('kind', 16);
                $target = $table->string('target_key', 255);
                if (in_array(Schema::getConnection()->getDriverName(), ['mysql', 'mariadb'], true)) {
                    $target->charset('utf8mb4')->collation('utf8mb4_bin');
                }
                $table->primary(['source_resource_id', 'kind', 'target_key']);
                $table->index(['kind', 'target_key', 'source_resource_id'], 'igsn_hierarchy_target_idx');
            });
        }

        $index = app(IgsnListingHierarchyIndexService::class);
        $index->resetTableAvailability();
        $index->rebuild();
    }

    public function down(): void
    {
        Schema::dropIfExists('igsn_hierarchy_references');
        app(IgsnListingHierarchyIndexService::class)->resetTableAvailability();
    }
};
