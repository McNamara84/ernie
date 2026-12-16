<?php

declare(strict_types=1);

namespace App\Models;

use App\Support\IgsnCsvDataCiteMapping;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Table;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Storage;

/**
 * IGSN Metadata Model
 *
 * Stores IGSN-specific metadata for physical samples that extends
 * the standard DataCite Resource schema. Has a 1:1 relationship with Resource.
 *
 * Supports hierarchical parent-child relationships:
 * - Borehole (parent)
 *   - Core Section (child of borehole)
 *     - Sample (child of core section)
 *
 * @property int $id
 * @property int $resource_id
 * @property int|null $parent_resource_id
 * @property string|null $sample_type
 * @property string|null $material
 * @property bool $is_private CSV value retained for future use. It has no effect on visibility.
 * @property string|null $depth_min
 * @property string|null $depth_max
 * @property string|null $depth_scale
 * @property string|null $sample_purpose
 * @property string|null $collection_method
 * @property string|null $collection_method_description
 * @property string|null $collection_date_precision
 * @property string|null $cruise_field_program
 * @property string|null $platform_type
 * @property string|null $platform_name
 * @property string|null $platform_description
 * @property string|null $current_archive
 * @property string|null $current_archive_contact
 * @property string|null $original_archive
 * @property string|null $original_archive_contact
 * @property string|null $sample_access
 * @property string|null $operator
 * @property string|null $coordinate_system
 * @property string|null $user_code
 * @property array<mixed>|null $description_json
 * @property array{subjects: list<CsvSubject>}|null $datacite_csv_metadata
 * @property array<string, mixed>|null $collector
 * @property string|null $sample_image_source_url
 * @property string|null $sample_image_external_url
 * @property string|null $sample_image_storage_path
 * @property string|null $sample_image_mime_type
 * @property int|null $sample_image_size
 * @property Carbon|null $simulated_registered_at
 * @property bool $registration_needs_verification
 * @property array<string, mixed>|null $publication_last_attempt
 * @property array<string, mixed>|null $publication_check
 * @property string $upload_status
 * @property string|null $upload_error_message
 * @property string|null $csv_filename
 * @property int|null $csv_row_number
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 * @property-read Resource $resource
 * @property-read Resource|null $parentResource
 * @property-read Collection<int, IgsnMetadata> $children
 *
 * @phpstan-import-type CsvSubject from IgsnCsvDataCiteMapping
 */
#[Fillable([
    'resource_id', 'parent_resource_id', 'sample_type', 'material', 'is_private',
    'depth_min', 'depth_max', 'depth_scale', 'sample_purpose',
    'collection_method', 'collection_method_description', 'collection_date_precision',
    'cruise_field_program', 'platform_type', 'platform_name', 'platform_description',
    'current_archive', 'current_archive_contact', 'original_archive', 'original_archive_contact', 'sample_access', 'operator',
    'coordinate_system', 'user_code', 'description_json', 'datacite_csv_metadata', 'collector',
    'sample_image_source_url', 'sample_image_external_url', 'sample_image_storage_path',
    'sample_image_mime_type', 'sample_image_size',
    'registration_needs_verification', 'simulated_registered_at', 'upload_status', 'upload_error_message', 'csv_filename', 'csv_row_number',
])]
#[Table('igsn_metadata')]
class IgsnMetadata extends Model
{
    protected $hidden = ['collector', 'datacite_csv_metadata', 'publication_check', 'publication_last_attempt', 'registration_needs_verification', 'legacy_unverified_pending'];

    /**
     * The attributes that should be cast.
     *
     * @var array<string, string>
     */
    protected $casts = [
        'simulated_registered_at' => 'datetime',
        'publication_check' => 'array',
        'publication_last_attempt' => 'array',
        'registration_needs_verification' => 'boolean',
        'is_private' => 'boolean',
        'depth_min' => 'decimal:2',
        'depth_max' => 'decimal:2',
        'description_json' => 'array',
        'datacite_csv_metadata' => 'array',
        'collector' => 'array',
        'csv_row_number' => 'integer',
        'sample_image_size' => 'integer',
    ];

    /**
     * Valid upload status values.
     */
    public const STATUS_PENDING = 'pending';

    public const STATUS_UPLOADED = 'uploaded';

    public const STATUS_VALIDATING = 'validating';

    public const STATUS_VALIDATED = 'validated';

    public const STATUS_REGISTERING = 'registering';

    public const STATUS_REGISTERED = 'registered';

    public const STATUS_ERROR = 'error';

    /** A storage-only update leaves listings and published metadata unchanged. */
    public function onlyPrivateFlagChanged(): bool
    {
        return $this->wasChanged('is_private')
            && array_diff(array_keys($this->getChanges()), ['is_private', 'updated_at']) === [];
    }

    /**
     * Get the resource that owns this metadata.
     *
     * @return BelongsTo<Resource, static>
     */
    public function resource(): BelongsTo
    {
        /** @var BelongsTo<Resource, static> $relation */
        $relation = $this->belongsTo(Resource::class);

        return $relation;
    }

    /**
     * Get the parent resource (for hierarchical IGSNs).
     *
     * @return BelongsTo<Resource, static>
     */
    public function parentResource(): BelongsTo
    {
        /** @var BelongsTo<Resource, static> $relation */
        $relation = $this->belongsTo(Resource::class, 'parent_resource_id');

        return $relation;
    }

    /**
     * Get the child IGSN metadata records.
     *
     * @return HasMany<IgsnMetadata, static>
     */
    public function children(): HasMany
    {
        /** @var HasMany<IgsnMetadata, static> $relation */
        $relation = $this->hasMany(IgsnMetadata::class, 'parent_resource_id', 'resource_id');

        return $relation;
    }

    /**
     * Check if this IGSN has a parent.
     */
    public function hasParent(): bool
    {
        return $this->parent_resource_id !== null;
    }

    /**
     * Check if this IGSN has children.
     */
    public function hasChildren(): bool
    {
        return $this->children()->exists();
    }

    /**
     * Check if this IGSN is a root (no parent).
     */
    public function isRoot(): bool
    {
        return $this->parent_resource_id === null;
    }

    /**
     * Check if the upload has an error status.
     */
    public function hasError(): bool
    {
        return $this->upload_status === self::STATUS_ERROR;
    }

    /**
     * Check if the IGSN is registered.
     */
    public function isRegistered(): bool
    {
        return ! $this->registration_needs_verification && $this->upload_status === self::STATUS_REGISTERED;
    }

    public function hasRegistrationCheckFor(string $doi, bool $owned): bool
    {
        $check = $this->publication_check;

        return ($check['environment'] ?? null) === 'production' && ($check['owned'] ?? null) === $owned
            && $doi !== '' && is_string($check['doi'] ?? null) && strcasecmp($check['doi'], $doi) === 0
            && in_array($check['state'] ?? null, ['registered', 'findable'], true);
    }

    public function verifiedPublicationYearFor(string $doi): ?int
    {
        if (! $this->hasRegistrationCheckFor($doi, owned: true)) {
            return null;
        }

        $year = $this->publication_check['publication_year'] ?? null;

        return is_int($year) && $year >= 1000 && $year <= 9999 ? $year : null;
    }

    public function setRegistrationNeedsVerificationAttribute(bool $value): void
    {
        $this->attributes['registration_needs_verification'] = $value;
        // A live decision supersedes the pending verification recorded by the legacy backfill.
        if (! empty($this->attributes['legacy_unverified_pending'])) {
            $this->attributes['legacy_unverified_pending'] = false;
        }
    }

    /** @param array<string, mixed> $check */
    public function recordPublicationCheck(array $check): void
    {
        $this->publication_last_attempt = $check;
        if ($check['result'] === 'retry') {
            return;
        }

        $this->publication_check = $check;
        if ($check['owned'] ?? false) {
            $registered = in_array($check['state'], ['registered', 'findable'], true);
            if ($registered || $this->registration_needs_verification || $this->isRegistered()) {
                $this->upload_status = $registered ? self::STATUS_REGISTERED : self::STATUS_UPLOADED;
            }
            $this->registration_needs_verification = false;
        }
    }

    public function unresolvedCollectorName(): ?string
    {
        $name = $this->collector['name'] ?? null;

        return isset($this->collector['type']) || ! is_string($name) || trim($name) === '' ? null : $name;
    }

    public function registrationOperation(): string
    {
        return match (true) {
            $this->registration_needs_verification => 'verify',
            $this->isRegistered() => 'update',
            default => 'register',
        };
    }

    /**
     * Mark the upload as having an error.
     */
    public function markAsError(string $message, bool $metadataUpdate = false): void
    {
        $this->update([
            'upload_status' => $metadataUpdate ? self::STATUS_REGISTERED : self::STATUS_ERROR,
            'upload_error_message' => $message,
        ]);
    }

    /**
     * Get all valid status values.
     *
     * @return list<string>
     */
    public static function getValidStatuses(): array
    {
        return [
            self::STATUS_PENDING,
            self::STATUS_UPLOADED,
            self::STATUS_VALIDATING,
            self::STATUS_VALIDATED,
            self::STATUS_REGISTERING,
            self::STATUS_REGISTERED,
            self::STATUS_ERROR,
        ];
    }

    /**
     * Update the upload status.
     *
     * @throws \InvalidArgumentException If the status is not a valid status constant
     */
    public function updateStatus(string $status): void
    {
        if (! in_array($status, self::getValidStatuses(), true)) {
            throw new \InvalidArgumentException(
                "Invalid status '{$status}'. Valid statuses are: ".implode(', ', self::getValidStatuses())
            );
        }

        $this->update([
            'upload_status' => $status,
            'registration_needs_verification' => $status !== self::STATUS_REGISTERED && $this->registration_needs_verification,
            'upload_error_message' => null,
        ]);
    }

    /**
     * Return the only sample-image URL that may be exposed publicly.
     */
    public function sampleImageUrl(): ?string
    {
        if (is_string($this->sample_image_storage_path) && $this->sample_image_storage_path !== '') {
            return Storage::disk((string) config('igsn_images.disk', 'public'))->url($this->sample_image_storage_path);
        }

        return is_string($this->sample_image_external_url) && $this->sample_image_external_url !== ''
            ? $this->sample_image_external_url
            : null;
    }

    public function sampleImageHosting(): ?string
    {
        if (is_string($this->sample_image_storage_path) && $this->sample_image_storage_path !== '') {
            return 'managed';
        }

        return is_string($this->sample_image_external_url) && $this->sample_image_external_url !== ''
            ? 'external'
            : null;
    }
}
