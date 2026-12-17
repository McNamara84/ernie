<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('igsn_wfo_releases', function (Blueprint $table): void {
            $table->id();
            $table->string('version', 7);
            $table->unsignedBigInteger('record_id');
            $table->string('checksum', 36);
            $table->timestamp('activated_at')->nullable();
            $table->index(['version', 'record_id']);
        });

        Schema::create('igsn_wfo_names', function (Blueprint $table): void {
            $table->foreignId('release_id')->constrained('igsn_wfo_releases')->cascadeOnDelete();
            $table->string('name_id', 32);
            $table->string('rank', 64);
            $table->text('scientific_name');
            $table->text('authorship');
            $table->char('name_key', 64);
            $table->char('authored_key', 64)->nullable();
            $table->primary(['release_id', 'name_id']);
            $table->index(['release_id', 'name_key']);
            $table->index(['release_id', 'authored_key']);
        });

        Schema::create('igsn_wfo_usages', function (Blueprint $table): void {
            $table->foreignId('release_id');
            $table->string('name_id', 32);
            $table->string('taxon_id', 32);
            $table->primary(['release_id', 'name_id', 'taxon_id']);
            $table->foreign(['release_id', 'name_id'], 'igsn_wfo_usage_name_fk')
                ->references(['release_id', 'name_id'])->on('igsn_wfo_names')->cascadeOnDelete();
        });

        Schema::table('igsn_classifications', function (Blueprint $table): void {
            $table->json('taxon_reference')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('igsn_classifications', function (Blueprint $table): void {
            $table->dropColumn('taxon_reference');
        });

        Schema::dropIfExists('igsn_wfo_usages');
        Schema::dropIfExists('igsn_wfo_names');
        Schema::dropIfExists('igsn_wfo_releases');
    }
};
