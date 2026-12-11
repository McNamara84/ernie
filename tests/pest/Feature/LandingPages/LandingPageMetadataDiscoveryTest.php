<?php

declare(strict_types=1);

use App\Http\Controllers\LandingPagePublicController;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Services\LandingPageMachineMetadataService;
use App\Services\LandingPageMetadataLinkService;

covers(LandingPagePublicController::class, LandingPageMachineMetadataService::class, LandingPageMetadataLinkService::class);

/**
 * @return array{0: Resource, 1: LandingPage}
 */
function landingPageForMetadataDiscovery(string $resourceTypeSlug = 'dataset', bool $published = true): array
{
    $resourceType = ResourceType::firstOrCreate(
        ['slug' => $resourceTypeSlug],
        ['name' => ucfirst(str_replace('-', ' ', $resourceTypeSlug)), 'is_active' => true],
    );
    $resource = Resource::factory()->create([
        'doi' => '10.5880/test.discovery.001',
        'resource_type_id' => $resourceType->id,
    ]);
    $landingPageFactory = LandingPage::factory();
    $landingPage = ($published ? $landingPageFactory->published() : $landingPageFactory->draft())->create([
        'resource_id' => $resource->id,
        'doi_prefix' => $resource->doi,
        'slug' => 'metadata-discovery',
        'template' => 'default_gfz',
    ]);

    return [$resource->refresh(), $landingPage];
}

function completeLandingPageLinkHeader(Resource $resource, LandingPage $landingPage): ?string
{
    $machineMetadata = app(LandingPageMachineMetadataService::class)->for($resource, $landingPage);

    return app(LandingPageMetadataLinkService::class)->toSignpostingHttpLinkHeader(
        $machineMetadata['signpostingLinks'] ?? [],
    );
}

test('published landing pages expose canonical metadata and ISO discovery links when a DOI is present', function () {
    [$resource, $landingPage] = landingPageForMetadataDiscovery();
    $metadataBaseUrl = url($landingPage->getPublicPath().'/metadata');
    $isoUrl = "{$metadataBaseUrl}/iso-19115-3.xml";
    $linkHeader = completeLandingPageLinkHeader($resource, $landingPage);

    $this->get($landingPage->getPublicPath())
        ->assertOk()
        ->assertHeader('Link', $linkHeader)
        ->assertInertia(fn ($page) => $page
            ->where('supportsIso19115', true)
            ->has('metadataLinks', 5)
            ->where('supportsIso19115Json', true)
            ->where('metadataLinks.4.format', 'iso19115-4')
            ->where('metadataLinks.4.url', "{$metadataBaseUrl}/iso-19115-4.json")
            ->where('metadataLinks.4.profile', config('iso19115.json.schema'))
            ->where('metadataLinks.0.format', 'datacite-xml')
            ->where('metadataLinks.0.url', "{$metadataBaseUrl}/datacite.xml")
            ->where('metadataLinks.0.mediaType', 'application/vnd.datacite.datacite+xml')
            ->where('metadataLinks.1.format', 'datacite-json')
            ->where('metadataLinks.1.url', "{$metadataBaseUrl}/datacite.json")
            ->where('metadataLinks.1.mediaType', 'application/vnd.datacite.datacite+json')
            ->where('metadataLinks.2.format', 'datacite-jsonld')
            ->where('metadataLinks.2.url', "{$metadataBaseUrl}/datacite.jsonld")
            ->where('metadataLinks.3.format', 'iso19115-3')
            ->where('metadataLinks.3.url', $isoUrl)
            ->where('metadataLinks.3.mediaType', 'application/xml')
            ->where('metadataLinks.3.profile', config('iso19115.profile'))
        );

    $landingPage->update(['doi_prefix' => null]);
    expect(app(LandingPageMachineMetadataService::class)->for($resource, $landingPage))->toBeNull();
});

test('excluded resource types retain DataCite links without advertising ISO metadata', function () {
    [$resource, $landingPage] = landingPageForMetadataDiscovery('project');
    $linkHeader = completeLandingPageLinkHeader($resource, $landingPage);

    $this->get($landingPage->getPublicPath())
        ->assertOk()
        ->assertHeader('Link', $linkHeader)
        ->assertInertia(fn ($page) => $page
            ->where('supportsIso19115', false)
            ->has('metadataLinks', 3)
            ->where('metadataLinks.0.format', 'datacite-xml')
            ->where('metadataLinks.1.format', 'datacite-json')
            ->where('metadataLinks.2.format', 'datacite-jsonld')
        );

    expect($linkHeader)->not->toContain('iso-19115-3.xml');
});

test('ISO feature flag removes discovery without affecting DataCite representations', function () {
    [$resource, $landingPage] = landingPageForMetadataDiscovery();
    config(['iso19115.enabled' => false]);
    $linkHeader = completeLandingPageLinkHeader($resource, $landingPage);

    $this->get($landingPage->getPublicPath())
        ->assertOk()
        ->assertHeader('Link', $linkHeader)
        ->assertInertia(fn ($page) => $page
            ->where('supportsIso19115', false)
            ->has('metadataLinks', 3)
        );
});

test('draft previews omit machine metadata and public discovery links', function () {
    [$resource, $landingPage] = landingPageForMetadataDiscovery(published: false);

    expect(app(LandingPageMachineMetadataService::class)->for($resource, $landingPage))->toBeNull();

    $this->get($landingPage->getPublicPath().'?preview='.$landingPage->preview_token)
        ->assertOk()
        ->assertHeaderMissing('Link')
        ->assertInertia(fn ($page) => $page
            ->where('isPreview', true)
            ->where('supportsIso19115', true)
            ->where('metadataLinks', [])
        );
});

test('HTTP metadata link serialization rejects unsafe URLs and escapes quoted parameters', function () {
    $service = app(LandingPageMetadataLinkService::class);
    $safeLink = [
        'format' => 'test',
        'standard' => 'Test',
        'label' => 'Test',
        'url' => 'https://example.org/metadata.xml',
        'mediaType' => 'application/xml; note="quoted"',
        'profile' => "https://example.org/profile\r\nignored",
    ];
    $unsafeLink = [
        ...$safeLink,
        'url' => "https://example.org/metadata.xml>\r\nX-Test: injected",
    ];

    expect($service->toHttpLinkHeader([$safeLink, $unsafeLink]))
        ->toBe(
            '<https://example.org/metadata.xml>; rel="describedby"; '
            .'type="application/xml; note=\\"quoted\\""; '
            .'profile="https://example.org/profileignored"',
        )
        ->and($service->toHttpLinkHeader([$unsafeLink]))->toBeNull();
});

test('complete Signposting serialization preserves order and rejects header injection', function () {
    $service = app(LandingPageMetadataLinkService::class);
    $links = [
        ['rel' => 'cite-as', 'href' => 'https://doi.org/10.5880/test', 'type' => null, 'profile' => null],
        ['rel' => 'item', 'href' => 'https://example.org/data.zip', 'type' => 'application/zip', 'profile' => null],
        ['rel' => 'item', 'href' => "https://example.org/bad.zip>\r\nX-Test: injected", 'type' => 'application/zip', 'profile' => null],
    ];

    expect($service->toSignpostingHttpLinkHeader($links))->toBe(
        '<https://doi.org/10.5880/test>; rel="cite-as", '
        .'<https://example.org/data.zip>; rel="item"; type="application/zip"',
    );
});
