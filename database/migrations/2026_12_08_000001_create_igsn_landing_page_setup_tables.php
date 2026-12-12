<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('igsn_landing_page_setup_runs', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            $table->boolean('publish');
            // Preserve the explicit choice if the template is deleted while the run is queued.
            $table->unsignedBigInteger('landing_page_template_id')->nullable();
            $table->timestamps();
            $table->index(['user_id', 'created_at'], 'igsn_lp_setup_user_created');
        });
        Schema::create('igsn_landing_page_setup_items', function (Blueprint $table): void {
            $table->id();
            $table->foreignUuid('run_id')->constrained('igsn_landing_page_setup_runs')->cascadeOnDelete();
            // The snapshot also identifies samples deleted after preview.
            $table->unsignedBigInteger('resource_id');
            $table->string('identifier');
            $table->string('status', 10);
            $table->string('error')->nullable();
            $table->unique(['run_id', 'resource_id'], 'igsn_lp_setup_resource');
            $table->index(['run_id', 'status', 'id'], 'igsn_lp_setup_progress');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('igsn_landing_page_setup_items');
        Schema::dropIfExists('igsn_landing_page_setup_runs');
    }
};
