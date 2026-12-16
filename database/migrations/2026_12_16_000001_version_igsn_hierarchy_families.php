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
        // MySQL commits DDL separately. Also repair a previously created
        // references table if its backfill failed on accent-distinct keys.
        if (in_array(Schema::getConnection()->getDriverName(), ['mysql', 'mariadb'], true)) {
            $this->binaryKeys('igsn_listing_hierarchy', ['identifier_key', 'declared_parent_key'], true);
            $this->binaryKeys('igsn_hierarchy_references', ['target_key'], false);
        }

        if (! Schema::hasColumn('igsn_listing_hierarchy', 'family_generation')) {
            Schema::table('igsn_listing_hierarchy', function (Blueprint $table): void {
                $table->uuid('family_generation')->nullable();
            });
        }

        $index = app(IgsnListingHierarchyIndexService::class);
        $index->resetTableAvailability();
        $index->rebuild();
    }

    /** @param list<string> $keys */
    private function binaryKeys(string $name, array $keys, bool $nullable): void
    {
        $collations = array_column(Schema::getColumns($name), 'collation', 'name');
        Schema::table($name, function (Blueprint $table) use ($keys, $nullable, $collations): void {
            foreach ($keys as $key) {
                if (($collations[$key] ?? null) !== 'utf8mb4_bin') {
                    $table->string($key, 255)->charset('utf8mb4')->collation('utf8mb4_bin')->nullable($nullable)->change();
                }
            }
        });
    }

    public function down(): void
    {
        // Reverting to accent-insensitive equality can collapse distinct primary keys.
        Schema::table('igsn_listing_hierarchy', function (Blueprint $table): void {
            $table->dropColumn('family_generation');
        });
        app(IgsnListingHierarchyIndexService::class)->resetTableAvailability();
    }
};
