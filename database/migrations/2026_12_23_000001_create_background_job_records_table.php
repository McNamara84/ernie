<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('background_job_records', function (Blueprint $table): void {
            $table->id();
            $table->string('kind', 20);
            $table->string('type', 60);
            $table->string('name');
            // Single jobs and individual failures are identified by the queue UUID.
            $table->uuid('job_uuid')->nullable()->unique();
            // Runs and aggregates share one entry for many queue jobs.
            $table->string('group_type', 60)->nullable();
            $table->string('group_id', 36)->nullable();
            $table->string('connection_name', 60)->nullable();
            $table->string('queue', 100)->nullable();
            $table->unsignedBigInteger('queue_job_id')->nullable();
            $table->string('status', 20);
            $table->unsignedSmallInteger('attempts')->default(0);
            $table->unsignedSmallInteger('max_tries')->nullable();
            $table->unsignedBigInteger('processed')->nullable();
            $table->unsignedBigInteger('total')->nullable();
            $table->unsignedBigInteger('failed_items')->nullable();
            $table->string('progress_message')->nullable();
            $table->json('context')->nullable();
            $table->string('error_class')->nullable();
            $table->string('error_message', 1000)->nullable();
            $table->foreignId('initiated_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('controlled_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('queued_at')->nullable();
            $table->timestamp('started_at')->nullable();
            $table->timestamp('finished_at')->nullable();
            $table->timestamp('last_seen_at')->nullable();
            $table->timestamps();

            $table->unique(['group_type', 'group_id'], 'background_job_records_group_unique');
            $table->index(['status', 'queued_at'], 'background_job_records_status_index');
            $table->index(['finished_at', 'id'], 'background_job_records_finished_index');
            $table->index(['type', 'finished_at'], 'background_job_records_type_index');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('background_job_records');
    }
};
