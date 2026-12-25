<?php

declare(strict_types=1);

use App\Models\IdentifierType;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\Resource;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Schema;

uses(RefreshDatabase::class)->group('database');

function identifierTypeColumnIsNullable(): bool
{
    return collect(Schema::getColumns('related_identifiers'))->firstWhere('name', 'identifier_type_id')['nullable'];
}

test('entries can lack a type and the rollback refuses to lose them', function (): void {
    $migration = require database_path('migrations/2026_12_25_000001_allow_related_identifiers_without_type.php');
    $resource = Resource::factory()->create();
    $relationType = RelationType::firstOrCreate(['slug' => 'References'], ['name' => 'References']);
    $identifierType = IdentifierType::firstOrCreate(['slug' => 'Handle'], ['name' => 'Handle']);
    $attributes = ['resource_id' => $resource->id, 'relation_type_id' => $relationType->id];
    $typed = RelatedIdentifier::create([...$attributes, 'identifier' => '20.500.12345/typed', 'identifier_type_id' => $identifierType->id, 'position' => 0]);
    $untyped = RelatedIdentifier::create([...$attributes, 'identifier' => '20.500.12345/untyped', 'identifier_type_id' => null, 'position' => 1]);

    expect(identifierTypeColumnIsNullable())->toBeTrue()
        ->and(fn () => $migration->down())->toThrow(RuntimeException::class, 'Choose an identifier type for every related identifier')
        ->and(identifierTypeColumnIsNullable())->toBeTrue();

    $untyped->update(['identifier_type_id' => $identifierType->id]);
    $migration->down();
    expect(identifierTypeColumnIsNullable())->toBeFalse();

    $migration->up();
    expect(identifierTypeColumnIsNullable())->toBeTrue()
        ->and($typed->fresh()->identifier_type_id)->toBe($identifierType->id)
        ->and(collect(Schema::getForeignKeys('related_identifiers'))->pluck('columns')->flatten())->toContain('identifier_type_id');
});
