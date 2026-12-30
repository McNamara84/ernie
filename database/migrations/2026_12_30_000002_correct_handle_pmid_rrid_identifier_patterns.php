<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        /** @var array<string, list<array{type: string, previous: string, previous_priority: int, pattern: string, priority: int}>> $corrections */
        $corrections = require database_path('data/identifier-patterns/2026-12-30-handle-pmid-rrid.php');

        DB::transaction(function () use ($corrections): void {
            foreach ($corrections as $slug => $replacements) {
                $identifierTypeId = DB::table('identifier_types')->where('slug', $slug)->value('id');

                if ($identifierTypeId === null) {
                    continue;
                }

                foreach ($replacements as $replacement) {
                    $patterns = DB::table('identifier_type_patterns')
                        ->where('identifier_type_id', $identifierTypeId)
                        ->where('type', $replacement['type']);
                    $previous = (clone $patterns)->where('pattern', $replacement['previous'])->first();

                    // Customized patterns and fresh databases need no backfill. The database
                    // collation ignores case, so compare the regex itself (\s versus \S).
                    if ($previous === null || $previous->pattern !== $replacement['previous']) {
                        continue;
                    }

                    $target = (clone $patterns)->where('pattern', $replacement['pattern'])->first();

                    if ($target !== null) {
                        // Respect an existing target's own activation and priority. A custom
                        // regex that differs only in case must not replace the original.
                        if ($target->pattern === $replacement['pattern']) {
                            DB::table('identifier_type_patterns')->where('id', $previous->id)->delete();
                        }

                        continue;
                    }

                    DB::table('identifier_type_patterns')->where('id', $previous->id)->update([
                        'pattern' => $replacement['pattern'],
                        'priority' => (int) $previous->priority === $replacement['previous_priority']
                            ? $replacement['priority']
                            : $previous->priority,
                        'updated_at' => now(),
                    ]);
                }
            }
        });
    }

    public function down(): void
    {
        // A data correction is intentionally retained: reverting cannot safely
        // distinguish subsequently customized patterns or activation decisions.
    }
};
