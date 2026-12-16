<?php

namespace Database\Seeders;

use App\Enums\AccessLevel;
use App\Enums\UserRole;
use App\Models\AlternateIdentifier;
use App\Models\Description;
use App\Models\GeoLocation;
use App\Models\IdentifierType;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\Title;
use App\Models\User;
use App\Services\CommunityNameService;
use App\Services\DataCiteServiceInterface;
use App\Services\FakeDataCiteRegistrationService;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Seeder for creating Playwright test users in Docker development environment.
 *
 * Usage: php artisan db:seed --class=PlaywrightTestSeeder
 *
 * All E2E test fixtures use a "Playwright:" prefix for easy identification.
 * Fixtures may include additional descriptive text in parentheses to clarify their purpose
 * (e.g., "Playwright: Curation Resource (no landing page)").
 *
 * SECURITY WARNING: Creates users with simple passwords ('password').
 * Only use in development environments, never in production!
 */
class PlaywrightTestSeeder extends Seeder
{
    /**
     * Default password for all test users.
     * Change this single value to update all test user passwords.
     */
    private const TEST_PASSWORD = 'password';

    private const PLAYWRIGHT_PUBLISHED_RESOURCE_DOI = '10.1234/playwright-published';

    private const PLAYWRIGHT_IGSN_PREVIEW_DOI = '10.1234/playwright-igsn-preview';

    private const PLAYWRIGHT_IGSN_FAMILY_ROOT_DOI = '10.60510/playwrightroot0001';

    private const PLAYWRIGHT_IGSN_FAMILY_CHILD_DOI = '10.60510/playwrightchild0001';

    private const PLAYWRIGHT_LEGACY_IGSN_DOI = '10.60510/gfbno7002exz3001';

    private const PLAYWRIGHT_LEGACY_IGSN_HANDLE = '10273/GFBNO7002EXZ3001';

    // Review fixture must have a DOI + an unpublished landing page to surface as publicstatus=review.
    // Avoid "review" substring in DOI to prevent Playwright :text() selectors from matching
    // the DOI badge when searching for "Review" status badges in the UI.
    private const PLAYWRIGHT_REVIEW_RESOURCE_DOI = '10.1234/playwright-qa';

    // Legacy: older seeds created a "review" fixture with a DOI. Keep this for cleanup/idempotency.
    private const LEGACY_PLAYWRIGHT_REVIEW_RESOURCE_DOI = '10.1234/playwright-review';

    /**
     * Hashed password, computed once for efficiency.
     */
    private string $hashedPassword;

    public function run(): void
    {
        // Seed essential lookup tables to keep the dev stack close to stage/prod.
        // This also ensures UI dropdowns (e.g. Rights/SPDX licenses) are populated for E2E tests.
        // VERIFIED: All called seeders use firstOrCreate/updateOrCreate patterns:
        // - ResourceTypeSeeder, TitleTypeSeeder, DateTypeSeeder, DescriptionTypeSeeder,
        //   ContributorTypeSeeder, IdentifierTypeSeeder, RelationTypeSeeder,
        //   FunderIdentifierTypeSeeder, LanguageSeeder use firstOrCreate
        // - RightsSeeder, PublisherSeeder use updateOrCreate
        // If a new seeder is added, verify it's idempotent before including here.
        try {
            $this->call([
                ResourceTypeSeeder::class,
                TitleTypeSeeder::class,
                DateTypeSeeder::class,
                DescriptionTypeSeeder::class,
                ContributorTypeSeeder::class,
                IdentifierTypeSeeder::class,
                RelationTypeSeeder::class,
                FunderIdentifierTypeSeeder::class,
                LanguageSeeder::class,
                RightsSeeder::class,
                PublisherSeeder::class,
            ]);
            $this->command?->info('Lookup table seeders completed successfully.');
        } catch (\Throwable $e) {
            $this->command?->error('Failed to seed lookup tables: '.$e->getMessage());
            throw $e;
        }

        // Hash password once for all users
        $this->hashedPassword = bcrypt(self::TEST_PASSWORD);

        // Create test user for Playwright tests
        $testUser = User::firstOrCreate(
            ['email' => 'test@example.com'],
            [
                'name' => 'Test User',
                'password' => $this->hashedPassword,
                'role' => UserRole::ADMIN,
                'email_verified_at' => now(),
            ]
        );

        // Create admin user
        User::firstOrCreate(
            ['email' => 'admin@example.com'],
            [
                'name' => 'Admin User',
                'password' => $this->hashedPassword,
                'role' => UserRole::ADMIN,
                'email_verified_at' => now(),
            ]
        );

        // Create group leader
        User::firstOrCreate(
            ['email' => 'groupleader@example.com'],
            [
                'name' => 'Group Leader',
                'password' => $this->hashedPassword,
                'role' => UserRole::GROUP_LEADER,
                'email_verified_at' => now(),
            ]
        );

        // Create curator
        User::firstOrCreate(
            ['email' => 'curator@example.com'],
            [
                'name' => 'Curator User',
                'password' => $this->hashedPassword,
                'role' => UserRole::CURATOR,
                'email_verified_at' => now(),
            ]
        );

        // Create beginner
        User::firstOrCreate(
            ['email' => 'beginner@example.com'],
            [
                'name' => 'Beginner User',
                'password' => $this->hashedPassword,
                'role' => UserRole::BEGINNER,
                'email_verified_at' => now(),
            ]
        );

        // Keep a dedicated account unverified to cover real account provisioning.
        User::updateOrCreate(
            ['email' => 'changelog-unverified@example.com'],
            [
                'name' => 'Unverified Changelog Reader',
                'password' => $this->hashedPassword,
                'role' => UserRole::BEGINNER,
                'is_active' => true,
                'email_verified_at' => null,
            ]
        );

        $this->seedPlaywrightE2eResources($testUser);

        // Seed comprehensive test resources for landing page tests
        // This provides test fixtures with various configurations:
        // - Single/multiple licenses, authors, contributors
        // - Geo-locations, funding references, related identifiers
        // - Files with/without download URLs, contact persons
        $this->call(ResourceTestDataSeeder::class);

        // Include the completed tombstone fixture in the shared local/CI setup.
        $this->call(TombstonePlaywrightSeeder::class);
        $this->call(ContactPersonsPlaywrightSeeder::class);

        $this->command?->info('Playwright test users created successfully!');
    }

    /** @return array<string, mixed>
     */
    private function getAuditedResourceAttributes(User $user): array
    {
        $resourceAttributes = [];

        if (Schema::hasColumn('resources', 'created_by_user_id')) {
            $resourceAttributes['created_by_user_id'] = $user->id;
        }

        if (Schema::hasColumn('resources', 'updated_by_user_id')) {
            $resourceAttributes['updated_by_user_id'] = $user->id;
        }

        return $resourceAttributes;
    }

    private function seedPlaywrightE2eResources(User $testUser): void
    {
        $resourceAttributes = $this->getAuditedResourceAttributes($testUser);

        // Cleanup: normalize older review DOI to the new, non-colliding DOI.
        $legacyReviewResource = Resource::query()->where('doi', self::LEGACY_PLAYWRIGHT_REVIEW_RESOURCE_DOI)->first();
        if ($legacyReviewResource) {
            $legacyReviewResource->doi = self::PLAYWRIGHT_REVIEW_RESOURCE_DOI;
            $legacyReviewResource->save();
        }

        // 1) Published resource (shown with "Published" status)
        $publishedResource = Resource::query()
            ->where('doi', self::PLAYWRIGHT_PUBLISHED_RESOURCE_DOI)
            ->first();

        if (! $publishedResource) {
            $publishedResource = Resource::factory()
                ->withDoi(self::PLAYWRIGHT_PUBLISHED_RESOURCE_DOI)
                ->create($resourceAttributes);

            Title::factory()->create([
                'resource_id' => $publishedResource->id,
                'value' => 'Playwright: Published Resource',
            ]);

            ResourceCreator::factory()->create([
                'resource_id' => $publishedResource->id,
                'position' => 1,
            ]);
        }

        $names = app(CommunityNameService::class);
        $portalCommunity = $names->find('Playwright: Portal Datacenter') ?? $names->findOrCreate('Playwright: Portal Community');
        $publishedResource->update(['community_id' => $portalCommunity->id]);

        // Use updateOrCreate to ensure doi_prefix is correctly set on every seeder run.
        // This intentionally overwrites any manual changes because Playwright tests
        // require consistent, predictable test data. If preserving manual changes
        // is needed for a different fixture, use firstOrCreate instead.
        LandingPage::query()->updateOrCreate(
            ['slug' => 'playwright-published'],
            [
                'resource_id' => $publishedResource->id,
                'template' => 'default_gfz',
                'is_published' => true,
                'published_at' => now(),
                'doi_prefix' => self::PLAYWRIGHT_PUBLISHED_RESOURCE_DOI,
            ]
        );

        $this->ensureCompleteFixture($publishedResource);
        // Fake remote registration is explicit and independent of local DOI fields.
        /** @var DataCiteServiceInterface $dataCite The development binding depends on configured credentials. */
        $dataCite = app(DataCiteServiceInterface::class);
        if ($dataCite instanceof FakeDataCiteRegistrationService) {
            $dataCite->setRegistrationState(self::PLAYWRIGHT_PUBLISHED_RESOURCE_DOI, 'findable');
        }

        // 2) Physical Object with an unpublished IGSN landing-page preview.
        // This fixture exercises the IGSN renderer without making a test DOI public.
        $physicalObjectType = ResourceType::query()
            ->where('slug', 'physical-object')
            ->firstOrFail();
        $igsnResource = Resource::query()
            ->where('doi', self::PLAYWRIGHT_IGSN_PREVIEW_DOI)
            ->first();

        if (! $igsnResource) {
            $igsnResource = Resource::factory()->create(array_merge($resourceAttributes, [
                'doi' => self::PLAYWRIGHT_IGSN_PREVIEW_DOI,
                'identifier_type' => 'IGSN',
                'resource_type_id' => $physicalObjectType->id,
            ]));

            Title::factory()->create([
                'resource_id' => $igsnResource->id,
                'value' => 'Playwright: IGSN Citation Preview',
            ]);

            ResourceCreator::factory()->create([
                'resource_id' => $igsnResource->id,
                'position' => 1,
            ]);
        } elseif ($igsnResource->resource_type_id !== $physicalObjectType->id) {
            $igsnResource->resource_type_id = $physicalObjectType->id;
            $igsnResource->identifier_type = 'IGSN';
            $igsnResource->save();
        }

        $familyRoot = Resource::query()->where('doi', self::PLAYWRIGHT_IGSN_FAMILY_ROOT_DOI)->first();
        if (! $familyRoot) {
            $familyRoot = Resource::factory()->create(array_merge($resourceAttributes, [
                'doi' => self::PLAYWRIGHT_IGSN_FAMILY_ROOT_DOI,
                'identifier_type' => 'IGSN',
                'resource_type_id' => $physicalObjectType->id,
            ]));
        }
        $familyRoot->update(['identifier_type' => 'IGSN', 'resource_type_id' => $physicalObjectType->id]);
        IgsnMetadata::query()->updateOrCreate(
            ['resource_id' => $familyRoot->id],
            ['parent_resource_id' => null, 'sample_type' => 'Hole', 'material' => 'Rock'],
        );
        AlternateIdentifier::query()->updateOrCreate(
            ['resource_id' => $familyRoot->id, 'type' => 'Local accession number'],
            ['value' => 'Playwright family root', 'position' => 0],
        );

        IgsnMetadata::query()->updateOrCreate(
            ['resource_id' => $igsnResource->id],
            [
                'parent_resource_id' => null,
                'sample_type' => 'Rock core',
                'material' => 'Granite',
                'collection_method' => 'Field collection',
                'collection_method_description' => 'Playwright acquisition layout description',
                'description_json' => [
                    'description_groups' => [[
                        'entries' => [[
                            'value' => 'Coarse-grained granite with quartz veins',
                            'scheme' => 'Lithological Description',
                        ]],
                    ]],
                ],
                'upload_status' => IgsnMetadata::STATUS_PENDING,
            ],
        );
        AlternateIdentifier::query()->updateOrCreate(
            ['resource_id' => $igsnResource->id, 'type' => 'Local accession number'],
            ['value' => 'Playwright current sample', 'position' => 0],
        );
        // CSV imports declare the parent by identifier, even when both samples exist.
        RelatedIdentifier::query()->updateOrCreate(
            ['resource_id' => $igsnResource->id, 'identifier' => self::PLAYWRIGHT_IGSN_FAMILY_ROOT_DOI],
            [
                'identifier_type_id' => IdentifierType::query()->where('slug', 'IGSN')->firstOrFail()->id,
                'relation_type_id' => RelationType::query()->where('slug', 'IsPartOf')->firstOrFail()->id,
                'position' => 0,
            ],
        );
        GeoLocation::query()->updateOrCreate(
            ['resource_id' => $igsnResource->id, 'position' => 0],
            [
                'geo_type' => 'point',
                'place' => 'GFZ Potsdam',
                'point_longitude' => 13.0661,
                'point_latitude' => 52.3806,
                'location_type' => 'Field site',
                'country' => 'Germany',
                'city' => 'Potsdam',
            ],
        );

        $familyChild = Resource::query()->where('doi', self::PLAYWRIGHT_IGSN_FAMILY_CHILD_DOI)->first();
        if (! $familyChild) {
            $familyChild = Resource::factory()->create(array_merge($resourceAttributes, [
                'doi' => self::PLAYWRIGHT_IGSN_FAMILY_CHILD_DOI,
                'identifier_type' => 'IGSN',
                'resource_type_id' => $physicalObjectType->id,
            ]));
        }
        $familyChild->update(['identifier_type' => 'IGSN', 'resource_type_id' => $physicalObjectType->id]);
        IgsnMetadata::query()->updateOrCreate(
            ['resource_id' => $familyChild->id],
            ['parent_resource_id' => $igsnResource->id, 'sample_type' => 'Specimen', 'material' => 'Rock'],
        );
        AlternateIdentifier::query()->updateOrCreate(
            ['resource_id' => $familyChild->id, 'type' => 'Local accession number'],
            ['value' => 'Playwright family child', 'position' => 0],
        );

        $igsnLandingPage = LandingPage::query()->firstOrNew([
            'slug' => 'playwright-igsn-preview',
        ]);
        $igsnLandingPage->fill([
            'resource_id' => $igsnResource->id,
            'template' => 'default_gfz_igsn',
            'is_published' => false,
            'published_at' => null,
            'doi_prefix' => self::PLAYWRIGHT_IGSN_PREVIEW_DOI,
        ]);
        $igsnLandingPage->preview_token ??= Str::random(64);
        $igsnLandingPage->save();

        $this->ensureCompleteFixture($igsnResource);

        // 2b) Published legacy IGSN identity fixture for issues #1164 and #1165.
        $legacyIgsnResource = Resource::query()->where('doi', self::PLAYWRIGHT_LEGACY_IGSN_DOI)->first();
        if (! $legacyIgsnResource) {
            $legacyIgsnResource = Resource::factory()->create(array_merge($resourceAttributes, [
                'doi' => self::PLAYWRIGHT_LEGACY_IGSN_DOI,
                'identifier_type' => 'IGSN',
                'resource_type_id' => $physicalObjectType->id,
            ]));
        }
        $legacyIgsnResource->update([
            'identifier_type' => 'IGSN',
            'resource_type_id' => $physicalObjectType->id,
        ]);
        $legacyIgsnTitle = Title::query()->where('resource_id', $legacyIgsnResource->id)->first();
        if ($legacyIgsnTitle) {
            $legacyIgsnTitle->update(['value' => 'Playwright: Legacy IGSN Identity and Repository Contact']);
        } else {
            Title::factory()->create([
                'resource_id' => $legacyIgsnResource->id,
                'value' => 'Playwright: Legacy IGSN Identity and Repository Contact',
            ]);
        }
        if (! $legacyIgsnResource->creators()->exists()) {
            ResourceCreator::factory()->create([
                'resource_id' => $legacyIgsnResource->id,
                'position' => 1,
            ]);
        }
        IgsnMetadata::query()->updateOrCreate(
            ['resource_id' => $legacyIgsnResource->id],
            [
                'sample_type' => 'Rock core',
                'material' => 'Granite',
                'current_archive' => 'BGR Berlin',
                'current_archive_contact' => 'Tina Kollaske <playwright-current-repository@example.org>',
                'original_archive' => 'Playwright Legacy Archive',
                'original_archive_contact' => 'playwright-original-repository@example.org',
                'upload_status' => IgsnMetadata::STATUS_REGISTERED,
                'registration_needs_verification' => false,
            ],
        );
        RelatedIdentifier::query()->updateOrCreate(
            [
                'resource_id' => $legacyIgsnResource->id,
                'identifier' => self::PLAYWRIGHT_LEGACY_IGSN_HANDLE,
            ],
            [
                'identifier_type_id' => IdentifierType::query()->where('slug', 'IGSN')->firstOrFail()->id,
                'relation_type_id' => RelationType::query()->where('slug', 'IsIdenticalTo')->firstOrFail()->id,
                'position' => 1,
            ],
        );
        LandingPage::query()->updateOrCreate(
            ['slug' => 'playwright-legacy-igsn'],
            [
                'resource_id' => $legacyIgsnResource->id,
                'template' => 'default_gfz_igsn',
                'is_published' => true,
                'published_at' => now(),
                'doi_prefix' => self::PLAYWRIGHT_LEGACY_IGSN_DOI,
            ],
        );
        $this->ensureCompleteFixture($legacyIgsnResource);

        // 3) Review resource (shown with "Review" status)
        // Backend semantics: review requires BOTH DOI + landing page (is_published=false).
        // Prefer upgrading any legacy fixture with title "Playwright: Review Resource" into the canonical review fixture.
        $legacyReviewTitle = Title::query()->where('value', 'Playwright: Review Resource')->first();
        $reviewResource = $legacyReviewTitle?->resource;

        if (! $reviewResource) {
            $reviewResource = Resource::query()->where('doi', self::PLAYWRIGHT_REVIEW_RESOURCE_DOI)->first();
        }

        if (! $reviewResource) {
            $reviewResource = Resource::factory()->create(array_merge($resourceAttributes, ['doi' => self::PLAYWRIGHT_REVIEW_RESOURCE_DOI]));

            ResourceCreator::factory()->create([
                'resource_id' => $reviewResource->id,
                'position' => 1,
            ]);
        }

        // Ensure review resource has the canonical DOI.
        if ($reviewResource->doi !== self::PLAYWRIGHT_REVIEW_RESOURCE_DOI) {
            $reviewResource->doi = self::PLAYWRIGHT_REVIEW_RESOURCE_DOI;
            $reviewResource->save();
        }

        // Ensure title exists and does not contain "Review" (case-insensitive) to avoid
        // Playwright :text("Review") selectors matching the resource title instead of the
        // status badge. The "Playwright:" prefix is intentional and used consistently across
        // all test fixtures for easy identification, but won't collide with status badge selectors.
        $reviewTitle = Title::query()->where('resource_id', $reviewResource->id)->first();
        if ($reviewTitle === null) {
            Title::factory()->create([
                'resource_id' => $reviewResource->id,
                'value' => 'Playwright: QA Resource',
            ]);
        } elseif (stripos($reviewTitle->value, 'review') !== false) {
            $reviewTitle->value = 'Playwright: QA Resource';
            $reviewTitle->save();
        }

        $reviewLandingPage = LandingPage::query()->updateOrCreate(
            ['slug' => 'playwright-review'],
            [
                'resource_id' => $reviewResource->id,
                'template' => 'default_gfz',
                'is_published' => false,
                'published_at' => null,
                // Ensure a preview URL exists (used by UI for review status).
                'preview_token' => Str::random(64),
            ]
        );

        $this->ensureCompleteFixture($reviewResource);

        // 4) Curation resource WITHOUT landing page (for "landing page required" negative cases)
        $noLandingPageTitle = Title::query()->where('value', 'Playwright: Curation Resource (no landing page)')->first();
        $noLandingPageResource = $noLandingPageTitle?->resource;
        if (! $noLandingPageResource) {
            $noLandingPageResource = Resource::factory()->create(array_merge($resourceAttributes, ['doi' => null]));
            Title::factory()->create([
                'resource_id' => $noLandingPageResource->id,
                'value' => 'Playwright: Curation Resource (no landing page)',
            ]);
            ResourceCreator::factory()->create([
                'resource_id' => $noLandingPageResource->id,
                'position' => 1,
            ]);
        }

        $this->ensureCompleteFixture($noLandingPageResource);

        // 5) Curation resource WITH landing page but WITHOUT DOI (used for DOI registration modal tests)
        // Keep this last so it appears first in the /resources list (default sort: updated_at desc).
        $curationLandingPage = LandingPage::query()->where('slug', 'playwright-curation')->first();
        $curationResource = $curationLandingPage?->resource;

        if (! $curationLandingPage) {
            $curationResource = Resource::factory()->create(array_merge($resourceAttributes, ['doi' => null]));

            Title::factory()->create([
                'resource_id' => $curationResource->id,
                'value' => 'Playwright: Curation Resource (no DOI)',
            ]);

            ResourceCreator::factory()->create([
                'resource_id' => $curationResource->id,
                'position' => 1,
            ]);

            LandingPage::create([
                'resource_id' => $curationResource->id,
                'slug' => 'playwright-curation',
                'template' => 'default_gfz',
                'is_published' => true,
                'published_at' => now(),
                // Enable preview functionality for this curation fixture.
                // Used by E2E tests to verify landing page preview URLs work correctly.
                'preview_token' => Str::random(64),
            ]);
        }

        if ($curationResource instanceof Resource) {
            $this->ensureCompleteFixture($curationResource);
        }

        $this->command?->info('Playwright E2E resources ensured successfully!');
    }

    private function ensureCompleteFixture(Resource $resource): void
    {
        if ($resource->access_level === null) {
            $resource->update(['access_level' => AccessLevel::OPEN]);
        }

        if (! $resource->rights()->exists()) {
            $license = Right::query()->where('identifier', 'CC-BY-4.0')->first()
                ?? Right::factory()->ccBy4()->create();

            $resource->rights()->syncWithoutDetaching([$license->id]);
        }

        $hasAbstract = $resource->descriptions()
            ->whereHas('descriptionType', fn ($query) => $query->where('slug', 'Abstract'))
            ->whereRaw("TRIM(COALESCE(value, '')) != ''")
            ->exists();

        if (! $hasAbstract) {
            Description::factory()->abstract()->create([
                'resource_id' => $resource->id,
            ]);
        }
    }
}
