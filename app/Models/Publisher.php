<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Carbon;

/**
 * Publisher Model (DataCite #4)
 *
 * @property int $id
 * @property string $name
 * @property string|null $identifier
 * @property string|null $identifier_scheme
 * @property string|null $scheme_uri
 * @property string $language
 * @property bool $is_default
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 *
 * @see https://datacite-metadata-schema.readthedocs.io/en/4.7/properties/publisher/
 */
#[Fillable(['name', 'identifier', 'identifier_scheme', 'scheme_uri', 'language', 'is_default'])]
class Publisher extends Model
{
    /** @use HasFactory<Factory<static>> */
    use HasFactory;

    protected $casts = [
        'is_default' => 'boolean',
    ];

    /**
     * Get the default publisher.
     */
    public static function getDefault(): ?self
    {
        return static::where('is_default', true)->first();
    }

    public static function defaultForDataCite(): self
    {
        return static::getDefault() ?? new self([
            'name' => 'GFZ Data Services', 'identifier' => 'https://doi.org/10.17616/R3VQ0S',
            'identifier_scheme' => 're3data', 'scheme_uri' => 'https://re3data.org/', 'language' => 'en',
        ]);
    }

    /**
     * @param  Builder<Publisher>  $query
     * @return Builder<Publisher>
     */
    public function scopeDefault(Builder $query): Builder
    {
        return $query->where('is_default', true);
    }

    /** @return HasMany<Resource, static> */
    public function resources(): HasMany
    {
        /** @var HasMany<Resource, static> $relation */
        $relation = $this->hasMany(Resource::class);

        return $relation;
    }
}
