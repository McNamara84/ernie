<?php

declare(strict_types=1);

use App\Models\IdentifierType;
use App\Models\IdentifierTypePattern;
use Database\Seeders\IdentifierTypePatternSeeder;
use Database\Seeders\IdentifierTypeSeeder;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

function handlePmidRridPatternMigration(): Migration
{
    return require database_path('migrations/2026_12_30_000002_correct_handle_pmid_rrid_identifier_patterns.php');
}

/** @return array<string, list<array{type: string, previous: string, previous_priority: int, pattern: string, priority: int}>> */
function handlePmidRridCorrections(): array
{
    return require database_path('data/identifier-patterns/2026-12-30-handle-pmid-rrid.php');
}

/** Puts a freshly seeded database back to the patterns before the correction. */
function seedPreviousHandlePmidRridPatterns(): void
{
    test()->seed([IdentifierTypeSeeder::class, IdentifierTypePatternSeeder::class]);

    foreach (handlePmidRridCorrections() as $slug => $replacements) {
        $type = IdentifierType::where('slug', $slug)->firstOrFail();
        foreach ($replacements as $replacement) {
            $type->patterns()->where('type', $replacement['type'])->where('pattern', $replacement['pattern'])->sole()
                ->update(['pattern' => $replacement['previous'], 'priority' => $replacement['previous_priority']]);
        }
    }
}

/** @return list<array<string, mixed>> */
function identifierPatternRows(): array
{
    return IdentifierTypePattern::orderBy('id')->get(['id', 'identifier_type_id', 'type', 'pattern', 'priority', 'is_active'])->toArray();
}

it('upgrades existing patterns to the same rows as a fresh seed', function (): void {
    $this->seed([IdentifierTypeSeeder::class, IdentifierTypePatternSeeder::class]);
    $fresh = identifierPatternRows();
    IdentifierTypePattern::query()->delete();
    seedPreviousHandlePmidRridPatterns();
    expect(array_column(identifierPatternRows(), 'pattern'))->not->toBe(array_column($fresh, 'pattern'));

    handlePmidRridPatternMigration()->up();

    $withoutId = fn (array $row): array => array_diff_key($row, ['id' => true]);
    expect(array_map($withoutId, identifierPatternRows()))->toBe(array_map($withoutId, $fresh));
});

it('keeps disabled patterns and custom priorities', function (): void {
    seedPreviousHandlePmidRridPatterns();
    IdentifierTypePattern::query()->update(['is_active' => false, 'priority' => 42]);

    handlePmidRridPatternMigration()->up();

    foreach (handlePmidRridCorrections() as $slug => $replacements) {
        $type = IdentifierType::where('slug', $slug)->firstOrFail();
        foreach ($replacements as $replacement) {
            $pattern = $type->patterns()->where('type', $replacement['type'])->where('pattern', $replacement['pattern'])->sole();
            expect($pattern->is_active)->toBeFalse()->and($pattern->priority)->toBe(42);
        }
    }
});

it('keeps customized patterns and existing targets', function (): void {
    seedPreviousHandlePmidRridPatterns();
    $corrections = handlePmidRridCorrections();
    $custom = IdentifierType::where('slug', 'PMID')->firstOrFail()->patterns()->where('type', 'validation')->sole();
    $custom->update(['pattern' => '^\\D{1,9}$']);
    $rrid = IdentifierType::where('slug', 'RRID')->firstOrFail();
    $previous = $rrid->patterns()->where('type', 'validation')->sole();
    $target = $rrid->patterns()->create(['type' => 'validation', 'pattern' => $corrections['RRID'][0]['pattern'], 'priority' => 77, 'is_active' => false]);

    handlePmidRridPatternMigration()->up();

    expect($custom->fresh()->pattern)->toBe('^\\D{1,9}$')
        ->and($previous->fresh())->toBeNull()
        ->and($target->fresh()->priority)->toBe(77)
        ->and($target->fresh()->is_active)->toBeFalse();
});

it('keeps both rows when a custom target differs only in case', function (): void {
    seedPreviousHandlePmidRridPatterns();
    $handle = IdentifierType::where('slug', 'Handle')->firstOrFail();
    $pattern = str_replace('/\\S+', '/\\s+', handlePmidRridCorrections()['Handle'][0]['pattern']);
    $handle->patterns()->create(['type' => 'validation', 'pattern' => $pattern, 'priority' => 91, 'is_active' => false]);
    $before = $handle->patterns()->where('type', 'validation')->orderBy('id')->get()->toArray();

    handlePmidRridPatternMigration()->up();

    expect($handle->patterns()->where('type', 'validation')->orderBy('id')->get()->toArray())->toBe($before);
})->skip(fn (): bool => DB::connection()->getDriverName() !== 'mysql', 'Requires the MySQL unique-index collation.');

it('does nothing on empty, freshly seeded or already corrected databases', function (): void {
    $migration = handlePmidRridPatternMigration();
    $migration->up();
    expect(IdentifierTypePattern::count())->toBe(0);

    $this->seed([IdentifierTypeSeeder::class, IdentifierTypePatternSeeder::class]);
    $before = identifierPatternRows();
    $migration->up();
    $migration->down();
    $this->seed(IdentifierTypePatternSeeder::class);

    expect(identifierPatternRows())->toBe($before);
});
