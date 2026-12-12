<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\DcatApFormat;
use App\Enums\PublicTrafficSurface;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\BotProtection\LandingPageViewCounterService;
use App\Services\Citations\LandingPageCitationService;
use App\Services\DataCite\DataCiteProfileResourceService;
use App\Services\DataCiteLinkedDataExporter;
use App\Services\DataPublicationTeamRecipientService;
use App\Services\DcatAp\DcatApResourceProfileService;
use App\Services\EmbargoService;
use App\Services\Igsn\Export\IgsnCoreDownloadService;
use App\Services\Iso19115\Iso19115ResourceProfileService;
use App\Services\LandingPageDocumentMetadataService;
use App\Services\LandingPageDownloadAvailabilityService;
use App\Services\LandingPageMachineMetadataService;
use App\Services\LandingPageMetadataLinkService;
use App\Services\LandingPageResourceTransformer;
use App\Services\LandingPageTemplateResolverService;
use App\Services\PublicTraffic\PublicTrafficRecorderService;
use App\Services\Usage\CounterEventRecorderService;
use App\Services\Usage\CounterReadService;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Inertia\Inertia;
use Symfony\Component\HttpFoundation\Response as HttpResponse;

/**
 * Public Landing Page Controller
 *
 * Handles public-facing landing pages for research datasets.
 * Supports preview mode via token for draft pages.
 */
class LandingPagePublicController extends Controller
{
    public function __construct(private readonly ?PublicTrafficRecorderService $publicTrafficRecorder = null) {}

    /**
     * Regex pattern for valid slug characters.
     * Must match the route constraint in web.php.
     *
     * Defense-in-depth: While the route constraint already validates the slug format,
     * this additional check provides an extra layer of security in case:
     * - Route constraints are modified without updating controller
     * - Custom routing bypasses the constraint
     * - Future refactoring introduces new entry points
     */
    private const SLUG_PATTERN = '/^[a-z0-9-]+$/';

    /**
     * Pattern for basic DOI prefix format validation.
     *
     * This is more restrictive than the route constraint to catch edge cases
     * the permissive route regex might allow:
     * - No consecutive slashes (//)
     * - No leading/trailing dots in path segments
     * - No empty segments between slashes
     *
     * Format: 10.NNNN/suffix where suffix contains valid DOI characters.
     * Does NOT validate that the DOI actually exists - only format sanity.
     *
     * Pattern breakdown (segment-by-segment validation):
     * - ^10\.[0-9]+\/ : Must start with '10.' followed by digits and a slash
     * - [a-zA-Z0-9_-] : Each segment must start with an alphanumeric, underscore, or hyphen
     * - [a-zA-Z0-9._-]* : Segment can contain alphanumerics, dots, underscores, hyphens
     * - (\/ ... )* : Optional additional path segments following same rules
     * - $ : Must match to end of string
     *
     * Valid examples: 10.5880/test.data/subset, 10.5880/GFZ.1.2.2024.001
     * Invalid examples: 10.5880//test, 10.5880/./test, 10.5880/.test, 10.5880/test.
     */
    private const DOI_PREFIX_PATTERN = '/^10\.[0-9]+\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*(\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*)*$/';

    /**
     * Display a public landing page for a resource with DOI.
     * URL pattern: /{doiPrefix}/{slug}
     *
     * @param  string  $doiPrefix  DOI prefix (validated by route constraint)
     * @param  string  $slug  URL slug (validated by route constraint and method)
     */
    public function show(
        Request $request,
        LandingPageResourceTransformer $transformer,
        LandingPageRenderDataCacheService $renderDataCache,
        LandingPageViewCounterService $viewCounter,
        LandingPageCitationService $citationService,
        LandingPageTemplateResolverService $templateResolver,
        LandingPageDocumentMetadataService $documentMetadataService,
        LandingPageMachineMetadataService $machineMetadataService,
        LandingPageMetadataLinkService $metadataLinkService,
        Iso19115ResourceProfileService $isoProfile,
        DataPublicationTeamRecipientService $dataPublicationTeamRecipientService,
        string $doiPrefix,
        string $slug
    ): HttpResponse|RedirectResponse {
        // Validate slug format using shared helper method (defense in depth)
        $this->validateSlugFormat($slug, ['doi_prefix_length' => strlen($doiPrefix)]);

        // Validate DOI prefix format (defense in depth).
        // The route constraint is permissive to handle valid edge cases, but we
        // reject obviously malformed DOIs here (e.g., consecutive slashes, empty segments).
        $this->validateDoiPrefixFormat($doiPrefix);

        $previewToken = $request->query('preview');

        // Find landing page by DOI prefix and slug
        $landingPage = LandingPage::where('doi_prefix', $doiPrefix)
            ->where('slug', $slug)
            ->first();

        abort_if($landingPage === null, HttpResponse::HTTP_NOT_FOUND, 'Landing page not found');

        // Data consistency check: Verify the landing page's resource has the matching DOI.
        // This catches cases where database data is inconsistent (e.g., landing page has
        // doi_prefix='10.5880/A' but resource.doi='10.5880/B'). Such inconsistency would
        // mean the landing page is accessible via an incorrect DOI path.
        // CSV samples can still store the handle used to derive their canonical DOI.
        //
        // Note: We only log this as an error for monitoring, but still serve the page.
        // The landing_page.doi_prefix is the source of truth for URL routing.
        // In production, this helps detect sync issues between resources and landing pages.
        $resourceDoi = $landingPage->resource()->first(['id', 'doi'])?->doiForLandingPage();
        if ($resourceDoi !== null && $resourceDoi !== $doiPrefix) {
            Log::error(
                'LandingPagePublicController: DOI mismatch between landing page and resource',
                [
                    'landing_page_id' => $landingPage->id,
                    'landing_page_doi_prefix' => $doiPrefix,
                    'resource_doi' => $resourceDoi,
                ]
            );
            // Note: We continue serving the page using landing_page.doi_prefix as the
            // canonical source. The ResourceObserver should keep these in sync, but
            // if they drift, we prioritize availability over strict consistency.
        }

        return $this->renderLandingPage(
            $request,
            $landingPage,
            $transformer,
            $renderDataCache,
            $viewCounter,
            $citationService,
            $templateResolver,
            $documentMetadataService,
            $machineMetadataService,
            $metadataLinkService,
            $isoProfile,
            $dataPublicationTeamRecipientService,
            $previewToken,
        );
    }

    /**
     * Display a public landing page for a draft resource (without DOI).
     * URL pattern: /draft-{resourceId}/{slug}
     *
     * @param  int  $resourceId  Resource ID (validated by route constraint)
     * @param  string  $slug  URL slug (validated by route constraint and method)
     */
    public function showDraft(
        Request $request,
        LandingPageResourceTransformer $transformer,
        LandingPageRenderDataCacheService $renderDataCache,
        LandingPageViewCounterService $viewCounter,
        LandingPageCitationService $citationService,
        LandingPageTemplateResolverService $templateResolver,
        LandingPageDocumentMetadataService $documentMetadataService,
        LandingPageMachineMetadataService $machineMetadataService,
        LandingPageMetadataLinkService $metadataLinkService,
        Iso19115ResourceProfileService $isoProfile,
        DataPublicationTeamRecipientService $dataPublicationTeamRecipientService,
        int $resourceId,
        string $slug
    ): HttpResponse|RedirectResponse {
        // Validate slug format using shared helper method (defense in depth)
        $this->validateSlugFormat($slug, ['resource_id' => $resourceId]);

        $previewToken = $request->query('preview');

        // Find landing page by resource ID and slug (no DOI).
        // Note: The query uses both resource_id AND slug in the WHERE clause, which
        // provides implicit validation that these values belong together. If a landing
        // page exists with a matching slug but different resource_id, or matching
        // resource_id but different slug, no result is returned (404). This prevents
        // URL manipulation attacks where someone might try to access a slug with a
        // different resource_id.
        $landingPage = LandingPage::where('resource_id', $resourceId)
            ->whereNull('doi_prefix')
            ->where('slug', $slug)
            ->first();

        abort_if($landingPage === null, HttpResponse::HTTP_NOT_FOUND, 'Landing page not found');

        return $this->renderLandingPage(
            $request,
            $landingPage,
            $transformer,
            $renderDataCache,
            $viewCounter,
            $citationService,
            $templateResolver,
            $documentMetadataService,
            $machineMetadataService,
            $metadataLinkService,
            $isoProfile,
            $dataPublicationTeamRecipientService,
            $previewToken,
        );
    }

    /**
     * Legacy route handler - redirects to new URL format.
     * URL pattern: /datasets/{resourceId}
     */
    public function showLegacy(
        LandingPageResourceTransformer $transformer,
        int $resourceId
    ): RedirectResponse {
        $landingPage = LandingPage::where('resource_id', $resourceId)->first();

        abort_if($landingPage === null || ! $landingPage->isPublished(), HttpResponse::HTTP_NOT_FOUND, 'Landing page not found');

        // Redirect to new URL format
        return redirect()->to($landingPage->public_url, $landingPage->doi_prefix === null ? HttpResponse::HTTP_FOUND : HttpResponse::HTTP_MOVED_PERMANENTLY);
    }

    /**
     * Export a landing page resource as DataCite Linked Data JSON-LD.
     * URL pattern: /{doiPrefix}/{slug}/jsonld
     */
    public function exportJsonLd(
        Request $request,
        string $doiPrefix,
        string $slug
    ): HttpResponse {
        $this->validateSlugFormat($slug, ['doi_prefix_length' => strlen($doiPrefix)]);
        $this->validateDoiPrefixFormat($doiPrefix);

        $landingPage = LandingPage::where('doi_prefix', $doiPrefix)
            ->where('slug', $slug)
            ->first();

        abort_if($landingPage === null, HttpResponse::HTTP_NOT_FOUND, 'Landing page not found');

        // Only published landing pages can be exported publicly
        if (! $landingPage->isPublished()) {
            abort(HttpResponse::HTTP_NOT_FOUND, 'Landing page not found');
        }

        $resource = Resource::findOrFail($landingPage->resource_id);
        if ($resource->isIgsn()) {
            $resource->doi = $resource->assignedIgsnDoi();
            abort_if($resource->doi === null, HttpResponse::HTTP_NOT_FOUND, 'Metadata representation not found');
        }

        if ($request->query('revision') === 'v2') {
            return app(DataCiteProfileResourceService::class)->download($resource, 'jsonld');
        }
        $exporter = new DataCiteLinkedDataExporter;
        $jsonLd = $exporter->export($resource);

        $safeSlug = preg_replace('/[^a-z0-9-]/', '', $slug) ?: 'resource';
        $filename = "{$safeSlug}-datacite-ld.jsonld";

        return response()->json($jsonLd, 200, [
            'Content-Type' => 'application/ld+json',
            'Content-Disposition' => "attachment; filename=\"{$filename}\"",
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }

    /**
     * Common rendering logic for landing pages.
     *
     * For external landing pages (template='external'), this issues a 301
     * permanent redirect to the composed external URL instead of rendering
     * an Inertia template. The 301 is used because the DOI is registered
     * with DataCite pointing to the external URL directly, so this redirect
     * is only a safety net for users accessing the internal route.
     */
    private function renderLandingPage(
        Request $request,
        LandingPage $landingPage,
        LandingPageResourceTransformer $transformer,
        LandingPageRenderDataCacheService $renderDataCache,
        LandingPageViewCounterService $viewCounter,
        LandingPageCitationService $citationService,
        LandingPageTemplateResolverService $templateResolver,
        LandingPageDocumentMetadataService $documentMetadataService,
        LandingPageMachineMetadataService $machineMetadataService,
        LandingPageMetadataLinkService $metadataLinkService,
        Iso19115ResourceProfileService $isoProfile,
        DataPublicationTeamRecipientService $dataPublicationTeamRecipientService,
        ?string $previewToken
    ): HttpResponse|RedirectResponse {
        // Normalize preview token: treat empty string as null for consistent checks
        $previewToken = $this->normalizePreviewToken($previewToken);
        $isPublished = $landingPage->isPublished();

        // Check access permissions
        if (! $isPublished) {
            if ($previewToken === null) {
                abort(HttpResponse::HTTP_NOT_FOUND, 'Landing page not found');
            }
            if ($previewToken !== $landingPage->preview_token) {
                abort(HttpResponse::HTTP_FORBIDDEN, 'Invalid preview token');
            }
        }
        $isPreview = ! $isPublished;

        if (app(EmbargoService::class)->isEmbargoed($landingPage->resource)) {
            abort_if($landingPage->isExternal(), HttpResponse::HTTP_NOT_FOUND, 'Data embargo requires an internal landing page');
        }

        // External landing pages: 301 redirect to the configured external URL
        if ($landingPage->isExternal()) {
            // Eager-load externalDomain to avoid a lazy-load N+1 query
            // when accessing the external_url attribute below.
            $landingPage->loadMissing('externalDomain');

            $externalUrl = $landingPage->external_url;

            if ($externalUrl === null) {
                Log::error(
                    'LandingPagePublicController: External landing page has no external URL',
                    ['landing_page_id' => $landingPage->id, 'resource_id' => $landingPage->resource_id]
                );
                abort(HttpResponse::HTTP_INTERNAL_SERVER_ERROR, 'External landing page URL is not configured');
            }

            // Increment view count for published pages (before redirect)
            if (! $isPreview) {
                $viewCounter->record($request, $landingPage);
            }

            // Published pages always use a permanent redirect. Only authorized draft
            // previews use a temporary redirect so browsers do not cache preview targets.
            $statusCode = $isPreview
                ? HttpResponse::HTTP_FOUND
                : HttpResponse::HTTP_MOVED_PERMANENTLY;

            $response = redirect()->to($externalUrl, $statusCode);

            if (! $isPreview) {
                $this->trafficRecorder()->record($request, PublicTrafficSurface::LANDING_PAGE);
            }

            return $response;
        }

        // Published requests remain public even when an irrelevant preview query is present.
        if (! $isPreview) {
            $viewCounter->record($request, $landingPage);
        }

        $buildRenderData = function () use ($landingPage, $transformer, $citationService, $templateResolver, $documentMetadataService, $machineMetadataService, $isoProfile, $isPreview): array {
            // Load resource with all necessary relationships
            $resource = Resource::with($transformer->requiredRelations())
                ->findOrFail($landingPage->resource_id);
            $resourceTypeSlug = $resource->resourceType?->slug;
            $effectiveTemplate = LandingPageTemplate::normalizeBuiltInTemplateForResource($landingPage->template, $resourceTypeSlug);

            // Eager-load file and link entries for download URL display
            $landingPage->loadMissing(['files', 'links', 'landingPageTemplate']);

            $resourceData = $transformer->transform($resource);
            $documentMetadata = $documentMetadataService->resolve(
                $resourceData,
                $effectiveTemplate,
                $isPreview,
            );

            $resolvedTemplate = $templateResolver->forLandingPage($resource, $landingPage);
            $templateConfig = $resolvedTemplate['template'];
            if ($templateConfig->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN) {
                $igsnOrders = LandingPageTemplate::normalizeIgsnSectionOrders(
                    $templateConfig->left_column_order,
                    $templateConfig->right_column_order,
                    $templateConfig->hidden_sections ?? [],
                );
                $sectionOrder = [
                    'rightColumn' => $igsnOrders['right'],
                    'leftColumn' => $igsnOrders['left'],
                    'hiddenSections' => $igsnOrders['hidden'],
                ];
            } else {
                $resourceOrders = LandingPageTemplate::normalizeResourceSectionOrders(
                    $templateConfig->left_column_order,
                    $templateConfig->right_column_order,
                    $templateConfig->hidden_sections ?? [],
                );
                $sectionOrder = ['rightColumn' => $resourceOrders['right'], 'leftColumn' => $resourceOrders['left'], 'hiddenSections' => $resourceOrders['hidden']];
            }
            $customLogoUrl = $templateConfig->logo_url;

            $coreFields = ! $isPreview && $resource->isIgsn()
                ? app(IgsnCoreDownloadService::class)->publicFields($resource)
                : null;
            $machineMetadata = $isPreview
                ? null
                : $machineMetadataService->for($resource, $landingPage, $coreFields);

            $landingPageData = $this->applyDownloadsUnavailableDisplayPolicy(
                LandingPageController::serializeLandingPagePayload($resource, $landingPage)
            );

            $embargoPending = app(EmbargoService::class)->isEmbargoed($resource);
            $embargoDate = $embargoPending
                ? app(EmbargoService::class)->availableDate($resource)
                : null;
            if ($embargoPending) {
                $landingPageData = $this->applyDownloadsUnavailableDisplayPolicy(
                    array_replace($landingPageData, ['downloads_unavailable' => true]),
                );
            }

            if (! $isPreview) {
                $landingPageData = $this->attachTrackedDownloadUrls($landingPageData, $landingPage);
            }

            return [
                'template' => $effectiveTemplate,
                'props' => [
                    'resource' => $resourceData,
                    'usage' => app(CounterReadService::class)->landingPage($landingPage),
                    'documentTitle' => $documentMetadata['title'],
                    'citationStyles' => $citationService->format($resource),
                    'landingPage' => $landingPageData,
                    'metadataLinks' => $machineMetadata['metadataLinks'] ?? [],
                    'igsnCoreMissingFields' => $coreFields,
                    'supportsIso19115' => $isoProfile->supports($resource),
                    'supportsIso19115Json' => $isoProfile->supportsJson($resource),
                    'supportsDcatAp' => app(DcatApResourceProfileService::class)->supports($resource),
                    'supportsEposDcatAp' => app(DcatApResourceProfileService::class)->supports($resource, DcatApFormat::Epos),
                    'isPreview' => $isPreview,
                    'embargoDate' => $embargoDate,
                    'embargoPending' => $embargoPending,
                    'embargoDue' => $embargoDate !== null && $embargoDate <= now(config('app.timezone'))->toDateString(),
                    'sectionOrder' => $sectionOrder,
                    'customLogoUrl' => $customLogoUrl,
                    'landingPageTemplateSource' => $resolvedTemplate['source'],
                    'effectiveLandingPageTemplate' => $templateConfig->only(['id', 'name', 'slug']),
                    'displayLimits' => [
                        'creators' => $templateConfig->creator_display_limit,
                        'contributors' => $templateConfig->contributor_display_limit,
                        'citationAuthors' => $templateConfig->citation_author_display_limit,
                    ],
                    'typeVisibility' => [
                        'excludedDateTypes' => $templateConfig->excludedDateTypeSlugs(),
                        'excludedRelationTypes' => $templateConfig->excludedRelationTypeSlugs(),
                    ],
                ],
                'viewData' => array_filter([
                    'landingPageDocumentMetadata' => $documentMetadata,
                    'landingPageMachineMetadata' => $machineMetadata,
                ], static fn (mixed $value): bool => $value !== null),
            ];
        };

        $renderData = $isPreview || app(EmbargoService::class)->isEmbargoed($landingPage->resource)
            ? $buildRenderData()
            : $renderDataCache->remember($landingPage, $buildRenderData);

        // Recipient availability is deployment configuration, not landing-page
        // content, so resolve it on every request instead of caching it.
        // The due state changes at local midnight even when the metadata is cached.
        $date = $renderData['props']['embargoDate'] ?? null;
        $renderData['props']['embargoDue'] = is_string($date) && $date <= app(EmbargoService::class)->today();

        $renderData['props']['hasDataPublicationTeamRecipient'] = $dataPublicationTeamRecipientService->isAvailable();

        // Keep review-specific URLs outside the shared public render cache.
        if (app(CounterEventRecorderService::class)->isPreview($request, $landingPage)) {
            $appendPreview = static fn (string $url): string => $url.(str_contains($url, '?') ? '&' : '?').'preview='.rawurlencode((string) $previewToken);
            $payload = $renderData['props']['landingPage'];
            if (is_array($payload)) {
                if (is_string($payload['tracked_ftp_url'] ?? null)) {
                    $payload['tracked_ftp_url'] = $appendPreview($payload['tracked_ftp_url']);
                }
                foreach (['files', 'links'] as $collection) {
                    $payload[$collection] = array_map(static function (array $item) use ($appendPreview): array {
                        if (is_string($item['tracked_url'] ?? null)) {
                            $item['tracked_url'] = $appendPreview($item['tracked_url']);
                        }

                        return $item;
                    }, $payload[$collection] ?? []);
                }
                $renderData['props']['landingPage'] = $payload;
            }
            $renderData['props']['metadataLinks'] = array_map(static function (array $link) use ($appendPreview): array {
                $link['url'] = $appendPreview($link['url']);

                return $link;
            }, $renderData['props']['metadataLinks'] ?? []);
        } elseif ($isPublished) {
            $renderData['props']['usage']['publicMethodologyUrl'] = route('usage-statistics', ['landing_page' => $landingPage->id], absolute: false);
        }

        $inertiaResponse = Inertia::render("LandingPages/{$renderData['template']}", $renderData['props']);
        $viewData = $renderData['viewData'] ?? [];
        if ($viewData !== []) {
            $inertiaResponse->withViewData($viewData);
        }

        $response = $inertiaResponse->toResponse($request);
        if ($isPublished && ! $landingPage->is_tombstone && $landingPage->resource->isIgsn()) {
            $response->headers->set('X-ERNIE-Resource-Id', (string) $landingPage->resource_id);
        }
        $machineMetadata = is_array($viewData['landingPageMachineMetadata'] ?? null)
            ? $viewData['landingPageMachineMetadata']
            : [];
        $signpostingLinks = $machineMetadata['signpostingLinks'] ?? [];

        $linkHeader = is_array($signpostingLinks)
            ? $metadataLinkService->toSignpostingHttpLinkHeader($signpostingLinks)
            : null;
        if ($linkHeader !== null) {
            $response->headers->set('Link', $linkHeader, false);
        }

        if (! $isPreview) {
            $this->trafficRecorder()->record($request, PublicTrafficSurface::LANDING_PAGE);
        }

        return $response;
    }

    private function trafficRecorder(): PublicTrafficRecorderService
    {
        return $this->publicTrafficRecorder ?? app(PublicTrafficRecorderService::class);
    }

    /**
     * @param  array<string, mixed>  $landingPageData
     * @return array<string, mixed>
     */
    private function applyDownloadsUnavailableDisplayPolicy(array $landingPageData): array
    {
        if (($landingPageData['downloads_unavailable'] ?? false) !== true) {
            $availability = app(LandingPageDownloadAvailabilityService::class);
            if (! $availability->isUsableUrl($landingPageData['ftp_url'] ?? null)) {
                $landingPageData['ftp_url'] = null;
            }
            $landingPageData['files'] = array_values(array_filter(
                is_array($landingPageData['files'] ?? null) ? $landingPageData['files'] : [],
                fn (mixed $file): bool => is_array($file) && $availability->isUsableUrl($file['url'] ?? null),
            ));

            return $landingPageData;
        }

        $landingPageData['ftp_url'] = null;
        $landingPageData['tracked_ftp_url'] = null;
        $landingPageData['primary_download_label'] = null;
        $landingPageData['files'] = [];
        $landingPageData['links'] = [];

        return $landingPageData;
    }

    /**
     * @param  array<string, mixed>  $landingPageData
     * @return array<string, mixed>
     */
    private function attachTrackedDownloadUrls(array $landingPageData, LandingPage $landingPage): array
    {
        $landingPageData['tracked_ftp_url'] = $this->buildTrackedPrimaryDownloadUrl($landingPageData, $landingPage);

        $files = $landingPageData['files'] ?? [];

        if (! is_array($files)) {
            $landingPageData['files'] = [];

            return $landingPageData;
        }

        $landingPageData['files'] = array_map(function (mixed $file) use ($landingPage): mixed {
            if (! is_array($file) || ! isset($file['id']) || ! is_numeric($file['id'])) {
                return $file;
            }

            $file['tracked_url'] = route('landing-page.download.file', [
                'landingPage' => $landingPage->id,
                'landingPageFile' => (int) $file['id'],
            ]);

            return $file;
        }, $files);

        $landingPageData['links'] = array_map(function (mixed $link) use ($landingPage): mixed {
            if (is_array($link) && ($link['kind'] ?? null) === 'download' && isset($link['id'])) {
                $link['tracked_url'] = route('landing-page.download.link', [
                    'landingPage' => $landingPage->id, 'landingPageLink' => $link['id'],
                ]);
            }

            return $link;
        }, is_array($landingPageData['links'] ?? null) ? $landingPageData['links'] : []);

        return $landingPageData;
    }

    /**
     * @param  array<string, mixed>  $landingPageData
     */
    private function buildTrackedPrimaryDownloadUrl(array $landingPageData, LandingPage $landingPage): ?string
    {
        $ftpUrl = $landingPageData['ftp_url'] ?? null;

        if (! is_string($ftpUrl) || trim($ftpUrl) === '') {
            return null;
        }

        return route('landing-page.download.primary', ['landingPage' => $landingPage->id]);
    }

    /**
     * Validate slug format (defense in depth).
     *
     * Since route constraints should have already filtered invalid slugs,
     * reaching this point with an invalid slug indicates routing misconfiguration
     * or potential tampering. We return 404 instead of 500 because:
     * - The end result is the same (resource not found)
     * - 404 won't pollute error monitoring with false alarms
     * - We still log a warning to help debug routing issues
     *
     * @param  string  $slug  The slug to validate
     * @param  array<string, int|string>  $context  Additional context for logging (no sensitive data)
     */
    private function validateSlugFormat(string $slug, array $context = []): void
    {
        $pregResult = preg_match(self::SLUG_PATTERN, $slug);

        // Merge common slug metadata with caller-provided context.
        // Using hash instead of raw value to allow correlation without exposure.
        $logContext = array_merge($context, [
            'slug_length' => strlen($slug),
            'slug_hash' => substr(hash('sha256', $slug), 0, 8),
        ]);

        if ($pregResult === false) {
            // preg_match failed due to PCRE error - this is an internal error.
            Log::error(
                'LandingPagePublicController: preg_match failed with PCRE error',
                $logContext
            );
            abort(HttpResponse::HTTP_INTERNAL_SERVER_ERROR, 'Internal validation error');
        }

        if ($pregResult === 0) {
            // Slug doesn't match pattern - log warning but return 404 to user.
            // This avoids polluting error monitoring while still aiding debugging.
            Log::warning(
                'LandingPagePublicController: Invalid slug bypassed route constraint',
                $logContext
            );
            abort(HttpResponse::HTTP_NOT_FOUND, 'Landing page not found');
        }
    }

    /**
     * Validate DOI prefix format as defense in depth.
     *
     * The route constraint pattern is intentionally permissive to handle valid DOI
     * edge cases. This validation catches obviously malformed DOIs that the route
     * might allow, such as:
     * - Consecutive slashes: 10.5880//test
     * - Empty segments: 10.5880/test//suffix
     * - Leading/trailing dots that could cause parsing issues
     *
     * @param  string  $doiPrefix  The DOI prefix to validate
     */
    private function validateDoiPrefixFormat(string $doiPrefix): void
    {
        // Quick checks for common malformed patterns before full regex.
        // These are fast string operations that catch obvious issues.
        $quickCheckFailed = str_contains($doiPrefix, '//')
            || str_contains($doiPrefix, '/.')
            || str_contains($doiPrefix, './');

        if ($quickCheckFailed) {
            Log::warning(
                'LandingPagePublicController: Malformed DOI prefix (quick check)',
                [
                    'doi_prefix_length' => strlen($doiPrefix),
                    'doi_prefix_hash' => substr(hash('sha256', $doiPrefix), 0, 8),
                    'check_type' => 'quick',
                    'issue' => 'consecutive_slashes_or_dot_boundary',
                ]
            );
            abort(HttpResponse::HTTP_NOT_FOUND, 'Landing page not found');
        }

        // Full regex validation for DOI format
        $pregResult = preg_match(self::DOI_PREFIX_PATTERN, $doiPrefix);

        // Handle PCRE errors first (pregResult === false)
        if ($pregResult === false) {
            Log::error(
                'LandingPagePublicController: DOI prefix preg_match failed with PCRE error',
                ['doi_prefix_length' => strlen($doiPrefix)]
            );
            abort(HttpResponse::HTTP_INTERNAL_SERVER_ERROR, 'Internal validation error');
        }

        // Pattern didn't match (pregResult === 0) - DOI format is invalid.
        // Note: preg_match only returns false, 0, or 1. After checking for false above,
        // a value of 0 means no match. This is defense in depth - the route constraint
        // should catch most cases, but this protects against route bypasses.
        if ($pregResult === 0) {
            Log::warning(
                'LandingPagePublicController: Invalid DOI prefix (regex check)',
                [
                    'doi_prefix_length' => strlen($doiPrefix),
                    'doi_prefix_hash' => substr(hash('sha256', $doiPrefix), 0, 8),
                    'check_type' => 'regex',
                ]
            );
            abort(HttpResponse::HTTP_NOT_FOUND, 'Landing page not found');
        }
    }

    /**
     * Normalize preview token: treat empty string as null.
     * This ensures consistent null checks throughout the controller.
     *
     * Note: Empty strings should never come from legitimate requests (query params
     * are either absent or have a value). If this normalization triggers, it may
     * indicate a frontend bug sending empty strings instead of omitting the param.
     */
    private function normalizePreviewToken(?string $token): ?string
    {
        if ($token === '') {
            // Log in development to help identify potential frontend bugs.
            // Empty string preview tokens are unexpected from valid requests.
            if (config('app.debug')) {
                Log::debug(
                    'LandingPagePublicController: Empty preview token normalized to null',
                    ['possible_frontend_bug' => true]
                );
            }

            return null;
        }

        return $token;
    }
}
