<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table): void {
            $table->unsignedBigInteger('session_revision')->default(0);
            $table->string('pending_email')->nullable();
            $table->string('email_change_hash', 64)->nullable();
            $table->timestamp('email_change_expires_at')->nullable();
        });

        Schema::table(config()->string('auth.passwords.users.table'), function (Blueprint $table): void {
            $table->timestamp('expires_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table(config()->string('auth.passwords.users.table'), function (Blueprint $table): void {
            $table->dropColumn('expires_at');
        });
        Schema::table('users', function (Blueprint $table): void {
            $table->dropColumn(['session_revision', 'pending_email', 'email_change_hash', 'email_change_expires_at']);
        });
    }
};
