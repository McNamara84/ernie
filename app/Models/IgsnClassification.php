<?php

declare(strict_types=1);

namespace App\Models;

use App\Enums\Igsn\IgsnClassificationType;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Table;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * IGSN Classification Model
 *
 * Stores rock/sample classifications for IGSN resources.
 * Examples: "Igneous", "Metamorphic", "Sedimentary"
 *
 * @property int $id
 * @property int $resource_id
 * @property string $value
 * @property IgsnClassificationType|null $classification_type
 * @property array<string, mixed>|null $taxon_reference
 * @property int $position
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 * @property-read Resource $resource
 */
#[Fillable(['resource_id', 'value', 'classification_type', 'position', 'taxon_reference'])]
#[Table('igsn_classifications')]
class IgsnClassification extends Model
{
    /**
     * The attributes that should be cast.
     *
     * @var array<string, string>
     */
    protected $casts = [
        'classification_type' => IgsnClassificationType::class,
        'position' => 'integer',
        'taxon_reference' => 'array',
    ];

    /**
     * Get the resource that owns this classification.
     *
     * @return BelongsTo<Resource, static>
     */
    public function resource(): BelongsTo
    {
        /** @var BelongsTo<Resource, static> $relation */
        $relation = $this->belongsTo(Resource::class);

        return $relation;
    }
}
