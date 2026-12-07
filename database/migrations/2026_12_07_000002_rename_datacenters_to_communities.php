<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $this->renameClassification('datacenter', 'datacenters', 'community', 'communities');
    }

    public function down(): void
    {
        $this->renameClassification('community', 'communities', 'datacenter', 'datacenters');
    }

    private function renameClassification(string $from, string $oldTable, string $to, string $newTable): void
    {
        $aliases = $to.'_name_aliases';
        foreach ([$oldTable => $newTable, $from.'_name_aliases' => $aliases] as $source => $target) {
            if (Schema::hasTable($source)) {
                Schema::rename($source, $target);
            }
        }

        foreach (['resources', 'resource_listing_projections', $aliases] as $table) {
            if (Schema::hasColumn($table, $from.'_id')) {
                Schema::table($table, fn (Blueprint $blueprint) => $blueprint->renameColumn($from.'_id', $to.'_id'));
            }
        }

        // MySQL commits DDL statement by statement. Discover existing names so a
        // retry continues after the last completed rename, including a partial rollback.
        $names = [$oldTable => $newTable, $from => $to];
        foreach ([$newTable, $aliases, 'resources', 'resource_listing_projections'] as $table) {
            foreach (Schema::getIndexes($table) as $index) {
                $name = $index['name'];
                $target = strtr($name, $names);
                if ($target !== $name) {
                    Schema::table($table, fn (Blueprint $blueprint) => $blueprint->renameIndex($name, $target));
                }
            }
        }

        // SQLite tracks the target table/column itself. MySQL also exposes a
        // named constraint, which Laravel uses for subsequent schema changes.
        if (DB::connection()->getDriverName() === 'mysql') {
            foreach ([$newTable, $aliases, 'resources'] as $table) {
                foreach (Schema::getForeignKeys($table) as $key) {
                    $name = $key['name'];
                    if ($name === null || strtr($name, $names) === $name) {
                        continue;
                    }

                    $grammar = DB::connection()->getQueryGrammar();
                    $target = $grammar->wrap(strtr($name, $names));
                    $columns = $grammar->columnize($key['columns']);
                    $references = $grammar->wrapTable($key['foreign_table']);
                    $referencedColumns = $grammar->columnize($key['foreign_columns']);
                    DB::statement('ALTER TABLE '.$grammar->wrapTable($table).' DROP FOREIGN KEY '.$grammar->wrap($name)
                        .", ADD CONSTRAINT {$target} FOREIGN KEY ({$columns}) REFERENCES {$references} ({$referencedColumns})"
                        .' ON DELETE '.$key['on_delete'].' ON UPDATE '.$key['on_update']);
                }
            }
        }
    }
};
