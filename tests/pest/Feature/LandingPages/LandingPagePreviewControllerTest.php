<?php

declare(strict_types=1);

use App\Http\Controllers\LandingPagePreviewController;
use App\Models\DateType;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Title;
use App\Models\User;
use App\Support\IgsnFieldLayout;
use Illuminate\Support\Facades\Session;

covers(LandingPagePreviewController::class);

uses()->group('landing-pages', 'preview');

beforeEach(function () {
    $this->user = User::factory()->curator()->create();
    $this->actingAs($this->user);

    $this->resource = Resource::factory()->create([
        'created_by_user_id' => $this->user->id,
    ]);
});

describe('Session Preview Creation', function () {
    test('can create temporary preview in session', function () {
        $response = $this->postJson("/resources/{$this->resource->id}/landing-page/preview", [
            'template' => 'default_gfz',
            'ftp_url' => 'https://datapub.gfz-potsdam.de/download/test.zip',
            'primary_download_label' => '  Download model data  ',
        ]);

        $response->assertStatus(201)
            ->assertJsonStructure(['preview_url']);

        $sessionKey = "landing_page_preview.{$this->resource->id}";
        expect(Session::has($sessionKey))->toBeTrue();

        $sessionData = Session::get($sessionKey);
        expect($sessionData)
            ->toHaveKey('template', 'default_gfz')
            ->toHaveKey('ftp_url', 'https://datapub.gfz-potsdam.de/download/test.zip')
            ->toHaveKey('primary_download_label', 'Download model data')
            ->toHaveKey('resource_id', $this->resource->id);
    });

    test('preserves existing primary descriptors and ignores stale preview values', function () {
        LandingPage::factory()->draft()->create([
            'resource_id' => $this->resource->id,
            'template' => 'default_gfz',
            'ftp_url' => 'https://downloads.example.org/existing.zip',
        ]);
        $format = $this->resource->formats()->create(['value' => 'application/zip']);
        $size = $this->resource->sizes()->create(['numeric_value' => 2, 'unit' => 'MiB']);

        $this->resource->landingPage()->update(['ftp_format_id' => $format->id, 'ftp_size_id' => $size->id]);
        $this->postJson('/resources/'.$this->resource->id.'/landing-page/preview', [
            'template' => 'default_gfz',
            'ftp_format_id' => null,
            'ftp_size_id' => 999999,
        ])->assertCreated();

        $sessionData = Session::get('landing_page_preview.'.$this->resource->id);
        expect($sessionData)
            ->toHaveKey('ftp_url', 'https://downloads.example.org/existing.zip')
            ->toHaveKey('ftp_format_id', $format->id)
            ->toHaveKey('ftp_size_id', $size->id);
    });

    test('previews an edited imported-file label without persisting it', function () {
        $landingPage = LandingPage::factory()->draft()->create([
            'resource_id' => $this->resource->id,
            'template' => 'default_gfz',
        ]);
        $file = $landingPage->files()->create([
            'url' => 'https://downloads.example.org/imported.nc',
            'label' => 'Original label',
            'position' => 0,
        ]);

        $this->postJson('/resources/'.$this->resource->id.'/landing-page/preview', [
            'template' => 'default_gfz',
            'files' => [[
                'id' => $file->id,
                'label' => '  Preview label  ',
            ]],
        ])->assertCreated();

        $sessionData = Session::get('landing_page_preview.'.$this->resource->id);
        expect($sessionData['files'][0]['label'])->toBe('Preview label')
            ->and($file->fresh()->label)->toBe('Original label')
            ->and($file->fresh()->url)->toBe('https://downloads.example.org/imported.nc');

        $this->postJson('/resources/'.$this->resource->id.'/landing-page/preview', [
            'template' => 'default_gfz',
            'files' => [[
                'id' => $file->id,
                'label' => null,
            ]],
        ])->assertCreated();

        $sessionData = Session::get('landing_page_preview.'.$this->resource->id);
        expect($sessionData['files'][0]['label'])->toBeNull()
            ->and($file->fresh()->label)->toBe('Original label');
    });

    test('stores an explicit activation draft while retaining submitted download values in session', function () {
        $response = $this->postJson("/resources/{$this->resource->id}/landing-page/preview", [
            'template' => 'default_gfz',
            'ftp_url' => 'https://datapub.gfz-potsdam.de/download/test.zip',
            'activate_downloads' => true,
            'links' => [
                [
                    'url' => 'https://example.org/supporting-repository',
                    'label' => 'Supporting repository',
                    'position' => 0,
                ],
            ],
        ]);

        $response->assertCreated();

        $sessionKey = "landing_page_preview.{$this->resource->id}";
        $sessionData = Session::get($sessionKey);

        expect($sessionData)
            ->toHaveKey('activate_downloads', true)
            ->toHaveKey('ftp_url', 'https://datapub.gfz-potsdam.de/download/test.zip')
            ->and($sessionData['links'][0]['url'])->toBe('https://example.org/supporting-repository');
    });

    test('validates required template field', function () {
        $response = $this->postJson("/resources/{$this->resource->id}/landing-page/preview", []);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['template']);
    });

    test('validates ftp_url format', function () {
        $response = $this->postJson("/resources/{$this->resource->id}/landing-page/preview", [
            'template' => 'default_gfz',
            'ftp_url' => 'not-a-url',
        ]);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['ftp_url']);
    });

    test('does not create database record', function () {
        $this->postJson("/resources/{$this->resource->id}/landing-page/preview", [
            'template' => 'default_gfz',
        ]);

        expect($this->resource->fresh()->landingPage)->toBeNull();
    });

    test('external template returns 422 with external_not_previewable error', function () {
        $response = $this->postJson("/resources/{$this->resource->id}/landing-page/preview", [
            'template' => 'external',
        ]);

        $response->assertStatus(422)
            ->assertJson([
                'error' => 'external_not_previewable',
                'message' => 'External landing pages do not support session-based previews.',
            ]);

        // Verify no session data was stored
        $sessionKey = "landing_page_preview.{$this->resource->id}";
        expect(Session::has($sessionKey))->toBeFalse();
    });

    test('stores igsn custom template preview data and clears ftp_url for Physical Object resources', function () {
        config([
            'portal_map.basemap_style_url' => 'https://maps.example.test/light',
            'portal_map.landing_page_dark_style_url' => 'https://maps.example.test/dark',
        ]);
        $physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'slug' => 'physical-object', 'is_active' => true]
        );
        $resource = Resource::factory()->create([
            'created_by_user_id' => $this->user->id,
            'resource_type_id' => $physicalObjectType->id,
        ]);
        $template = LandingPageTemplate::factory()->igsn()->create([
            'created_by' => $this->user->id,
            'logo_path' => 'landing-page-logos/test/igsn-logo.png',
        ]);

        $response = $this->postJson("/resources/{$resource->id}/landing-page/preview", [
            'template' => 'default_gfz_igsn',
            'landing_page_template_id' => $template->id,
            'ftp_url' => 'https://datapub.gfz-potsdam.de/download/should-clear.zip',
        ]);

        $response->assertCreated();

        $sessionKey = "landing_page_preview.{$resource->id}";
        $sessionData = Session::get($sessionKey);

        expect($sessionData)
            ->toHaveKey('landing_page_template_id', $template->id)
            ->toHaveKey('ftp_url', null);

        $this->get("/resources/{$resource->id}/landing-page/preview")
            ->assertOk()->assertInertia(fn ($page) => $page
            ->component('LandingPages/default_gfz_igsn')
            ->where('mapConfig.basemap.styleUrl', 'https://maps.example.test/light')
            ->where('mapConfig.basemap.darkStyleUrl', 'https://maps.example.test/dark')
            ->where('mapConfig.basemap.language', 'en')
            );
    });

    test('allows a deleted custom template id in the preview payload and renders without a custom override', function () {
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->user->id,
        ]);
        $deletedTemplateId = $template->id;
        $template->delete();

        $response = $this->postJson("/resources/{$this->resource->id}/landing-page/preview", [
            'template' => 'default_gfz',
            'landing_page_template_id' => $deletedTemplateId,
        ]);

        $response->assertCreated();

        $sessionKey = "landing_page_preview.{$this->resource->id}";
        expect(Session::get($sessionKey))
            ->toHaveKey('landing_page_template_id', $deletedTemplateId);

        $previewResponse = $this->get("/resources/{$this->resource->id}/landing-page/preview");

        $previewResponse->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('landingPage.landing_page_template_id', $deletedTemplateId)
                ->has('sectionOrder.rightColumn')
                ->has('sectionOrder.leftColumn')
                ->where('customLogoUrl', null)
            );
    });
});

describe('Session Preview Display', function () {
    test('uses a preview document title and raw noindex metadata', function () {
        Title::factory()->for($this->resource)->create([
            'value' => 'Session preview dataset',
        ]);
        Session::put("landing_page_preview.{$this->resource->id}", [
            'template' => 'default_gfz',
            'resource_id' => $this->resource->id,
        ]);

        $response = $this->get("/resources/{$this->resource->id}/landing-page/preview");

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('documentTitle', 'Preview: Session preview dataset | GFZ Data Services')
                ->where('isPreview', true)
                ->where('feedbackResourceId', $this->resource->id)
            )
            ->assertSee('<title inertia>Preview: Session preview dataset | GFZ Data Services</title>', false)
            ->assertSee('<meta data-inertia="landing-page-robots" name="robots" content="noindex, nofollow">', false)
            ->assertDontSee('Preview: Session preview dataset | GFZ Data Services - ERNIE', false);
    });

    test('can view temporary preview from session', function () {
        config(['portal_map.basemap_style_url' => '']);
        config(['mail.landing_page_contact_cc' => 'datapub@example.test']);
        Session::put("landing_page_preview.{$this->resource->id}", [
            'template' => 'default_gfz',
            'ftp_url' => 'https://datapub.gfz-potsdam.de/download/test.zip',
            'resource_id' => $this->resource->id,
        ]);

        $response = $this->get("/resources/{$this->resource->id}/landing-page/preview");

        $response->assertStatus(200)
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->has('resource')
                ->has('landingPage')
                ->has('citationStyles', 5)
                ->where('citationStyles.0.id', 'apa-7')
                ->where('citationStyles.1.id', 'harvard')
                ->where('citationStyles.2.id', 'copernicus')
                ->where('citationStyles.3.id', 'agu')
                ->where('citationStyles.4.id', 'gsa')
                ->where('hasDataPublicationTeamRecipient', true)
                ->where('mapConfig.basemap.styleUrl', '')
                ->where('mapConfig.basemap.darkStyleUrl', '')
                ->where('supportsIso19115', true)
                ->missing('metadataLinks')
                ->where('isPreview', true)
            );
    });

    test('marks the team recipient unavailable in a session preview when its configuration is invalid', function () {
        config(['mail.landing_page_contact_cc' => 'not-an-email']);
        Session::put("landing_page_preview.{$this->resource->id}", [
            'template' => 'default_gfz',
            'downloads_unavailable' => true,
            'resource_id' => $this->resource->id,
        ]);

        $this->get("/resources/{$this->resource->id}/landing-page/preview")
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('hasDataPublicationTeamRecipient', false)
            );
    });

    test('session preview hides download payloads when downloads are unavailable', function () {
        LandingPage::factory()->create([
            'resource_id' => $this->resource->id,
            'ftp_url' => 'https://example.org/protected.zip',
            'downloads_unavailable' => true,
        ]);
        Session::put("landing_page_preview.{$this->resource->id}", [
            'template' => 'default_gfz',
            'ftp_url' => 'https://datapub.gfz-potsdam.de/download/test.zip',
            'downloads_unavailable' => true,
            'links' => [
                [
                    'url' => 'https://example.org/supporting-repository',
                    'label' => 'Supporting repository',
                    'position' => 0,
                ],
            ],
            'resource_id' => $this->resource->id,
        ]);

        $response = $this->get("/resources/{$this->resource->id}/landing-page/preview");

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('landingPage.downloads_unavailable', true)
                ->where('landingPage.ftp_url', null)
                ->where('landingPage.files', [])
                ->where('landingPage.links', [])
            );
    });

    test('returns 404 when session preview does not exist', function () {
        $response = $this->get("/resources/{$this->resource->id}/landing-page/preview");

        $response->assertStatus(404);
    });

    test('session preview has correct structure', function () {
        Session::put("landing_page_preview.{$this->resource->id}", [
            'template' => 'default_gfz',
            'ftp_url' => 'https://datapub.gfz-potsdam.de/download/test.zip',
            'resource_id' => $this->resource->id,
        ]);

        $response = $this->get("/resources/{$this->resource->id}/landing-page/preview");

        $response->assertInertia(fn ($page) => $page
            ->where('landingPage.status', 'preview')
            ->where('landingPage.template', 'default_gfz')
            ->where('landingPage.ftp_url', 'https://datapub.gfz-potsdam.de/download/test.zip')
        );
    });

    test('doi-less preview omits DOI placeholders and resolver URLs from every official citation', function () {
        $resource = Resource::factory()->create([
            'created_by_user_id' => $this->user->id,
            'doi' => null,
        ]);

        Session::put("landing_page_preview.{$resource->id}", [
            'template' => 'default_gfz',
            'resource_id' => $resource->id,
        ]);

        $this->get("/resources/{$resource->id}/landing-page/preview")
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->has('citationStyles', 5)
                ->where('citationStyles', function (iterable $styles): bool {
                    foreach ($styles as $style) {
                        if (($style['available'] ?? false) !== true) {
                            return false;
                        }

                        $output = (string) ($style['html'] ?? '').' '.(string) ($style['text'] ?? '');

                        if (str_contains($output, 'doi.org/')
                            || str_contains($output, 'DOI not available')) {
                            return false;
                        }
                    }

                    return true;
                })
            );
    });

    test('returns 404 when a stale preview session contains the external template', function () {
        Session::put("landing_page_preview.{$this->resource->id}", [
            'template' => 'external',
            'resource_id' => $this->resource->id,
        ]);

        $response = $this->get("/resources/{$this->resource->id}/landing-page/preview");

        $response->assertStatus(404);
    });

    test('preview display normalizes a sparse legacy resource custom template section order', function () {
        $storedOrder = ['contact', 'files', 'model_description', 'related_work'];
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->user->id,
            'left_column_order' => $storedOrder,
            'card_titles' => ['contributors' => 'Project partners'],
        ]);

        Session::put("landing_page_preview.{$this->resource->id}", [
            'template' => 'default_gfz',
            'landing_page_template_id' => $template->id,
            'resource_id' => $this->resource->id,
        ]);

        $this->get("/resources/{$this->resource->id}/landing-page/preview")
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('landingPage.landing_page_template_id', $template->id)
                ->where('cardTitles.contributors', 'Project partners')
                ->missing('igsnFieldLayout')
                ->where('sectionOrder.leftColumn', [
                    'contact',
                    'files',
                    'licenses',
                    'related_work',
                    'dates',
                    'citation',
                ])
            );

        expect($template->fresh()?->left_column_order)->toBe($storedOrder);
    });

    test('preview display passes a complete cross-column Resource template layout unchanged', function () {
        $left = [
            'abstract',
            'methods',
            'licenses',
            'citation',
            'dates',
            'contact',
            'related_work',
            'location',
        ];
        $right = [
            'files',
            'technical_info',
            'series_information',
            'table_of_contents',
            'other',
            'creators',
            'contributors',
            'funders',
            'keywords',
            'metadata_download',
        ];
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->user->id,
            'left_column_order' => $left,
            'right_column_order' => $right,
        ]);

        Session::put("landing_page_preview.{$this->resource->id}", [
            'template' => 'default_gfz',
            'landing_page_template_id' => $template->id,
            'resource_id' => $this->resource->id,
        ]);

        $this->get("/resources/{$this->resource->id}/landing-page/preview")
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('landingPage.landing_page_template_id', $template->id)
                ->where('sectionOrder.leftColumn', $left)
                ->where('sectionOrder.rightColumn', [...$right, 'usage'])
            );
    });

    test('preview display passes custom section order and logo for igsn custom templates', function () {
        $dateType = DateType::factory()->create([
            'name' => 'Hidden Preview Date',
            'slug' => 'HiddenPreviewDate',
        ]);
        $relationType = RelationType::query()->create([
            'name' => 'Hidden Preview Relation',
            'slug' => 'HiddenPreviewRelation',
            'is_active' => true,
        ]);
        $physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'slug' => 'physical-object', 'is_active' => true]
        );
        $resource = Resource::factory()->create([
            'created_by_user_id' => $this->user->id,
            'resource_type_id' => $physicalObjectType->id,
        ]);
        $template = LandingPageTemplate::factory()->igsn()->create([
            'created_by' => $this->user->id,
            'right_column_order' => ['location', 'abstract', 'methods', 'technical_info', 'series_information', 'table_of_contents', 'other', 'creators', 'contributors', 'funders', 'keywords', 'metadata_download'],
            'left_column_order' => ['contact', 'general', 'acquisition', 'model_description', 'related_work'],
            'card_titles' => ['general' => 'Sample information'],
            'igsn_field_layout' => ['general' => ['purpose']] + IgsnFieldLayout::defaults(),
            'show_missing_values' => false,
            'logo_path' => 'landing-page-logos/test/custom-igsn-logo.png',
            'creator_display_limit' => 13,
            'contributor_display_limit' => 14,
            'citation_author_display_limit' => 15,
        ]);
        $template->excludedDateTypes()->attach($dateType->id);
        $template->excludedRelationTypes()->attach($relationType->id);

        Session::put("landing_page_preview.{$resource->id}", [
            'template' => 'default_gfz_igsn',
            'landing_page_template_id' => $template->id,
            'ftp_url' => null,
            'resource_id' => $resource->id,
        ]);

        $response = $this->get("/resources/{$resource->id}/landing-page/preview");

        $response->assertStatus(200)
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz_igsn')
                ->where('feedbackResourceId', $resource->id)
                ->where('landingPage.landing_page_template_id', $template->id)
                ->has('sectionOrder', fn ($order) => $order
                    ->has('rightColumn')
                    ->has('leftColumn')
                    ->has('hiddenSections')
                )
                ->where('sectionOrder.leftColumn', [
                    'contact',
                    'general',
                    'acquisition',
                    'model_description',
                    'related_work',
                ])
                ->where('cardTitles.general', 'Sample information')
                ->where('igsnFieldLayout.general.0', 'purpose')
                ->where('showMissingValues', false)
                ->where('displayLimits.creators', 13)
                ->where('displayLimits.contributors', 14)
                ->where('displayLimits.citationAuthors', 15)
                ->where('sectionOrder.hiddenSections', [
                    'igsn_methods',
                    'igsn_drilling',
                    'licenses',
                    'sample_image',
                    'sample_family',
                    'repositories',
                    'map',
                    'dates',
                    'citation',
                ])
                ->where('typeVisibility.excludedDateTypes', ['HiddenPreviewDate'])
                ->where('typeVisibility.excludedRelationTypes', ['HiddenPreviewRelation'])
                ->where('customLogoUrl', fn ($url) => str_contains($url, 'landing-page-logos/test/custom-igsn-logo.png'))
            );
    });

    test('preview display normalizes a legacy Physical Object session to the igsn renderer and keeps a matching igsn custom template', function () {
        $physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'slug' => 'physical-object', 'is_active' => true]
        );
        $resource = Resource::factory()->create([
            'created_by_user_id' => $this->user->id,
            'resource_type_id' => $physicalObjectType->id,
        ]);
        $template = LandingPageTemplate::factory()->igsn()->create([
            'created_by' => $this->user->id,
            'right_column_order' => ['location', 'abstract', 'methods', 'technical_info', 'series_information', 'table_of_contents', 'other', 'creators', 'contributors', 'funders', 'keywords', 'metadata_download'],
            'left_column_order' => ['contact', 'general', 'acquisition', 'model_description', 'related_work'],
            'logo_path' => 'landing-page-logos/test/normalized-igsn-logo.png',
            'creator_display_limit' => 16,
            'contributor_display_limit' => 17,
            'citation_author_display_limit' => 18,
        ]);

        Session::put("landing_page_preview.{$resource->id}", [
            'template' => 'default_gfz',
            'landing_page_template_id' => $template->id,
            'ftp_url' => 'https://datapub.gfz-potsdam.de/download/legacy.zip',
            'links' => [['url' => 'https://example.org/file.zip', 'label' => 'Legacy link', 'position' => 0]],
            'resource_id' => $resource->id,
        ]);

        $response = $this->get("/resources/{$resource->id}/landing-page/preview");

        $response->assertStatus(200)
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz_igsn')
                ->where('landingPage.template', 'default_gfz_igsn')
                ->where('landingPage.landing_page_template_id', $template->id)
                ->where('landingPage.ftp_url', null)
                ->where('landingPage.links', [])
                ->has('sectionOrder', fn ($order) => $order
                    ->has('rightColumn')
                    ->has('leftColumn')
                    ->has('hiddenSections')
                )
                ->where('sectionOrder.leftColumn', [
                    'contact',
                    'general',
                    'acquisition',
                    'model_description',
                    'related_work',
                ])
                ->where('displayLimits.creators', 16)
                ->where('displayLimits.contributors', 17)
                ->where('displayLimits.citationAuthors', 18)
                ->where('customLogoUrl', fn ($url) => str_contains($url, 'landing-page-logos/test/normalized-igsn-logo.png'))
            );
    });

    test('preview display falls back from a mismatched custom template when the session renderer is normalized', function () {
        $physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'slug' => 'physical-object', 'is_active' => true]
        );
        $resource = Resource::factory()->create([
            'created_by_user_id' => $this->user->id,
            'resource_type_id' => $physicalObjectType->id,
        ]);
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->user->id,
            'logo_path' => 'landing-page-logos/test/resource-logo.png',
        ]);
        LandingPageTemplate::defaultForType(LandingPageTemplate::TEMPLATE_TYPE_IGSN)->update([
            'creator_display_limit' => 31,
            'contributor_display_limit' => 41,
            'citation_author_display_limit' => 61,
        ]);

        Session::put("landing_page_preview.{$resource->id}", [
            'template' => 'default_gfz',
            'landing_page_template_id' => $template->id,
            'ftp_url' => 'https://datapub.gfz-potsdam.de/download/legacy.zip',
            'resource_id' => $resource->id,
        ]);

        $response = $this->get("/resources/{$resource->id}/landing-page/preview");

        $response->assertStatus(200)
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz_igsn')
                ->where('landingPage.template', 'default_gfz_igsn')
                ->where('landingPage.landing_page_template_id', $template->id)
                ->where('customLogoUrl', null)
                ->has('sectionOrder.rightColumn')
                ->has('sectionOrder.leftColumn')
                ->where('displayLimits.creators', 31)
                ->where('displayLimits.contributors', 41)
                ->where('displayLimits.citationAuthors', 61)
                ->where('sectionOrder.hiddenSections', LandingPageTemplate::IGSN_HIDDEN_SECTIONS)
            );
    });

    test('preview display accepts built-in default template ids as explicit overrides', function () {
        $defaultTemplate = LandingPageTemplate::ensureDefaultTemplateExists();
        $defaultTemplate->update([
            'creator_display_limit' => 31,
            'contributor_display_limit' => 41,
            'citation_author_display_limit' => 61,
        ]);

        Session::put("landing_page_preview.{$this->resource->id}", [
            'template' => 'default_gfz',
            'landing_page_template_id' => $defaultTemplate->id,
            'ftp_url' => 'https://datapub.gfz-potsdam.de/download/test.zip',
            'resource_id' => $this->resource->id,
        ]);

        $response = $this->get("/resources/{$this->resource->id}/landing-page/preview");

        $response->assertStatus(200)
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('landingPage.landing_page_template_id', $defaultTemplate->id)
                ->where('cardTitles', null)
                ->missing('igsnFieldLayout')
                ->where('customLogoUrl', null)
                ->has('sectionOrder.rightColumn')
                ->has('sectionOrder.leftColumn')
                ->where('displayLimits.creators', 31)
                ->where('displayLimits.contributors', 41)
                ->where('displayLimits.citationAuthors', 61)
            );
    });
});

describe('Session Preview Deletion', function () {
    test('can clear preview session', function () {
        $sessionKey = "landing_page_preview.{$this->resource->id}";
        Session::put($sessionKey, [
            'template' => 'default_gfz',
            'resource_id' => $this->resource->id,
        ]);

        $response = $this->deleteJson("/resources/{$this->resource->id}/landing-page/preview");

        $response->assertStatus(200)
            ->assertJson([
                'message' => 'Preview session cleared',
            ]);

        expect(Session::has($sessionKey))->toBeFalse();
    });

    test('clearing non-existent session returns success', function () {
        $response = $this->deleteJson("/resources/{$this->resource->id}/landing-page/preview");

        $response->assertStatus(200);
    });
});
