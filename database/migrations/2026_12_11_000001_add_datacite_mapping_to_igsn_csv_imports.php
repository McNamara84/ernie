<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('igsn_csv_imports', function (Blueprint $table): void {
            $table->unsignedSmallInteger('datacite_mapping_version')->nullable();
        });

        Schema::table('igsn_metadata', function (Blueprint $table): void {
            $table->json('datacite_csv_metadata')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('igsn_metadata', function (Blueprint $table): void {
            $table->dropColumn('datacite_csv_metadata');
        });

        Schema::table('igsn_csv_imports', function (Blueprint $table): void {
            $table->dropColumn('datacite_mapping_version');
        });
    }
};
