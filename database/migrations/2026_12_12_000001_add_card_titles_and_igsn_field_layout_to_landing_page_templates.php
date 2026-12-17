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
            $table->json('card_titles')->nullable();
            $table->json('igsn_field_layout')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('landing_page_templates', function (Blueprint $table): void {
            $table->dropColumn(['card_titles', 'igsn_field_layout']);
        });
    }
};
