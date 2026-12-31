<?php

declare(strict_types=1);

namespace App\Models;

use App\Enums\TombstoneReason;
use App\Services\SlugGeneratorService;
use App\Services\Usage\CounterTrackingStateService;
use App\Support\IgsnIdentifier;
use App\Support\LandingPageDoiPrefix;
use Database\Factories\LandingPageFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Landing page configuration for a research dataset.
 *
 * @property int $id
 * @property int $resource_id
 * @property bool $manual_review Review chosen with the switch in landing page setup
 * @property bool $manual_draft Draft chosen with the same switch; never true together with manual_review
 * @property string|null $doi_prefix DOI for URL generation (e.g., "10.5880/igets.bu.l1.001"), NULL for drafts
 * @property string $slug URL-friendly title slug (immutable after creation - see note below)
 * @property string $template
 * @property string|null $ftp_url Direct download URL for the dataset files
 * @property string|null $primary_download_label Display label for the primary download button
 * @property int|null $ftp_format_id
 * @property int|null $ftp_size_id
 * @property bool $downloads_unavailable Legacy explicit suppression; effective availability is derived from sources
 * @property int|null $external_domain_id FK to landing_page_domains (only for external landing pages)
 * @property string|null $external_path URL path appended to domain (only for external landing pages)
 * @property bool $is_published
 * @property bool $is_tombstone
 * @property TombstoneReason|null $tombstone_reason
 * @property string|null $tombstone_statement
 * @property Carbon|null $tombstoned_at
 * @property int|null $tombstoned_by_user_id
 * @property int $tombstone_revision
 * @property string|null $preview_token
 * @property Carbon|null $published_at
 * @property int $view_count
 * @property Carbon|null $last_viewed_at
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 * @property-read Resource $resource
 * @property-read string $public_url Full public URL for the landing page
 * @property-read string|null $preview_url Full preview URL with token
 * @property-read string $contact_url Internal contact form URL (computed from internal path)
 * @property-read string $status 'published' or 'draft'
 * @property-read string|null $external_url Composed external URL (domain + path), null for internal pages
 * @property int|null $landing_page_template_id FK to landing_page_templates table
 * @property-read LandingPageDomain|null $externalDomain The domain used for external landing pages
 * @property-read LandingPageTemplate|null $landingPageTemplate The custom template configuration
 *
 * ## Slug Immutability
 *
 * The slug is generated once at creation from the resource's main title and is
 * immutable thereafter. This design decision ensures:
 *
 * 1. **URL Stability**: Published URLs remain valid even if the title is updated
 * 2. **SEO Consistency**: Search engines can index stable URLs
 * 3. **Citation Reliability**: Citations linking to the landing page remain valid
 *
 * If the resource's main title changes significantly after the landing page is
 * created, the slug will no longer reflect the current title. This is intentional
 * to prevent breaking existing links. To update the slug, the landing page must
 * be deleted and recreated (which should only be done if the page hasn't been
 * published or widely shared).
 *
 * ## Performance Considerations
 *
 * The generateSlugFromResource() and getDOIPrefixFromResource() methods are called
 * during the model's boot event. They may trigger additional database queries if
 * the resource relationship is not already loaded. For single creations, this is
 * acceptable (one extra query per creation). For bulk operations, ensure the resource
 * relationship is eager-loaded to avoid N+1 queries:
 *
 * ```php
 * $resources = Resource::with('titles.titleType')->whereIn('id', $ids)->get();
 * foreach ($resources as $resource) {
 *     $landingPage = new LandingPage(['resource_id' => $resource->id]);
 *     $landingPage->setRelation('resource', $resource);
 *     $landingPage->save();
 * }
 * ```
 *
 * ## API Response Structure
 *
 * When serialized (e.g., in JSON API responses), this model includes:
 * - Database columns: id, resource_id, doi_prefix, slug, template, ftp_url, is_published, etc.
 * - Computed accessors: public_url, preview_url, contact_url, status
 *
 * Note: contact_url is NOT a database column. It is a computed accessor that
 * returns public_url + '/contact' for the contact form endpoint.
 *
 * @see LandingPageController::store() for API creation endpoint
 * @see LandingPageController::update() for API update endpoint
 */
#[Fillable(['resource_id', 'doi_prefix', 'slug', 'template', 'landing_page_template_id', 'ftp_url', 'primary_download_label', 'ftp_format_id', 'ftp_size_id', 'downloads_unavailable', 'external_domain_id', 'external_path', 'is_published', 'preview_token', 'published_at', 'view_count', 'last_viewed_at'])]
class LandingPage extends Model
{
    /** @use HasFactory<LandingPageFactory> */
    use HasFactory;

    protected $hidden = ['manual_review', 'manual_draft'];

    /**
     * The attributes that should be cast.
     *
     * @var array<string, string>
     */
    protected $casts = [
        'manual_review' => 'boolean',
        'manual_draft' => 'boolean',
        'is_tombstone' => 'boolean',
        'tombstone_reason' => TombstoneReason::class,
        'tombstoned_at' => 'datetime',
        'tombstone_revision' => 'integer',
        'is_published' => 'boolean',
        'downloads_unavailable' => 'boolean',
        'published_at' => 'datetime',
        'last_viewed_at' => 'datetime',
        'view_count' => 'integer',
    ];

    /**
     * The accessors to append to the model's array form.
     *
     * @var list<string>
     */
    protected $appends = [
        'public_url',
        'preview_url',
        'contact_url',
        'status',
        'external_url',
    ];

    /**
     * Boot the model.
     */
    protected static function boot(): void
    {
        parent::boot();

        static::creating(function (LandingPage $landingPage): void {
            // Generate preview token if not set
            if (empty($landingPage->preview_token)) {
                $landingPage->preview_token = Str::random(64);
            }

            // Generate slug from main title if not set (immutable after creation)
            if (empty($landingPage->slug)) {
                $landingPage->slug = $landingPage->generateSlugFromResource();
            }

            // Capture DOI prefix from resource only if not explicitly provided.
            // We use array_key_exists() instead of isset() because:
            // - isset() returns false for null values, so we couldn't distinguish
            //   between "not provided" and "explicitly set to null"
            // - When factory uses withoutDoi(), doi_prefix is explicitly set to null
            //   and should remain null (draft mode), not be overwritten by resource DOI
            // - When creating normally without specifying doi_prefix, we auto-populate
            //   from the resource's DOI
            if (! array_key_exists('doi_prefix', $landingPage->getAttributes())) {
                $landingPage->doi_prefix = $landingPage->getDOIPrefixFromResource();
            }
        });

        // Enforce slug immutability at the model level.
        // The slug is part of the public URL and must never change after creation
        // to ensure citation stability and SEO consistency.
        // See class docblock for rationale on slug immutability.
        static::updating(function (LandingPage $landingPage): void {
            if ($landingPage->getOriginal('is_tombstone') && ! $landingPage->isDirty('is_tombstone') && $landingPage->isDirty(['template', 'landing_page_template_id', 'external_domain_id', 'external_path', 'is_published', 'ftp_url', 'downloads_unavailable', 'doi_prefix'])) {
                throw ValidationException::withMessages(['landing_page' => 'Restore the tombstone before changing its landing page configuration.']);
            }

            if ($landingPage->isDirty('slug')) {
                throw new \RuntimeException(
                    'Cannot modify landing page slug after creation. '.
                    'Slugs are immutable to ensure URL stability for citations and SEO. '.
                    'To change the URL, delete and recreate the landing page.'
                );
            }
        });
    }

    /**
     * Generate a URL-friendly slug from the associated resource's main title.
     *
     * Performance Note: This method may trigger database queries if relationships
     * are not already loaded. For bulk operations, ensure resources are pre-loaded:
     *
     * ```php
     * $resources = Resource::with('titles.titleType')->whereIn('id', $ids)->get();
     * foreach ($resources as $resource) {
     *     $landingPage = new LandingPage(['resource_id' => $resource->id]);
     *     $landingPage->setRelation('resource', $resource);
     *     $landingPage->save();
     * }
     * ```
     *
     * The method explicitly checks if relationships are loaded before calling
     * loadMissing() to make the N+1 potential more obvious in query logs.
     */
    public function generateSlugFromResource(): string
    {
        // Check if resource relationship is already loaded
        $resource = $this->relationLoaded('resource')
            ? $this->resource
            : Resource::find($this->resource_id);

        // If resource not found, throw an exception.
        // A landing page without a valid resource is invalid data - the foreign key
        // constraint on landing_pages.resource_id enforces this at the database level.
        // Throwing here provides a clear error message rather than silently creating
        // orphaned data that would fail on database insert anyway.
        if (! $resource) {
            throw new \InvalidArgumentException(
                "Cannot generate slug: Resource with ID {$this->resource_id} not found. ".
                'A landing page must be associated with a valid resource.'
            );
        }

        // Check for missing eager-loaded relationships.
        // If the resource was pre-loaded (for bulk operations), we require that titles
        // AND titleType are also loaded. This prevents silent N+1 queries and forces
        // callers to eager-load correctly. For single creations where the resource
        // was fetched via Resource::find(), we load the relationships as a convenience.
        $wasPreloaded = $this->relationLoaded('resource');

        if (! $resource->relationLoaded('titles')) {
            if ($wasPreloaded) {
                // Resource was pre-loaded but titles weren't - this is a caller error
                throw new \InvalidArgumentException(
                    'Resource was pre-loaded via setRelation() but titles relationship is missing. '.
                    'For bulk operations, use: Resource::with(\'titles.titleType\')->...'
                );
            }
            // Single creation - load as convenience
            $resource->load('titles.titleType');
        } elseif ($resource->titles->isNotEmpty() && ! $resource->titles->first()->relationLoaded('titleType')) {
            if ($wasPreloaded) {
                // Titles loaded but titleType isn't - this is a caller error
                throw new \InvalidArgumentException(
                    'Resource was pre-loaded with titles but titleType relationship is missing. '.
                    'For bulk operations, use: Resource::with(\'titles.titleType\')->...'
                );
            }
            // Single creation - reload with nested relation as convenience
            $resource->load('titles.titleType');
        }

        // Find main title (titleType slug is 'MainTitle')
        $mainTitle = $resource->titles
            ->first(fn (Title $title) => $title->isMainTitle());

        // If no main title exists, return a unique fallback slug using resource ID.
        // This ensures uniqueness while maintaining a readable slug format.
        if ($mainTitle === null) {
            return "dataset-{$resource->id}";
        }

        /** @var SlugGeneratorService $slugGenerator */
        $slugGenerator = app(SlugGeneratorService::class);

        return $slugGenerator->generateFromTitle($mainTitle->value);
    }

    /**
     * Get DOI prefix from associated resource.
     * Returns null if resource has no DOI.
     *
     * Performance Note: This method may trigger a database query if the
     * 'resource' relationship is not already loaded. For batch operations,
     * ensure resources are eager-loaded. In typical usage during landing
     * page creation (boot event), this is a single query per creation which
     * is acceptable. If you see N+1 issues in other contexts, use
     * $landingPage->load('resource') or eager load in the query.
     */
    public function getDOIPrefixFromResource(): ?string
    {
        $resource = $this->resource ?? Resource::find($this->resource_id);

        return $resource?->doiForLandingPage();
    }

    /** Project the path used after registration, including pages previously stored with a bare handle. */
    public function useRegistrationDoi(string $identifier, string $doi): void
    {
        if ($identifier !== $doi || ($this->doi_prefix !== null && IgsnIdentifier::isValidHandle($this->doi_prefix))) {
            $this->doi_prefix = $doi;
        }
    }

    /**
     * Get the resource that owns this landing page.
     *
     * @return BelongsTo<\App\Models\Resource, static>
     */
    public function resource(): BelongsTo
    {
        /** @var BelongsTo<\App\Models\Resource, static> $relation */
        $relation = $this->belongsTo(Resource::class);

        return $relation;
    }

    /** @return BelongsTo<Format, static> */
    public function ftpFormat(): BelongsTo
    {
        /** @var BelongsTo<Format, static> $relation */
        $relation = $this->belongsTo(Format::class, 'ftp_format_id');

        return $relation;
    }

    /** @return BelongsTo<Size, static> */
    public function ftpSize(): BelongsTo
    {
        /** @var BelongsTo<Size, static> $relation */
        $relation = $this->belongsTo(Size::class, 'ftp_size_id');

        return $relation;
    }

    /**
     * Get the file entries associated with this landing page.
     *
     * Includes files retained from the completed legacy migration.
     * Ordered by position for consistent display.
     *
     * @return HasMany<LandingPageFile, $this>
     */
    public function files(): HasMany
    {
        return $this->hasMany(LandingPageFile::class)->orderBy('position');
    }

    /**
     * Get the daily analytics aggregates associated with this landing page.
     *
     * @return HasMany<LandingPageDailyStatistic, $this>
     */
    public function dailyStatistics(): HasMany
    {
        return $this->hasMany(LandingPageDailyStatistic::class);
    }

    /**
     * Get the additional links associated with this landing page.
     *
     * Curators can add extra download links (e.g., GitLab repository, project website)
     * displayed below the primary download link on the public landing page.
     * Ordered by position for drag-and-drop ordering.
     *
     * @return HasMany<LandingPageLink, $this>
     */
    public function links(): HasMany
    {
        return $this->hasMany(LandingPageLink::class)->orderBy('position');
    }

    /**
     * Get the external domain for this landing page.
     *
     * Only set when template='external'. The domain provides the base URL
     * (e.g., "https://geofon.gfz.de/") which is combined with external_path
     * to form the full external landing page URL.
     *
     * @return BelongsTo<LandingPageDomain, static>
     */
    public function externalDomain(): BelongsTo
    {
        /** @var BelongsTo<LandingPageDomain, static> $relation */
        $relation = $this->belongsTo(LandingPageDomain::class, 'external_domain_id');

        return $relation;
    }

    /**
     * Get the custom template configuration for this landing page.
     *
     * When set, this provides custom section ordering and logo overrides.
     * When null, the built-in default layout is used.
     *
     * @return BelongsTo<LandingPageTemplate, static>
     */
    public function landingPageTemplate(): BelongsTo
    {
        /** @var BelongsTo<LandingPageTemplate, static> $relation */
        $relation = $this->belongsTo(LandingPageTemplate::class);

        return $relation;
    }

    /**
     * Check if this landing page redirects to an external URL.
     */
    public function isExternal(): bool
    {
        return $this->template === 'external';
    }

    /**
     * Get the public landing page URL.
     *
     * For external landing pages, this returns the composed external URL
     * (domain + path) so that DataCite DOI registration receives the
     * correct target URL. This is critical: when DataCite resolves a DOI,
     * it must point to the external URL, not the internal redirect URL.
     *
     * For internal landing pages:
     * Format: /{DOI}/{SLUG} or /draft-{ID}/{SLUG}
     * Examples:
     * - /10.5880/igets.bu.l1.001/superconducting-gravimeter-data
     * - /draft-42/my-dataset-title
     */
    public function getPublicUrlAttribute(): string
    {
        // External landing pages: return the composed external URL only when published.
        // Draft external pages must use the internal path so that public routes like
        // showLegacy() redirect to the internal URL where renderLandingPage() can
        // enforce draft access checks (preview token validation).
        if ($this->isExternal() && $this->isPublished()) {
            $externalUrl = $this->getExternalUrlAttribute();
            if ($externalUrl !== null) {
                return $externalUrl;
            }

            // Log error: published external landing page has no valid external URL.
            // This should not happen due to validation, but if it does,
            // fall through to internal URL as a last resort.
            Log::error(
                'LandingPage::getPublicUrlAttribute: External landing page has no external URL, falling back to internal URL',
                ['landing_page_id' => $this->id, 'resource_id' => $this->resource_id]
            );
        }

        return url($this->getPublicPath());
    }

    /**
     * Get the relative path portion of the public URL.
     *
     * This method returns the path without the host/scheme, useful for:
     * - Test helpers that need relative paths for Playwright navigation
     * - Internal URL construction where the host is provided separately
     * - Consistency between different environments (local, Docker, CI)
     *
     * Format: /{DOI}/{SLUG} or /draft-{ID}/{SLUG}. Characters of the DOI that a URL
     * path cannot contain are percent-encoded.
     *
     * @see getPublicUrlAttribute() for absolute URL with host
     */
    public function getPublicPath(): string
    {
        if ($this->doi_prefix !== null) {
            return '/'.LandingPageDoiPrefix::toPath($this->doi_prefix)."/{$this->slug}";
        }

        return "/draft-{$this->resource_id}/{$this->slug}";
    }

    /**
     * Get the preview URL for the landing page.
     *
     * Same as public URL but with preview token query parameter.
     */
    public function getPreviewUrlAttribute(): ?string
    {
        if (! $this->preview_token) {
            return null;
        }

        return url($this->getPublicPath()."?preview={$this->preview_token}");
    }

    /**
     * Get the composed external URL (domain + path).
     *
     * Returns null for internal (non-external) landing pages or if the
     * domain relationship is not set.
     *
     * Examples:
     * - https://geofon.gfz.de/doi/network/GE1
     * - https://data.gfz.de/some/path
     */
    public function getExternalUrlAttribute(): ?string
    {
        if (! $this->isExternal() || $this->external_domain_id === null || $this->external_path === null) {
            return null;
        }

        $domain = $this->externalDomain;

        if ($domain === null) {
            return null;
        }

        // Domain already includes trailing slash, path should not have leading slash
        $path = ltrim($this->external_path, '/');

        $baseUrl = rtrim($domain->domain, '/').'/';

        // If path is empty, return just the domain with trailing slash
        return $path !== '' ? $baseUrl.$path : $baseUrl;
    }

    /**
     * Get the contact form URL for the landing page.
     *
     * This is the internal route where the ContactModal sends POST requests
     * to contact the dataset's contact persons. It is NOT an external URL
     * but rather the application's own contact endpoint.
     *
     * Format: {public_url}/contact
     * Examples:
     * - /10.5880/igets.bu.l1.001/superconducting-gravimeter-data/contact
     * - /draft-42/my-dataset-title/contact
     */
    public function getContactUrlAttribute(): string
    {
        return url($this->getPublicPath().'/contact');
    }

    /**
     * Generate a new preview token.
     */
    public function generatePreviewToken(): string
    {
        $newToken = Str::random(64);
        $this->update([
            'preview_token' => $newToken,
        ]);

        return $newToken;
    }

    /**
     * Increment the view count.
     */
    public function incrementViewCount(): void
    {
        app(CounterTrackingStateService::class)->legacy(fn () => $this->incrementLegacyViewCount());
    }

    private function incrementLegacyViewCount(): void
    {
        $timestamp = now();

        static::query()
            ->whereKey($this->getKey())
            ->update([
                'view_count' => DB::raw('view_count + 1'),
                'last_viewed_at' => $timestamp,
            ]);

        $this->forceFill([
            'view_count' => $this->view_count + 1,
            'last_viewed_at' => $timestamp,
        ])->syncOriginalAttributes([
            'view_count',
            'last_viewed_at',
        ]);
    }

    /**
     * Check if landing page is published.
     */
    public function isPublished(): bool
    {
        return $this->is_published;
    }

    /**
     * Check if landing page is draft.
     */
    public function isDraft(): bool
    {
        return ! $this->is_published;
    }

    public function hasDraftPreview(): bool
    {
        return $this->isDraft() && ! $this->is_tombstone && (bool) $this->preview_token;
    }

    /**
     * Publish the landing page.
     */
    public function publish(): void
    {
        $this->update([
            'is_published' => true,
            'published_at' => now(),
        ]);
    }

    /**
     * Unpublish the landing page (set to draft).
     */
    public function unpublish(): void
    {
        $this->update([
            'is_published' => false,
            'published_at' => null,
        ]);
    }

    /**
     * Get the status string for API responses.
     *
     * @return string 'published' or 'draft'
     */
    public function getStatusAttribute(): string
    {
        return $this->is_published ? 'published' : 'draft';
    }
}
