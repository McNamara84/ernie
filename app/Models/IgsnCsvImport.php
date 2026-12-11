<?php

declare(strict_types=1);

namespace App\Models;

use App\Enums\IgsnCsvImportStatus;
use App\Services\Igsn\WfoTaxonLookupService;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * @phpstan-import-type ReleaseSnapshot from WfoTaxonLookupService
 *
 * @property string $id
 * @property int $user_id
 * @property string|null $request_id
 * @property string $sha256
 * @property string $filename
 * @property IgsnCsvImportStatus $status
 * @property int|null $datacite_mapping_version
 * @property int $sequence
 * @property int|null $next_offset
 * @property int $next_row
 * @property ReleaseSnapshot|null $wfo_release_snapshot
 * @property int $last_written_row
 * @property int|null $total
 * @property int $created
 * @property int $failed
 * @property array{category: string, code: string, message: string, field: string|null, row: int|null, identifier: string|null}|null $error
 */
final class IgsnCsvImport extends Model
{
    public const STORAGE_DIRECTORY = 'igsn-csv-imports';

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = [
        'id', 'user_id', 'request_id', 'sha256', 'filename', 'status', 'sequence', 'next_offset',
        'next_row', 'wfo_release_snapshot', 'last_written_row', 'total', 'created', 'failed', 'error', 'datacite_mapping_version',
    ];

    protected $attributes = ['sequence' => 0, 'next_row' => 2, 'last_written_row' => 0, 'created' => 0, 'failed' => 0];

    /** @return array<string, string> */
    protected function casts(): array
    {
        return [
            'status' => IgsnCsvImportStatus::class,
            'error' => 'array',
            'wfo_release_snapshot' => 'array',
            'datacite_mapping_version' => 'integer',
        ];
    }

    /** @return HasMany<IgsnCsvImportRow, $this> */
    public function rows(): HasMany
    {
        return $this->hasMany(IgsnCsvImportRow::class, 'import_id');
    }

    public function filePath(): string
    {
        return self::STORAGE_DIRECTORY.'/'.$this->id.'.csv';
    }
}
