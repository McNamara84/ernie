<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('landing_page_templates', function (Blueprint $table): void {
            $table->boolean('show_missing_values')->default(true);
        });
    }

    public function down(): void
    {
        Schema::table('landing_page_templates', function (Blueprint $table): void {
            $table->dropColumn('show_missing_values');
        });
    }
};
