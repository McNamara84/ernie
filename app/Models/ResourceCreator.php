<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\MorphMany;
use Illuminate\Database\Eloquent\Relations\MorphTo;
use Illuminate\Support\Carbon;

/**
 * Resource Creator Model (DataCite #2)
 *
 * Links a Resource to its creators (Persons or Institutions).
 *
 * @property int $id
 * @property int $resource_id
 * @property string $creatorable_type
 * @property int $creatorable_id
 * @property int $position
 * @property bool $keep_separate_in_editor
 * @property bool $is_contact
 * @property string|null $email
 * @property string|null $website
 * @property string|null $name_snapshot
 * @property string|null $given_name_snapshot
 * @property string|null $family_name_snapshot
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 * @property-read Resource $resource
 * @property-read Person|Institution $creatorable
 * @property-read Collection<int, Affiliation> $affiliations
 *
 * @see https://datacite-metadata-schema.readthedocs.io/en/4.7/properties/creator/
 */
#[Fillable([
    'resource_id',
    'creatorable_type',
    'creatorable_id',
    'position',
    'keep_separate_in_editor',
    'is_contact',
    'email',
    'website',
    'name_snapshot',
    'given_name_snapshot',
    'family_name_snapshot',
])]
class ResourceCreator extends Model
{
    /** @use HasFactory<Factory<static>> */
    use HasFactory;

    public const MAX_NAME_SNAPSHOT_LENGTH = 1000;

    public const MAX_STRUCTURED_NAME_SNAPSHOT_LENGTH = 255;

    protected $casts = [
        'position' => 'integer',
        'keep_separate_in_editor' => 'boolean',
        'is_contact' => 'boolean',
    ];

    /** @return BelongsTo<Resource, static> */
    public function resource(): BelongsTo
    {
        /** @var BelongsTo<Resource, static> $relation */
        $relation = $this->belongsTo(Resource::class);

        return $relation;
    }

    /** @return MorphTo<Model, static> */
    public function creatorable(): MorphTo
    {
        /** @var MorphTo<Model, static> $relation */
        $relation = $this->morphTo();

        return $relation;
    }

    /** @return MorphMany<Affiliation, static> */
    public function affiliations(): MorphMany
    {
        /** @var MorphMany<Affiliation, static> $relation */
        $relation = $this->morphMany(Affiliation::class, 'affiliatable');

        return $relation;
    }

    /**
     * Check if the creator is a Person.
     */
    public function isPerson(): bool
    {
        return $this->creatorable_type === Person::class;
    }

    /**
     * Check if the creator is an Institution.
     */
    public function isInstitution(): bool
    {
        return $this->creatorable_type === Institution::class;
    }

    /**
     * Whether this relation carries the name asserted by this resource.
     *
     * Identity fields such as ORCID remain on the related Person. The snapshot
     * only prevents another resource's spelling from leaking into this one.
     */
    public function hasNameSnapshot(): bool
    {
        return $this->name_snapshot !== null
            || $this->given_name_snapshot !== null
            || $this->family_name_snapshot !== null;
    }
}
