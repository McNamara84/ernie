<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('igsn_csv_imports', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->uuid('request_id')->nullable();
            $table->char('sha256', 64);
            $table->string('filename');
            $table->string('status', 12);
            $table->unsignedInteger('sequence')->default(0);
            $table->unsignedInteger('next_offset')->nullable();
            $table->unsignedInteger('next_row')->default(2);
            $table->unsignedInteger('total')->nullable();
            $table->unsignedInteger('created')->default(0);
            $table->unsignedInteger('failed')->default(0);
            $table->json('error')->nullable();
            $table->timestamps();
            $table->unique(['user_id', 'request_id']);
        });

        Schema::create('igsn_csv_import_rows', function (Blueprint $table): void {
            $table->id();
            $table->foreignUuid('import_id')->constrained('igsn_csv_imports')->cascadeOnDelete();
            $table->unsignedInteger('row_number');
            $table->string('igsn')->nullable();
            $table->json('payload')->nullable();
            $table->json('errors')->nullable();
            $table->json('warnings')->nullable();
            $table->unique(['import_id', 'row_number']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('igsn_csv_import_rows');
        Schema::dropIfExists('igsn_csv_imports');
    }
};
