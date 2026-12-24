<?php

use App\Enums\PortalScope;
use App\Http\Controllers\Api\CitationLookupController;
use App\Http\Controllers\Api\RelatedIdentifierCitationLabelController;
use App\Http\Controllers\AssessmentController;
use App\Http\Controllers\BackgroundJobController;
use App\Http\Controllers\BatchIgsnController;
use App\Http\Controllers\BatchIgsnRegistrationController;
use App\Http\Controllers\BatchResourceExportController;
use App\Http\Controllers\BatchResourceRegistrationController;
use App\Http\Controllers\ChangelogController;
use App\Http\Controllers\CitationLabelReviewController;
use App\Http\Controllers\CommunityController;
use App\Http\Controllers\ContactMessageController;
use App\Http\Controllers\ContactPersonController;
use App\Http\Controllers\CsrfCookieController;
use App\Http\Controllers\CurationOverviewController;
use App\Http\Controllers\DashboardController;
use App\Http\Controllers\DashboardMetricsController;
use App\Http\Controllers\DatabaseDumpController;
use App\Http\Controllers\DataCiteDocumentationController;
use App\Http\Controllers\DataCiteSchemaController;
use App\Http\Controllers\DataCiteUrlUpdateController;
use App\Http\Controllers\DataEmbargoReleaseController;
use App\Http\Controllers\DebugController;
use App\Http\Controllers\DocsController;
use App\Http\Controllers\DoiValidationController;
use App\Http\Controllers\EditorController;
use App\Http\Controllers\EditorLoadProgressController;
use App\Http\Controllers\GuidedTourAssignmentController;
use App\Http\Controllers\HealthController;
use App\Http\Controllers\IdentifierChecksumController;
use App\Http\Controllers\IgsnCollectorController;
use App\Http\Controllers\IgsnController;
use App\Http\Controllers\IgsnCoreDocumentationController;
use App\Http\Controllers\IgsnCoreSchemaController;
use App\Http\Controllers\IgsnLandingPageSetupController;
use App\Http\Controllers\JsonLdContextController;
use App\Http\Controllers\LandingPageController;
use App\Http\Controllers\LandingPageDomainController;
use App\Http\Controllers\LandingPageDownloadRedirectController;
use App\Http\Controllers\LandingPagePreviewController;
use App\Http\Controllers\LandingPagePublicController;
use App\Http\Controllers\LandingPageTemplateController;
use App\Http\Controllers\LogController;
use App\Http\Controllers\NewsController;
use App\Http\Controllers\OaiPmh\OaiPmhController;
use App\Http\Controllers\OaiPmh\OaiPmhDocsController;
use App\Http\Controllers\PortalController;
use App\Http\Controllers\PortalCountController;
use App\Http\Controllers\PortalKeywordSuggestionController;
use App\Http\Controllers\PortalMapClusterMembersController;
use App\Http\Controllers\PortalMapController;
use App\Http\Controllers\PortalResourcePreviewController;
use App\Http\Controllers\PortalSearchAnalyticsController;
use App\Http\Controllers\PublicMetadataExportController;
use App\Http\Controllers\PublicTrafficController;
use App\Http\Controllers\RelatedItemController;
use App\Http\Controllers\ResolveInstrumentNamesController;
use App\Http\Controllers\ResourceController;
use App\Http\Controllers\ResourceCurationController;
use App\Http\Controllers\ResourceDoiRegistrationController;
use App\Http\Controllers\ResourceExportController;
use App\Http\Controllers\ResourceFilterController;
use App\Http\Controllers\ResourceInventoryController;
use App\Http\Controllers\ResourceReviewLinkController;
use App\Http\Controllers\ResourceReviewStatusController;
use App\Http\Controllers\ResourceTombstoneController;
use App\Http\Controllers\RobotsTxtController;
use App\Http\Controllers\SchemaCatalogController;
use App\Http\Controllers\Settings\PidSettingsController;
use App\Http\Controllers\Settings\ThesaurusReviewCompletionController;
use App\Http\Controllers\Settings\ThesaurusSettingsController;
use App\Http\Controllers\SitemapController;
use App\Http\Controllers\StaticPageController;
use App\Http\Controllers\StatisticsController;
use App\Http\Controllers\SystemMetricsController;
use App\Http\Controllers\TestHelperController;
use App\Http\Controllers\UploadIgsnCsvController;
use App\Http\Controllers\UploadJsonController;
use App\Http\Controllers\UploadXmlController;
use App\Http\Controllers\UserController;
use App\Http\Controllers\UserFeedbackController;
use App\Http\Controllers\VocabularyController;
use App\Http\Middleware\NormalizeCommunityFilters;
use App\Http\Middleware\PrioritizeInteractiveApiRequests;
use App\Models\Resource;
use App\Models\User;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\Support\Facades\Route;
use Illuminate\View\Middleware\ShareErrorsFromSession;

Route::get('/health', HealthController::class)->name('health');

Route::get('/metadata/contexts/datacite-4.7-v1.jsonld', JsonLdContextController::class)
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->name('metadata.context.datacite');

Route::get('/schemas/docs', SchemaCatalogController::class)->name('schemas.docs');

Route::get('/schemas/datacite/docs', [DataCiteDocumentationController::class, 'latest'])->name('schemas.datacite.docs.latest');
Route::get('/schemas/datacite/4.7/docs', [DataCiteDocumentationController::class, 'overview'])->name('schemas.datacite.docs');
Route::get('/schemas/datacite/4.7/docs/{format}/examples/{example}.{extension}', [DataCiteDocumentationController::class, 'example'])
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->name('schemas.datacite.docs.example');
Route::get('/schemas/datacite/4.7/docs/{format}', [DataCiteDocumentationController::class, 'format'])->name('schemas.datacite.docs.format');
Route::get('/schemas/datacite/4.7/{revision}/docs', [DataCiteDocumentationController::class, 'overview'])
    ->where('revision', 'v[1-9][0-9]*')->name('schemas.datacite.docs.revision');
Route::get('/schemas/datacite/4.7/{revision}/docs/{format}/examples/{example}.{extension}', [DataCiteDocumentationController::class, 'revisionExample'])
    ->where('revision', 'v[1-9][0-9]*')
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->name('schemas.datacite.docs.revision-example');
Route::get('/schemas/datacite/4.7/{revision}/docs/{format}', [DataCiteDocumentationController::class, 'revisionFormat'])
    ->where('revision', 'v[1-9][0-9]*')->name('schemas.datacite.docs.revision-format');

Route::get('/schemas/datacite/4.7/{revision}/{path}', [DataCiteSchemaController::class, 'revision'])
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->where('revision', 'v[1-9][0-9]*')
    ->where('path', '.+')
    ->name('schemas.datacite.revision');

Route::get('/schemas/datacite/4.7/{path}', [DataCiteSchemaController::class, 'current'])
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->where('path', '.+')
    ->name('schemas.datacite');

// Sanctum-compatible CSRF cookie endpoint (/sanctum/csrf-cookie).
// Sanctum itself is not installed – this lightweight route provides the
// same contract: the PreventRequestForgery middleware automatically sets the
// XSRF-TOKEN cookie on every response, so this endpoint only needs to
// return 204 No Content.
// Used by the session warmup hook and the 419 CSRF retry handler.
Route::get('/sanctum/csrf-cookie', CsrfCookieController::class)
    ->name('csrf-cookie');

// Debug route - only available in local/testing environments
if (app()->environment('local', 'testing')) {
    Route::get('/debug', DebugController::class)->name('debug');
}

// Crawler entry points (#1419). No session or CSRF cookie, so crawlers get cacheable responses.
Route::get('/robots.txt', RobotsTxtController::class)
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->name('robots');

Route::get('/sitemap.xml', [SitemapController::class, 'index'])
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->middleware('throttle:public-sitemap')
    ->name('sitemap.index');

Route::get('/sitemaps/{category}-{page}.xml', [SitemapController::class, 'show'])
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->middleware('throttle:public-sitemap')
    ->where(['category' => 'static|doi|igsn', 'page' => '[1-9][0-9]{0,5}'])
    ->name('sitemap.show');

Route::get('/', [StaticPageController::class, 'home'])->middleware('cache.headers:no_store;private')->name('home');

Route::get('/find', [StaticPageController::class, 'find'])->name('find');

Route::get('/communities', [StaticPageController::class, 'communities'])->name('communities.index');
Route::get('/communities/description', [StaticPageController::class, 'communityDescription'])->name('communities.description');
// The web server normally serves these images. Keep the same bookmarks under artisan serve.
Route::any('/images/data-centres/{logo}', [StaticPageController::class, 'redirectCommunityImage'])->where('logo', '[A-Za-z0-9_-]+\.(?:png|webp)');
Route::any('/images/find/data-centres.png', [StaticPageController::class, 'redirectCommunityImage']);
Route::get('/data-centres', [StaticPageController::class, 'redirectDataCentres'])->name('data-centres.index');
Route::get('/data-centres/description', [StaticPageController::class, 'redirectDataCentres'])->name('data-centres.description');

Route::get('/about', [StaticPageController::class, 'about'])->name('about');

Route::get('/legal-notice', [StaticPageController::class, 'legalNotice'])->name('legal-notice');

Route::get('/usage-statistics', [StaticPageController::class, 'usageStatistics'])->name('usage-statistics');

// Public Portals (DOI and IGSN discovery)
// ===========================================================
$registerPortalRoutes = static function (string $prefix, string $name, PortalScope $scope): void {
    Route::get($prefix, [PortalController::class, 'index'])
        ->defaults('portalScope', $scope->value)
        ->middleware('throttle:public-portal')
        ->name("portal.{$name}");

    Route::get("{$prefix}/count", PortalCountController::class)
        ->defaults('portalScope', $scope->value)
        ->middleware('throttle:public-portal')
        ->name("portal.{$name}.count");

    Route::get("{$prefix}/free-keyword-suggestions", PortalKeywordSuggestionController::class)
        ->defaults('portalScope', $scope->value)
        ->middleware('throttle:public-portal-suggestions')
        ->name("portal.{$name}.free-keyword-suggestions");

    Route::get("{$prefix}/map", PortalMapController::class)
        ->defaults('portalScope', $scope->value)
        ->middleware('throttle:public-portal-map')
        ->name("portal.{$name}.map");

    Route::get("{$prefix}/map/clusters/{clusterId}", PortalMapClusterMembersController::class)
        ->defaults('portalScope', $scope->value)
        ->middleware('throttle:public-portal-map')
        ->name("portal.{$name}.map-cluster-members");

    Route::get("{$prefix}/resources/{resourceId}/preview", PortalResourcePreviewController::class)
        ->where('resourceId', '[1-9][0-9]*')
        ->defaults('portalScope', $scope->value)
        ->middleware('throttle:public-portal')
        ->name("portal.{$name}.resource-preview");

    Route::post("{$prefix}/search-analytics", [PortalSearchAnalyticsController::class, 'store'])
        ->defaults('portalScope', $scope->value)
        ->middleware('throttle:public-portal')
        ->name("portal.{$name}.search-analytics");
};

Route::middleware(NormalizeCommunityFilters::class)->group(static function () use ($registerPortalRoutes): void {
    $registerPortalRoutes('/doi-search', 'doi', PortalScope::DOI);
    $registerPortalRoutes('/igsn-search', 'igsn', PortalScope::IGSN);
});

// OAI-PMH Harvesting Endpoint
// ===========================================================
Route::get('/oai-pmh/docs', [OaiPmhDocsController::class, 'index'])->name('oaipmh.docs');
Route::match(['get', 'post'], '/oai-pmh', OaiPmhController::class)->middleware('throttle:oai-pmh')->name('oaipmh');

// Public Landing Pages (accessible without authentication)
// ===========================================================

Route::get('landing-page-downloads/{landingPage}/primary', [LandingPageDownloadRedirectController::class, 'primary'])
    ->middleware('throttle:public-landing-page')
    ->name('landing-page.download.primary')
    ->whereNumber('landingPage');

Route::get('landing-page-downloads/{landingPage}/files/{landingPageFile}', [LandingPageDownloadRedirectController::class, 'file'])
    ->middleware('throttle:public-landing-page')
    ->name('landing-page.download.file')
    ->whereNumber('landingPage')
    ->whereNumber('landingPageFile');

Route::get('landing-page-downloads/{landingPage}/links/{landingPageLink}', [LandingPageDownloadRedirectController::class, 'link'])
    ->middleware('throttle:public-landing-page')
    ->name('landing-page.download.link')
    ->whereNumber(['landingPage', 'landingPageLink']);

// Landing Pages with DOI (e.g., /10.5880/test.001/my-dataset-title)
// DOI prefix format: 10.NNNN/suffix where suffix contains valid DOI characters.
// The regex pattern '10\.[0-9]+/[a-zA-Z0-9._/-]+' is intentionally permissive to
// accommodate various DOI suffix formats used by different registrants.
// Valid DOI suffixes can contain alphanumerics, dots, underscores, hyphens, and slashes.
// Example valid DOIs: 10.5880/GFZ.1.2.2024.001, 10.14470/test-dataset, 10.5880/igets.bu.l1.001
//
// Multi-segment DOI handling: Since the pattern allows '/' in the suffix, a DOI like
// "10.5880/test/with/slashes" is valid. Laravel's route matching is greedy for the
// doiPrefix parameter, consuming all path segments that match the pattern, leaving
// only the final segment as the slug. The slug pattern '[a-z0-9-]+' ensures it
// cannot contain slashes, so the slug is always unambiguous.

// Canonical metadata downloads for published landing pages.
Route::get('schemas/igsn/2.0/docs', [IgsnCoreDocumentationController::class, 'current'])->name('schemas.igsn-core.docs');
Route::get('schemas/igsn/2.0/docs/examples/{example}.xml', [IgsnCoreDocumentationController::class, 'example'])
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->name('schemas.igsn-core.docs.example');
Route::get('schemas/igsn/2.0/{revision}/docs', [IgsnCoreDocumentationController::class, 'revision'])
    ->where('revision', 'v[1-9][0-9]*')->name('schemas.igsn-core.docs.revision');
Route::get('schemas/igsn/2.0/{revision}/docs/examples/{example}.xml', [IgsnCoreDocumentationController::class, 'revisionExample'])
    ->where('revision', 'v[1-9][0-9]*')
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->name('schemas.igsn-core.docs.revision-example');

Route::get('schemas/igsn/2.0/{revision}/{path}', [IgsnCoreSchemaController::class, 'revision'])
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->where('revision', 'v[1-9][0-9]*')
    ->where('path', '.+')
    ->name('schemas.igsn-core.revision');

Route::get('schemas/igsn/2.0/{path}', [IgsnCoreSchemaController::class, 'current'])
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class])
    ->where('path', '.+')
    ->name('schemas.igsn-core');

// These routes must be defined BEFORE the catch-all show route.
Route::prefix('{doiPrefix}/{slug}/metadata')
    ->middleware('throttle:public-landing-jsonld')
    ->where([
        'doiPrefix' => '10\.[0-9]+/[a-zA-Z0-9._/-]+',
        'slug' => '[a-z0-9-]+',
    ])
    ->group(function (): void {
        Route::get('igsn-core-2.0.xml', [PublicMetadataExportController::class, 'igsnCore'])
            ->name('landing-page.metadata.igsn-core');
        Route::get('datacite.xml', [PublicMetadataExportController::class, 'dataCiteXml'])
            ->name('landing-page.metadata.datacite-xml');
        Route::get('dcat-ap.rdf', [PublicMetadataExportController::class, 'dcatAp'])
            ->name('landing-page.metadata.dcat-ap');
        Route::get('epos-dcat-ap.rdf', [PublicMetadataExportController::class, 'eposDcatAp'])
            ->name('landing-page.metadata.epos-dcat-ap');
        Route::get('datacite.json', [PublicMetadataExportController::class, 'dataCiteJson'])
            ->name('landing-page.metadata.datacite-json');
        Route::get('datacite.jsonld', [PublicMetadataExportController::class, 'dataCiteJsonLd'])
            ->name('landing-page.metadata.datacite-jsonld');
        Route::get('iso-19115-3.xml', [PublicMetadataExportController::class, 'iso19115'])
            ->name('landing-page.metadata.iso19115-3');
        Route::get('iso-19115-4.json', [PublicMetadataExportController::class, 'iso19115Json'])
            ->name('landing-page.metadata.iso19115-4');
    });

// Legacy JSON-LD download route retained for backwards compatibility.
Route::get('{doiPrefix}/{slug}/jsonld', [LandingPagePublicController::class, 'exportJsonLd'])
    ->middleware('throttle:public-landing-jsonld')
    ->name('landing-page.export-jsonld')
    ->where('doiPrefix', '10\.[0-9]+/[a-zA-Z0-9._/-]+')
    ->where('slug', '[a-z0-9-]+');

Route::get('{doiPrefix}/{slug}', [LandingPagePublicController::class, 'show'])
    ->middleware('throttle:public-landing-page')
    ->name('landing-page.show')
    ->where('doiPrefix', '10\.[0-9]+/[a-zA-Z0-9._/-]+')
    ->where('slug', '[a-z0-9-]+');

Route::post('{doiPrefix}/{slug}/contact', [ContactMessageController::class, 'store'])
    ->name('landing-page.contact')
    ->where('doiPrefix', '10\.[0-9]+/[a-zA-Z0-9._/-]+')
    ->where('slug', '[a-z0-9-]+')
    ->middleware('throttle:10,1');

// Landing Pages without DOI (draft mode, e.g., /draft-123/my-dataset-title)
Route::get('draft-{resourceId}/{slug}', [LandingPagePublicController::class, 'showDraft'])
    ->name('landing-page.show-draft')
    ->where('resourceId', '[0-9]+')
    ->where('slug', '[a-z0-9-]+');

Route::post('draft-{resourceId}/{slug}/contact', [ContactMessageController::class, 'storeDraft'])
    ->name('landing-page.contact-draft')
    ->where('resourceId', '[0-9]+')
    ->where('slug', '[a-z0-9-]+')
    ->middleware('throttle:10,1');

// Legacy route for backwards compatibility during transition (can be removed later).
// Returns 404 if landing page doesn't exist - this is intentional because:
// - Legacy URLs should only redirect if the landing page was actually migrated
// - Checking for resource existence without landing page would be misleading
// - Search engines should get 404 for invalid legacy URLs, not false redirects
Route::get('datasets/{resourceId}', [LandingPagePublicController::class, 'showLegacy'])
    ->middleware('throttle:public-landing-page')
    ->name('landing-page.show-legacy')
    ->where('resourceId', '[0-9]+');

/*
 |--------------------------------------------------------------------------
 | Test Helper Routes (Local/Testing Environment Only)
 |--------------------------------------------------------------------------
 |
 | These routes are ONLY available when APP_ENV=local or APP_ENV=testing.
 | They provide helper endpoints for Playwright E2E tests to look up landing
 | pages by slug without knowing the full semantic URL in advance.
 |
 | SECURITY: Multiple layers of protection ensure these routes never run in production:
 | 1. Route registration check: config('app.env') in ['local', 'testing']
 | 2. Middleware check: EnsureTestEnvironment middleware (survives route cache)
 | 3. Runtime check: Additional config('app.env') check inside handler
 |
 | Production deployment checklist:
 | - Verify APP_ENV=production in .env
 | - Verify APP_DEBUG=false in .env
 | - Routes should NOT appear in 'php artisan route:list' in production
 |
 | @see tests/playwright/helpers/page-objects/LandingPage.ts - goto() method
 | @see .github/workflows/playwright.yml - sets APP_ENV=testing
 */
// Use config() for more robust environment check that survives config caching.
// app()->environment() can be unreliable if APP_ENV was different when config was cached.
if (in_array(config('app.env'), ['local', 'testing'], true)) {
    Route::middleware(['ensure.test-environment', 'throttle:60,1'])->group(function () {
        // Using a dedicated controller instead of a closure allows route caching
        // and provides better consistency with the rest of the codebase.
        Route::get('_test/landing-page-by-slug/{slug}', [TestHelperController::class, 'getLandingPageBySlug'])
            ->name('test.landing-page-by-slug');
    });
}

Route::middleware('auth')->group(function () {
    Route::get('/changelog', [StaticPageController::class, 'changelog'])->name('changelog');
    Route::get('/api/changelog', [ChangelogController::class, 'index'])->name('api.changelog');
});

Route::middleware(['auth', 'verified', PrioritizeInteractiveApiRequests::class])->group(function () {
    Route::middleware(['can:manage-news', 'cache.headers:no_store;private'])->prefix('manage-news')->name('news.')->group(function () {
        Route::get('/', [NewsController::class, 'index'])->name('index');
        Route::post('/', [NewsController::class, 'store'])->name('store');
        Route::post('preview', [NewsController::class, 'preview'])->middleware('throttle:120,1')->name('preview');
        Route::patch('{news}', [NewsController::class, 'update'])->whereNumber('news')->name('update');
        foreach (['activate', 'schedule', 'cancel-schedule', 'archive', 'restore'] as $operation) {
            Route::post('{news}/'.$operation, [NewsController::class, 'action'])->whereNumber('news')
                ->defaults('operation', $operation)->name($operation);
        }
    });

    Route::get('contact-persons', ContactPersonController::class)
        ->middleware('can:access-contact-persons')->name('contact-persons.index');

    Route::get('tracking', [CurationOverviewController::class, 'index'])->middleware(NormalizeCommunityFilters::class)->name('curation.index');
    Route::get('curation/export', [CurationOverviewController::class, 'export'])->middleware(NormalizeCommunityFilters::class)->name('curation.export');
    Route::get('curation/users', [CurationOverviewController::class, 'users'])->name('curation.users');
    Route::get('resources/{resource}/curation', [ResourceCurationController::class, 'show'])->name('curation.resource.show');
    Route::get('resources/{resource}/curation/events', [ResourceCurationController::class, 'events'])->name('curation.resource.events');
    foreach ([
        ['post', 'start', 'start'], ['patch', 'checklist/{key}', 'checklist'], ['post', 'checklist/complete-all', 'completeChecklist'],
        ['put', 'curators', 'assign'], ['post', 'handover', 'handover'], ['patch', 'state', 'state'],
        ['post', 'notes', 'note'], ['patch', 'notes/{event}', 'note'], ['delete', 'notes/{event}', 'note'],
        ['post', 'locations', 'location'], ['patch', 'locations/{location}', 'location'], ['delete', 'locations/{location}', 'location'],
    ] as [$method, $path, $operation]) {
        Route::$method('resources/{resource}/curation/'.$path, [ResourceCurationController::class, $operation.ucfirst($method)])
            ->defaults('operation', $operation)->name('curation.resource.'.$operation.'.'.$method);
    }
    // Assistance routes are registered dynamically by AssistantServiceProvider.
    // @see \App\Providers\AssistantServiceProvider::registerRoutes()

    Route::post('feedback', UserFeedbackController::class)
        ->middleware('throttle:user-feedback')
        ->name('user-feedback.store');

    Route::middleware('throttle:related-identifier-labels')->group(function () {
        Route::get('api/v1/related-identifiers/citation-label', [RelatedIdentifierCitationLabelController::class, 'resolve'])
            ->name('api.related-identifiers.citation-label');

        Route::post('api/v1/related-identifiers/url-labels/preview', [RelatedIdentifierCitationLabelController::class, 'previewUrls'])
            ->name('api.related-identifiers.url-labels.preview');
    });

    Route::middleware(['can:access-assessment'])->group(function () {
        Route::get('assessment', [AssessmentController::class, 'index'])
            ->middleware(NormalizeCommunityFilters::class)->name('assessment');

        Route::middleware(['can:run-assessment'])->group(function () {
            Route::post('assessment/check-all', [AssessmentController::class, 'checkAll'])
                ->name('assessment.check-all');

            Route::post('assessment/check-resources', [AssessmentController::class, 'checkResources'])
                ->name('assessment.check-resources');

            Route::post('assessment/check-igsns', [AssessmentController::class, 'checkIgsns'])
                ->name('assessment.check-igsns');

            Route::post('assessment/check/{scope}/{jobId}/resume', [AssessmentController::class, 'resume'])
                ->where('scope', 'resource|igsn')
                ->whereUuid('jobId')
                ->name('assessment.resume');

            Route::post('assessment/check/{scope}/{jobId}/retry-service-failures', [AssessmentController::class, 'retryServiceFailures'])
                ->where('scope', 'resource|igsn')
                ->whereUuid('jobId')
                ->name('assessment.retry-service-failures');

            Route::delete('assessment/check/{scope}/{jobId}', [AssessmentController::class, 'cancel'])
                ->where('scope', 'resource|igsn')
                ->whereUuid('jobId')
                ->name('assessment.cancel');
        });

        Route::get('assessment/check/{scope}/{jobId}/status', [AssessmentController::class, 'status'])
            ->where('scope', 'resource|igsn')
            ->whereUuid('jobId')
            ->name('assessment.status');
    });

    // Statistics routes (Admin, Group Leader - Issue #379)
    Route::middleware(['can:access-statistics'])->group(function () {
        Route::get('statistics', [StatisticsController::class, 'index'])
            ->name('statistics');
        Route::get('statistics/usage.csv', [StatisticsController::class, 'export'])
            ->name('statistics.usage-export');
    });

    // Logs routes (Admin only - Issue #379)
    Route::middleware(['can:access-logs'])->group(function () {
        Route::get('logs', [LogController::class, 'index'])
            ->name('logs.index');

        Route::get('logs/data', [LogController::class, 'getLogsJson'])
            ->name('logs.data');

        Route::get('logs/system-metrics', SystemMetricsController::class)
            ->name('logs.system-metrics');

        Route::get('logs/public-traffic', PublicTrafficController::class)
            ->name('logs.public-traffic');

        Route::get('logs/background-jobs', [BackgroundJobController::class, 'index'])
            ->name('logs.background-jobs');

        Route::post('logs/background-jobs/{record}/cancel', [BackgroundJobController::class, 'cancel'])
            ->middleware('can:manage-background-jobs')
            ->name('logs.background-jobs.cancel');

        Route::post('logs/background-jobs/{record}/retry', [BackgroundJobController::class, 'retry'])
            ->middleware('can:manage-background-jobs')
            ->name('logs.background-jobs.retry');

        Route::get('logs/download/{period}', [LogController::class, 'download'])
            ->name('logs.download');

        Route::delete('logs/entry', [LogController::class, 'destroy'])
            ->middleware('can:delete-logs')
            ->name('logs.destroy');

        Route::delete('logs/clear', [LogController::class, 'clear'])
            ->middleware('can:delete-logs')
            ->name('logs.clear');
    });

    // Database dump routes (Admin only)
    Route::middleware(['can:access-database-dumps'])->group(function () {
        Route::get('database', [DatabaseDumpController::class, 'index'])
            ->name('database.index');

        Route::post('database/{target}/dumps', [DatabaseDumpController::class, 'store'])
            ->name('database.dumps.store');

        Route::get('database/dumps/{export}/status', [DatabaseDumpController::class, 'status'])
            ->name('database.dumps.status');

        Route::get('database/dumps/{export}/download', [DatabaseDumpController::class, 'download'])
            ->name('database.dumps.download');
    });
    // Thesaurus settings routes (Admin and Group Leader)
    Route::middleware(['can:manage-thesauri'])->prefix('thesauri')->group(function () {
        Route::post('/review-completion', [ThesaurusReviewCompletionController::class, 'store'])
            ->name('thesauri.review-completion.store');
        Route::get('/', [ThesaurusSettingsController::class, 'index'])
            ->name('thesauri.index');
        Route::post('/{type}/check', [ThesaurusSettingsController::class, 'checkStatus'])
            ->name('thesauri.check');
        Route::post('/{type}/update', [ThesaurusSettingsController::class, 'triggerUpdate'])
            ->name('thesauri.update');
        Route::get('/update-status/{jobId}', [ThesaurusSettingsController::class, 'updateStatus'])
            ->name('thesauri.update-status');
        Route::patch('/{type}/version', [ThesaurusSettingsController::class, 'updateVersion'])
            ->name('thesauri.update-version');
    });

    // PID settings routes (Admin and Group Leader) - PID4INST instrument registry
    Route::middleware(['can:manage-thesauri'])->prefix('pid-settings')->group(function () {
        Route::post('/{type}/check', [PidSettingsController::class, 'checkStatus'])
            ->name('pid-settings.check');
        Route::post('/{type}/update', [PidSettingsController::class, 'triggerUpdate'])
            ->name('pid-settings.update');
        Route::get('/update-status/{jobId}', [PidSettingsController::class, 'updateStatus'])
            ->name('pid-settings.update-status');
    });

    // Resources routes (new curated resources)
    Route::middleware(['can:update-datacite-landing-page-urls'])
        ->prefix('datacite/landing-page-url-updates')
        ->group(function (): void {
            Route::get('preview', [DataCiteUrlUpdateController::class, 'preview'])
                ->name('datacite.url-updates.preview');
            Route::post('/', [DataCiteUrlUpdateController::class, 'store'])
                ->name('datacite.url-updates.store');
            Route::get('{run}', [DataCiteUrlUpdateController::class, 'show'])
                ->name('datacite.url-updates.show');
            Route::get('{run}/items', [DataCiteUrlUpdateController::class, 'items'])
                ->name('datacite.url-updates.items');
            Route::post('{run}/cancel', [DataCiteUrlUpdateController::class, 'cancel'])
                ->name('datacite.url-updates.cancel');
            Route::post('{run}/resume', [DataCiteUrlUpdateController::class, 'resume'])
                ->name('datacite.url-updates.resume');
            Route::post('{run}/retry-failed', [DataCiteUrlUpdateController::class, 'retryFailed'])
                ->name('datacite.url-updates.retry-failed');
        });

    Route::get('resources/filter-options', [ResourceFilterController::class, 'getFilterOptions'])
        ->name('resources.filter-options');

    Route::get('resources/load-more', [ResourceFilterController::class, 'loadMore'])
        ->middleware(NormalizeCommunityFilters::class)->name('resources.load-more');

    Route::get('resources/count', [ResourceController::class, 'count'])
        ->middleware(NormalizeCommunityFilters::class)->name('resources.count');

    Route::get('resources/{resource}/export-datacite-json', [ResourceExportController::class, 'exportDataCiteJson'])
        ->name('resources.export-datacite-json');

    Route::get('resources/{resource}/export-datacite-xml', [ResourceExportController::class, 'exportDataCiteXml'])
        ->name('resources.export-datacite-xml');

    Route::get('resources/{resource}/export-jsonld', [ResourceExportController::class, 'exportJsonLd'])
        ->name('resources.export-jsonld');

    Route::get('resources/{resource}/export-iso-19115-3', [ResourceExportController::class, 'exportIso19115'])
        ->name('resources.export-iso-19115-3');

    Route::get('resources/{resource}/datacite-status', [ResourceDoiRegistrationController::class, 'status'])
        ->middleware('can:register-doi')->name('resources.datacite-status');
    Route::post('resources/{resource}/publish-doi', [ResourceDoiRegistrationController::class, 'registerDoi'])
        ->middleware('can:register-doi')->name('resources.publish-doi');
    Route::post('resources/{resource}/update-datacite-metadata', [ResourceDoiRegistrationController::class, 'registerDoi'])
        ->middleware('can:register-doi')->name('resources.update-datacite-metadata');

    Route::post('resources/{resource}/register-doi', [ResourceDoiRegistrationController::class, 'registerDoi'])
        ->middleware('can:register-doi')
        ->name('resources.register-doi');

    Route::post('resources/{resource}/release-data-embargo', DataEmbargoReleaseController::class)
        ->middleware('can:manage-landing-pages')
        ->name('resources.release-data-embargo');

    // Related Items (DataCite 4.7) — Related Item Manager
    Route::get('related-items/vocabularies', [RelatedItemController::class, 'vocabularies'])
        ->name('related-items.vocabularies');
    Route::get('resources/{resource}/related-items', [RelatedItemController::class, 'index'])
        ->name('resources.related-items.index');
    Route::post('resources/{resource}/related-items', [RelatedItemController::class, 'store'])
        ->name('resources.related-items.store');
    Route::put('resources/{resource}/related-items/{relatedItem}', [RelatedItemController::class, 'update'])
        ->name('resources.related-items.update');
    Route::delete('resources/{resource}/related-items/{relatedItem}', [RelatedItemController::class, 'destroy'])
        ->name('resources.related-items.destroy');
    Route::post('resources/{resource}/related-items/reorder', [RelatedItemController::class, 'reorder'])
        ->name('resources.related-items.reorder');

    // Related Item Manager DOI auto-fill lookup (Crossref → DataCite fallback)
    Route::get('api/v1/citation-lookup', [CitationLookupController::class, 'lookup'])
        ->middleware('throttle:30,1')
        ->name('api.citation-lookup');

    Route::post('resources/citation-labels/preview', [CitationLabelReviewController::class, 'preview'])
        ->middleware('throttle:citation-label-preview')
        ->name('resources.citation-labels.preview');
    Route::post('resources/citation-labels/apply', [CitationLabelReviewController::class, 'apply'])->name('resources.citation-labels.apply');

    Route::post('resources/batch-register', [BatchResourceRegistrationController::class, 'register'])
        ->name('resources.batch-register');

    Route::post('resources/batch-export', [BatchResourceExportController::class, 'export'])
        ->name('resources.batch-export');

    Route::post('resources/send-review-links', [ResourceReviewLinkController::class, 'store'])
        ->middleware('throttle:resource-review-links')
        ->name('resources.send-review-links');
    Route::post('resources/send-review-link-migrations', [ResourceReviewLinkController::class, 'storeMigration'])
        ->middleware('throttle:resource-review-links')
        ->name('resources.send-review-link-migrations');

    // DataCite prefix configuration endpoint
    Route::get('api/datacite/prefixes', [ResourceDoiRegistrationController::class, 'getDataCitePrefixes'])
        ->name('api.datacite.prefixes');

    // DOI validation endpoint (proxy to avoid CORS issues)
    Route::post('api/validate-doi', [DoiValidationController::class, 'validateDoi'])
        ->name('api.validate-doi');

    // Offline check-digit feedback for ISBN, ISSN, EAN-13, UPC, ROR, ISNI and ORCID in the editor
    Route::post('api/identifiers/check', IdentifierChecksumController::class)
        ->middleware('throttle:identifier-checksum')
        ->name('api.identifiers.check');

    // DOI duplicate check endpoint - used by the editor form to validate DOI uniqueness
    // Rate limited to 60 requests per minute per user to prevent abuse
    Route::post('api/v1/doi/validate', [App\Http\Controllers\Api\DoiValidationController::class, 'validate'])
        ->middleware('throttle:doi-validation')
        ->name('api.doi.validate');

    Route::get('resources', [ResourceController::class, 'index'])
        ->middleware(NormalizeCommunityFilters::class)->name('resources');

    Route::delete('resources/all', [ResourceController::class, 'destroyAll'])
        ->middleware('can:delete-all-resources')
        ->name('resources.destroy-all');

    Route::delete('resources/batch', [ResourceController::class, 'destroyBatch'])
        ->name('resources.batch-destroy');

    Route::delete('resources/{resource}', [ResourceController::class, 'destroy'])
        ->name('resources.destroy');

    // Landing Page Management (Admin)
    Route::get('resources/{resource}/landing-page/tombstone', [ResourceTombstoneController::class, 'show'])->name('landing-page.tombstone.show');
    Route::post('resources/{resource}/landing-page/tombstone', [ResourceTombstoneController::class, 'activate'])->name('landing-page.tombstone.activate');
    Route::patch('resources/{resource}/landing-page/tombstone', [ResourceTombstoneController::class, 'update'])->name('landing-page.tombstone.update');
    Route::delete('resources/{resource}/landing-page/tombstone', [ResourceTombstoneController::class, 'restore'])->name('landing-page.tombstone.restore');
    Route::post('resources/{resource}/landing-page/tombstone/retry-sync', [ResourceTombstoneController::class, 'retry'])->name('landing-page.tombstone.retry');

    Route::post('resources/{resource}/landing-page', [LandingPageController::class, 'store'])
        ->name('landing-page.store');

    // Landing Page Template Management (Admin, Group Leader)
    Route::middleware(['can:manage-landing-page-templates'])->group(function () {
        Route::get('landing-pages', [LandingPageTemplateController::class, 'index'])
            ->name('landing-page-templates.index');
        Route::post('landing-pages', [LandingPageTemplateController::class, 'store'])
            ->name('landing-page-templates.store');
        Route::put('landing-pages/{landingPageTemplate}', [LandingPageTemplateController::class, 'update'])
            ->name('landing-page-templates.update');
        Route::delete('landing-pages/{landingPageTemplate}', [LandingPageTemplateController::class, 'destroy'])
            ->name('landing-page-templates.destroy');
        Route::get('landing-pages/{landingPageTemplate}/usage', [LandingPageTemplateController::class, 'usage'])
            ->name('landing-page-templates.usage');
        Route::post('landing-pages/{landingPageTemplate}/logo', [LandingPageTemplateController::class, 'uploadLogo'])
            ->name('landing-page-templates.upload-logo');
        Route::delete('landing-pages/{landingPageTemplate}/logo', [LandingPageTemplateController::class, 'deleteLogo'])
            ->name('landing-page-templates.delete-logo');
    });

    // Landing Page Templates API - accessible to all authenticated users (for template dropdown)
    Route::get('api/landing-page-templates', [LandingPageTemplateController::class, 'list'])
        ->name('landing-page-templates.list');

    Route::get('resources/{resource}/landing-page/template-options', [LandingPageTemplateController::class, 'options'])
        ->name('landing-page-templates.options');

    Route::put('resources/{resource}/landing-page', [LandingPageController::class, 'update'])
        ->name('landing-page.update');

    Route::put('resources/{resource}/landing-page/review-status', ResourceReviewStatusController::class)
        ->name('landing-page.review-status');

    Route::delete('resources/{resource}/landing-page', [LandingPageController::class, 'destroy'])
        ->name('landing-page.destroy');

    Route::get('resources/{resource}/landing-page', [LandingPageController::class, 'get'])
        ->name('landing-page.get');

    // Landing Page Domains - read-only for all authenticated users (curators need this for the modal dropdown)
    Route::get('api/landing-page-domains/list', [LandingPageDomainController::class, 'index'])
        ->name('landing-page-domains.list');

    // Download URL suggestions - read-only for all authenticated users (curators need this for the modal autocomplete)
    Route::get('api/landing-page-download-url-suggestions', [LandingPageController::class, 'downloadUrlSuggestions'])
        ->name('landing-page-download-url-suggestions.index');

    // Communities - read-only for all authenticated users (editor dropdown)
    Route::get('api/communities', [CommunityController::class, 'index'])
        ->name('api.communities.index');
    Route::get('api/datacenters', [CommunityController::class, 'index'])->name('datacenters.index');

    // Landing Page Temporary Preview (Session-based)
    Route::post('resources/{resource}/landing-page/preview', [LandingPagePreviewController::class, 'store'])
        ->name('landing-page.preview.store');

    Route::post('resources/{resource}/landing-page/preview/contact', [ContactMessageController::class, 'storePreview'])
        ->name('landing-page.preview.contact')
        ->middleware('throttle:10,1');

    Route::get('resources/{resource}/landing-page/preview', [LandingPagePreviewController::class, 'show'])
        ->name('landing-page.preview.show');

    Route::delete('resources/{resource}/landing-page/preview', [LandingPagePreviewController::class, 'destroy'])
        ->name('landing-page.preview.destroy');

    Route::post('dashboard/upload-xml', UploadXmlController::class)
        ->name('dashboard.upload-xml');

    Route::post('dashboard/upload-json', UploadJsonController::class)
        ->name('dashboard.upload-json');

    Route::post('editor/upload-xml/preview', UploadXmlController::class)
        ->name('editor.upload-xml.preview');

    Route::post('editor/upload-json/preview', UploadJsonController::class)
        ->name('editor.upload-json.preview');

    Route::post('dashboard/upload-igsn-csv', UploadIgsnCsvController::class)
        ->name('dashboard.upload-igsn-csv');
    Route::get('dashboard/igsn-csv-imports/{igsnCsvImport}', [UploadIgsnCsvController::class, 'show'])
        ->whereUuid('igsnCsvImport')->name('dashboard.igsn-csv-imports.show');
    Route::patch('dashboard/igsn-csv-imports/{igsnCsvImport}', [UploadIgsnCsvController::class, 'update'])
        ->whereUuid('igsnCsvImport')->name('dashboard.igsn-csv-imports.update');

    // IGSNs (Physical Samples) routes
    Route::get('igsns', [IgsnController::class, 'index'])
        ->middleware(NormalizeCommunityFilters::class)->name('igsns.index');
    Route::get('igsns/filter-options', [IgsnController::class, 'filterOptions'])
        ->name('igsns.filter-options');
    Route::get('igsns/count', [IgsnController::class, 'count'])
        ->middleware(NormalizeCommunityFilters::class)->name('igsns.count');
    Route::get('igsns/{resource}/children', [IgsnController::class, 'children'])
        ->whereNumber('resource')
        ->name('igsns.children');
    // Batch operations must be defined before routes with {resource} parameter
    Route::post('igsns/landing-page-setup/preview', [IgsnLandingPageSetupController::class, 'preview'])->name('igsns.landing-page-setup.preview');
    Route::post('igsns/landing-page-setup/runs', [IgsnLandingPageSetupController::class, 'start'])->name('igsns.landing-page-setup.start');
    Route::get('igsns/landing-page-setup/runs/{run}', [IgsnLandingPageSetupController::class, 'show'])->whereUuid('run')->name('igsns.landing-page-setup.show');
    Route::delete('igsns/batch', [BatchIgsnController::class, 'destroy'])
        ->middleware(NormalizeCommunityFilters::class)->name('igsns.batch.destroy');
    Route::patch('igsns/batch/community', [BatchIgsnController::class, 'assignCommunity'])
        ->name('igsns.batch.community');
    Route::post('igsns/registration-plan', [BatchIgsnRegistrationController::class, 'plan'])
        ->name('igsns.registration-plan');
    Route::post('igsns/batch-register', [BatchIgsnRegistrationController::class, 'register'])
        ->name('igsns.batch-register');
    Route::get('igsns/batch-register/{registrationRun}', [BatchIgsnRegistrationController::class, 'show'])
        ->name('igsns.batch-register.show');
    Route::get('igsns/batch-register/{registrationRun}/items', [BatchIgsnRegistrationController::class, 'items'])
        ->name('igsns.batch-register.items');
    Route::get('igsns/batch-register/{registrationRun}/items/{item}/preview', [BatchIgsnRegistrationController::class, 'preview'])
        ->whereNumber('item')->name('igsns.batch-register.preview');
    Route::get('igsns/batch-register/{registrationRun}/items/{item}/preview/core.xml', [BatchIgsnRegistrationController::class, 'previewCore'])
        ->whereNumber('item')->name('igsns.batch-register.preview-core');
    Route::post('igsns/batch-register/{registrationRun}/confirm-preview', [BatchIgsnRegistrationController::class, 'confirm'])
        ->name('igsns.batch-register.confirm-preview');
    Route::post('igsns/batch-register/{registrationRun}/cancel', [BatchIgsnRegistrationController::class, 'cancel'])
        ->name('igsns.batch-register.cancel');
    Route::post('igsns/batch-register/{registrationRun}/resume', [BatchIgsnRegistrationController::class, 'resume'])
        ->name('igsns.batch-register.resume');
    Route::post('igsns/batch-register/{registrationRun}/retry-failed', [BatchIgsnRegistrationController::class, 'retryFailed'])
        ->name('igsns.batch-register.retry-failed');
    Route::get('igsns/{resource}/export/json', [IgsnController::class, 'exportJson'])
        ->name('igsns.export.json');
    Route::get('igsns/{resource}/export/jsonld', [IgsnController::class, 'exportJsonLd'])
        ->name('igsns.export.jsonld');
    Route::post('igsns/{resource}/register', [IgsnController::class, 'registerAtDataCite'])
        ->name('igsns.register');
    Route::post('igsns/{resource}/update-metadata', [IgsnController::class, 'updateMetadataAtDataCite'])
        ->name('igsns.update-metadata');
    Route::patch('igsns/{resource}/collector', IgsnCollectorController::class)
        ->name('igsns.collector.update');
    Route::delete('igsns/{resource}', [IgsnController::class, 'destroy'])
        ->name('igsns.destroy');

    Route::get('/dashboard', DashboardController::class)->name('dashboard');
    Route::get('/dashboard/metrics', DashboardMetricsController::class)->name('dashboard.metrics');
    Route::get('/resource-inventory', ResourceInventoryController::class)->name('resource-inventory');

    Route::get('docs', [DocsController::class, 'show'])->name('docs');

    Route::get('editor', [EditorController::class, 'show'])->name('editor');
    Route::post('editor/instruments/resolve', ResolveInstrumentNamesController::class)->name('editor.instruments.resolve');

    Route::get('editor/resource-loads/{token}/status', [EditorLoadProgressController::class, 'status'])
        ->whereUuid('token')
        ->name('editor.resource-loads.status');

    Route::post('editor/resource-loads/{token}/slow', [EditorLoadProgressController::class, 'slow'])
        ->whereUuid('token')
        ->name('editor.resource-loads.slow');

    Route::post('editor/resources', [ResourceController::class, 'store'])
        ->name('editor.resources.store');

    Route::post('editor/resources/draft', [ResourceController::class, 'storeDraft'])
        ->name('editor.resources.store-draft');

    // GCMD Vocabulary routes for frontend (without API key requirement)
    Route::get('vocabularies/gcmd-science-keywords', [VocabularyController::class, 'gcmdScienceKeywords'])
        ->name('vocabularies.gcmd-science-keywords');
    Route::get('vocabularies/gcmd-platforms', [VocabularyController::class, 'gcmdPlatforms'])
        ->name('vocabularies.gcmd-platforms');
    Route::get('vocabularies/gcmd-instruments', [VocabularyController::class, 'gcmdInstruments'])
        ->name('vocabularies.gcmd-instruments');
    Route::get('vocabularies/msl', [VocabularyController::class, 'mslVocabulary'])
        ->name('vocabularies.msl');
    Route::get('vocabularies/msl-laboratories', [VocabularyController::class, 'mslLaboratories'])
        ->name('vocabularies.msl-laboratories');
    Route::get('vocabularies/pid4inst-instruments', [VocabularyController::class, 'pid4instInstruments'])
        ->name('vocabularies.pid4inst-instruments');
    Route::get('vocabularies/raid-projects', [VocabularyController::class, 'raidProjects'])
        ->name('vocabularies.raid-projects');
    Route::get('vocabularies/chronostrat-timescale', [VocabularyController::class, 'chronostratTimescale'])
        ->name('vocabularies.chronostrat-timescale');
    Route::get('vocabularies/gemet', [VocabularyController::class, 'gemetThesaurus'])
        ->name('vocabularies.gemet');
    Route::get('vocabularies/analytical-methods', [VocabularyController::class, 'analyticalMethods'])
        ->name('vocabularies.analytical-methods');
    Route::get('vocabularies/euroscivoc', [VocabularyController::class, 'euroSciVoc'])
        ->name('vocabularies.euroscivoc');
    Route::get('vocabularies/cgi-simple-lithology', [VocabularyController::class, 'cgiSimpleLithology'])
        ->name('vocabularies.cgi-simple-lithology');
    Route::get('vocabularies/pid-availability', [VocabularyController::class, 'pidAvailability'])
        ->name('vocabularies.pid-availability');
    // User Management routes (Admin & Group Leader only - Issue #379)
    Route::middleware(['can:access-users'])->prefix('users')->group(function () {
        Route::get('/', [UserController::class, 'index'])
            ->name('users.index');
        Route::post('/', [UserController::class, 'store'])
            ->name('users.store');
        Route::patch('{user}/role', [UserController::class, 'updateRole'])
            ->name('users.update-role');
        Route::post('{user}/deactivate', [UserController::class, 'deactivate'])
            ->name('users.deactivate');
        Route::post('{user}/reactivate', [UserController::class, 'reactivate'])
            ->name('users.reactivate');
        Route::post('{user}/reset-password', [UserController::class, 'resetPassword'])
            ->name('users.reset-password');
        Route::post('{user}/guided-tours', [UserController::class, 'assignGuidedTours'])
            ->name('users.assign-guided-tours');
    });

    Route::prefix('guided-tours/assignments')->group(function () {
        Route::post('{assignment}/start', [GuidedTourAssignmentController::class, 'start'])
            ->name('guided-tours.assignments.start');
        Route::post('{assignment}/close', [GuidedTourAssignmentController::class, 'close'])
            ->name('guided-tours.assignments.close');
        Route::post('{assignment}/complete', [GuidedTourAssignmentController::class, 'complete'])
            ->name('guided-tours.assignments.complete');
    });
});

require __DIR__.'/settings.php';
require __DIR__.'/auth.php';
