<?php

declare(strict_types=1);

namespace App\Providers;

use App\Auth\AccountPasswordBrokerManager;
use App\Enums\UserRole;
use App\Jobs\CreateDatabaseDumpJob;
use App\Jobs\DiscoverRelationsJob;
use App\Jobs\UpdatePidJob;
use App\Jobs\UpdateThesaurusJob;
use App\Listeners\MarkContactMessageAsSent;
use App\Models\Affiliation;
use App\Models\AlternateIdentifier;
use App\Models\Community;
use App\Models\ContributorType;
use App\Models\DateType;
use App\Models\Description;
use App\Models\DescriptionType;
use App\Models\Format;
use App\Models\GeoLocation;
use App\Models\IdentifierType;
use App\Models\IgsnClassification;
use App\Models\IgsnGeologicalAge;
use App\Models\IgsnGeologicalUnit;
use App\Models\IgsnMetadata;
use App\Models\IgsnRegistrationRun;
use App\Models\Institution;
use App\Models\LandingPage;
use App\Models\LandingPageDomain;
use App\Models\LandingPageFile;
use App\Models\LandingPageLink;
use App\Models\LandingPageTemplate;
use App\Models\Language;
use App\Models\Person;
use App\Models\Publisher;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceAssessment;
use App\Models\ResourceContributor;
use App\Models\ResourceContributorTypePivot;
use App\Models\ResourceCreator;
use App\Models\ResourceDate;
use App\Models\ResourceInstrument;
use App\Models\ResourceRight;
use App\Models\ResourceRightPivot;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\Size;
use App\Models\Subject;
use App\Models\Title;
use App\Models\TitleType;
use App\Models\User;
use App\Observers\AssistanceCommunityOptionsObserver;
use App\Observers\CommunityLandingPageTemplateAssignmentObserver;
use App\Observers\DashboardMetricsObserver;
use App\Observers\DcatApMetadataObserver;
use App\Observers\DcatApSharedMetadataObserver;
use App\Observers\FormatObserver;
use App\Observers\IgsnListingHierarchyObserver;
use App\Observers\IgsnMetadataObserver;
use App\Observers\LandingPageFileObserver;
use App\Observers\LandingPageLinkObserver;
use App\Observers\LandingPageObserver;
use App\Observers\PortalResourceDependencyObserver;
use App\Observers\PortalSharedDependencyObserver;
use App\Observers\ResourceAssessmentObserver;
use App\Observers\ResourceListingProjectionDependencyObserver;
use App\Observers\ResourceListingProjectionObserver;
use App\Observers\ResourceObserver;
use App\Observers\ResourceTypeObserver;
use App\Observers\SizeObserver;
use App\Observers\SubjectObserver;
use App\Services\Assistance\AssistanceCommunityOptionsCacheInvalidationService;
use App\Services\B2inst\B2instClient;
use App\Services\BotProtection\BotClassifierService;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\DashboardMetricsCacheInvalidationService;
use App\Services\DatabaseDumps\DatabaseDumpProcessRunner;
use App\Services\DatabaseDumps\DatabaseServerInfoProvider;
use App\Services\DatabaseDumps\LaravelDatabaseServerInfoProvider;
use App\Services\DatabaseDumps\SymfonyDatabaseDumpProcessRunner;
use App\Services\DataCiteRegistrationService;
use App\Services\DataCiteServiceInterface;
use App\Services\DcatAp\DcatApRecordService;
use App\Services\DcatAp\DcatApVocabularyMapper;
use App\Services\DcatAp\EposDcatApConceptLookupService;
use App\Services\InteractiveApiRequestContextService;
use App\Services\PortalCacheInvalidationService;
use App\Services\PortalCacheVersionService;
use App\Services\PortalKeywordCacheInvalidationService;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use App\Services\Resources\ResourceFilterOptionsCacheInvalidationService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use App\Services\Resources\ResourceListingProjectorService;
use App\Services\RorLookupService;
use App\Support\DataCite\Profile\DataCiteProfile;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Cache\RateLimiting\Unlimited;
use Illuminate\Http\Request;
use Illuminate\Mail\Events\MessageSent;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    private const PLAYWRIGHT_E2E_HEADER = 'X-ERNIE-Playwright-Test';

    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->extend('auth.password', fn () => new AccountPasswordBrokerManager($this->app));

        // Share the synchronization deadline across registry and Handle requests.
        $this->app->scoped(B2instClient::class);
        // Bind DataCiteServiceInterface to the real implementation
        // This binding is overridden by TestingServiceProvider in testing environment
        $this->app->bind(DataCiteServiceInterface::class, DataCiteRegistrationService::class);
        $this->app->scoped(DataCiteProfile::class, DataCiteProfile::installed(...));
        $this->app->scoped(LandingPageRenderDataCacheService::class);

        // RorLookupService is a singleton so the ROR JSON file is loaded at most once per request
        $this->app->singleton(RorLookupService::class);
        $this->app->singleton(PortalKeywordCacheInvalidationService::class);
        $this->app->singleton(PortalCacheInvalidationService::class);
        $this->app->singleton(PortalCacheVersionService::class);
        $this->app->singleton(AssistanceCommunityOptionsCacheInvalidationService::class);
        $this->app->singleton(DashboardMetricsCacheInvalidationService::class);
        $this->app->singleton(ResourceFilterOptionsCacheInvalidationService::class);
        $this->app->scoped(InteractiveApiRequestContextService::class);
        $this->app->scoped(IgsnListingHierarchyIndexService::class);
        $this->app->singleton(ResourceListingProjectorService::class);
        $this->app->singleton(DcatApVocabularyMapper::class);
        $this->app->singleton(DcatApRecordService::class);
        $this->app->scoped(EposDcatApConceptLookupService::class);
        $this->app->singleton(ResourceListingProjectionRefreshService::class);
        $this->app->singleton(DatabaseDumpProcessRunner::class, SymfonyDatabaseDumpProcessRunner::class);
        $this->app->singleton(DatabaseServerInfoProvider::class, LaravelDatabaseServerInfoProvider::class);
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        if ($this->app->environment('production', 'staging')) {
            $origin = (string) config('app.url');
            URL::useOrigin($origin);
            URL::forceScheme((string) parse_url($origin, PHP_URL_SCHEME));
        }

        $this->configureIso19115XmlCatalog();

        foreach ([Publisher::class, ResourceType::class, Language::class, Right::class,
            TitleType::class, DescriptionType::class, DateType::class, ContributorType::class,
            RelationType::class, IdentifierType::class, LandingPageDomain::class,
            Person::class, Institution::class] as $model) {
            $model::observe(DcatApSharedMetadataObserver::class);
        }

        foreach ([Resource::class, LandingPage::class, Title::class, Description::class, ResourceCreator::class,
            ResourceContributor::class, ResourceContributorTypePivot::class, ResourceDate::class, ResourceRight::class,
            ResourceRightPivot::class, ResourceInstrument::class, IgsnMetadata::class, Format::class, Size::class, LandingPageFile::class,
            LandingPageLink::class, Subject::class, GeoLocation::class, AlternateIdentifier::class, RelatedIdentifier::class] as $model) {
            $model::observe(DcatApMetadataObserver::class);
        }

        // Register model observers
        Resource::observe(ResourceObserver::class);
        Resource::observe(IgsnListingHierarchyObserver::class);
        Resource::observe(ResourceListingProjectionObserver::class);
        Title::observe(ResourceListingProjectionObserver::class);
        Title::observe(PortalResourceDependencyObserver::class);
        Description::observe(ResourceListingProjectionObserver::class);
        Description::observe(PortalResourceDependencyObserver::class);
        ResourceCreator::observe(ResourceListingProjectionObserver::class);
        ResourceCreator::observe(PortalResourceDependencyObserver::class);
        ResourceCreator::observe(AssistanceCommunityOptionsObserver::class);
        ResourceContributor::observe(ResourceListingProjectionObserver::class);
        ResourceContributor::observe(PortalResourceDependencyObserver::class);
        ResourceContributor::observe(AssistanceCommunityOptionsObserver::class);
        ResourceContributorTypePivot::observe(PortalResourceDependencyObserver::class);
        ResourceContributorTypePivot::observe(ResourceListingProjectionObserver::class);
        ResourceDate::observe(ResourceListingProjectionObserver::class);
        ResourceDate::observe(PortalResourceDependencyObserver::class);
        ResourceRight::observe(ResourceListingProjectionObserver::class);
        ResourceRightPivot::observe(ResourceListingProjectionObserver::class);
        IgsnMetadata::observe(IgsnMetadataObserver::class);
        IgsnMetadata::observe(IgsnListingHierarchyObserver::class);
        IgsnMetadata::observe(ResourceListingProjectionObserver::class);
        IgsnMetadata::observe(PortalResourceDependencyObserver::class);
        ResourceAssessment::observe(ResourceAssessmentObserver::class);
        ResourceType::observe(ResourceTypeObserver::class);
        ResourceType::observe(PortalSharedDependencyObserver::class);
        LandingPage::observe(LandingPageObserver::class);
        LandingPage::observe(ResourceListingProjectionObserver::class);
        ResourceType::observe(ResourceListingProjectionDependencyObserver::class);
        Community::observe(CommunityLandingPageTemplateAssignmentObserver::class);
        Community::observe(ResourceListingProjectionDependencyObserver::class);
        Community::observe(PortalSharedDependencyObserver::class);
        Community::observe(AssistanceCommunityOptionsObserver::class);
        Right::observe(ResourceListingProjectionDependencyObserver::class);
        User::observe(ResourceListingProjectionDependencyObserver::class);
        Person::observe(ResourceListingProjectionDependencyObserver::class);
        Person::observe(PortalSharedDependencyObserver::class);
        Institution::observe(ResourceListingProjectionDependencyObserver::class);
        Institution::observe(PortalSharedDependencyObserver::class);
        TitleType::observe(ResourceListingProjectionDependencyObserver::class);
        TitleType::observe(PortalSharedDependencyObserver::class);
        DescriptionType::observe(ResourceListingProjectionDependencyObserver::class);
        DescriptionType::observe(PortalSharedDependencyObserver::class);
        DateType::observe(ResourceListingProjectionDependencyObserver::class);
        Affiliation::observe(DashboardMetricsObserver::class);
        Affiliation::observe(AssistanceCommunityOptionsObserver::class);
        Format::observe(FormatObserver::class);
        Size::observe(SizeObserver::class);
        LandingPageFile::observe(LandingPageFileObserver::class);
        LandingPageLink::observe(LandingPageLinkObserver::class);
        Subject::observe(SubjectObserver::class);
        GeoLocation::observe(PortalResourceDependencyObserver::class);
        AlternateIdentifier::observe(PortalResourceDependencyObserver::class);
        RelatedIdentifier::observe(PortalResourceDependencyObserver::class);
        RelatedIdentifier::observe(IgsnListingHierarchyObserver::class);
        IgsnClassification::observe(PortalResourceDependencyObserver::class);
        IgsnGeologicalAge::observe(PortalResourceDependencyObserver::class);
        IgsnGeologicalUnit::observe(PortalResourceDependencyObserver::class);
        LandingPageTemplate::observe(PortalSharedDependencyObserver::class);
        LandingPageDomain::observe(PortalSharedDependencyObserver::class);
        LandingPageDomain::observe(ResourceListingProjectionDependencyObserver::class);
        Event::listen(MessageSent::class, MarkContactMessageAsSent::class);

        // Configure rate limiters
        $this->configureRateLimiting();

        // Define authorization gates
        $this->defineGates();

        // Route independent background workflows to their dedicated queues
        Queue::route(UpdatePidJob::class, queue: 'vocabularies');
        Queue::route(UpdateThesaurusJob::class, queue: 'vocabularies');
        Queue::route(CreateDatabaseDumpJob::class, queue: 'database-dumps');
        Queue::route(DiscoverRelationsJob::class, queue: 'default');
    }

    /**
     * Register the pinned XML catalog before any library can initialize
     * libxml's process-wide catalog cache.
     */
    private function configureIso19115XmlCatalog(): void
    {
        $catalogPath = config('iso19115.validation.catalog');
        if (! is_string($catalogPath) || ! is_file($catalogPath)) {
            return;
        }

        $configuredCatalogs = getenv('XML_CATALOG_FILES');
        $catalogs = is_string($configuredCatalogs)
            ? preg_split('/\s+/', trim($configuredCatalogs), -1, PREG_SPLIT_NO_EMPTY)
            : [];
        if (! is_array($catalogs)) {
            $catalogs = [];
        }

        if (! in_array($catalogPath, $catalogs, true)) {
            array_unshift($catalogs, $catalogPath);
        }

        putenv('XML_CATALOG_FILES='.implode(' ', $catalogs));
    }

    /**
     * Configure the rate limiters for the application.
     */
    private function configureRateLimiting(): void
    {
        RateLimiter::for('identifier-validation', function (Request $request) {
            // Keep API keys out of cache keys; isolate callers and this endpoint.
            $key = $request->header('X-API-Key') ?: $request->bearerToken() ?: '';

            return Limit::perMinute(60)->by(hash('sha256', $key).'|'.$request->ip());
        });

        // Rate limiter for ORCID API endpoints
        // Allows 30 requests per minute per IP address
        RateLimiter::for('orcid-api', function (Request $request) {
            return Limit::perMinute(30)->by($request->ip());
        });

        // Rate limiter for DOI validation endpoint
        // Allows 60 requests per minute per authenticated user
        // Uses IP fallback for defensive programming in case auth middleware changes
        RateLimiter::for('doi-validation', function (Request $request) {
            $user = $request->user();
            $identifier = $user !== null ? $user->id : $request->ip();

            return Limit::perMinute(60)->by((string) $identifier);
        });

        // Each preview page can resolve up to 16 related DOIs.
        RateLimiter::for('profile-email-change', function (Request $request): Limit|Unlimited {
            $account = $request->user();
            $email = $request->input('email');
            if ($account !== null && is_string($email) && mb_strtolower(trim($email)) === mb_strtolower($account->email)) {
                return Limit::none();
            }

            return Limit::perMinute(6)->by((string) ($account->id ?? $request->ip()));
        });

        // Debounced editor typing plus one batch per related-work list or CSV import.
        RateLimiter::for('identifier-checksum', fn (Request $request): Limit => Limit::perMinute(120)
            ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip())));

        RateLimiter::for('related-identifier-labels', fn (Request $request): Limit => Limit::perMinute(30)
            ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip())));

        RateLimiter::for('citation-label-preview', fn (Request $request): Limit => Limit::perMinute(6)
            ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip())));

        // Limit external review invitations independently for each user.
        RateLimiter::for('resource-review-links', function (Request $request) {
            $user = $request->user();
            $identifier = $user !== null ? $user->getAuthIdentifier() : $request->ip();

            return Limit::perMinute(10)->by((string) $identifier);
        });

        RateLimiter::for('user-feedback', function (Request $request) {
            $user = $request->user();
            $identifier = $user !== null ? $user->getAuthIdentifier() : $request->ip();

            return Limit::perMinutes(10, 5)->by((string) $identifier);
        });

        // Rate limiter for OAI-PMH harvesting endpoint
        // Allows 120 requests per minute per IP (harvester-friendly but prevents abuse)
        RateLimiter::for('oai-pmh', function (Request $request) {
            return Limit::perMinute(120)->by((string) $request->ip());
        });

        RateLimiter::for('public-portal', function (Request $request) {
            if ($request->routeIs('portal.doi', 'portal.igsn')) {
                return $this->publicDiscoveryLimit($request, 'portal', 'public_portal_per_minute', 90);
            }

            $surface = $request->routeIs('portal.*.count') ? 'portal-count' : 'portal-aux';

            return $this->publicDiscoveryLimit($request, $surface, 'public_portal_aux_per_minute', 20, aiSurface: 'portal');
        });

        RateLimiter::for('public-portal-map', function (Request $request) {
            return $this->publicDiscoveryLimit($request, 'portal-map', 'public_portal_map_per_minute', 120);
        });

        RateLimiter::for('public-portal-suggestions', function (Request $request) {
            return $this->publicDiscoveryLimit($request, 'portal-suggestions', 'public_portal_suggestions_per_minute', 60);
        });

        RateLimiter::for('public-landing-page', function (Request $request) {
            return $this->publicDiscoveryLimit($request, 'landing-page', 'public_landing_per_minute', 60);
        });

        RateLimiter::for('public-landing-jsonld', function (Request $request) {
            return $this->publicDiscoveryLimit($request, 'landing-jsonld', 'public_landing_jsonld_per_minute', 30);
        });

        RateLimiter::for('public-sitemap', function (Request $request) {
            return $this->publicDiscoveryLimit($request, 'sitemap', 'public_sitemap_per_minute', 30);
        });
    }

    private function publicDiscoveryLimit(Request $request, string $surface, string $publicLimitKey, int $defaultAttempts, ?string $aiSurface = null): Limit|Unlimited
    {
        if (! (bool) config('bot_protection.enabled', true) || $this->isLocalPlaywrightRequest($request)) {
            return Limit::none();
        }

        $classifier = $this->app->make(BotClassifierService::class);
        if ($classifier->isKnownAiBot($request)) {
            $surface = $aiSurface ?? $surface;
            $limit = (int) config('bot_protection.limits.ai_bot_public_per_minute', 6);
        } else {
            $limit = (int) config("bot_protection.limits.{$publicLimitKey}", $defaultAttempts);
        }

        return Limit::perMinute(max(1, $limit))->by($classifier->rateLimitKey($request, $surface));
    }

    private function isLocalPlaywrightRequest(Request $request): bool
    {
        return in_array(config('app.env'), ['local', 'testing'], true)
            && $request->header(self::PLAYWRIGHT_E2E_HEADER) === '1';
    }

    /**
     * Define the authorization gates for the application.
     *
     * Gates provide a simple, closure-based approach to authorization.
     * They are used for global permissions that are not tied to a specific model.
     *
     * Role-based access control (Issue #379):
     * - Admin: Full access to all areas (Logs, Statistics, Users, Data Editor Settings)
     * - Group Leader: Statistics, Users, Data Editor Settings (no Logs)
     * - Curator: No access to any administrative features
     * - Beginner: Same as Curator, additionally restricted to test DOI registration only
     */
    private function defineGates(): void
    {
        Gate::define('manage-news', fn (User $user): bool => $user->is_active && in_array($user->role, [
            UserRole::ADMIN, UserRole::GROUP_LEADER,
        ], true));

        Gate::define('access-contact-persons', fn (User $user): bool => in_array($user->role, [
            UserRole::ADMIN, UserRole::GROUP_LEADER, UserRole::CURATOR,
        ], true));

        // Access to Logs page (Admin only)
        Gate::define('access-logs', function (User $user): bool {
            return $user->role === UserRole::ADMIN;
        });

        // Cancel and retry background jobs on the Logs page (Admin only)
        Gate::define('manage-background-jobs', function (User $user): bool {
            return $user->role === UserRole::ADMIN;
        });

        // Access to Statistics page (Admin, Group Leader)
        Gate::define('access-statistics', function (User $user): bool {
            return $user->role === UserRole::ADMIN
                || $user->role === UserRole::GROUP_LEADER;
        });

        // Access to User Management page (Admin, Group Leader)
        Gate::define('access-users', function (User $user): bool {
            return $user->role === UserRole::ADMIN
                || $user->role === UserRole::GROUP_LEADER;
        });

        // Access to Data Editor Settings page (Admin, Group Leader)
        Gate::define('access-editor-settings', function (User $user): bool {
            return $user->role === UserRole::ADMIN
                || $user->role === UserRole::GROUP_LEADER;
        });

        // Manage users (create, update roles, deactivate, etc.)
        Gate::define('manage-users', function (User $user): bool {
            return $user->role === UserRole::ADMIN
                || $user->role === UserRole::GROUP_LEADER;
        });

        // Register DOIs in the effective DataCite mode (Beginners are restricted to test mode)
        Gate::define('register-doi', function (User $user): bool {
            return in_array($user->role, [
                UserRole::ADMIN,
                UserRole::GROUP_LEADER,
                UserRole::CURATOR,
                UserRole::BEGINNER,
            ], true);
        });

        // Register DOIs in production mode (Beginners are restricted to test mode)
        Gate::define('register-production-doi', function (User $user): bool {
            return $user->role !== UserRole::BEGINNER;
        });

        Gate::define('manage-igsn-registration-run', function (User $user, IgsnRegistrationRun $run): bool {
            return $user->can('register-doi')
                && ($run->initiated_by_user_id === $user->id || $user->role === UserRole::ADMIN);
        });

        Gate::define('curate-igsn-collector', fn (User $user): bool => $user->is_active
            && in_array($user->role, [UserRole::ADMIN, UserRole::GROUP_LEADER, UserRole::CURATOR], true));

        // Perform the controlled bulk landing-page URL migration at DataCite.
        Gate::define('update-datacite-landing-page-urls', function (User $user): bool {
            return $user->role === UserRole::ADMIN;
        });

        // Send review links to resource ContactPerson contributors.
        Gate::define('send-review-links', function (User $user): bool {
            return in_array($user->role, [
                UserRole::ADMIN,
                UserRole::GROUP_LEADER,
                UserRole::CURATOR,
            ], true);
        });

        // Delete application logs (Admin only)
        Gate::define('delete-logs', function (User $user): bool {
            return $user->role === UserRole::ADMIN;
        });

        // Manage thesauri (check & trigger updates) - Admin and Group Leader
        Gate::define('manage-thesauri', function (User $user): bool {
            return in_array($user->role, [UserRole::ADMIN, UserRole::GROUP_LEADER], true);
        });

        // Delete all resources (bulk cleanup) - Admin only in DataCite test mode
        Gate::define('delete-all-resources', function (User $user): bool {
            return $user->role === UserRole::ADMIN
                && config('datacite.test_mode') === true;
        });

        // Delete published resources from the Resources page (Admin, Group Leader)
        Gate::define('delete-published-resources', function (User $user): bool {
            return $user->role === UserRole::ADMIN
                || $user->role === UserRole::GROUP_LEADER;
        });

        // Manage landing pages (create and update; delete is gated separately)
        Gate::define('manage-landing-pages', function (User $user): bool {
            return match ($user->role) {
                UserRole::ADMIN,
                UserRole::GROUP_LEADER,
                UserRole::CURATOR,
                UserRole::BEGINNER => true,
            };
        });

        // Delete draft landing pages (published landing pages remain protected in the controller)
        Gate::define('delete-landing-pages', function (User $user): bool {
            return $user->role === UserRole::ADMIN
                || $user->role === UserRole::GROUP_LEADER
                || $user->role === UserRole::CURATOR;
        });

        // Manage landing page templates (create, clone, update, delete)
        // Only Admin and Group Leader can manage templates
        Gate::define('manage-landing-page-templates', function (User $user): bool {
            return $user->role === UserRole::ADMIN
                || $user->role === UserRole::GROUP_LEADER;
        });

        // Access to Assistance page (Admin, Group Leader)
        Gate::define('access-assistance', function (User $user): bool {
            return $user->role === UserRole::ADMIN
                || $user->role === UserRole::GROUP_LEADER;
        });

        // Access to Assessment page (Admin, Group Leader, Curator)
        Gate::define('access-assessment', function (User $user): bool {
            return in_array($user->role, [
                UserRole::ADMIN,
                UserRole::GROUP_LEADER,
                UserRole::CURATOR,
            ], true);
        });

        // Run F-UJI assessments (Admin, Group Leader)
        Gate::define('run-assessment', function (User $user): bool {
            return in_array($user->role, [
                UserRole::ADMIN,
                UserRole::GROUP_LEADER,
            ], true);
        });

        // Access to database dump exports (Admin only)
        Gate::define('access-database-dumps', function (User $user): bool {
            return $user->role === UserRole::ADMIN;
        });
    }
}
