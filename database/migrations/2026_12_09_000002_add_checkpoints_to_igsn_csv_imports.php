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
            $table->json('wfo_release_snapshot')->nullable();
            $table->unsignedInteger('last_written_row')->default(0);
        });
    }

    public function down(): void
    {
        Schema::table('igsn_csv_imports', function (Blueprint $table): void {
            $table->dropColumn(['wfo_release_snapshot', 'last_written_row']);
        });
    }
};
