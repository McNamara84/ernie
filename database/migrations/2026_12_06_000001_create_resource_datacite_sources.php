<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('resource_datacite_sources', function (Blueprint $table): void {
            $table->foreignId('resource_id')->primary()->constrained()->cascadeOnDelete();
            $table->string('revision', 16);
            $table->longText('source_xml');
            $table->longText('baseline_xml');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('resource_datacite_sources');
    }
};
