<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * RelatedIdentifier Model (DataCite #12)
 *
 * Stores related identifiers for a Resource.
 *
 * @property int $id
 * @property int $resource_id
 * @property string $identifier
 * @property int|null $identifier_type_id Null for imported entries without a recognised type
 * @property int $relation_type_id
 * @property string|null $relation_type_information
 * @property string|null $related_metadata_scheme
 * @property string|null $scheme_uri
 * @property string|null $scheme_type
 * @property string|null $citation_label
 * @property list<array{text: string, italic: bool}>|null $citation_label_parts
 * @property string|null $source
 * @property string|null $resource_type_general
 * @property int $position
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 * @property-read Resource $resource
 * @property-read IdentifierType|null $identifierType
 * @property-read RelationType $relationType
 *
 * @see https://datacite-metadata-schema.readthedocs.io/en/4.7/properties/relatedidentifier/
 */
#[Fillable([
    'resource_id',
    'identifier',
    'identifier_type_id',
    'relation_type_id',
    'relation_type_information',
    'related_metadata_scheme',
    'scheme_uri',
    'scheme_type',
    'citation_label',
    'citation_label_parts',
    'source',
    'resource_type_general',
    'position',
])]
class RelatedIdentifier extends Model
{
    /** @use HasFactory<Factory<static>> */
    use HasFactory;

    /**
     * Upper bound advertised to form requests for manual citation labels.
     *
     * The backing column uses MEDIUMTEXT so this character limit remains safe
     * under utf8mb4 multibyte storage.
     */
    public const MAX_CITATION_LABEL_CHARACTERS = 65535;

    public const SOURCE_RELATION_SUGGESTION_ASSISTANT = 'relation_suggestion_assistant';

    public const SOURCE_LEGACY_IGSN_DIF = 'legacy_igsn_dif';

    /**
     * Provenance values assigned only by trusted server-side workflows.
     *
     * Requests may carry these values back for existing rows, but storage
     * must never use the client value to assign provenance.
     *
     * @var list<string>
     */
    public const INTERNAL_SOURCES = [
        self::SOURCE_RELATION_SUGGESTION_ASSISTANT,
        self::SOURCE_LEGACY_IGSN_DIF,
    ];

    protected $casts = [
        'position' => 'integer',
        'citation_label_parts' => 'array',
    ];

    /**
     * Bidirectional relation type pairs.
     *
     * @var array<string, string>
     */
    public const BIDIRECTIONAL_PAIRS = [
        'Cites' => 'IsCitedBy',
        'IsCitedBy' => 'Cites',
        'References' => 'IsReferencedBy',
        'IsReferencedBy' => 'References',
        'Documents' => 'IsDocumentedBy',
        'IsDocumentedBy' => 'Documents',
        'Describes' => 'IsDescribedBy',
        'IsDescribedBy' => 'Describes',
        'IsNewVersionOf' => 'IsPreviousVersionOf',
        'IsPreviousVersionOf' => 'IsNewVersionOf',
        'HasVersion' => 'IsVersionOf',
        'IsVersionOf' => 'HasVersion',
        'Continues' => 'IsContinuedBy',
        'IsContinuedBy' => 'Continues',
        'Obsoletes' => 'IsObsoletedBy',
        'IsObsoletedBy' => 'Obsoletes',
        'IsVariantFormOf' => 'IsOriginalFormOf',
        'IsOriginalFormOf' => 'IsVariantFormOf',
        'HasPart' => 'IsPartOf',
        'IsPartOf' => 'HasPart',
        'Compiles' => 'IsCompiledBy',
        'IsCompiledBy' => 'Compiles',
        'IsSourceOf' => 'IsDerivedFrom',
        'IsDerivedFrom' => 'IsSourceOf',
        'IsSupplementTo' => 'IsSupplementedBy',
        'IsSupplementedBy' => 'IsSupplementTo',
        'Requires' => 'IsRequiredBy',
        'IsRequiredBy' => 'Requires',
        'HasMetadata' => 'IsMetadataFor',
        'IsMetadataFor' => 'HasMetadata',
        'Reviews' => 'IsReviewedBy',
        'IsReviewedBy' => 'Reviews',
        'Collects' => 'IsCollectedBy',
        'IsCollectedBy' => 'Collects',
        'Other' => 'Other',
    ];

    public function isRepositoryCuration(): bool
    {
        return $this->source === self::SOURCE_RELATION_SUGGESTION_ASSISTANT;
    }

    /**
     * A curator still has to choose the identifier type. DataCite requires one,
     * so the entry is neither exported nor shown publicly until then.
     */
    public function isIncomplete(): bool
    {
        return $this->identifier_type_id === null;
    }

    /**
     * A research project link: a RAiD the Resource IsPartOf.
     */
    public function isRaidProject(): bool
    {
        return $this->identifierType?->slug === 'RAiD'
            && $this->relationType->slug === 'IsPartOf';
    }

    /** @return BelongsTo<Resource, static> */
    public function resource(): BelongsTo
    {
        /** @var BelongsTo<Resource, static> $relation */
        $relation = $this->belongsTo(Resource::class);

        return $relation;
    }

    /** @return BelongsTo<IdentifierType, static> */
    public function identifierType(): BelongsTo
    {
        /** @var BelongsTo<IdentifierType, static> $relation */
        $relation = $this->belongsTo(IdentifierType::class, 'identifier_type_id');

        return $relation;
    }

    /** @return BelongsTo<RelationType, static> */
    public function relationType(): BelongsTo
    {
        /** @var BelongsTo<RelationType, static> $relation */
        $relation = $this->belongsTo(RelationType::class);

        return $relation;
    }

    /**
     * Get the opposite relation type for bidirectional pairs.
     */
    public static function getOppositeRelationType(string $relationType): ?string
    {
        return self::BIDIRECTIONAL_PAIRS[$relationType] ?? null;
    }
}
