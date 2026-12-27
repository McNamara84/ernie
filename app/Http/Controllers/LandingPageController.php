<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Exceptions\ResourceAlreadyExistsException;
use App\Http\Requests\LandingPage\StoreLandingPageRequest;
use App\Http\Requests\LandingPage\UpdateLandingPageRequest;
use App\Models\LandingPage;
use App\Models\LandingPageLink;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Rules\LandingPageDoi;
use App\Services\EmbargoService;
use App\Services\LandingPageCreationService;
use App\Services\LandingPageDownloadAvailabilityService;
use App\Services\LandingPageDownloadUrlSuggestionService;
use App\Services\LandingPageLinkSyncService;
use App\Services\LandingPageTemplateResolverService;
use App\Services\Resources\ResourceReviewStatusService;
use App\Services\UserActivityService;
use App\Support\LandingPageDoiPrefix;
use App\Support\Traits\ChecksCacheTagging;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Auth\Access\AuthorizesRequests;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Log;
use Inertia\Inertia;
use Inertia\Response;

class LandingPageController extends Controller
{
    use AuthorizesRequests;
    use ChecksCacheTagging;

    public static function templateSupportsCustomTemplateId(string $template): bool
    {
        return in_array($template, [
            LandingPageTemplate::DEFAULT_TEMPLATE_SLUG,
            LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_SLUG,
        ], true);
    }

    public static function templateSupportsFtpUrl(string $template): bool
    {
        return $template === LandingPageTemplate::DEFAULT_TEMPLATE_SLUG;
    }

    public static function templateSupportsDownloadsUnavailable(string $template): bool
    {
        return $template === LandingPageTemplate::DEFAULT_TEMPLATE_SLUG;
    }

    private static function templateSupportsLinks(string $template): bool
    {
        return $template !== 'external'
            && ! in_array($template, self::IGSN_ONLY_TEMPLATES, true);
    }

    private static function templateSupportsExternalFields(string $template): bool
    {
        return $template === 'external';
    }

    /**
     * @param  array<int, array<string, mixed>>  $links
     * @return array<int, array<string, mixed>>
     */
    private static function normalizeContentDescriptorLinks(array $links): array
    {
        return array_map(static function (array $link): array {
            $kind = $link['kind'] ?? LandingPageLink::KIND_RELATED;
            $link['kind'] = $kind;

            if ($kind !== LandingPageLink::KIND_DOWNLOAD) {
                $link['format_id'] = null;
                $link['size_id'] = null;
            }

            return $link;
        }, $links);
    }

    /** Imports can store DOIs that the Data Editor rejects. Their public landing page would answer with 404. */
    private static function unservableDoiError(Resource $resource, string $template): ?JsonResponse
    {
        $doi = $resource->doiForLandingPage();

        if ($template === 'external' || $doi === null || LandingPageDoiPrefix::isValid($doi)) {
            return null;
        }

        return response()->json(['message' => LandingPageDoi::UNSERVABLE_MESSAGE, 'error' => 'unservable_doi'], 422);
    }

    /**
     * @param  array<string, mixed>  $validated
     * @return array<string, list<string>>
     */
    private static function unsupportedFieldErrorsForTemplate(array $validated, string $template): array
    {
        $unsupportedFields = [];

        if (array_key_exists('ftp_url', $validated) && ! self::templateSupportsFtpUrl($template)) {
            $unsupportedFields['ftp_url'] = [
                'The ftp_url field is not supported for this landing page template.',
            ];
        }

        if (array_key_exists('primary_download_label', $validated) && ! self::templateSupportsFtpUrl($template)) {
            $unsupportedFields['primary_download_label'] = [
                'The primary_download_label field is not supported for this landing page template.',
            ];
        }

        if (array_key_exists('links', $validated) && ! self::templateSupportsLinks($template)) {
            $unsupportedFields['links'] = [
                'The links field is not supported for this landing page template.',
            ];
        }

        if (array_key_exists('activate_downloads', $validated) && ! self::templateSupportsDownloadsUnavailable($template)) {
            $unsupportedFields['activate_downloads'] = [
                'The activate_downloads field is not supported for this landing page template.',
            ];
        }

        if (array_key_exists('external_domain_id', $validated) && ! self::templateSupportsExternalFields($template)) {
            $unsupportedFields['external_domain_id'] = [
                'The external_domain_id field is not supported for this landing page template.',
            ];
        }

        if (array_key_exists('external_path', $validated) && ! self::templateSupportsExternalFields($template)) {
            $unsupportedFields['external_path'] = [
                'The external_path field is not supported for this landing page template.',
            ];
        }

        return $unsupportedFields;
    }

    public function __construct(
        private readonly LandingPageCreationService $creation,
    ) {}

    /**
     * Allowed landing page templates.
     *
     * When adding new templates, update this list and create the corresponding
     * React component in resources/js/Pages/LandingPages/.
     *
     * Note: This constant is also used by LandingPagePreviewController for
     * session-based preview validation to ensure template consistency.
     *
     * @var list<string>
     */
    public const ALLOWED_TEMPLATES = [
        LandingPageTemplate::DEFAULT_TEMPLATE_SLUG,
        LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_SLUG,
        'external',
    ];

    /**
     * Templates restricted to PhysicalObject resources (IGSNs).
     *
     * @var list<string>
     */
    public const IGSN_ONLY_TEMPLATES = [LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_SLUG];

    /**
     * Templates restricted to non-PhysicalObject resources.
     *
     * @var list<string>
     */
    public const RESOURCE_ONLY_TEMPLATES = [LandingPageTemplate::DEFAULT_TEMPLATE_SLUG];

    /**
     * Display the public landing page.
     */
    public function show(Request $request, int $resourceId): Response
    {
        // Cache key based on resource ID
        $cacheKey = "landing-page.{$resourceId}";

        $data = Cache::remember($cacheKey, now()->addHours(24), function () use ($resourceId) {
            $landingPage = LandingPage::with([
                'resource' => function ($query) {
                    $query->with([
                        'titles',
                        'resourceType',
                        'language',
                        'creators.creatorable',
                        'creators.affiliations',
                        'contributors.contributorable',
                        'contributors.contributorTypes',
                        'contributors.affiliations',
                        'rights',
                        'descriptions',
                        'dates',
                        'subjects',
                        'geoLocations',
                        'fundingReferences',
                        'relatedIdentifiers',
                    ]);
                },
            ])->where('resource_id', $resourceId)->firstOrFail();

            // Only show published landing pages
            if (! $landingPage->isPublished()) {
                abort(404, 'Landing page not found or not published');
            }

            return $landingPage;
        });

        return Inertia::render('landing-page', [
            'landingPage' => $data,
            'resource' => $data->resource,
        ]);
    }

    /**
     * Store a newly created landing page configuration.
     *
     * The entire creation is wrapped in a transaction to ensure atomicity:
     * - Landing page creation and observer hooks (e.g., DOI sync) either all succeed or all fail
     * - Prevents partial state where landing page exists but related operations failed
     */
    public function store(StoreLandingPageRequest $request, Resource $resource): JsonResponse
    {
        $this->authorize('create', LandingPage::class);

        $validated = $request->validated();

        $resource->loadMissing(['resourceType', 'formats', 'sizes']);
        if (app(EmbargoService::class)->isEmbargoed($resource)
            && $validated['template'] === 'external') {
            return response()->json([
                'message' => 'Data embargoes require an internal landing page. Metadata may be published.',
                'error' => 'embargo_pending',
            ], 422);
        }

        if ($templateError = LandingPageTemplate::builtInTemplateScopeError($validated['template'], $resource->resourceType?->slug)) {
            return response()->json([
                'message' => $templateError,
                'error' => 'invalid_template_for_resource_type',
            ], 422);
        }

        if (self::templateSupportsCustomTemplateId($validated['template'])
            && ($customTemplateError = LandingPageTemplate::customTemplateScopeError($validated['landing_page_template_id'] ?? null, $resource->resourceType?->slug))) {
            return response()->json([
                'message' => $customTemplateError,
                'error' => 'invalid_template_for_resource_type',
            ], 422);
        }

        // Detect conflicting status/is_published values.
        // If both are provided with conflicting values, this may indicate a client bug.
        if (isset($validated['status']) && isset($validated['is_published'])) {
            $statusImpliesPublished = $validated['status'] === 'published';
            if ($statusImpliesPublished !== $validated['is_published']) {
                Log::warning(
                    'LandingPageController: Conflicting status and is_published values received',
                    [
                        'resource_id' => $resource->id,
                        'status' => $validated['status'],
                        'is_published' => $validated['is_published'],
                        'using' => 'status (preferred field)',
                    ]
                );
            }
        }

        $template = $validated['template'];
        $ftpUrl = self::templateSupportsFtpUrl($template) ? ($validated['ftp_url'] ?? null) : null;
        $attributes = [
            'template' => $template,
            'landing_page_template_id' => self::templateSupportsCustomTemplateId($template) ? ($validated['landing_page_template_id'] ?? null) : null,
            'ftp_url' => $ftpUrl,
            'primary_download_label' => ! empty($ftpUrl) ? self::normalizeOptionalLabel($validated['primary_download_label'] ?? null) : null,
            'ftp_format_id' => ! empty($ftpUrl) ? ($validated['ftp_format_id'] ?? null) : null,
            'ftp_size_id' => ! empty($ftpUrl) ? ($validated['ftp_size_id'] ?? null) : null,
            'downloads_unavailable' => false,
            'is_published' => isset($validated['status']) ? $validated['status'] === 'published' : ($validated['is_published'] ?? false),
        ];
        if ($template === 'external') {
            $attributes['external_domain_id'] = $validated['external_domain_id'];
            $attributes['external_path'] = $validated['external_path'];
        }
        if ($attributes['is_published'] && ($doiError = self::unservableDoiError($resource, $template))) {
            return $doiError;
        }
        $links = self::templateSupportsLinks($template) ? self::normalizeContentDescriptorLinks($validated['links'] ?? []) : [];

        try {
            $landingPage = $this->creation->create($resource->id, $attributes, $request->user(), $links);
        } catch (ResourceAlreadyExistsException) {
            // Handle "already exists" condition from inside the transaction.
            // The exception is thrown BEFORE commit, so the transaction was never committed.
            return response()->json([
                'message' => 'Landing page already exists for this resource',
                'error' => 'already_exists',
            ], 409);
        } catch (QueryException $e) {
            // Check for unique constraint violation on slug.
            // We need to handle both MySQL and SQLite differently:
            //
            // MySQL: errorInfo[1] = 1062 (ER_DUP_ENTRY) for unique violations
            // SQLite: errorInfo[1] = 19 (SQLITE_CONSTRAINT) covers ALL constraint types
            //         (UNIQUE, NOT NULL, FOREIGN KEY, CHECK). We check the message for
            //         'UNIQUE constraint failed' for specificity, but also handle other
            //         SQLite constraint violations gracefully since they likely indicate
            //         data integrity issues that should be reported to the user.
            //
            // Note: errorInfo may be null or have missing indices in edge cases,
            // so we use null coalescing for safety. We cast to int for consistent comparison.
            $errorCode = (int) ($e->errorInfo[1] ?? 0);
            $errorMessage = $e->errorInfo[2] ?? $e->getMessage();

            // MySQL unique constraint violation
            if ($errorCode === 1062) {
                // Differentiate between resource_id constraint and slug constraint
                // by checking the error message for the constraint name or column
                if (str_contains($errorMessage, 'resource_id') || str_contains($errorMessage, 'landing_pages_resource_id')) {
                    return response()->json([
                        'message' => 'Landing page already exists for this resource',
                        'error' => 'already_exists',
                    ], 409);
                }

                return response()->json([
                    'message' => 'A landing page with this URL slug already exists. Please modify the resource title or try again.',
                    'error' => 'slug_conflict',
                ], 409);
            }

            // SQLite constraint violations (error code 19).
            // We return specific messages where we can identify the constraint type,
            // and a generic constraint error for unrecognized SQLite constraint failures.
            if ($errorCode === 19) {
                if (str_contains($errorMessage, 'UNIQUE constraint failed')) {
                    // Differentiate between resource_id and slug constraints
                    if (str_contains($errorMessage, 'resource_id')) {
                        return response()->json([
                            'message' => 'Landing page already exists for this resource',
                            'error' => 'already_exists',
                        ], 409);
                    }

                    return response()->json([
                        'message' => 'A landing page with this URL slug already exists. Please modify the resource title or try again.',
                        'error' => 'slug_conflict',
                    ], 409);
                }
                // Other SQLite constraint violations (NOT NULL, FOREIGN KEY, CHECK).
                // These indicate data integrity issues that the user should know about.
                Log::warning(
                    'LandingPageController: SQLite constraint violation (non-UNIQUE)',
                    [
                        'error_message' => $errorMessage,
                        'error_code' => $errorCode,
                    ]
                );

                return response()->json([
                    'message' => 'Unable to create landing page due to a data constraint. Please check your input and try again.',
                    'error' => 'constraint_violation',
                ], 409);
            }

            throw $e;
        }

        $landingPage->refresh()->load(['externalDomain', 'files', 'links', 'landingPageTemplate']);

        return response()->json([
            'message' => 'Landing page created successfully',
            'landing_page' => self::serializeSetupPayload($resource, $landingPage),
        ], 201);
    }

    /**
     * Update the landing page configuration.
     */
    public function update(UpdateLandingPageRequest $request, Resource $resource): JsonResponse
    {
        $landingPage = $resource->landingPage;

        if (! $landingPage) {
            return response()->json([
                'message' => 'Landing page not found',
            ], 404);
        }

        $this->authorize('update', $landingPage);

        $validated = $request->validated();

        // Wrap all mutations in a transaction for atomicity.
        // The resource and landing page are locked in that order so all effective
        // values are derived from the current serialized state rather than the
        // route-bound snapshot used for the initial authorization check.
        /** @var JsonResponse|array{resource: Resource, landing_page: LandingPage, became_published: bool} $updateResult */
        $updateResult = DB::transaction(function () use ($resource, $validated, $request): JsonResponse|array {
            /** @var Resource $lockedResource */
            $lockedResource = Resource::query()
                ->with('resourceType')
                ->lockForUpdate()
                ->findOrFail($resource->id);

            /** @var LandingPage $lockedLandingPage */
            $lockedLandingPage = LandingPage::query()
                ->where('resource_id', $lockedResource->id)
                ->lockForUpdate()
                ->firstOrFail();

            $activityBefore = app(UserActivityService::class)->snapshot($lockedResource, true);

            abort_if($lockedLandingPage->is_tombstone, 409, 'Restore the tombstone page before changing its landing page configuration.');
            if (isset($validated['tombstone_revision'])) {
                abort_if($lockedLandingPage->tombstone_revision !== (int) $validated['tombstone_revision'], 409, 'The landing page changed. Reload the setup modal.');
            }

            if (isset($validated['template'])) {
                if ($templateError = LandingPageTemplate::builtInTemplateScopeError($validated['template'], $lockedResource->resourceType?->slug)) {
                    return response()->json([
                        'message' => $templateError,
                        'error' => 'invalid_template_for_resource_type',
                    ], 422);
                }
            }

            $effectiveTemplate = array_key_exists('template', $validated)
                ? $validated['template']
                : LandingPageTemplate::normalizeBuiltInTemplateForResource($lockedLandingPage->template, $lockedResource->resourceType?->slug);
            $templateChanged = $effectiveTemplate !== $lockedLandingPage->template;

            if (array_key_exists('template', $validated) || $templateChanged || array_key_exists('activate_downloads', $validated)) {
                $unsupportedFields = self::unsupportedFieldErrorsForTemplate($validated, $effectiveTemplate);

                if ($unsupportedFields !== []) {
                    return response()->json([
                        'message' => 'The request includes fields that are not supported for this landing page template.',
                        'errors' => $unsupportedFields,
                    ], 422);
                }
            }

            $effectiveLandingPageTemplateId = null;

            if (self::templateSupportsCustomTemplateId($effectiveTemplate)) {
                $effectiveLandingPageTemplateId = array_key_exists('landing_page_template_id', $validated)
                    ? $validated['landing_page_template_id']
                    : $lockedLandingPage->landing_page_template_id;

                if ($customTemplateError = LandingPageTemplate::customTemplateScopeError($effectiveLandingPageTemplateId, $lockedResource->resourceType?->slug)) {
                    if (array_key_exists('landing_page_template_id', $validated)) {
                        return response()->json([
                            'message' => $customTemplateError,
                            'error' => 'invalid_template_for_resource_type',
                        ], 422);
                    }

                    $effectiveLandingPageTemplateId = null;
                }
            }

            // Support both 'status' (preferred) and 'is_published' (legacy) fields.
            $requestedStatus = null;

            if (isset($validated['status'])) {
                $requestedStatus = $validated['status'] === 'published';
            } elseif (isset($validated['is_published'])) {
                $requestedStatus = $validated['is_published'];
            }

            if (app(EmbargoService::class)->isEmbargoed($lockedResource)
                && $effectiveTemplate === 'external') {
                return response()->json([
                    'message' => 'Data embargoes require an internal landing page. Metadata may be published.',
                    'error' => 'embargo_pending',
                ], 422);
            }

            $currentlyPublished = $lockedLandingPage->isPublished();

            // Published landing pages cannot be unpublished because DOIs are
            // persistent and must always resolve to a valid landing page.
            if ($requestedStatus !== null && $currentlyPublished && ! $requestedStatus) {
                return response()->json([
                    'message' => 'Cannot unpublish a published landing page. DOIs are persistent and must always resolve to a valid landing page.',
                    'error' => 'cannot_unpublish',
                ], 422);
            }

            $becamePublished = $requestedStatus !== null && $requestedStatus && ! $currentlyPublished;

            if ($becamePublished && ($doiError = self::unservableDoiError($lockedResource, $effectiveTemplate))) {
                return $doiError;
            }

            $downloadAvailability = app(LandingPageDownloadAvailabilityService::class);
            $downloadAvailability->normalizeEmptySuppression($lockedLandingPage);
            if (self::templateSupportsDownloadsUnavailable($effectiveTemplate) && ($validated['activate_downloads'] ?? false)) {
                $lockedLandingPage->downloads_unavailable = false;
            }

            // Update template and ftp_url if provided
            // Note: contact_url is a computed accessor (public_url + '/contact'), not a database field
            if ($templateChanged) {
                $lockedLandingPage->template = $effectiveTemplate;
            }

            if (self::templateSupportsCustomTemplateId($effectiveTemplate)) {
                $lockedLandingPage->landing_page_template_id = $effectiveLandingPageTemplateId;
            } else {
                $lockedLandingPage->landing_page_template_id = null;
            }

            if (self::templateSupportsFtpUrl($effectiveTemplate) && array_key_exists('ftp_url', $validated)) {
                $lockedLandingPage->ftp_url = $validated['ftp_url'];
            } elseif (! self::templateSupportsFtpUrl($effectiveTemplate)) {
                $lockedLandingPage->ftp_url = null;
            }

            if (self::templateSupportsFtpUrl($effectiveTemplate) && array_key_exists('primary_download_label', $validated)) {
                $lockedLandingPage->primary_download_label = self::normalizeOptionalLabel($validated['primary_download_label']);
            } elseif (! self::templateSupportsFtpUrl($effectiveTemplate)) {
                $lockedLandingPage->primary_download_label = null;
            }

            if (empty($lockedLandingPage->ftp_url)) {
                $lockedLandingPage->primary_download_label = null;
            }

            if (self::templateSupportsFtpUrl($effectiveTemplate) && ! empty($lockedLandingPage->ftp_url)) {
                if (array_key_exists('ftp_format_id', $validated)) {
                    $lockedLandingPage->ftp_format_id = $validated['ftp_format_id'];
                }
                if (array_key_exists('ftp_size_id', $validated)) {
                    $lockedLandingPage->ftp_size_id = $validated['ftp_size_id'];
                }
            } else {
                $lockedLandingPage->ftp_format_id = null;
                $lockedLandingPage->ftp_size_id = null;
            }

            // Update external landing page fields
            if (self::templateSupportsExternalFields($effectiveTemplate)) {
                if (array_key_exists('external_domain_id', $validated)) {
                    $lockedLandingPage->external_domain_id = $validated['external_domain_id'];
                }
                if (array_key_exists('external_path', $validated)) {
                    $lockedLandingPage->external_path = $validated['external_path'];
                }
                // Clear FTP URL for external pages (not relevant)
                $lockedLandingPage->ftp_url = null;
                $lockedLandingPage->primary_download_label = null;
                $lockedLandingPage->ftp_format_id = null;
                $lockedLandingPage->ftp_size_id = null;
            } else {
                // Clear external fields when switching away from external template
                $lockedLandingPage->external_domain_id = null;
                $lockedLandingPage->external_path = null;
            }

            $lockedLandingPage->save();

            if (array_key_exists('files', $validated) && is_array($validated['files'])) {
                foreach ($validated['files'] as $fileData) {
                    $file = $lockedLandingPage->files()
                        ->whereKey((int) $fileData['id'])
                        ->firstOrFail();
                    $file->fill([
                        'label' => array_key_exists('label', $fileData)
                            ? self::normalizeOptionalLabel($fileData['label'])
                            : $file->label,
                    ]);
                    $file->save();
                }
            }

            // Sync additional links: determine once whether this template supports links
            if (! self::templateSupportsLinks($effectiveTemplate)) {
                // Template does not support links – clear any existing ones
                $lockedLandingPage->links()->delete();
            } elseif (array_key_exists('links', $validated)) {
                app(LandingPageLinkSyncService::class)->sync($lockedLandingPage, $validated['links'] ?? []);
            }

            // Relations may have been replaced above. Clear only a now-empty legacy hold.
            $lockedLandingPage->unsetRelation('files')->unsetRelation('links');
            $downloadAvailability->normalizeEmptySuppression($lockedLandingPage);
            if ($lockedLandingPage->isDirty('downloads_unavailable')) {
                $lockedLandingPage->save();
            }

            // Keep publication in the resource-locked transaction so a concurrent
            // DOI mutation either finishes before publication or re-checks the
            // newly published state after acquiring the same lock.
            if ($becamePublished) {
                $lockedLandingPage->publish();
            }

            app(UserActivityService::class)->landingChange($request->user(), $lockedResource, $activityBefore, 'landing-page.update');

            return [
                'resource' => $lockedResource,
                'landing_page' => $lockedLandingPage,
                'became_published' => $becamePublished,
            ];
        });

        if ($updateResult instanceof JsonResponse) {
            return $updateResult;
        }

        $lockedResource = $updateResult['resource'];
        $landingPage = $updateResult['landing_page'];
        $becamePublished = $updateResult['became_published'];

        $this->creation->invalidateCaches($resource->id, $becamePublished);

        $freshLandingPage = LandingPage::query()
            ->with(['externalDomain', 'files', 'links', 'landingPageTemplate'])
            ->findOrFail($landingPage->id);

        return response()->json([
            'message' => 'Landing page updated successfully',
            'landing_page' => self::serializeSetupPayload($lockedResource, $freshLandingPage),
        ]);
    }

    /**
     * Remove the landing page configuration.
     *
     * IMPORTANT: Published landing pages cannot be deleted because DOIs are persistent
     * and must always resolve to a valid landing page. Only draft (preview) landing pages
     * can be deleted.
     */
    public function destroy(Resource $resource): JsonResponse
    {
        $landingPage = $resource->landingPage;

        if (! $landingPage) {
            return response()->json([
                'message' => 'Landing page not found',
            ], 404);
        }

        $this->authorize('delete', $landingPage);

        // Prevent deletion of published landing pages
        if ($landingPage->isPublished()) {
            return response()->json([
                'message' => 'Cannot delete a published landing page. DOIs are persistent and must always resolve to a valid landing page.',
                'error' => 'cannot_delete_published',
            ], 422);
        }

        $landingPage->delete();

        $this->creation->invalidateCaches($resource->id, false);

        return response()->json([
            'message' => 'Landing page deleted successfully',
        ]);
    }

    /**
     * Get the landing page configuration for a resource.
     */
    public function get(Resource $resource): JsonResponse
    {
        $landingPage = $resource->landingPage;

        if (! $landingPage) {
            return response()->json([
                'message' => 'Landing page not found',
            ], 404);
        }

        $landingPage->load(['externalDomain', 'files', 'links', 'landingPageTemplate']);

        return response()->json([
            'landing_page' => self::serializeSetupPayload($resource, $landingPage),
        ]);
    }

    /** @return array<string, mixed> */
    public static function serializeSetupPayload(Resource $resource, LandingPage $page): array
    {
        $payload = self::serializeLandingPagePayload($resource, $page);
        if ($resource->isIgsn() && ! Gate::allows('send-review-links')) {
            unset($payload['preview_token'], $payload['preview_url']);
        }
        if ($page->hasDraftPreview() && Gate::allows('send-review-links')) {
            $payload['review_status'] = app(ResourceReviewStatusService::class)->state($resource, $page);
        }

        return $payload;
    }

    /**
     * Return grouped download URL suggestions for the landing page setup modal.
     *
     * Suggestions are derived from real download sources only:
     * - landing_pages.ftp_url
     * - landing_page_files.url
     *
     * External landing page domains are intentionally excluded unless they also
     * appear as actual download URLs.
     */
    public function downloadUrlSuggestions(): JsonResponse
    {
        return response()->json([
            'suggestions' => app(LandingPageDownloadUrlSuggestionService::class)->suggestions(),
        ]);
    }

    /**
     * Return the normalized landing page contract exposed to API consumers.
     *
     * Legacy Physical Object pages may still be stored with the old default
     * resource renderer and stale field combinations. The GET endpoint exposes
     * the same effective contract that update()/preview/public rendering use,
     * so clients can safely round-trip the payload without reimplementing the
     * normalization logic on their side.
     *
     * @return array<string, mixed>
     */
    public static function serializeLandingPagePayload(Resource $resource, LandingPage $landingPage): array
    {
        $resource->loadMissing(['resourceType', 'formats', 'sizes']);

        $resourceTypeSlug = $resource->resourceType?->slug;
        $effectiveTemplate = LandingPageTemplate::normalizeBuiltInTemplateForResource($landingPage->template, $resourceTypeSlug);
        $explicitLandingPageTemplate = self::templateSupportsCustomTemplateId($effectiveTemplate)
            ? LandingPageTemplate::resolveCustomTemplate($landingPage->landingPageTemplate, $resourceTypeSlug)
            : null;
        $resolvedTemplate = self::templateSupportsCustomTemplateId($effectiveTemplate)
            ? app(LandingPageTemplateResolverService::class)->forLandingPage($resource, $landingPage)
            : null;

        $payload = $landingPage->toArray();
        // The resource is supplied separately. Loaded back-references can
        // otherwise serialize an unredacted nested landing page into previews.
        unset($payload['resource']);
        $payload['template'] = $effectiveTemplate;
        // Keep the stored override separate from the dynamically effective template.
        $payload['landing_page_template_id'] = $explicitLandingPageTemplate?->id;
        $payload['landing_page_template'] = $explicitLandingPageTemplate?->toArray();
        $payload['effective_landing_page_template_id'] = isset($resolvedTemplate)
            ? $resolvedTemplate['template']->id
            : null;
        $payload['effective_landing_page_template'] = isset($resolvedTemplate)
            ? $resolvedTemplate['template']->toArray()
            : null;
        $payload['landing_page_template_source'] = $resolvedTemplate['source'] ?? null;
        $payload['ftp_url'] = self::templateSupportsFtpUrl($effectiveTemplate)
            ? $landingPage->ftp_url
            : null;
        $payload['primary_download_label'] = self::templateSupportsFtpUrl($effectiveTemplate)
            ? $landingPage->primary_download_label
            : null;
        $availability = app(LandingPageDownloadAvailabilityService::class);
        $payload['download_activation_required'] = self::templateSupportsDownloadsUnavailable($effectiveTemplate)
            && $availability->requiresActivation($landingPage);
        $payload['downloads_unavailable'] = self::templateSupportsDownloadsUnavailable($effectiveTemplate)
            && ! $availability->isAvailable($landingPage);
        $payload['files'] = self::templateSupportsFtpUrl($effectiveTemplate)
            ? $landingPage->files->values()->toArray()
            : [];
        $payload['links'] = self::templateSupportsLinks($effectiveTemplate)
            ? $landingPage->links->values()->toArray()
            : [];
        if (self::templateSupportsExternalFields($effectiveTemplate)) {
            $payload['external_domain_id'] = $landingPage->external_domain_id;
            $payload['external_path'] = $landingPage->external_path;
            $payload['external_domain'] = $landingPage->externalDomain?->toArray();
            $payload['external_url'] = $landingPage->external_url;
        } else {
            $payload['external_domain_id'] = null;
            $payload['external_path'] = null;
            $payload['external_domain'] = null;
            $payload['external_url'] = null;
        }

        return $payload;
    }

    private static function normalizeOptionalLabel(mixed $value): ?string
    {
        if (! is_string($value)) {
            return null;
        }

        $label = trim($value);

        return $label === '' ? null : $label;
    }
}
