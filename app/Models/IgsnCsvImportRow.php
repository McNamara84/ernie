<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * @property int $id
 * @property string $import_id
 * @property int $row_number
 * @property string|null $igsn
 * @property array<string, mixed>|null $payload
 * @property list<array{category: string, code: string, message: string, field: string|null, row: int|null, identifier: string|null}>|null $errors
 * @property list<array{row: int, field: string, message: string}>|null $warnings
 */
final class IgsnCsvImportRow extends Model
{
    public $timestamps = false;

    protected $fillable = ['payload', 'errors', 'warnings'];

    /** @return array<string, string> */
    protected function casts(): array
    {
        return ['payload' => 'array', 'errors' => 'array', 'warnings' => 'array'];
    }
}
