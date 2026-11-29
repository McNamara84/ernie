<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('assessment_runs', function (Blueprint $table): void {
            // Runs created before this setting used F-UJI's HTTP-only default.
            $table->boolean('use_headless')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('assessment_runs', function (Blueprint $table): void {
            $table->dropColumn('use_headless');
        });
    }
};
