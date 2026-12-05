<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('igsn_registration_runs', function (Blueprint $table): void {
            $table->json('parent_dependencies')->nullable();
            $table->string('parent_approval_hash', 64)->nullable()->unique();
        });
    }

    public function down(): void
    {
        Schema::table('igsn_registration_runs', function (Blueprint $table): void {
            $table->dropUnique(['parent_approval_hash']);
            $table->dropColumn(['parent_dependencies', 'parent_approval_hash']);
        });
    }
};
