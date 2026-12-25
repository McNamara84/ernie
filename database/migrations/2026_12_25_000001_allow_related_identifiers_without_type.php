<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Imported entries without a recognised type stay in the draft until a curator chooses one.
     */
    public function up(): void
    {
        Schema::table('related_identifiers', function (Blueprint $table): void {
            $table->unsignedBigInteger('identifier_type_id')->nullable()->change();
        });
    }

    public function down(): void
    {
        if (DB::table('related_identifiers')->whereNull('identifier_type_id')->exists()) {
            throw new RuntimeException('Choose an identifier type for every related identifier before rolling back this migration.');
        }

        Schema::table('related_identifiers', function (Blueprint $table): void {
            $table->unsignedBigInteger('identifier_type_id')->nullable(false)->change();
        });
    }
};
