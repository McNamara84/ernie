<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\CacheKey;
use App\Enums\DataCiteUrlUpdateScope;
use App\Enums\UserRole;
use App\Exceptions\DataCiteVerificationException;
use App\Exceptions\JsonLdConversionException;
use App\Exceptions\JsonValidationException;
use App\Http\Requests\IndexIgsnsRequest;
use App\Http\Requests\RegisterIgsnRequest;
use App\Models\Community;
use App\Models\DataCiteUrlUpdateRun;
use App\Models\DateType;
use App\Models\GeoLocation;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\IgsnMetadata;
use App\Models\IgsnRegistrationRun;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Models\ResourceDate;
use App\Models\ResourceListingProjection;
use App\Models\TitleType;
use App\Models\User;
use App\Services\ContactPersons\ContactPersonFilterService;
use App\Services\Creators\ResourceCreatorNameResolverService;
use App\Services\DataCite\DataCiteDateFormatService;
use App\Services\DataCite\DataCiteProfileResourceService;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteJsonLdContextService;
use App\Services\DataCiteJsonLdToJsonConverterService;
use App\Services\DataCiteLinkedDataExporter;
use App\Services\DataCiteModeResolverService;
use App\Services\DataCiteRegistrationFactoryService;
use App\Services\DataCiteUrlUpdateRunPresenter;
use App\Services\IgsnRegistrationExclusionService;
use App\Services\IgsnRegistrationPlanService;
use App\Services\IgsnRegistrationPreviewService;
use App\Services\IgsnRegistrationRunPresenterService;
use App\Services\IgsnRegistrationRunService;
use App\Services\IgsnSampleFamilyService;
use App\Services\JsonSchemaValidator;
use App\Services\ListingCountService;
use App\Services\ResourceDoiPublicationService;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use App\Services\Resources\IgsnListingHierarchyQueryService;
use App\Services\Resources\IgsnListingQueryService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use App\Support\IdentifierSearchQuery;
use App\Support\SearchQueryTerms;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Http\Client\RequestException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;
use JsonException;
use Symfony\Component\HttpFoundation\Response as HttpResponse;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

/**
 * Controller for IGSN (International Generic Sample Number) resources.
 *
 * Handles listing and display of physical sample resources with IGSN identifiers.
 */
class IgsnController extends Controller
{
    public function __construct(
        private readonly DataCiteUrlUpdateRunPresenter $dataCiteUrlUpdateRunPresenter,
        private readonly ListingCountService $listingCountService,
        private readonly IgsnRegistrationRunPresenterService $igsnRegistrationRunPresenter,
        private readonly IgsnRegistrationExclusionService $igsnRegistrationExclusion,
        private readonly ResourceCreatorNameResolverService $creatorNameResolver,
        private readonly IgsnListingHierarchyIndexService $hierarchyIndex,
        private readonly IgsnListingHierarchyQueryService $hierarchyQuery,
        private readonly IgsnSampleFamilyService $sampleFamily,
    ) {}

    private const DEFAULT_SORT_KEY = 'updated_at';

    private const DEFAULT_SORT_DIRECTION = 'desc';

    private const ALLOWED_SORT_KEYS = [
        'id',
        'igsn',
        'title',
        'sample_type',
        'material',
        'collection_date',
        'publicstatus',
        'created_at',
        'updated_at',
    ];

    private const ALLOWED_SORT_DIRECTIONS = ['asc', 'desc'];

    /**
     * Minimum number of characters for a search query.
     * Must match the frontend constant in igsn-filters.tsx.
     */
    private const MIN_SEARCH_LENGTH = 3;

    /**
     * Display a listing of IGSNs (Physical Sample resources).
     */
    public function index(IndexIgsnsRequest $request): Response
    {
        $criteria = $this->resolveListingCriteria($request);
        $page = $criteria['page'];
        $perPage = $criteria['per_page'];
        $search = $criteria['search'];
        $prefix = $criteria['prefix'];
        $status = $criteria['status'];
        $communityId = $criteria['community_id'];
        $withoutCommunity = $criteria['without_community'];
        $sortKey = $criteria['sort'];
        $sortDirection = $criteria['direction'];
        $unit = $this->pageUnit($request, $criteria);

        $base = $this->baseQuery();
        $query = $this->buildQueryFrom($base);

        if ($unit === 'roots') {
            $this->hierarchyQuery->roots($query);
        } else {
            $this->applyListingFilters($query, $criteria);
        }
        $this->applySorting($query, $sortKey, $sortDirection);
        if ($request->isHierarchy()) {
            $query->orderBy('resources.id');
        }

        $paginated = $query->simplePaginate($perPage, ['*'], 'page', $page);
        $resources = $paginated->getCollection();
        $igsns = match ($unit) {
            'roots' => $this->listingRows($resources, $this->hierarchyQuery->rowDetails($this->resourceIds($resources))),
            'matches' => $this->matchingHierarchyRows($resources, $base, $this->isDefaultSort($sortKey, $sortDirection)),
            default => $this->listingRows($resources),
        };

        // Check if current user is admin (only admins can delete IGSNs)
        $user = $request->user();
        $canDelete = $user !== null && $user->role === UserRole::ADMIN;
        $canRegister = $user?->can('register-doi') ?? false;

        $canUpdateDataCiteLandingPageUrls = $user?->can('update-datacite-landing-page-urls') ?? false;
        $urlUpdateRun = $canUpdateDataCiteLandingPageUrls
            ? DataCiteUrlUpdateRun::query()->active()->latest()->first()
                ?? DataCiteUrlUpdateRun::query()->where('scope', DataCiteUrlUpdateScope::IGSNS)->latest()->first()
            : null;
        $registrationRun = $canRegister
            ? IgsnRegistrationRun::query()->forUser($user)->active()->latest()->first()
                ?? IgsnRegistrationRun::query()->forUser($user)->latest()->first()
            : null;

        return Inertia::render('igsns/index', [
            'igsns' => $igsns,
            'view' => $request->isHierarchy() ? 'hierarchy' : 'list',
            'pagination' => [
                'unit' => $unit,
                'current_page' => $paginated->currentPage(),
                'last_page' => null,
                'per_page' => $paginated->perPage(),
                'total' => null,
                'from' => $paginated->firstItem(),
                'to' => $paginated->lastItem(),
                'has_more' => $paginated->hasMorePages(),
                'count_status' => 'pending',
                'filter_fingerprint' => $this->countFingerprint($criteria, $unit),
            ],
            'sort' => [
                'key' => $sortKey,
                'direction' => $sortDirection,
            ],
            'search' => $search,
            'contactSelection' => app(ContactPersonFilterService::class)->describe($criteria['contact']),
            'totalCount' => null,
            'canDelete' => $canDelete,
            'canRegister' => $canRegister,
            'landingPageSetupRunId' => Inertia::always($user === null ? null : IgsnLandingPageSetupRun::latestFor($user)),
            'canSendReviewLinks' => $user?->can('send-review-links') ?? false,
            // Replace cached migration permissions and run data on partial reloads.
            'canUpdateDataCiteLandingPageUrls' => Inertia::always($canUpdateDataCiteLandingPageUrls),
            'dataCiteUrlUpdateRun' => Inertia::always($urlUpdateRun === null ? null : $this->dataCiteUrlUpdateRunPresenter->run($urlUpdateRun)),
            'igsnRegistrationRun' => $registrationRun === null ? null : $this->igsnRegistrationRunPresenter->run($registrationRun),
            'filters' => array_filter([
                'contact' => $criteria['contact'],
                'prefix' => $prefix,
                'status' => $status,
                'community_id' => $communityId,
                'without_community' => $withoutCommunity ?: null,
            ], static fn (mixed $value): bool => $value !== null),
            'filterOptions' => $this->getFilterOptionsData($base),
        ]);
    }

    /**
     * Resolve exact IGSN totals independently from the result-page request.
     */
    public function count(IndexIgsnsRequest $request): JsonResponse
    {
        $criteria = $this->resolveListingCriteria($request);
        $countCriteria = $this->countCriteria($criteria);
        $unit = $this->pageUnit($request, $criteria);

        $filteredTotal = $this->listingCountService->remember(
            CacheKey::IGSN_LISTING_COUNT,
            ['scope' => 'filtered', ...$countCriteria],
            function () use ($criteria): int {
                $query = $this->baseQuery();
                $this->applyListingFilters($query, $criteria);

                return $query->count();
            },
        );

        $inventoryTotal = $this->hasListingFilters($criteria)
            ? $this->listingCountService->remember(
                CacheKey::IGSN_LISTING_COUNT,
                ['scope' => 'inventory'],
                fn (): int => $this->baseQuery()->count(),
            )
            : $filteredTotal;
        $pageTotal = $unit === 'roots' ? $this->hierarchyQuery->roots($this->baseQuery())->count() : $filteredTotal;

        return response()->json([
            'filter_fingerprint' => $this->countFingerprint($criteria, $unit),
            'filtered_total' => $filteredTotal,
            'inventory_total' => $inventoryTotal,
            'pagination_total' => $pageTotal,
            'last_page' => max(1, (int) ceil($pageTotal / $criteria['per_page'])),
            'count_status' => 'ready',
        ]);
    }

    public function children(Request $request, Resource $resource): JsonResponse
    {
        app(ResourceListingProjectionRefreshService::class)->flushPending();
        $base = $this->baseQuery();
        abort_unless((clone $base)->whereKey($resource->id)->exists(), 404);
        $this->hierarchyIndex->refreshPending();
        [$sortKey, $sortDirection] = $this->resolveSortState($request);
        $page = max(1, min($request->integer('page', 1), intdiv(PHP_INT_MAX, IgsnListingHierarchyQueryService::CHILDREN_PER_PAGE)));
        $perPage = IgsnListingHierarchyQueryService::CHILDREN_PER_PAGE;

        if ($this->isDefaultSort($sortKey, $sortDirection)) {
            // MySQL has no natural sort order, so the page is cut from the sorted IDs of all children.
            $ids = $this->sampleFamily->sortedIds($this->hierarchyQuery->children(clone $base, $resource->id));
            $positions = array_flip(array_slice($ids, ($page - 1) * $perPage, $perPage));
            $resources = $this->buildQueryFrom($base)->whereIntegerInRaw('resources.id', array_keys($positions))->get()
                ->sortBy(static fn (Resource $child): int => $positions[$child->id])->values();
            $hasMore = count($ids) > $page * $perPage;
        } else {
            $query = $this->hierarchyQuery->children($this->buildQueryFrom($base), $resource->id);
            $this->applySorting($query, $sortKey, $sortDirection);
            $paginated = $query->orderBy('resources.id')->simplePaginate($perPage, ['*'], 'page', $page);
            $resources = $paginated->getCollection();
            $hasMore = $paginated->hasMorePages();
        }

        return response()->json([
            'igsns' => $this->listingRows($resources, $this->hierarchyQuery->rowDetails($this->resourceIds($resources))),
            'has_more' => $hasMore,
        ]);
    }

    /**
     * Return available filter options for the IGSN list.
     *
     * Provides distinct IGSN prefixes (DOI part before the slash), distinct
     * workflow statuses, and Communities currently assigned to IGSNs.
     */
    public function filterOptions(): JsonResponse
    {
        app(ResourceListingProjectionRefreshService::class)->flushPending();

        return response()->json($this->getFilterOptionsData($this->baseQuery()));
    }

    /**
     * Compute the available filter options from a base query.
     *
     * Shared between the JSON endpoint and the Inertia page props.
     *
     * @param  Builder<\App\Models\Resource>  $base
     * @return array{prefixes: list<string>, statuses: list<string>, communities: list<array{id: int, name: string}>}
     */
    private function getFilterOptionsData(Builder $base): array
    {
        /** @var list<string> $prefixes */
        $prefixes = [];
        /** @var list<string> $statuses */
        $statuses = [];
        /** @var list<array{id: int, name: string}> $communities */
        $communities = [];

        try {
            $driver = DB::getDriverName();

            // Extract DOI prefix (part before the first slash)
            // Use database-specific syntax for MySQL vs SQLite compatibility
            $prefixExpr = $driver === 'sqlite'
                ? "SUBSTR(doi, 1, INSTR(doi, '/') - 1)"
                : "SUBSTRING_INDEX(doi, '/', 1)";

            /** @var list<string> $prefixes */
            $prefixes = (clone $base)
                ->whereNotNull('doi')
                ->where('doi', 'like', '%/%')
                ->selectRaw("DISTINCT {$prefixExpr} as prefix")
                ->pluck('prefix')
                ->sort()
                ->values()
                ->all();
        } catch (\Throwable $e) {
            Log::warning('Failed to load IGSN prefix filter options', [
                'exception' => $e::class,
                'message' => $e->getMessage(),
            ]);
        }

        try {
            /** @var list<string> $statuses */
            $statuses = ResourceListingProjection::query()
                ->whereIn('resource_id', (clone $base)->select('id'))
                ->select('workflow_status')
                ->distinct()
                ->orderBy('workflow_status')
                ->pluck('workflow_status')
                ->all();
        } catch (\Throwable $e) {
            Log::warning('Failed to load IGSN status filter options', [
                'exception' => $e::class,
                'message' => $e->getMessage(),
            ]);
        }

        try {
            /** @var list<array{id: int, name: string}> $communities */
            $communities = Community::query()
                ->whereIn('id', (clone $base)
                    ->whereNotNull('community_id')
                    ->select('community_id'))
                ->orderBy('name')
                ->get(['id', 'name'])
                ->map(static fn (Community $community): array => [
                    'id' => $community->id,
                    'name' => $community->name,
                ])
                ->all();
        } catch (\Throwable $e) {
            Log::warning('Failed to load IGSN community filter options', [
                'exception' => $e::class,
                'message' => $e->getMessage(),
            ]);
        }

        return [
            'prefixes' => $prefixes,
            'statuses' => $statuses,
            'communities' => $communities,
        ];
    }

    /**
     * Delete an IGSN resource.
     *
     * Only admins can delete IGSN resources.
     */
    public function destroy(Request $request, Resource $resource): RedirectResponse
    {
        $user = $request->user();

        // Only admins can delete IGSNs
        if ($user === null || $user->role !== UserRole::ADMIN) {
            abort(403, 'You are not authorized to delete this IGSN.');
        }

        // Verify this is actually an IGSN resource (has igsnMetadata)
        if ($resource->igsnMetadata === null) {
            abort(404, 'IGSN not found.');
        }

        $resource->delete();

        return redirect()
            ->route('igsns.index')
            ->with('success', 'IGSN deleted successfully.');
    }

    /**
     * Export an IGSN resource as DataCite JSON.
     */
    public function exportJson(Resource $resource, JsonSchemaValidator $validator): HttpResponse
    {
        $this->ensureRegisteredForExport($resource);

        if (request()->query('revision') === 'v2') {
            return $this->downloadDataCiteProfile($resource, 'json');
        }

        $filename = $this->exportFilename($resource, 'json');
        $resource->doi = $resource->assignedIgsnDoi() ?? $resource->doi;
        $exporter = new DataCiteJsonExporter;
        $dataCiteData = $exporter->export($resource);

        try {
            $validator->validate($dataCiteData['data']['attributes']);
        } catch (JsonValidationException $e) {
            return $this->exportValidationError($e, 'JSON');
        }

        return response()->streamDownload(function () use ($dataCiteData): void {
            echo json_encode($dataCiteData, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        }, $filename, [
            'Content-Type' => 'application/json; charset=utf-8',
            'Content-Disposition' => "attachment; filename=\"{$filename}\"",
        ]);
    }

    /**
     * Export an IGSN resource as DataCite Linked Data JSON-LD.
     */
    public function exportJsonLd(
        Resource $resource,
        DataCiteLinkedDataExporter $exporter,
        DataCiteJsonLdContextService $context,
        DataCiteJsonLdToJsonConverterService $converter,
        JsonSchemaValidator $validator,
    ): HttpResponse {
        $this->ensureRegisteredForExport($resource);

        if (request()->query('revision') === 'v2') {
            return $this->downloadDataCiteProfile($resource, 'jsonld');
        }

        $filename = $this->exportFilename($resource, 'jsonld');
        $resource->doi = $resource->assignedIgsnDoi() ?? $resource->doi;
        $jsonLd = $exporter->export($resource);

        try {
            $context->assertSupportedDocument($jsonLd);
            $validator->validate($converter->convert($jsonLd, $context, numericCoordinates: true));
            $content = json_encode($jsonLd, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        } catch (JsonValidationException $e) {
            return $this->exportValidationError($e, 'JSON-LD');
        } catch (JsonLdConversionException|JsonException $e) {
            return response()->json(['message' => 'JSON-LD export validation failed. '.$e->getMessage()], 422);
        }

        return response($content, 200, [
            'Content-Type' => 'application/ld+json; charset=utf-8',
            'Content-Disposition' => "attachment; filename=\"{$filename}\"",
        ]);
    }

    private function ensureRegisteredForExport(Resource $resource): void
    {
        abort_if($resource->igsnMetadata === null, 404, 'IGSN not found.');

        if (! $resource->hasConfirmedIgsnRegistration()) {
            abort(response()->json([
                'error' => 'igsn_registration_required',
                'message' => 'Register this IGSN at DataCite before exporting its metadata.',
            ], 422));
        }
    }

    private function downloadDataCiteProfile(Resource $resource, string $format): HttpResponse
    {
        try {
            return app(DataCiteProfileResourceService::class)->download($resource, $format);
        } catch (UnprocessableEntityHttpException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }

    private function exportValidationError(JsonValidationException $e, string $format): JsonResponse
    {
        return response()->json([
            'message' => "{$format} export validation failed against DataCite Schema.",
            'errors' => $e->getErrors(),
            'schema_version' => $e->getSchemaVersion(),
        ], 422);
    }

    private function exportFilename(Resource $resource, string $extension): string
    {
        $igsn = $resource->doi ?? "resource-{$resource->id}";
        $safeIgsn = preg_replace('/[^a-zA-Z0-9._-]/', '-', $igsn);
        if ($safeIgsn === null) {
            report(new \RuntimeException("preg_replace failed for IGSN: {$igsn}"));
            $safeIgsn = "resource-{$resource->id}";
        }

        return "igsn-{$safeIgsn}.{$extension}";
    }

    public function registerAtDataCite(
        RegisterIgsnRequest $request,
        Resource $resource,
        IgsnRegistrationPlanService $plans,
        IgsnRegistrationRunService $runs,
    ): JsonResponse {
        /** @var User $user */
        $user = $request->user();

        abort_if($resource->igsnMetadata === null, 404, 'IGSN not found.');
        $approval = $request->parentApproval();
        if ($approval !== null) {
            if ($resource->hasConfirmedIgsnRegistration()) {
                return $this->alreadyRegisteredResponse();
            }
            $run = $runs->start([$resource->id], $user, $approval);

            return response()->json(['run' => $this->igsnRegistrationRunPresenter->run($run)], 202);
        }

        return $this->runSingleDataCiteAction($resource, $user, $plans);
    }

    public function updateMetadataAtDataCite(RegisterIgsnRequest $request, Resource $resource): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        abort_if($resource->igsnMetadata === null, 404, 'IGSN not found.');

        return $this->runSingleDataCiteAction($resource, $user);
    }

    private function runSingleDataCiteAction(Resource $resource, User $user, ?IgsnRegistrationPlanService $firstRegistration = null): JsonResponse
    {
        $update = $firstRegistration === null;
        $registrationLock = $this->igsnRegistrationExclusion->resourceLock($resource->id);
        if (! $registrationLock->get()) {
            return response()->json([
                'error' => 'Registration in progress',
                'message' => 'This IGSN is currently being registered. Please try again shortly.',
            ], 409);
        }

        try {
            if ($this->igsnRegistrationExclusion->hasActiveRun($resource->id)) {
                return response()->json([
                    'error' => 'Registration already queued',
                    'message' => 'This IGSN is already part of an active batch registration.',
                ], 409);
            }

            $resource->refresh();
            $resource->loadMissing('landingPage');
            $registered = $resource->hasConfirmedIgsnRegistration();
            if (! $update && $registered) {
                return $this->alreadyRegisteredResponse();
            }
            if ($update && ! $registered) {
                return response()->json(['error' => 'igsn_registration_required', 'message' => 'Register this IGSN before updating its metadata.'], 409);
            }
            $productionRegistration = ! $update && ! app(DataCiteModeResolverService::class)->shouldUseTestMode($user);
            if ($productionRegistration && $resource->needsIgsnReconciliation()) {
                return $this->performDataCiteRegistration($resource, $user, false);
            }
            if ($resource->landingPage === null && ! ($productionRegistration && $resource->igsnMetadata?->registration_needs_verification)) {
                if ($productionRegistration) {
                    ResourceDoiPublicationService::clearImportedIgsnYear($resource);
                }

                return response()->json([
                    'error' => 'Landing page required',
                    'message' => 'A landing page must be set up before registering at DataCite.',
                ], 422);
            }
            $plan = null;
            if ($firstRegistration !== null) {
                try {
                    $plan = $firstRegistration->prepare([$resource->id], $user);
                } catch (ValidationException $exception) {
                    if ($productionRegistration) {
                        ResourceDoiPublicationService::clearImportedIgsnYear($resource);
                    }
                    throw $exception;
                }
                $firstRegistration->requireApproval($plan, $user, null);
                if ($productionRegistration) {
                    ResourceDoiPublicationService::clearImportedIgsnYear($resource);
                }
            }

            return $this->performDataCiteRegistration($resource, $user, $update, $plan->parents ?? []);
        } finally {
            $registrationLock->release();
        }
    }

    private function alreadyRegisteredResponse(): JsonResponse
    {
        $error = DataCiteVerificationException::igsnAlreadyRegistered();

        return response()->json(['error' => $error->reason, 'message' => $error->getMessage()], 409);
    }

    /** @param array<int, array{resource_id: ?int, identifier: string}> $parents */
    private function performDataCiteRegistration(Resource $resource, User $user, bool $update, array $parents = []): JsonResponse
    {
        $metadata = $resource->igsnMetadata;
        if ($metadata === null) {
            abort(404, 'IGSN not found.');
        }

        if (app(DataCiteModeResolverService::class)->shouldUseTestMode($user)) {
            try {
                $run = app(IgsnRegistrationPreviewService::class)->single($resource, $user, $parents, $update);
            } catch (DataCiteVerificationException $exception) {
                return response()->json(['error' => $exception->reason, 'message' => $exception->getMessage()], 422);
            } catch (\InvalidArgumentException $exception) {
                return response()->json(['message' => $exception->getMessage()], 422);
            }

            return response()->json(['mode' => 'simulation', 'run' => $this->igsnRegistrationRunPresenter->run($run)]);
        }

        $previousUploadState = $metadata->only(['upload_status', 'upload_error_message']);
        try {
            $service = app(DataCiteRegistrationFactoryService::class)->forMode(false);
            if ($update) {
                // Already registered → update metadata
                $response = $service->updateMetadata($resource);
                $doi = $response['data']['id'] ?? $resource->doi;

                // Keep status as registered after successful update
                $metadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);

                Log::info('IGSN metadata updated at DataCite', [
                    'resource_id' => $resource->id,
                    'doi' => $doi,
                ]);

                return response()->json([
                    'success' => true,
                    'message' => 'IGSN metadata updated at DataCite.',
                    'doi' => $doi,
                    'mode' => $service->isTestMode() ? 'test' : 'production',
                    'updated' => true,
                ]);
            }

            // New registration
            $service->verifyHistoricalIgsn($resource);
            $metadata->updateStatus(IgsnMetadata::STATUS_REGISTERING);
            $response = $service->registerIgsn($resource);
            if (($response['complete'] ?? true) !== true) {
                $metadata->markAsError('DOI publication needs reconciliation.');

                return response()->json([
                    'success' => false,
                    'message' => 'The landing page is public; DOI publication needs reconciliation. Resume registration to check the saved attempt.',
                    'publication' => $response['publication'] ?? null,
                ], 202);
            }
            $resource->refresh();
            $doi = $response['data']['id'] ?? $resource->doi;

            $metadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);

            Log::info('IGSN registered at DataCite', [
                'resource_id' => $resource->id,
                'doi' => $doi,
            ]);

            return response()->json([
                'success' => true,
                'message' => 'IGSN registered at DataCite successfully.',
                'doi' => $doi,
                'mode' => $service->isTestMode() ? 'test' : 'production',
                'updated' => false,
            ]);
        } catch (DataCiteVerificationException $e) {
            if ($e->reason === DataCiteVerificationException::IGSN_ALREADY_REGISTERED) {
                return $this->alreadyRegisteredResponse();
            }
            if ($e->retryable) {
                // A retry must preserve the choice between registration and metadata update.
                $metadata->update($previousUploadState);
            } else {
                $metadata->markAsError($e->getMessage(), $update);
            }

            Log::warning('IGSN registration verification failed', [
                'resource_id' => $resource->id,
                'reason' => $e->reason,
                'retryable' => $e->retryable,
                'error' => $e->getMessage(),
            ]);

            return response()->json([
                'error' => $e->reason,
                'message' => $e->getMessage(),
            ], $e->retryable ? 503 : 422);

        } catch (\InvalidArgumentException $e) {
            $metadata->markAsError($e->getMessage(), $update);

            Log::warning('IGSN registration invalid request', [
                'resource_id' => $resource->id,
                'error' => $e->getMessage(),
            ]);

            return response()->json([
                'error' => 'Invalid request',
                'message' => $e->getMessage(),
            ], 422);

        } catch (\RuntimeException $e) {
            $metadata->markAsError($e->getMessage(), $update);

            Log::warning('IGSN registration runtime error', [
                'resource_id' => $resource->id,
                'error' => $e->getMessage(),
            ]);

            return response()->json([
                'error' => 'Registration failed',
                'message' => $e->getMessage(),
            ], 422);

        } catch (RequestException $e) {
            // DataCite API error
            $apiResponse = $e->response;
            /** @phpstan-ignore notIdentical.alwaysTrue */
            $statusCode = $apiResponse !== null ? $apiResponse->status() : 500;
            /** @phpstan-ignore notIdentical.alwaysTrue */
            $apiError = $apiResponse !== null ? $apiResponse->json() : null;

            $errorMessage = 'Failed to communicate with DataCite API.';
            if (isset($apiError['errors']) && is_array($apiError['errors']) && count($apiError['errors']) > 0) {
                $firstError = $apiError['errors'][0];
                $errorMessage = $firstError['title'] ?? $firstError['detail'] ?? $errorMessage;
            }

            $metadata->markAsError($errorMessage, $update);

            Log::error('DataCite API error during IGSN registration', [
                'resource_id' => $resource->id,
                'status' => $statusCode,
                'error' => $e->getMessage(),
                'api_response' => $apiError,
            ]);

            return response()->json([
                'error' => 'DataCite API error',
                'message' => $errorMessage,
                'details' => config('app.debug') ? $apiError : null,
            ], $statusCode >= 400 && $statusCode < 500 ? $statusCode : 500);

        } catch (\Exception $e) {
            $safeMessage = 'An unexpected error occurred during IGSN registration. Please contact support.';
            $metadata->markAsError($safeMessage, $update);

            Log::error('Unexpected error during IGSN registration', [
                'resource_id' => $resource->id,
                'error' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);

            return response()->json([
                'error' => 'Unexpected error',
                'message' => config('app.debug')
                    ? $e->getMessage()
                    : $safeMessage,
            ], 500);
        }
    }

    /**
     * Base query for IGSN resources without eager-loading.
     *
     * Shared by buildQueryFrom(), filterOptions(), and other methods
     * to ensure consistent scoping (Physical Object type + igsnMetadata).
     *
     * @return Builder<Resource>
     */
    private function baseQuery(): Builder
    {
        return app(IgsnListingQueryService::class)->baseQuery();
    }

    /**
     * Clone a base query and add eager-loading for the IGSN list.
     *
     * @param  Builder<Resource>  $base
     * @return Builder<Resource>
     */
    private function buildQueryFrom(Builder $base): Builder
    {
        return (clone $base)->select('resources.*')->addSelect([
            'publicstatus' => ResourceListingProjection::query()->select('workflow_status')->whereColumn('resource_id', 'resources.id'),
        ])->with([
            'titles',
            'igsnMetadata',
            'geoLocations',
            'successfulDoiPublications:id,resource_id,doi',
            'latestDoiPublication:id,resource_id,operation,status',
            'creators.creatorable',
            'dates.dateType',
            'landingPage',
        ]);
    }

    /**
     * @param  iterable<Resource>  $resources
     * @param  array<int, array{parent_id: ?int, child_count: int, parent_unavailable: bool, context: bool}>  $details
     * @return list<array<string, mixed>>
     */
    private function listingRows(iterable $resources, array $details = []): array
    {
        // Resolve vocabulary IDs once for the complete response, including context rows.
        $mainTitleTypeId = TitleType::query()->where('slug', 'MainTitle')->value('id');
        $collectedDateTypeId = DateType::query()->where('slug', 'Collected')->value('id');
        $rows = [];
        foreach ($resources as $resource) {
            $row = $this->transformResource($resource, $mainTitleTypeId, $collectedDateTypeId);
            if (isset($details[$resource->id])) {
                $row['hierarchy'] = $details[$resource->id];
            }
            $rows[] = $row;
        }

        return $rows;
    }

    /**
     * @param  Collection<int, Resource>  $matches
     * @param  Builder<Resource>  $base
     * @return list<array<string, mixed>>
     */
    private function matchingHierarchyRows(Collection $matches, Builder $base, bool $inFamilyOrder): array
    {
        $matchIds = $this->resourceIds($matches);
        $paths = $this->hierarchyQuery->ancestorPaths($matchIds);
        $visible = $matches->keyBy('id')->all();
        foreach (array_chunk(array_diff(array_keys($paths), $matchIds), 500) as $ids) {
            $visible += $this->buildQueryFrom($base)->whereIntegerInRaw('resources.id', $ids)->get()->keyBy('id')->all();
        }
        $siblingPositions = $inFamilyOrder
            ? array_flip($this->sampleFamily->sortedIds((clone $base)->whereIntegerInRaw('resources.id', array_keys($visible))))
            : [];
        $details = $this->hierarchyQuery->orderedMatches($matchIds, $paths, $visible, $siblingPositions);

        return $this->listingRows(array_map(static fn (int $id): Resource => $visible[$id], array_keys($details)), $details);
    }

    /**
     * @param  Collection<int, Resource>  $resources
     * @return list<int>
     */
    private function resourceIds(Collection $resources): array
    {
        return array_values(array_map(static fn (int|string $id): int => (int) $id, $resources->modelKeys()));
    }

    /**
     * Transform a Resource into the IGSN list format.
     *
     * @return array<string, mixed>
     */
    private function transformResource(Resource $resource, ?int $mainTitleTypeId, ?int $collectedDateTypeId): array
    {
        // Find the main title by type, fallback to first title, then 'Untitled'
        $mainTitleRecord = ($mainTitleTypeId === null
            ? null
            : $resource->titles->firstWhere('title_type_id', $mainTitleTypeId))
            ?? $resource->titles->first();
        $mainTitle = $mainTitleRecord !== null ? $mainTitleRecord->value : 'Untitled';

        $metadata = $resource->igsnMetadata;

        // Get collection date from dates relation (using date_type_id for reliable filtering)
        $collectionDate = $collectedDateTypeId === null
            ? null
            : $resource->dates->firstWhere('date_type_id', $collectedDateTypeId);

        // Get first geo location
        $geoLocation = $resource->geoLocations->first();

        // Get first creator
        $firstCreator = $resource->creators->first();
        $unresolvedCollector = $metadata?->unresolvedCollectorName();

        $status = $resource->getAttribute('publicstatus') ?? $resource->publicStatus();
        $reviewUrl = $status === 'review' && $resource->landingPage?->hasDraftPreview() && request()->user()?->can('send-review-links')
            ? $resource->landingPage->preview_url : null;
        $registered = $resource->hasConfirmedIgsnRegistration();

        return [
            'id' => $resource->id,
            'publicstatus' => $status,
            'published_doi' => $status === 'published' ? ($metadata?->publication_check['doi'] ?? null) : null,
            'review_url' => $reviewUrl,
            'igsn' => $resource->doi, // IGSN is stored in DOI field
            'title' => $mainTitle,
            'sample_type' => $metadata?->sample_type,
            'material' => $metadata?->material,
            'collection_date' => $this->formatCollectionDate($collectionDate),
            'location' => $geoLocation->place ?? $this->formatCoordinates($geoLocation),
            'latitude' => $geoLocation?->point_latitude,
            'longitude' => $geoLocation?->point_longitude,
            'upload_status' => $metadata->upload_status ?? IgsnMetadata::STATUS_PENDING,
            'registration_operation' => $registered ? 'update' : ($metadata?->registration_needs_verification ? 'verify' : 'register'),
            'can_export_datacite' => $registered && DataCiteDateFormatService::isPublicationYear((string) $resource->publication_year),
            'upload_error_message' => $metadata?->upload_error_message,
            'parent_resource_id' => $metadata?->parent_resource_id,
            'community_id' => $resource->community_id,
            'collector' => $unresolvedCollector ?? $this->formatCreator($firstCreator),
            'collector_review' => $unresolvedCollector !== null && $resource->landingPage?->is_tombstone !== true
                && request()->user()?->can('curate-igsn-collector')
                ? ['name' => $unresolvedCollector, 'orcid' => $metadata->collector['orcid'] ?? null] : null,
            'has_landing_page' => $resource->landingPage !== null,
            'landing_page_status' => $resource->landingPage?->status,
            'created_at' => $resource->created_at?->toISOString(),
            'updated_at' => $resource->updated_at?->toISOString(),
        ];
    }

    /**
     * Format collection date from ResourceDate model.
     * Handles both single dates (date_value) and date ranges (start_date/end_date).
     */
    private function formatCollectionDate(?ResourceDate $date): ?string
    {
        if ($date === null) {
            return null;
        }

        // If start_date and end_date are set, format as range
        if ($date->start_date !== null) {
            return $date->end_date !== null
                ? "{$date->start_date} – {$date->end_date}"
                : $date->start_date;
        }

        // Fall back to date_value for single dates
        return $date->date_value;
    }

    /**
     * Format coordinates as a string.
     */
    private function formatCoordinates(?GeoLocation $geoLocation): ?string
    {
        if ($geoLocation === null || $geoLocation->point_latitude === null || $geoLocation->point_longitude === null) {
            return null;
        }

        return sprintf('%.4f, %.4f', $geoLocation->point_latitude, $geoLocation->point_longitude);
    }

    /**
     * Format creator name.
     */
    private function formatCreator(?ResourceCreator $creator): ?string
    {
        if ($creator === null || ! $creator->isPerson()) {
            return null;
        }

        $person = $creator->creatorable;

        if (! $person instanceof Person) {
            return null;
        }

        $resolvedName = $this->creatorNameResolver->resolve($creator, $person);
        if ($resolvedName['source'] === 'person'
            && $resolvedName['given_name'] === null
            && $resolvedName['family_name'] === null
        ) {
            return null;
        }

        return $resolvedName['name'];
    }

    /**
     * Resolve sort state from request.
     *
     * @return array{0: string, 1: string}
     */
    private function resolveSortState(Request $request): array
    {
        $sortKey = $request->query('sort', self::DEFAULT_SORT_KEY);
        if ($sortKey === 'upload_status') {
            $sortKey = 'publicstatus';
        }
        $sortDirection = $request->query('direction', self::DEFAULT_SORT_DIRECTION);

        if (! is_string($sortKey) || ! in_array($sortKey, self::ALLOWED_SORT_KEYS, true)) {
            $sortKey = self::DEFAULT_SORT_KEY;
        }

        if (! is_string($sortDirection) || ! in_array($sortDirection, self::ALLOWED_SORT_DIRECTIONS, true)) {
            $sortDirection = self::DEFAULT_SORT_DIRECTION;
        }

        return [$sortKey, $sortDirection];
    }

    /**
     * No column has been chosen: the page also sends the default sort explicitly.
     * Children then follow the order of the sample family.
     */
    private function isDefaultSort(string $sortKey, string $sortDirection): bool
    {
        return $sortKey === self::DEFAULT_SORT_KEY && $sortDirection === self::DEFAULT_SORT_DIRECTION;
    }

    /**
     * @return array{
     *     page:int,
     *     per_page:int,
     *     search:string,
     *     contact:?string,
     *     prefix:string,
     *     status:string,
     *     community_id:int|null,
     *     without_community:bool,
     *     sort:string,
     *     direction:string
     * }
     */
    private function resolveListingCriteria(IndexIgsnsRequest $request): array
    {
        app(ResourceListingProjectionRefreshService::class)->flushPending();
        if ($request->isHierarchy()) {
            $this->hierarchyIndex->refreshPending();
        }
        $search = trim((string) $request->query('search', ''));

        if (mb_strlen($search) < self::MIN_SEARCH_LENGTH) {
            $search = '';
        }

        $status = trim((string) $request->query('status', ''));

        if ($status !== '' && ! in_array($status, ['draft', 'curation', 'review', 'published'], true)) {
            $status = '';
        }

        [$sortKey, $sortDirection] = $this->resolveSortState($request);

        return [
            'page' => max(1, (int) $request->query('page', 1)),
            'contact' => $request->validated('contact'),
            'per_page' => $request->perPage(),
            'search' => $search,
            'prefix' => trim((string) $request->query('prefix', '')),
            'status' => $status,
            'community_id' => $request->communityId(),
            'without_community' => $request->withoutCommunity(),
            'sort' => $sortKey,
            'direction' => $sortDirection,
        ];
    }

    /**
     * @param  array<string, mixed>  $criteria
     * @return array<string, mixed>
     */
    private function countCriteria(array $criteria): array
    {
        return [
            'search' => $criteria['search'],
            'contact' => $criteria['contact'],
            'prefix' => $criteria['prefix'],
            'status' => $criteria['status'],
            'community_id' => $criteria['community_id'],
            'without_community' => $criteria['without_community'],
        ];
    }

    /** @param array<string, mixed> $criteria */
    private function hasListingFilters(array $criteria): bool
    {
        return $criteria['search'] !== ''
            || $criteria['contact'] !== null
            || $criteria['prefix'] !== ''
            || $criteria['status'] !== ''
            || $criteria['community_id'] !== null
            || $criteria['without_community'];
    }

    /**
     * @param  array<string, mixed>  $criteria
     * @return 'samples'|'roots'|'matches'
     */
    private function pageUnit(IndexIgsnsRequest $request, array $criteria): string
    {
        if (! $request->isHierarchy()) {
            return 'samples';
        }

        return $this->hasListingFilters($criteria) ? 'matches' : 'roots';
    }

    /** @param array<string, mixed> $criteria */
    private function countFingerprint(array $criteria, string $unit): string
    {
        return $this->listingCountService->fingerprint([...$this->countCriteria($criteria), 'unit' => $unit]);
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  array{prefix: string, status: string, community_id: ?int, without_community: bool, search: string, contact: ?string}  $criteria
     */
    private function applyListingFilters(Builder $query, array $criteria): void
    {
        $this->applyFilters($query, $criteria['prefix'], $criteria['status'], $criteria['community_id'], $criteria['without_community']);
        $this->applySearch($query, $criteria['search']);
        app(ContactPersonFilterService::class)->apply($query, $criteria['contact']);
    }

    /**
     * Apply prefix, status, and Community filters to the query.
     *
     * @param  Builder<Resource>  $query
     */
    private function applyFilters(
        Builder $query,
        string $prefix,
        string $status,
        ?int $communityId,
        bool $withoutCommunity,
    ): void {
        if ($prefix !== '') {
            // Escape SQL LIKE meta-characters in the prefix
            $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $prefix);
            $query->whereRaw('doi like ? escape ?', [$escaped.'/%', '\\']);
        }

        if ($status !== '') {
            $query->whereIn('resources.id', ResourceListingProjection::query()->select('resource_id')->where('workflow_status', $status));
        }

        if ($withoutCommunity) {
            $query->whereNull('community_id');
        } elseif ($communityId !== null) {
            $query->where('community_id', $communityId);
        }
    }

    /**
     * Apply text search filter to the query.
     *
     * All words and quoted phrases have to occur in the DOI field (where IGSN is stored)
     * or in title values.
     *
     * @param  Builder<Resource>  $query
     */
    private function applySearch(Builder $query, string $search): void
    {
        foreach (SearchQueryTerms::parse($search) as $term) {
            $this->applySearchTerm($query, $term);
        }
    }

    /**
     * A complete IGSN DOI also finds samples that are stored under their bare IGSN.
     *
     * @param  Builder<Resource>  $query
     */
    private function applySearchTerm(Builder $query, string $term): void
    {
        // Escape SQL LIKE meta-characters so %, _ and \ in user input are treated literally.
        // Use an explicit ESCAPE clause so this works on both MySQL and SQLite.
        $escape = static fn (string $value): string => str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $value);
        $pattern = "%{$escape($term)}%";

        $query->where(function (Builder $q) use ($term, $escape, $pattern): void {
            $q->whereRaw('doi like ? escape ?', [$pattern, '\\'])
                ->orWhereHas('titles', function (Builder $titleQuery) use ($pattern): void {
                    $titleQuery->whereRaw('value like ? escape ?', [$pattern, '\\']);
                });

            foreach (IdentifierSearchQuery::identityVariants($term) as $variant) {
                $q->orWhere(static function (Builder $igsnQuery) use ($variant, $escape): void {
                    $igsnQuery->whereRaw('doi like ? escape ?', [$escape($variant).'%', '\\']);
                    if (! str_contains($variant, '/')) {
                        $igsnQuery->where('doi', 'not like', '%/%');
                    }
                });
            }
        });
    }

    /**
     * Apply sorting to the query.
     *
     * @param  Builder<Resource>  $query
     */
    private function applySorting(Builder $query, string $sortKey, string $sortDirection): void
    {
        $direction = $sortDirection === 'asc' ? 'asc' : 'desc';

        switch ($sortKey) {
            case 'igsn':
                $query->orderBy('doi', $direction);
                break;

            case 'title':
                // Sort by the first title (ordered by title_type_id to prioritize MainTitle)
                // Note: The column is named 'value' in the titles table
                $query->orderBy(function ($q) {
                    return $q->select('value as sort_value')
                        ->from('titles')
                        ->whereColumn('titles.resource_id', 'resources.id')
                        ->orderBy('title_type_id')
                        ->limit(1);
                }, $direction);
                break;

            case 'publicstatus':
                $query->orderBy(ResourceListingProjection::query()->select('workflow_status_rank')->whereColumn('resource_id', 'resources.id'), $direction);
                break;

            case 'sample_type':
            case 'material':
                $query->orderBy(function ($q) use ($sortKey) {
                    return $q->select($sortKey)
                        ->from('igsn_metadata')
                        ->whereColumn('igsn_metadata.resource_id', 'resources.id')
                        ->limit(1);
                }, $direction);
                break;

            case 'collection_date':
                // Use COALESCE to prefer start_date over date_value (consistent with formatCollectionDate)
                // Note: The table is named 'dates' (not 'resource_dates') - see ResourceDate model
                $query->orderBy(function ($q) {
                    return $q->selectRaw('COALESCE(start_date, date_value) as sort_value')
                        ->from('dates')
                        ->join('date_types', 'dates.date_type_id', '=', 'date_types.id')
                        ->whereColumn('dates.resource_id', 'resources.id')
                        ->where('date_types.slug', 'Collected')
                        ->limit(1);
                }, $direction);
                break;

            default:
                $query->orderBy($sortKey, $direction);
                break;
        }
    }
}
