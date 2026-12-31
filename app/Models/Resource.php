<?php

declare(strict_types=1);

namespace App\Models;

use App\Enums\AccessLevel;
use App\Enums\ResourceWorkflowStatus;
use App\Services\DataCitePayloadService;
use App\Services\EmbargoService;
use App\Support\IgsnCsvDataCiteMapping;
use App\Support\IgsnIdentifier;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Support\Carbon;

/**
 * Resource Model (DataCite Metadata)
 *
 * Central entity representing a research dataset with DataCite metadata.
 *
 * @property int $id
 * @property string|null $doi
 * @property int|null $publication_year
 * @property int|null $resource_type_id
 * @property string|null $version
 * @property int|null $language_id
 * @property int|null $publisher_id
 * @property int|null $community_id
 * @property int|null $created_by_user_id
 * @property int|null $updated_by_user_id
 * @property string|null $legacy_source
 * @property int|null $legacy_source_id
 * @property string|null $legacy_source_status
 * @property Carbon|null $legacy_description_breaks_normalized_at
 * @property Carbon|null $embargo_registration_started_at
 * @property string|null $embargo_registration_prefix
 * @property string|null $embargo_registration_access_level
 * @property bool $data_embargo_sync_pending
 * @property bool $force_review_status
 * @property ResourceWorkflowStatus|null $workflow_status_override
 * @property AccessLevel|null $access_level
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 * @property-read ResourceType|null $resourceType
 * @property-read Language|null $language
 * @property-read Publisher|null $publisher
 * @property-read User|null $createdBy
 * @property-read User|null $updatedBy
 * @property-read ResourceDoiPublication|null $latestDoiPublication
 * @property-read LandingPage|null $landingPage
 * @property-read ResourceAssessment|null $resourceAssessment
 * @property-read IgsnMetadata|null $igsnMetadata
 * @property-read Collection<int, Title> $titles
 * @property-read Collection<int, ResourceCreator> $creators
 * @property-read Collection<int, ResourceContributor> $contributors
 * @property-read Collection<int, Description> $descriptions
 * @property-read Collection<int, Subject> $subjects
 * @property-read Collection<int, ResourceDate> $dates
 * @property-read Collection<int, GeoLocation> $geoLocations
 * @property-read Collection<int, RelatedIdentifier> $relatedIdentifiers
 * @property-read Collection<int, RelatedIdentifier> $incompleteRelatedIdentifiers
 * @property-read Collection<int, RelatedItem> $relatedItems
 * @property-read Collection<int, FundingReference> $fundingReferences
 * @property-read Collection<int, Right> $rights
 * @property-read Collection<int, Size> $sizes
 * @property-read Collection<int, Format> $formats
 * @property-read Collection<int, IgsnClassification> $igsnClassifications
 * @property-read Collection<int, IgsnGeologicalAge> $igsnGeologicalAges
 * @property-read Collection<int, IgsnGeologicalUnit> $igsnGeologicalUnits
 * @property-read Collection<int, IgsnOperator> $igsnOperators
 * @property-read Collection<int, IgsnMethod> $igsnMethods
 * @property-read Collection<int, IgsnMeasurement> $igsnMeasurements
 * @property-read Collection<int, IgsnMetadataValue> $igsnMetadataValues
 * @property-read Collection<int, AlternateIdentifier> $alternateIdentifiers
 * @property-read Collection<int, ResourceInstrument> $instruments
 * @property-read Community|null $community
 * @property-read ResourceCurationState|null $curationState
 * @property-read Collection<int, ResourceChecklistItem> $checklistItems
 * @property-read Collection<int, User> $curators
 * @property-read Collection<int, ResourceDoiRegistrationEvidence> $registrationEvidence
 * @property-read Collection<int, ResourceReviewLinkDispatch> $reviewDispatches
 *
 * @see https://datacite-metadata-schema.readthedocs.io/en/4.7/
 */
#[Fillable(['doi', 'publication_year', 'resource_type_id', 'version', 'language_id', 'publisher_id', 'community_id', 'created_by_user_id', 'updated_by_user_id', 'legacy_source', 'legacy_source_id', 'legacy_source_status', 'legacy_description_breaks_normalized_at', 'force_review_status', 'workflow_status_override', 'access_level'])]
class Resource extends Model
{
    protected $hidden = ['curationState', 'curation_state', 'checklistItems', 'checklist_items', 'curators', 'registrationEvidence', 'registration_evidence', 'reviewDispatches', 'review_dispatches'];

    /** @return HasOne<ResourceCurationState, $this> */
    public function curationState(): HasOne
    {
        return $this->hasOne(ResourceCurationState::class);
    }

    /** @return HasMany<ResourceChecklistItem, $this> */
    public function checklistItems(): HasMany
    {
        return $this->hasMany(ResourceChecklistItem::class);
    }

    /** @return BelongsToMany<User, $this> */
    public function curators(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'resource_curators');
    }

    /** @return HasMany<ResourceDoiRegistrationEvidence, $this> */
    public function registrationEvidence(): HasMany
    {
        return $this->hasMany(ResourceDoiRegistrationEvidence::class);
    }

    /** @return HasMany<ResourceReviewLinkDispatch, $this> */
    public function reviewDispatches(): HasMany
    {
        return $this->hasMany(ResourceReviewLinkDispatch::class);
    }

    /** @use HasFactory<Factory<static>> */
    use HasFactory;

    protected $casts = [
        'publication_year' => 'integer',
        'legacy_source_id' => 'integer',
        'legacy_description_breaks_normalized_at' => 'datetime',
        'embargo_registration_started_at' => 'datetime',
        'data_embargo_sync_pending' => 'boolean',
        'force_review_status' => 'boolean',
        'workflow_status_override' => ResourceWorkflowStatus::class,
        'access_level' => AccessLevel::class,
    ];

    /**
     * Limit a query to resources that are canonically public in ERNIE.
     *
     * Public metadata includes resources whose primary data is still embargoed.
     * Published records always have a DOI and a published landing page,
     * regardless of metadata completeness or workflow overrides.
     *
     * @param  Builder<static>  $query
     * @return Builder<static>
     */
    public function scopePublished(Builder $query): Builder
    {
        return $query
            ->whereNotNull('doi')
            ->where('doi', '!=', '')
            ->whereHas('landingPage', fn (Builder $landingPageQuery): Builder => $landingPageQuery->where('is_published', true)->where('is_tombstone', false));
    }

    /**
     * Relations that must be eager-loaded for DataCite export/registration.
     *
     * Shared by BatchResourceExportController and BatchResourceRegistrationController
     * so both endpoints preload the same graph and cannot drift apart when new
     * relations are added to the exporters.
     *
     * @var list<string>
     */
    public const DATACITE_EXPORT_RELATIONS = [
        'igsnMetadata',
        'igsnClassifications',
        'landingPage',
        'resourceType',
        'language',
        'publisher',
        'titles.titleType',
        'creators.creatorable',
        'creators.affiliations',
        'contributors.contributorable',
        'contributors.contributorTypes',
        'contributors.affiliations',
        'descriptions.descriptionType',
        'dates.dateType',
        'subjects',
        'geoLocations',
        'rights',
        'relatedIdentifiers.identifierType',
        'relatedIdentifiers.relationType',
        'relatedItems.relationType',
        'relatedItems.titles',
        'relatedItems.creators.affiliations',
        'relatedItems.contributors.affiliations',
        'fundingReferences.funderIdentifierType',
        'alternateIdentifiers',
        'sizes',
        'formats',
    ];

    // =========================================================================
    // Lookup Table Relations
    // =========================================================================

    /** @return BelongsTo<ResourceType, static> */
    public function resourceType(): BelongsTo
    {
        /** @var BelongsTo<ResourceType, static> $relation */
        $relation = $this->belongsTo(ResourceType::class);

        return $relation;
    }

    /** @return BelongsTo<Language, static> */
    public function language(): BelongsTo
    {
        /** @var BelongsTo<Language, static> $relation */
        $relation = $this->belongsTo(Language::class);

        return $relation;
    }

    /** @return BelongsTo<Publisher, static> */
    public function publisher(): BelongsTo
    {
        /** @var BelongsTo<Publisher, static> $relation */
        $relation = $this->belongsTo(Publisher::class);

        return $relation;
    }

    // =========================================================================
    // DataCite Property Relations (HasMany)
    // =========================================================================

    /** @return HasMany<Title, static> */
    public function titles(): HasMany
    {
        /** @var HasMany<Title, static> $relation */
        $relation = $this->hasMany(Title::class);

        return $relation;
    }

    /** @return HasMany<ResourceCreator, static> */
    public function creators(): HasMany
    {
        /** @var HasMany<ResourceCreator, static> $relation */
        $relation = $this->hasMany(ResourceCreator::class)->orderBy('position');

        return $relation;
    }

    /** @return HasMany<ResourceContributor, static> */
    public function contributors(): HasMany
    {
        /** @var HasMany<ResourceContributor, static> $relation */
        $relation = $this->hasMany(ResourceContributor::class)->orderBy('position');

        return $relation;
    }

    /** @return HasMany<Description, static> */
    public function descriptions(): HasMany
    {
        /** @var HasMany<Description, static> $relation */
        $relation = $this->hasMany(Description::class)->orderBy('id');

        return $relation;
    }

    /** @return HasMany<Subject, static> */
    public function subjects(): HasMany
    {
        /** @var HasMany<Subject, static> $relation */
        $relation = $this->hasMany(Subject::class);

        return $relation;
    }

    /** @return HasMany<ResourceDate, static> */
    public function dates(): HasMany
    {
        /** @var HasMany<ResourceDate, static> $relation */
        $relation = $this->hasMany(ResourceDate::class);

        return $relation;
    }

    /** @return HasMany<GeoLocation, static> */
    public function geoLocations(): HasMany
    {
        /** @var HasMany<GeoLocation, static> $relation */
        $relation = $this->hasMany(GeoLocation::class)
            ->orderBy('position')
            ->orderBy('id');

        return $relation;
    }

    /** @return HasMany<RelatedIdentifier, static> */
    public function relatedIdentifiers(): HasMany
    {
        /** @var HasMany<RelatedIdentifier, static> $relation */
        $relation = $this->hasMany(RelatedIdentifier::class)->orderBy('position');

        return $relation;
    }

    /**
     * Imported related identifiers for which a curator still has to choose a type.
     *
     * @return HasMany<RelatedIdentifier, static>
     */
    public function incompleteRelatedIdentifiers(): HasMany
    {
        return $this->relatedIdentifiers()->whereNull('identifier_type_id');
    }

    /** @return HasMany<RelatedItem, static> */
    public function relatedItems(): HasMany
    {
        /** @var HasMany<RelatedItem, static> $relation */
        $relation = $this->hasMany(RelatedItem::class)->orderBy('position');

        return $relation;
    }

    /** @return HasMany<FundingReference, static> */
    public function fundingReferences(): HasMany
    {
        /** @var HasMany<FundingReference, static> $relation */
        $relation = $this->hasMany(FundingReference::class);

        return $relation;
    }

    /** @return HasMany<ResourceInstrument, static> */
    public function instruments(): HasMany
    {
        /** @var HasMany<ResourceInstrument, static> $relation */
        $relation = $this->hasMany(ResourceInstrument::class)->orderBy('position');

        return $relation;
    }

    /** @return HasMany<ResourceRight, static> */
    public function resourceRights(): HasMany
    {
        /** @var HasMany<ResourceRight, static> $relation */
        $relation = $this->hasMany(ResourceRight::class);

        return $relation;
    }

    /** @return BelongsToMany<Right, static> */
    public function rights(): BelongsToMany
    {
        /** @var BelongsToMany<Right, static> $relation */
        $relation = $this->belongsToMany(Right::class, 'resource_rights', 'resource_id', 'rights_id')
            ->using(ResourceRightPivot::class)
            ->withPivot([
                'rights_text',
                'rights_uri',
                'rights_identifier',
                'rights_identifier_scheme',
                'scheme_uri',
                'language',
                'source',
            ])
            ->withTimestamps();

        return $relation;
    }

    /** @return BelongsTo<Community, static> */
    public function community(): BelongsTo
    {
        /** @var BelongsTo<Community, static> $relation */
        $relation = $this->belongsTo(Community::class);

        return $relation;
    }

    /** @return HasMany<Size, static> */
    public function sizes(): HasMany
    {
        /** @var HasMany<Size, static> $relation */
        $relation = $this->hasMany(Size::class);

        return $relation;
    }

    /** @return HasMany<Format, static> */
    public function formats(): HasMany
    {
        /** @var HasMany<Format, static> $relation */
        $relation = $this->hasMany(Format::class);

        return $relation;
    }

    // =========================================================================
    // IGSN Relations (Physical Samples)
    // =========================================================================

    /** @return HasOne<IgsnMetadata, static> */
    public function igsnMetadata(): HasOne
    {
        /** @var HasOne<IgsnMetadata, static> $relation */
        $relation = $this->hasOne(IgsnMetadata::class);

        return $relation;
    }

    /** @return HasMany<IgsnClassification, static> */
    public function igsnClassifications(): HasMany
    {
        /** @var HasMany<IgsnClassification, static> $relation */
        $relation = $this->hasMany(IgsnClassification::class)->orderBy('position');

        return $relation;
    }

    /** @return HasMany<IgsnGeologicalAge, static> */
    public function igsnGeologicalAges(): HasMany
    {
        /** @var HasMany<IgsnGeologicalAge, static> $relation */
        $relation = $this->hasMany(IgsnGeologicalAge::class)->orderBy('position');

        return $relation;
    }

    /** @return HasMany<IgsnGeologicalUnit, static> */
    public function igsnGeologicalUnits(): HasMany
    {
        /** @var HasMany<IgsnGeologicalUnit, static> $relation */
        $relation = $this->hasMany(IgsnGeologicalUnit::class)->orderBy('position');

        return $relation;
    }

    /** @return HasMany<IgsnOperator, static> */
    public function igsnOperators(): HasMany
    {
        /** @var HasMany<IgsnOperator, static> $relation */
        $relation = $this->hasMany(IgsnOperator::class)->orderBy('position');

        return $relation;
    }

    /** @return HasMany<IgsnMethod, static> */
    public function igsnMethods(): HasMany
    {
        /** @var HasMany<IgsnMethod, static> $relation */
        $relation = $this->hasMany(IgsnMethod::class)->orderBy('position');

        return $relation;
    }

    /** @return HasMany<IgsnMeasurement, static> */
    public function igsnMeasurements(): HasMany
    {
        /** @var HasMany<IgsnMeasurement, static> $relation */
        $relation = $this->hasMany(IgsnMeasurement::class)->orderBy('type')->orderBy('position');

        return $relation;
    }

    /** @return HasMany<IgsnMetadataValue, static> */
    public function igsnMetadataValues(): HasMany
    {
        /** @var HasMany<IgsnMetadataValue, static> $relation */
        $relation = $this->hasMany(IgsnMetadataValue::class)->orderBy('type')->orderBy('position');

        return $relation;
    }

    /**
     * Get alternate identifiers for this resource.
     *
     * Used for IGSN resources to store:
     * - 'name' field with type "Local accession number"
     * - 'sample_other_names' field with type "Local sample name"
     *
     * @return HasMany<AlternateIdentifier, static>
     *
     * @see https://github.com/McNamara84/ernie/issues/465
     */
    public function alternateIdentifiers(): HasMany
    {
        /** @var HasMany<AlternateIdentifier, static> $relation */
        $relation = $this->hasMany(AlternateIdentifier::class)->orderBy('position');

        return $relation;
    }

    // =========================================================================
    // User Relations
    // =========================================================================

    /** @return BelongsTo<User, static> */
    public function createdBy(): BelongsTo
    {
        /** @var BelongsTo<User, static> $relation */
        $relation = $this->belongsTo(User::class, 'created_by_user_id');

        return $relation;
    }

    /** @return BelongsTo<User, static> */
    public function updatedBy(): BelongsTo
    {
        /** @var BelongsTo<User, static> $relation */
        $relation = $this->belongsTo(User::class, 'updated_by_user_id');

        return $relation;
    }

    /** @return HasOne<ResourceDoiPublication, $this> */
    public function latestDoiPublication(): HasOne
    {
        return $this->hasOne(ResourceDoiPublication::class)->latestOfMany();
    }

    /** @return HasMany<ResourceDoiPublication, $this> */
    public function successfulDoiPublications(): HasMany
    {
        return $this->hasMany(ResourceDoiPublication::class)->where('status', 'succeeded')->where('test_mode', false);
    }

    /** @return HasOne<LandingPage, static> */
    public function landingPage(): HasOne
    {
        /** @var HasOne<LandingPage, static> $relation */
        $relation = $this->hasOne(LandingPage::class);

        return $relation;
    }

    /** @return HasOne<ResourceAssessment, static> */
    public function resourceAssessment(): HasOne
    {
        /** @var HasOne<ResourceAssessment, static> $relation */
        $relation = $this->hasOne(ResourceAssessment::class);

        return $relation;
    }

    /** @return HasOne<ResourceAssessmentRefresh, static> */
    public function resourceAssessmentRefresh(): HasOne
    {
        /** @var HasOne<ResourceAssessmentRefresh, static> $relation */
        $relation = $this->hasOne(ResourceAssessmentRefresh::class);

        return $relation;
    }

    // =========================================================================
    // Helper Methods
    // =========================================================================

    /**
     * Get the main title.
     *
     * Main titles are identified by having a TitleType with slug 'MainTitle'.
     * In DataCite XML, MainTitle has no titleType attribute, but in the database
     * it's always stored with a reference to the MainTitle TitleType record.
     */
    public function getMainTitleAttribute(): ?string
    {
        $this->loadMissing('titles.titleType');
        $mainTitle = $this->titles->first(fn (Title $t) => $t->isMainTitle());

        return $mainTitle?->value;
    }

    /**
     * Get all free-text subjects.
     *
     * @return Collection<int, Subject>
     */
    public function getFreeTextSubjectsAttribute(): Collection
    {
        return $this->subjects->filter(fn (Subject $s) => $s->isFreeText());
    }

    /**
     * Get all controlled vocabulary subjects.
     *
     * @return Collection<int, Subject>
     */
    public function getControlledSubjectsAttribute(): Collection
    {
        return $this->subjects->filter(fn (Subject $s) => $s->isControlled());
    }

    /**
     * Get temporal coverage dates (dateType = 'Collected').
     *
     * @return Collection<int, ResourceDate>
     */
    public function getTemporalCoverageAttribute(): Collection
    {
        return $this->dates->filter(fn (ResourceDate $d) => $d->isCollected());
    }

    // =========================================================================
    // Scopes
    // =========================================================================

    /**
     * Scope query to only include IGSN resources (Physical Objects).
     *
     * @param  Builder<static>  $query
     * @return Builder<static>
     */
    public function scopeIgsns(Builder $query): Builder
    {
        return $query->whereHas('resourceType', fn (Builder $q) => $q->where('slug', 'physical-object'));
    }

    /**
     * Check if this resource is an IGSN (Physical Object).
     */
    public function isIgsn(): bool
    {
        $this->loadMissing('resourceType');

        return $this->resourceType?->slug === 'physical-object';
    }

    /** Older core sections use the generic description groups and labels. */
    public function hasCoreSectionCsvDescriptions(): bool
    {
        $metadata = $this->igsnMetadata;

        return $metadata !== null && ($metadata->description_json['core_section_csv'] ?? false) === true
            && IgsnCsvDataCiteMapping::isCoreSection($metadata->sample_type) && $this->isIgsn();
    }

    /** Internal landing-page routes require a complete DOI, even before a CSV sample is registered. */
    public function doiForLandingPage(): ?string
    {
        if ($this->doi !== null && IgsnIdentifier::isValidHandle($this->doi) && $this->igsnMetadata !== null) {
            return IgsnIdentifier::forRegistration($this->doi);
        }

        return $this->doi;
    }

    /** A route prefix and a simulated registration do not establish DOI assignment. */
    public function assignedIgsnDoi(): ?string
    {
        $doi = IgsnIdentifier::completeDoi($this->doi);
        $proof = $this->igsnMetadata?->publication_check;
        $candidate = IgsnIdentifier::completeDoi(IgsnIdentifier::forRegistration((string) $this->doi));
        if ($candidate !== null && strcasecmp((string) ($proof['doi'] ?? ''), $candidate) === 0) {
            if (in_array($proof['state'] ?? '', ['registered', 'findable'], true)) {
                return $candidate;
            }
            if (($proof['owned'] ?? false) && in_array($proof['state'] ?? '', ['draft', 'missing'], true) && ! $this->igsnMetadata->isRegistered()) {
                return null;
            }
        }
        if ($doi === null) {
            return null;
        }

        $metadata = $this->igsnMetadata;
        if ($metadata === null || ($metadata->isRegistered() && ($proof === null || strcasecmp((string) ($proof['doi'] ?? ''), $doi) === 0))) {
            return $doi;
        }
        if ($metadata->csv_filename === null && $metadata->simulated_registered_at === null
            && ! $metadata->registration_needs_verification && $metadata->publication_check === null) {
            return $doi;
        }

        return $this->hasSuccessfulPublicationFor($doi) ? $doi : null;
    }

    public function hasSuccessfulPublicationFor(string $doi): bool
    {
        return $this->relationLoaded('successfulDoiPublications')
            ? $this->successfulDoiPublications->contains(fn (ResourceDoiPublication $publication): bool => strcasecmp((string) $publication->doi, $doi) === 0)
            : $this->successfulDoiPublications()->whereRaw('LOWER(doi) = ?', [strtolower($doi)])->exists();
    }

    public function needsVerifiedIgsnPublicationYear(string $doi): bool
    {
        return $this->igsnMetadata?->csv_filename !== null && ! $this->hasSuccessfulPublicationFor($doi);
    }

    public function needsHistoricalIgsnVerification(): bool
    {
        return $this->igsnMetadata?->registration_needs_verification === true && ! $this->needsIgsnReconciliation();
    }

    public function needsIgsnReconciliation(): bool
    {
        $attempt = $this->latestDoiPublication;

        return $attempt?->operation === 'igsn_publication' && in_array($attempt->status, ['remote_write_started', 'pending_reconciliation'], true);
    }

    public function hasConfirmedIgsnRegistration(): bool
    {
        $metadata = $this->igsnMetadata;
        if ($metadata === null || $this->needsIgsnReconciliation()) {
            return false;
        }
        if ($metadata->isRegistered()) {
            return true;
        }
        $doi = IgsnIdentifier::forRegistration((string) $this->doi);

        return $metadata->hasRegistrationCheckFor($doi, owned: true) || $this->hasSuccessfulPublicationFor($doi);
    }

    /**
     * @param  Builder<static>  $query
     * @return Builder<static>
     */
    public function scopeForDataCiteDoi(Builder $query, string $doi, ?string $igsnPrefix = null): Builder
    {
        $handle = $igsnPrefix ? IgsnIdentifier::handleFromDoi($doi, $igsnPrefix) : null;

        return $query->where(function (Builder $matches) use ($doi, $handle): void {
            $matches->whereRaw('LOWER(doi) = ?', [strtolower(trim($doi))]);
            if ($handle !== null) {
                $matches->orWhere(fn (Builder $sample) => $sample->whereRaw('LOWER(doi) = ?', [strtolower($handle)])->whereHas('igsnMetadata'));
            }
        });
    }

    /**
     * Check whether this resource has all mandatory DataCite fields filled (Issue #548).
     *
     * Mandatory fields: Main Title, Publication Year, Resource Type,
     * at least one Creator, at least one License, an access level, and an Abstract
     * description. Embargoed resources additionally require an Available date.
     * Every related identifier also needs a type, because entries without one
     * cannot be exported or registered.
     *
     * Expects that titles, creators, rights, descriptions, and incompleteRelatedIdentifiers
     * relations are already eager loaded.
     */
    public function isComplete(): bool
    {
        $hasMainTitle = $this->titles->contains(
            fn (Title $title): bool => $title->isMainTitle() && trim($title->value) !== ''
        );

        if (! $hasMainTitle) {
            return false;
        }

        if ($this->publication_year === null) {
            return false;
        }

        if ($this->resource_type_id === null) {
            return false;
        }

        if ($this->creators->isEmpty()) {
            return false;
        }

        if ($this->rights->isEmpty()) {
            return false;
        }

        if ($this->access_level === null) {
            return false;
        }

        if ($this->access_level === AccessLevel::EMBARGOED) {
            if (app(EmbargoService::class)->availableDate($this) === null) {
                return false;
            }
        }

        $hasAbstract = $this->descriptions->contains(
            fn (Description $description): bool => $description->isAbstract() && trim($description->value) !== ''
        );

        return $hasAbstract && $this->incompleteRelatedIdentifiers->isEmpty();
    }

    /** The public target is independent of the host serving the curator's request. */
    public function igsnPublicationTarget(): ?string
    {
        $page = $this->landingPage;
        if ($page === null || ! $page->is_published || $page->is_tombstone) {
            return null;
        }

        return $page->isExternal() ? $page->external_url : rtrim((string) config('app.url'), '/').$page->getPublicPath();
    }

    public function igsnPublicationFingerprint(): string
    {
        return hash('sha256', json_encode([strtolower(IgsnIdentifier::forRegistration((string) $this->doi)),
            $this->landingPage?->id, $this->landingPage?->published_at?->toISOString(), $this->igsnPublicationTarget()], JSON_THROW_ON_ERROR));
    }

    public function workflowMetadataComplete(): bool
    {
        return $this->isIgsn()
            ? $this->igsnMetadata !== null && $this->incompleteRelatedIdentifiers->isEmpty()
                && app(DataCitePayloadService::class)->completeIgsnMetadata($this)
            : $this->isComplete();
    }

    /**
     * Determine the publication status of this resource (Issue #548).
     *
     * Status precedence:
     * 1. An active tombstone is dead, regardless of completeness or workflow overrides.
     *    IGSNs require a current production publication check. Other DOIs with a
     *    published landing page are published or under data embargo.
     * 2. A draft chosen with the review switch stays draft until the switch is
     *    turned on again.
     * 3. Explicit legacy review overrides select review. A manual review on a
     *    complete draft preview can take precedence over an explicit draft.
     * 4. A resource missing any mandatory field is draft.
     * 5. A complete resource with a DOI and an unpublished landing page is review.
     * 6. Every other complete resource is in curation.
     */
    public function publicStatus(): string
    {
        $isIgsn = $this->isIgsn();
        if (! $isIgsn && $this->landingPage?->is_tombstone) {
            return 'dead';
        }

        if ($isIgsn) {
            $check = $this->igsnMetadata?->publication_check;
            if (($check['result'] ?? null) === 'published'
                && ($check['environment'] ?? null) === 'production'
                && ($check['state'] ?? null) === 'findable'
                && $this->igsnPublicationTarget() !== null
                && ($check['fingerprint'] ?? null) === $this->igsnPublicationFingerprint()) {
                return 'published';
            }
        }

        if (! $isIgsn && $this->doi && $this->landingPage?->is_published) {
            return app(EmbargoService::class)->isEmbargoed($this) ? 'embargo' : 'published';
        }

        if ($this->landingPage?->manual_draft && $this->landingPage->hasDraftPreview()) {
            return 'draft';
        }

        if ($this->workflow_status_override === ResourceWorkflowStatus::REVIEW || $this->force_review_status) {
            return 'review';
        }

        $manualReview = $this->landingPage?->manual_review && $this->landingPage->hasDraftPreview();
        if ($this->workflow_status_override === ResourceWorkflowStatus::DRAFT && ! $manualReview) {
            return 'draft';
        }

        if (! $this->workflowMetadataComplete()) {
            return 'draft';
        }

        if ($manualReview) {
            return 'review';
        }
        if ($this->landingPage !== null) {
            $assigned = $isIgsn ? $this->landingPage->isDraft() && $this->assignedIgsnDoi() !== null : (bool) $this->doi;
            if ($assigned) {
                return 'review';
            }
        }

        return 'curation';
    }
}
