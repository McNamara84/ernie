<?php

declare(strict_types=1);

namespace App\Models;

use Database\Factories\LandingPageTemplateFactory;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Landing page template configuration for custom landing page layouts.
 *
 * Templates define the visual layout of landing pages:
 * - Custom header logo
 * - Section ordering for left and right columns
 *
 * The default template (is_default=true) is immutable and serves as the
 * base for cloning new custom templates.
 *
 * @property int $id
 * @property string $name Human-readable template name
 * @property string $slug URL-friendly unique identifier
 * @property bool $is_default Whether this is the immutable default template
 * @property string $template_type Distinguishes resource (DOI) from IGSN templates ('resource'|'igsn')
 * @property string|null $logo_path Storage path for custom logo file
 * @property string|null $logo_filename Original filename of the uploaded logo
 * @property array<int, string> $right_column_order Ordered section keys for right column
 * @property array<int, string> $left_column_order Ordered section keys for left column
 * @property array<int, string> $hidden_sections Ordered section keys hidden from the landing page
 * @property array<string, string>|null $card_titles
 * @property array<string, list<string>>|null $igsn_field_layout
 * @property bool $show_missing_values Whether IGSN metadata fields without a value show N/A
 * @property int $creator_display_limit Number of creators shown initially on landing pages
 * @property int $contributor_display_limit Number of contributors shown initially on landing pages
 * @property int $citation_author_display_limit Number of creators shown before et al. in citations
 * @property int|null $created_by FK to users table
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 * @property-read string|null $logo_url Full URL for the logo file
 * @property-read User|null $creator The user who created this template
 * @property-read Collection<int, LandingPage> $landingPages
 * @property-read Collection<int, Community> $communities
 * @property-read Collection<int, Community> $igsnCommunities
 * @property-read Collection<int, DateType> $excludedDateTypes
 * @property-read Collection<int, RelationType> $excludedRelationTypes
 */
class LandingPageTemplate extends Model
{
    /** @use HasFactory<LandingPageTemplateFactory> */
    use HasFactory;

    public const DEFAULT_TEMPLATE_SLUG = 'default_gfz';

    public const DEFAULT_TEMPLATE_NAME = 'Templates Resources';

    public const IGSN_DEFAULT_TEMPLATE_SLUG = 'default_gfz_igsn';

    public const IGSN_DEFAULT_TEMPLATE_NAME = 'Templates IGSN';

    public const TEMPLATE_TYPE_RESOURCE = 'resource';

    public const TEMPLATE_TYPE_IGSN = 'igsn';

    public const DEFAULT_DISPLAY_LIMIT = 50;

    public const MIN_DISPLAY_LIMIT = 1;

    public const MAX_DISPLAY_LIMIT = 500;

    /**
     * Allowed values for the `template_type` attribute.
     *
     * @see self::TEMPLATE_TYPE_RESOURCE
     * @see self::TEMPLATE_TYPE_IGSN
     *
     * @var list<string>
     */
    public const TEMPLATE_TYPES = [
        self::TEMPLATE_TYPE_RESOURCE,
        self::TEMPLATE_TYPE_IGSN,
    ];

    /**
     * Description-type section keys rendered inside the shared metadata card.
     *
     * @var list<string>
     */
    public const DESCRIPTION_COLUMN_SECTIONS = [
        'abstract',
        'methods',
        'technical_info',
        'series_information',
        'table_of_contents',
        'other',
    ];

    /**
     * Valid section keys for the right column.
     *
     * @var list<string>
     */
    public const RIGHT_COLUMN_SECTIONS = [
        ...self::DESCRIPTION_COLUMN_SECTIONS,
        'creators',
        'contributors',
        'funders',
        'keywords',
        'metadata_download',
        'location',
        'usage',
    ];

    /**
     * Valid left-column sections for regular resource landing pages.
     *
     * @var list<string>
     */
    public const RESOURCE_LEFT_COLUMN_SECTIONS = [
        'files',
        'licenses',
        'citation',
        'dates',
        'contact',
        'related_work',
    ];

    /** Resource metadata modules rendered together inside the shared metadata card. */
    public const RESOURCE_METADATA_SECTIONS = [
        ...self::DESCRIPTION_COLUMN_SECTIONS,
        'creators',
        'contributors',
        'funders',
        'keywords',
        'metadata_download',
    ];

    /** Every independently configurable module supported by resource templates. */
    public const RESOURCE_SECTIONS = [
        ...self::RESOURCE_LEFT_COLUMN_SECTIONS,
        ...self::RIGHT_COLUMN_SECTIONS,
    ];

    /**
     * Valid left-column sections for IGSN landing pages.
     *
     * @var list<string>
     */
    public const IGSN_LEFT_COLUMN_SECTIONS = [
        'general',
        'sample_family',
        'repositories',
        'map',
        'related_work',
        'metadata_download',
        'dates',
        'citation',
    ];

    /** Default right-column distribution for IGSN landing pages. */
    public const IGSN_RIGHT_COLUMN_SECTIONS = [
        'version_notice',
        'contributors',
        'creators',
        'location',
        'acquisition',
        'funders',
        'usage',
    ];

    /** Modules hidden by default on IGSN landing pages. */
    public const IGSN_HIDDEN_SECTIONS = [
        'igsn_methods',
        'igsn_drilling',
        'licenses',
        'contact',
        'model_description',
        ...self::DESCRIPTION_COLUMN_SECTIONS,
        'keywords',
        'sample_image',
    ];

    /** Every independently movable IGSN landing-page module. */
    public const IGSN_SECTIONS = [
        ...self::IGSN_LEFT_COLUMN_SECTIONS,
        ...self::IGSN_RIGHT_COLUMN_SECTIONS,
        ...self::IGSN_HIDDEN_SECTIONS,
    ];

    /**
     * Valid section keys for the left column.
     *
     * @var list<string>
     */
    public const LEFT_COLUMN_SECTIONS = [
        'files',
        'licenses',
        'general',
        'sample_family',
        'acquisition',
        'igsn_methods',
        'igsn_drilling',
        'repositories',
        'citation',
        'dates',
        'contact',
        'model_description',
        'related_work',
    ];

    /** @return list<string> */
    public function editableTitleKeys(): array
    {
        if ($this->isDefault()) {
            return [];
        }

        return $this->template_type === self::TEMPLATE_TYPE_IGSN
            ? array_values(array_diff(self::IGSN_SECTIONS, ['version_notice']))
            : [...self::RESOURCE_SECTIONS, 'key_publication', 'dataset_description', 'data_request'];
    }

    /** @return array<string, string>|null */
    public function customTitles(): ?array
    {
        $stored = $this->getAttribute('card_titles');
        if (! is_array($stored)) {
            return null;
        }

        $titles = array_intersect_key($stored, array_flip($this->editableTitleKeys()));

        return array_filter($titles, static fn (mixed $title): bool => is_string($title) && trim($title) !== '') ?: null;
    }

    /** Whether IGSN metadata fields without a value show N/A. Built-in templates always do. */
    public function showsMissingValues(): bool
    {
        return $this->isDefault() || $this->getAttribute('show_missing_values') !== false;
    }

    /** @return array{left: list<string>, right: list<string>, hidden: list<string>} */
    public function sectionOrders(): array
    {
        return $this->template_type === self::TEMPLATE_TYPE_IGSN
            ? self::normalizeIgsnSectionOrders($this->left_column_order, $this->right_column_order, $this->hidden_sections ?? [])
            : self::normalizeResourceSectionOrders($this->left_column_order, $this->right_column_order, $this->hidden_sections ?? []);
    }

    /**
     * The attributes that are mass assignable.
     *
     * @var list<string>
     */
    protected $fillable = [
        'name',
        'slug',
        'is_default',
        'template_type',
        'logo_path',
        'logo_filename',
        'right_column_order',
        'left_column_order',
        'hidden_sections',
        'card_titles',
        'igsn_field_layout',
        'show_missing_values',
        'creator_display_limit',
        'contributor_display_limit',
        'citation_author_display_limit',
        'created_by',
    ];

    /**
     * The attributes that should be cast.
     *
     * @var array<string, string>
     */
    protected $casts = [
        'is_default' => 'boolean',
        'right_column_order' => 'array',
        'left_column_order' => 'array',
        'hidden_sections' => 'array',
        'card_titles' => 'array',
        'igsn_field_layout' => 'array',
        'show_missing_values' => 'boolean',
        'creator_display_limit' => 'integer',
        'contributor_display_limit' => 'integer',
        'citation_author_display_limit' => 'integer',
    ];

    /**
     * The accessors to append to the model's array form.
     *
     * @var list<string>
     */
    protected $appends = [
        'logo_url',
    ];

    /**
     * Get the full URL for the logo file.
     */
    public function getLogoUrlAttribute(): ?string
    {
        if ($this->logo_path === null) {
            return null;
        }

        return asset('storage/'.$this->logo_path);
    }

    /**
     * Get the user who created this template.
     *
     * @return BelongsTo<User, static>
     */
    public function creator(): BelongsTo
    {
        /** @var BelongsTo<User, static> $relation */
        $relation = $this->belongsTo(User::class, 'created_by');

        return $relation;
    }

    /**
     * Get the landing pages using this template.
     *
     * @return HasMany<LandingPage, $this>
     */
    public function landingPages(): HasMany
    {
        return $this->hasMany(LandingPage::class);
    }

    /**
     * Get the communities that inherit this template.
     *
     * @return HasMany<Community, $this>
     */
    public function communities(): HasMany
    {
        return $this->hasMany(Community::class);
    }

    /**
     * Get the communities that inherit this IGSN template.
     *
     * @return HasMany<Community, $this>
     */
    public function igsnCommunities(): HasMany
    {
        return $this->hasMany(Community::class, 'igsn_landing_page_template_id');
    }

    /**
     * Get the date types hidden from this template's Dates module.
     *
     * @return BelongsToMany<DateType, $this>
     */
    public function excludedDateTypes(): BelongsToMany
    {
        return $this->belongsToMany(
            DateType::class,
            'landing_page_template_date_type_exclusions',
        );
    }

    /**
     * Get the relation types hidden from this template's Related Work module.
     *
     * @return BelongsToMany<RelationType, $this>
     */
    public function excludedRelationTypes(): BelongsToMany
    {
        return $this->belongsToMany(
            RelationType::class,
            'landing_page_template_relation_type_exclusions',
        );
    }

    /** @return list<string> */
    public function excludedDateTypeSlugs(): array
    {
        $this->loadMissing('excludedDateTypes:id,slug');

        return array_values(
            $this->excludedDateTypes
                ->pluck('slug')
                ->filter(static fn (mixed $slug): bool => is_string($slug) && $slug !== '')
                ->map(static fn (string $slug): string => $slug)
                ->sort()
                ->all(),
        );
    }

    /** @return list<string> */
    public function excludedRelationTypeSlugs(): array
    {
        $this->loadMissing('excludedRelationTypes:id,slug');

        return array_values(
            $this->excludedRelationTypes
                ->pluck('slug')
                ->filter(static fn (mixed $slug): bool => is_string($slug) && $slug !== '')
                ->map(static fn (string $slug): string => $slug)
                ->sort()
                ->all(),
        );
    }

    /**
     * Check if this is the immutable default template.
     */
    public function isDefault(): bool
    {
        return $this->is_default;
    }

    /**
     * Check if this template is currently in use by any landing pages.
     */
    public function isInUse(): bool
    {
        return $this->landingPages()->exists()
            || $this->communities()->exists()
            || $this->igsnCommunities()->exists();
    }

    /**
     * Get the number of landing pages using this template.
     */
    public function getUsageCount(): int
    {
        return $this->landingPages()->count();
    }

    /**
     * Get the number of communities inheriting this template.
     */
    public function getCommunityUsageCount(): int
    {
        return $this->template_type === self::TEMPLATE_TYPE_IGSN
            ? $this->igsnCommunities()->count()
            : $this->communities()->count();
    }

    /**
     * Scope to only custom (non-default) templates.
     *
     * @param  Builder<static>  $query
     * @return Builder<static>
     */
    public function scopeCustom(Builder $query): Builder
    {
        return $query->where('is_default', false);
    }

    /**
     * Apply the canonical display ordering for template listings.
     *
     * Defaults stay on top, resource templates come before IGSN templates,
     * and names are sorted alphabetically within each bucket.
     *
     * @param  Builder<static>  $query
     * @return Builder<static>
     */
    public function scopeOrderedForDisplay(Builder $query): Builder
    {
        return $query
            ->orderByDesc('is_default')
            ->orderByRaw(
                'case template_type when ? then 0 when ? then 1 else 2 end',
                [self::TEMPLATE_TYPE_RESOURCE, self::TEMPLATE_TYPE_IGSN],
            )
            ->orderBy('name');
    }

    /**
     * Validate that a section order array contains exactly the valid keys.
     *
     * @param  array<int, string>  $order
     * @param  list<string>  $validSections
     */
    public static function isValidSectionOrder(array $order, array $validSections): bool
    {
        if (count($order) !== count($validSections)) {
            return false;
        }

        $sorted = $order;
        $validSorted = $validSections;
        sort($sorted);
        sort($validSorted);

        return $sorted === $validSorted;
    }

    /**
     * Validate visible and hidden IGSN zones as one complete, duplicate-free section set.
     *
     * @param  array<int, string>  $left
     * @param  array<int, string>  $right
     * @param  array<int, string>  $hidden
     */
    public static function isValidIgsnSectionLayout(array $left, array $right, array $hidden): bool
    {
        return ! in_array('version_notice', $hidden, true)
            && self::isValidSectionOrder([...$left, ...$right, ...$hidden], self::IGSN_SECTIONS);
    }

    /**
     * Validate both resource columns as one complete layout while retaining the
     * shared metadata-card grouping within each column.
     *
     * @param  array<int, string>  $left
     * @param  array<int, string>  $right
     * @param  array<int, string>  $hidden
     */
    public static function isValidResourceSectionLayout(array $left, array $right, array $hidden = []): bool
    {
        return self::isValidSectionOrder([...$left, ...$right, ...$hidden], self::RESOURCE_SECTIONS)
            && self::hasContiguousResourceMetadataBlock($left)
            && self::hasContiguousResourceMetadataBlock($right);
    }

    /**
     * Keep `location` as a standalone card before or after the shared metadata card.
     *
     * When the editor submits `location` in the middle of the right-column list,
     * we normalize it to the end. Users can still place it first explicitly.
     * Duplicate or missing `location` keys are left untouched so validation can
     * reject the malformed order instead of silently hiding an error.
     *
     * @param  array<int, string>  $order
     * @return array<int, string>
     */
    public static function normalizeRightColumnOrder(array $order): array
    {
        $locationOccurrences = array_keys($order, 'location', true);

        if (count($locationOccurrences) !== 1) {
            return $order;
        }

        $locationIndex = $locationOccurrences[0];
        if ($locationIndex === 0 || $locationIndex === array_key_last($order)) {
            return $order;
        }

        $withoutLocation = array_values(array_filter(
            $order,
            static fn (string $key): bool => $key !== 'location',
        ));

        $withoutLocation[] = 'location';

        return $withoutLocation;
    }

    /**
     * Return a validation error when a built-in template is used with the wrong resource scope.
     */
    public static function builtInTemplateScopeError(string $template, ?string $resourceTypeSlug): ?string
    {
        $isPhysicalObject = $resourceTypeSlug === 'physical-object';

        if ($template === self::IGSN_DEFAULT_TEMPLATE_SLUG && ! $isPhysicalObject) {
            return 'The IGSN template can only be used with Physical Object resources.';
        }

        if ($template === self::DEFAULT_TEMPLATE_SLUG && $isPhysicalObject) {
            return 'The Templates Resources copy template cannot be used with Physical Object resources. Use an IGSN template instead.';
        }

        return null;
    }

    public static function normalizeBuiltInTemplateForResource(?string $template, ?string $resourceTypeSlug): string
    {
        $effectiveTemplate = $template ?? self::DEFAULT_TEMPLATE_SLUG;

        if (self::builtInTemplateScopeError($effectiveTemplate, $resourceTypeSlug) === null) {
            return $effectiveTemplate;
        }

        return self::expectedTemplateTypeForResource($resourceTypeSlug) === self::TEMPLATE_TYPE_IGSN
            ? self::IGSN_DEFAULT_TEMPLATE_SLUG
            : self::DEFAULT_TEMPLATE_SLUG;
    }

    public static function expectedTemplateTypeForResource(?string $resourceTypeSlug): string
    {
        return $resourceTypeSlug === 'physical-object'
            ? self::TEMPLATE_TYPE_IGSN
            : self::TEMPLATE_TYPE_RESOURCE;
    }

    /**
     * Return the allowed left-column sections for a given template type.
     *
     * @return list<string>
     */
    public static function leftColumnSectionsForTemplateType(string $templateType): array
    {
        return $templateType === self::TEMPLATE_TYPE_IGSN
            ? self::IGSN_LEFT_COLUMN_SECTIONS
            : self::RESOURCE_LEFT_COLUMN_SECTIONS;
    }

    /** @return list<string> */
    public static function rightColumnSectionsForTemplateType(string $templateType): array
    {
        return $templateType === self::TEMPLATE_TYPE_IGSN
            ? self::IGSN_RIGHT_COLUMN_SECTIONS
            : self::RIGHT_COLUMN_SECTIONS;
    }

    /** @return list<string> */
    public static function hiddenSectionsForTemplateType(string $templateType): array
    {
        return $templateType === self::TEMPLATE_TYPE_IGSN
            ? self::IGSN_HIDDEN_SECTIONS
            : [];
    }

    /**
     * Normalize IGSN layouts while preserving known section positions.
     *
     * @param  array<int, string>  $left
     * @param  array<int, string>  $right
     * @param  array<int, string>  $hidden
     * @return array{left: list<string>, right: list<string>, hidden: list<string>}
     */
    public static function normalizeIgsnSectionOrders(array $left, array $right, array $hidden = []): array
    {
        $valid = array_fill_keys(self::IGSN_SECTIONS, true);
        $seen = [];
        $normalizedLeft = [];
        $normalizedRight = [];
        $normalizedHidden = [];

        foreach ($left as $key) {
            if (isset($valid[$key]) && ! isset($seen[$key])) {
                $seen[$key] = true;
                $normalizedLeft[] = $key;
            }
        }
        foreach ($right as $key) {
            if (isset($valid[$key]) && ! isset($seen[$key])) {
                $seen[$key] = true;
                $normalizedRight[] = $key;
            }
        }

        foreach ($hidden as $key) {
            if ($key !== 'version_notice' && isset($valid[$key]) && ! isset($seen[$key])) {
                $seen[$key] = true;
                $normalizedHidden[] = $key;
            }
        }

        if (! isset($seen['version_notice'])) {
            array_unshift($normalizedRight, 'version_notice');
            $seen['version_notice'] = true;
        }

        if (! isset($seen['usage'])) {
            $normalizedRight[] = 'usage';
            $seen['usage'] = true;
        }

        foreach (self::IGSN_SECTIONS as $key) {
            if (! isset($seen[$key])) {
                $seen[$key] = true;
                $normalizedHidden[] = $key;
            }
        }

        return ['left' => $normalizedLeft, 'right' => $normalizedRight, 'hidden' => $normalizedHidden];
    }

    /**
     * Normalize legacy or malformed resource layouts across both columns.
     *
     * Known module ownership and relative ordering are preserved. Missing
     * modules are restored to their canonical column, while metadata modules in
     * each column stay together because they render inside one shared card.
     *
     * @param  array<int, string>  $left
     * @param  array<int, string>  $right
     * @param  array<int, string>  $hidden
     * @return array{left: list<string>, right: list<string>, hidden: list<string>}
     */
    public static function normalizeResourceSectionOrders(array $left, array $right, array $hidden = []): array
    {
        $valid = array_fill_keys(self::RESOURCE_SECTIONS, true);
        $seen = [];
        $normalizedLeft = [];
        $normalizedRight = [];
        $normalizedHidden = [];

        self::appendKnownResourceSections($normalizedLeft, $left, $valid, $seen);
        self::appendKnownResourceSections($normalizedRight, $right, $valid, $seen);
        self::appendKnownResourceSections($normalizedHidden, $hidden, $valid, $seen);

        $hasStoredCitation = isset($seen['citation']);

        if (! isset($seen['licenses'])) {
            $seen['licenses'] = true;
            $filesIndex = array_search('files', $normalizedLeft, true);
            $citationIndex = array_search('citation', $normalizedLeft, true);
            $insertAt = $filesIndex !== false
                ? $filesIndex + 1
                : ($citationIndex !== false ? $citationIndex : count($normalizedLeft));
            array_splice($normalizedLeft, $insertAt, 0, ['licenses']);
        }

        foreach (self::RESOURCE_LEFT_COLUMN_SECTIONS as $key) {
            if ($key === 'licenses' || ($key === 'citation' && ! $hasStoredCitation)) {
                continue;
            }

            if (! isset($seen[$key])) {
                $seen[$key] = true;
                $normalizedLeft[] = $key;
            }
        }

        if (! $hasStoredCitation) {
            $seen['citation'] = true;
            $normalizedLeft[] = 'citation';
        }

        foreach (self::RIGHT_COLUMN_SECTIONS as $key) {
            if (! isset($seen[$key])) {
                $seen[$key] = true;
                $normalizedRight[] = $key;
            }
        }

        return [
            'left' => self::groupResourceMetadataSections($normalizedLeft),
            'right' => self::groupResourceMetadataSections($normalizedRight),
            'hidden' => $normalizedHidden,
        ];
    }

    /**
     * @param  list<string>  $target
     * @param  array<int, string>  $stored
     * @param  array<string, true>  $valid
     * @param  array<string, true>  $seen
     */
    private static function appendKnownResourceSections(array &$target, array $stored, array $valid, array &$seen): void
    {
        foreach ($stored as $key) {
            $keys = $key === 'descriptions' ? self::DESCRIPTION_COLUMN_SECTIONS : [$key];

            foreach ($keys as $expandedKey) {
                if (! isset($valid[$expandedKey]) || isset($seen[$expandedKey])) {
                    continue;
                }

                $seen[$expandedKey] = true;
                $target[] = $expandedKey;
            }
        }
    }

    /**
     * Keep all metadata modules in their existing relative order and place the
     * shared block at the first metadata module's position.
     *
     * @param  list<string>  $order
     * @return list<string>
     */
    private static function groupResourceMetadataSections(array $order): array
    {
        $metadataSet = array_fill_keys(self::RESOURCE_METADATA_SECTIONS, true);
        $metadata = [];
        $standalone = [];
        $insertAt = null;

        foreach ($order as $key) {
            if (isset($metadataSet[$key])) {
                $insertAt ??= count($standalone);
                $metadata[] = $key;
            } else {
                $standalone[] = $key;
            }
        }

        if ($metadata === []) {
            return $standalone;
        }

        array_splice($standalone, $insertAt ?? count($standalone), 0, $metadata);

        return $standalone;
    }

    /** @param array<int, string> $order */
    private static function hasContiguousResourceMetadataBlock(array $order): bool
    {
        $metadataSet = array_fill_keys(self::RESOURCE_METADATA_SECTIONS, true);
        $insideBlock = false;
        $blockEnded = false;

        foreach ($order as $key) {
            if (isset($metadataSet[$key])) {
                if ($blockEnded) {
                    return false;
                }

                $insideBlock = true;
            } elseif ($insideBlock) {
                $blockEnded = true;
            }
        }

        return true;
    }

    /**
     * Normalize a stored left-column order against the canonical sections for its template type.
     *
     * Unknown keys are dropped, duplicates are removed, and missing canonical
     * sections are appended while preserving the existing relative order.
     * For legacy orders without `citation`, all other missing sections are
     * appended first and `citation` is added last. An existing custom citation
     * position remains unchanged.
     *
     * @param  array<int, string>  $order
     * @return list<string>
     */
    public static function normalizeLeftColumnOrder(array $order, string $templateType): array
    {
        $canonical = self::leftColumnSectionsForTemplateType($templateType);
        $canonicalSet = array_fill_keys($canonical, true);
        $seen = [];
        $normalized = [];
        $hasStoredCitation = in_array('citation', $order, true);

        foreach ($order as $key) {
            if (! isset($canonicalSet[$key]) || isset($seen[$key])) {
                continue;
            }

            $seen[$key] = true;
            $normalized[] = $key;
        }

        if (isset($canonicalSet['licenses']) && ! isset($seen['licenses'])) {
            $anchor = $templateType === self::TEMPLATE_TYPE_IGSN ? 'repositories' : 'files';
            $anchorIndex = array_search($anchor, $normalized, true);
            $citationIndex = array_search('citation', $normalized, true);
            $insertAt = $anchorIndex !== false
                ? $anchorIndex + 1
                : ($citationIndex !== false ? $citationIndex : count($normalized));

            array_splice($normalized, $insertAt, 0, ['licenses']);
            $seen['licenses'] = true;
        }

        foreach ($canonical as $key) {
            if ($key === 'citation' && ! $hasStoredCitation) {
                continue;
            }

            if (! isset($seen[$key])) {
                $normalized[] = $key;
            }
        }

        if (! $hasStoredCitation) {
            $normalized[] = 'citation';
        }

        return $normalized;
    }

    public static function resolveCustomTemplate(int|self|null $templateOrId, ?string $resourceTypeSlug): ?self
    {
        if ($templateOrId === null) {
            return null;
        }

        $template = $templateOrId instanceof self
            ? $templateOrId
            : self::query()->find($templateOrId);

        if ($template === null) {
            return null;
        }

        return $template->template_type === self::expectedTemplateTypeForResource($resourceTypeSlug)
            ? $template
            : null;
    }

    public static function customTemplateScopeError(?int $templateId, ?string $resourceTypeSlug): ?string
    {
        if ($templateId === null) {
            return null;
        }

        $template = self::query()->find($templateId);

        if ($template === null) {
            return null;
        }

        if ($template->isDefault() && $template->template_type !== self::expectedTemplateTypeForResource($resourceTypeSlug)) {
            return 'The selected built-in landing page copy template is not available for this resource type.';
        }

        if ($template->isDefault() && $template->template_type === self::TEMPLATE_TYPE_IGSN) {
            return 'The selected landing page template is a built-in copy template and cannot be used as a custom override.';
        }

        $expectedTemplateType = self::expectedTemplateTypeForResource($resourceTypeSlug);

        if ($template->template_type === $expectedTemplateType) {
            return null;
        }

        return $template->template_type === self::TEMPLATE_TYPE_IGSN
            ? 'The selected custom landing page template is only available for IGSN landing pages.'
            : 'The selected custom landing page template is only available for regular resource landing pages.';
    }

    /**
     * Ensure the immutable default template (resource type) exists and has required defaults.
     */
    public static function ensureDefaultTemplateExists(): self
    {
        return self::ensureSystemTemplate(
            self::DEFAULT_TEMPLATE_SLUG,
            self::DEFAULT_TEMPLATE_NAME,
            self::TEMPLATE_TYPE_RESOURCE,
        );
    }

    /**
     * Ensure the immutable default IGSN template exists and has required defaults.
     */
    public static function ensureIgsnDefaultTemplateExists(): self
    {
        return self::ensureSystemTemplate(
            self::IGSN_DEFAULT_TEMPLATE_SLUG,
            self::IGSN_DEFAULT_TEMPLATE_NAME,
            self::TEMPLATE_TYPE_IGSN,
        );
    }

    /**
     * Ensure all system-owned default templates exist (resource + IGSN).
     *
     * @return array{resource: self, igsn: self}
     */
    public static function ensureSystemTemplatesExist(): array
    {
        return [
            self::TEMPLATE_TYPE_RESOURCE => self::ensureDefaultTemplateExists(),
            self::TEMPLATE_TYPE_IGSN => self::ensureIgsnDefaultTemplateExists(),
        ];
    }

    /**
     * Resolve the default template for a given type.
     */
    public static function defaultForType(string $templateType): self
    {
        return match ($templateType) {
            self::TEMPLATE_TYPE_IGSN => self::ensureIgsnDefaultTemplateExists(),
            default => self::ensureDefaultTemplateExists(),
        };
    }

    /**
     * Resolve the Community foreign key used by a landing-page template type.
     */
    public static function communityAssignmentColumnForType(string $templateType): string
    {
        return match ($templateType) {
            self::TEMPLATE_TYPE_RESOURCE => 'landing_page_template_id',
            self::TEMPLATE_TYPE_IGSN => 'igsn_landing_page_template_id',
            default => throw new \InvalidArgumentException("Unsupported landing-page template type [{$templateType}]."),
        };
    }

    public static function existingDefaultForType(string $templateType): ?self
    {
        return self::query()
            ->where('slug', self::defaultSlugForType($templateType))
            ->where('template_type', $templateType)
            ->first();
    }

    private static function defaultSlugForType(string $templateType): string
    {
        return $templateType === self::TEMPLATE_TYPE_IGSN
            ? self::IGSN_DEFAULT_TEMPLATE_SLUG
            : self::DEFAULT_TEMPLATE_SLUG;
    }

    /**
     * Shared implementation backing {@see self::ensureDefaultTemplateExists()} and
     * {@see self::ensureIgsnDefaultTemplateExists()}.
     */
    private static function ensureSystemTemplate(string $slug, string $preferredName, string $templateType): self
    {
        $template = static::query()->where('slug', $slug)->first();

        if ($template === null) {
            for ($attempt = 0; $attempt < 5; $attempt++) {
                try {
                    $template = static::query()->firstOrCreate(
                        ['slug' => $slug],
                        [
                            'name' => self::resolveUniqueSystemTemplateName($preferredName),
                            'is_default' => true,
                            'template_type' => $templateType,
                            'logo_path' => null,
                            'logo_filename' => null,
                            'right_column_order' => self::rightColumnSectionsForTemplateType($templateType),
                            'left_column_order' => self::leftColumnSectionsForTemplateType($templateType),
                            'hidden_sections' => self::hiddenSectionsForTemplateType($templateType),
                            'creator_display_limit' => self::DEFAULT_DISPLAY_LIMIT,
                            'contributor_display_limit' => self::DEFAULT_DISPLAY_LIMIT,
                            'citation_author_display_limit' => self::DEFAULT_DISPLAY_LIMIT,
                            'created_by' => null,
                        ]
                    );

                    break;
                } catch (QueryException $exception) {
                    $template = static::query()->where('slug', $slug)->first();

                    if ($template !== null) {
                        break;
                    }

                    if (! self::isUniqueConstraintViolation($exception)) {
                        throw $exception;
                    }
                }
            }
        }

        if ($template === null) {
            throw new \RuntimeException(sprintf('Failed to restore the system landing page template "%s".', $slug));
        }

        DB::transaction(function () use (&$template, $templateType): void {
            // Keep exactly one immutable default template per type to avoid accidental locks.
            static::query()
                ->where('is_default', true)
                ->where('template_type', $templateType)
                ->whereKeyNot($template->id)
                ->update(['is_default' => false]);

            // Force-fill all canonical fields to ensure the system template stays clean and immutable.
            $template->forceFill([
                'is_default' => true,
                'template_type' => $templateType,
                'right_column_order' => self::rightColumnSectionsForTemplateType($templateType),
                'left_column_order' => self::leftColumnSectionsForTemplateType($templateType),
                'hidden_sections' => self::hiddenSectionsForTemplateType($templateType),
                'created_by' => null,           // System-owned, not created by a user
                'logo_path' => null,            // No custom logo
                'logo_filename' => null,        // No custom logo
            ]);

            // Earlier migrations also call this repair before these columns exist.
            foreach (['card_titles', 'igsn_field_layout'] as $key) {
                if (isset($template->getAttributes()[$key])) {
                    $template->setAttribute($key, null);
                }
            }
            if (isset($template->getAttributes()['show_missing_values'])) {
                $template->setAttribute('show_missing_values', true);
            }

            if ($template->isDirty()) {
                $template->save();
            }

            $template = $template->fresh() ?? $template;
        });

        return $template;
    }

    /**
     * Resolve a unique template name for restoring a system-owned default template.
     */
    private static function resolveUniqueSystemTemplateName(string $preferred): string
    {
        if (! static::query()->where('name', $preferred)->exists()) {
            return $preferred;
        }

        for ($index = 2; $index <= 1000; $index++) {
            $candidate = $preferred.' '.$index;
            if (! static::query()->where('name', $candidate)->exists()) {
                return $candidate;
            }
        }

        return $preferred.' '.Str::upper(Str::random(6));
    }

    private static function isUniqueConstraintViolation(QueryException $exception): bool
    {
        $sqlState = (string) ($exception->errorInfo[0] ?? '');
        $driverCode = (string) ($exception->errorInfo[1] ?? '');

        return $sqlState === '23000' || $sqlState === '23505' || $driverCode === '1062' || $driverCode === '19';
    }
}
