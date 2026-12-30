<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Store the requested OAI-PMH date range as DATETIME instead of TIMESTAMP.
 *
 * Harvesters choose from and until freely, for example 1900-01-01 or 2100-01-01.
 * A MySQL TIMESTAMP only holds values from 1970-01-01 00:00:01 to
 * 2038-01-19 03:14:07 UTC, so storing the resumption token failed.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('oai_pmh_resumption_tokens', function (Blueprint $table): void {
            $table->dateTime('from_date')->nullable()->change();
            $table->dateTime('until_date')->nullable()->change();
        });
    }

    public function down(): void
    {
        // Tokens are short-lived. A harvester whose token is removed receives
        // badResumptionToken and restarts. The bounds leave a day for time zones.
        $limits = ['1970-01-02 00:00:00', '2038-01-18 00:00:00'];
        DB::table('oai_pmh_resumption_tokens')
            ->whereNotBetween('from_date', $limits)
            ->orWhereNotBetween('until_date', $limits)
            ->delete();

        Schema::table('oai_pmh_resumption_tokens', function (Blueprint $table): void {
            $table->timestamp('from_date')->nullable()->change();
            $table->timestamp('until_date')->nullable()->change();
        });
    }
};
