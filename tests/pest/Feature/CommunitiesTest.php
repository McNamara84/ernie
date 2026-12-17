<?php

declare(strict_types=1);

use App\Enums\PortalScope;
use App\Enums\UserRole;
use App\Models\Community;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Title;
use App\Models\User;
use App\Services\CommunityCatalogService;
use App\Services\CommunityNameService;
use App\Services\PortalSearchService;
use Illuminate\Support\Facades\Cache;
use Inertia\Testing\AssertableInertia as Assert;

beforeEach(function () {
    $this->dataset = ResourceType::factory()->create(['slug' => 'dataset']);
    $this->sample = ResourceType::factory()->create(['slug' => 'physical-object']);
    $this->publishCommunity = function (string $name, bool $published = true, bool $sample = false): Resource {
        $community = Community::firstOrCreate(['name' => $name]);
        $resource = Resource::factory()->create([
            'community_id' => $community->id,
            'resource_type_id' => $sample ? $this->sample->id : $this->dataset->id,
        ]);
        Title::factory()->create(['resource_id' => $resource->id, 'value' => 'Publication from '.$name]);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $published]);

        return $resource;
    };
});

it('serves both community pages publicly and for every internal role', function (?UserRole $role) {
    if ($role !== null) {
        $this->actingAs(User::factory()->unverified()->create(['role' => $role]));
    }
    ($this->publishCommunity)('FID GEO');
    foreach (['communities.index' => ['/communities', 'communities/index'], 'communities.description' => ['/communities/description', 'communities/description']] as $route => [$path, $component]) {
        expect(route($route, absolute: false))->toBe($path);
        $this->get($path)->assertOk()->assertInertia(fn (Assert $page) => $page
            ->component($component)
            ->has('communities', 1)
            ->where('communities.0.slug', 'fid-geo')
            ->where('communities.0.communityName', 'FID GEO')
            ->missing('communities.0.sources')
            ->missing('communities.0.reviewedAt')
            ->missing('communities.0.logoSource'));
    }
})->with([null, ...UserRole::cases()]);

it('uses exactly the naturally sorted published DOI facets for both pages', function () {
    ($this->publishCommunity)('GEOFON Seismic Networks');
    ($this->publishCommunity)('FID GEO');
    ($this->publishCommunity)('GEOFON Seismic Events');
    ($this->publishCommunity)('FID GEO', sample: true);
    ($this->publishCommunity)('IGSN only', sample: true);
    ($this->publishCommunity)('Unpublished community', published: false);
    Community::factory()->create(['name' => 'Empty community']);

    $expected = ['FID GEO', 'GEOFON Seismic Events', 'GEOFON Seismic Networks'];
    $catalog = app(CommunityCatalogService::class)->published();
    expect(array_column($catalog, 'communityName'))->toBe($expected)
        ->toBe(array_column(app(PortalSearchService::class)->getCommunityFacets(PortalScope::DOI), 'name'));
    foreach (['/communities', '/communities/description'] as $path) {
        $this->get($path)->assertInertia(fn (Assert $page) => $page->where('communities', $catalog));
    }
});

it('keeps exact names for search even when editorial names differ', function (string $name, string $slug, string $displayName) {
    $match = ($this->publishCommunity)($name);
    ($this->publishCommunity)($name, published: false);
    ($this->publishCommunity)($name, sample: true);
    ($this->publishCommunity)('Another community');

    $entry = collect(app(CommunityCatalogService::class)->published())->firstWhere('slug', $slug);
    expect($entry['communityName'])->toBe($name)->and($entry['displayName'])->toBe($displayName);
    $this->get('/doi-search?'.http_build_query(['community' => [$entry['communityName']]]))
        ->assertOk()->assertInertia(fn (Assert $page) => $page
        ->component('portal')
        ->where('filters.community', [$name])
        ->has('resources', 1)
        ->where('resources.0.id', $match->id));
})->with([
    ['ArboDat 2016', 'arbodat-2016', 'ArboDat 2016 Data Centre'],
    ['ISDC Information System and Data Center', 'isdc', 'ISDC — Information System and Data Center'],
    ['GFZ German Research Centre for Geosciences', 'gfz', 'GFZ Helmholtz Centre for Geosciences'],
    ['Riesgos', 'riesgos', 'RIESGOS — Multi-risk Analysis in the Andes'],
    ['GEOFON Seismic Events', 'geofon-seismic-events', 'GEOFON Seismic Events'],
    ['GEOFON Seismic Networks', 'geofon-seismic-networks', 'GEOFON Seismic Networks'],
]);

it('keeps the two GEOFON searches separate', function () {
    $events = ($this->publishCommunity)('GEOFON Seismic Events');
    $networks = ($this->publishCommunity)('GEOFON Seismic Networks');
    foreach (['GEOFON Seismic Events' => $events, 'GEOFON Seismic Networks' => $networks] as $name => $resource) {
        $this->get('/doi-search?'.http_build_query(['community' => [$name]]))
            ->assertInertia(fn (Assert $page) => $page->has('resources', 1)->where('resources.0.id', $resource->id));
    }
});

it('keeps editorial data and existing portal links after a community rename', function (): void {
    $resource = ($this->publishCommunity)('FID GEO');
    $community = $resource->community;
    app(CommunityNameService::class)->rename($community, 'FID GEO Renamed');

    $entry = collect(app(CommunityCatalogService::class)->published())->firstWhere('slug', 'fid-geo');
    expect($entry)->not->toBeNull()
        ->and($entry['communityName'])->toBe('FID GEO Renamed')
        ->and($entry['description'])->not->toBeEmpty();

    foreach (['FID GEO', 'FID GEO Renamed'] as $filterName) {
        $this->get('/doi-search?'.http_build_query(['community' => [$filterName]]))
            ->assertOk()->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.id', $resource->id));
    }
});

it('keeps generated community links stable after a community rename', function (): void {
    $resource = ($this->publishCommunity)('Unlisted community');
    $catalog = app(CommunityCatalogService::class);
    $slug = $catalog->published()[0]['slug'];
    app(CommunityNameService::class)->rename($resource->community, 'Renamed unlisted community');

    $entry = $catalog->published()[0];
    expect($entry['slug'])->toBe($slug)
        ->and($entry['communityName'])->toBe('Renamed unlisted community')
        ->and($entry['displayName'])->toBe('Renamed unlisted community');
});

it('provides stable distinct text fallbacks for new names including punctuation and non-Latin scripts', function () {
    foreach (['A+B', 'A B', '地球科学'] as $name) {
        ($this->publishCommunity)($name);
    }
    $service = app(CommunityCatalogService::class);
    $entries = $service->published();
    expect($entries)->toHaveCount(3)->toBe($service->published())
        ->and(array_unique(array_column($entries, 'slug')))->toHaveCount(3);
    foreach ($entries as $entry) {
        expect($entry['slug'])->toMatch('/^community-[a-f0-9]{64}$/')
            ->and($entry['logo'])->toBeNull()
            ->and($entry['displayName'])->toBe($entry['communityName'])
            ->and($entry['description'])->not->toBeEmpty()
            ->and($entry['links'])->toBe([]);
    }
});

it('returns an empty catalogue when only unpublished or IGSN data exist', function () {
    ($this->publishCommunity)('FID GEO', published: false);
    ($this->publishCommunity)('IGSN only', sample: true);
    foreach (['/communities', '/communities/description'] as $path) {
        $this->get($path)->assertOk()->assertInertia(fn (Assert $page) => $page->where('communities', []));
    }
});

it('follows portal facet invalidation after publication and withdrawal', function () {
    Cache::flush();
    $resource = ($this->publishCommunity)('FID GEO', published: false);
    $catalog = app(CommunityCatalogService::class);
    expect($catalog->published())->toBe([]);
    $landingPage = $resource->landingPage;
    $landingPage->update(['is_published' => true]);
    expect(array_column($catalog->published(), 'slug'))->toBe(['fid-geo']);
    $landingPage->update(['is_published' => false]);
    expect($catalog->published())->toBe([]);
});

it('has complete reviewed editorial content for the captured production selection', function () {
    $snapshot = json_decode(file_get_contents(base_path('tests/fixtures/communities-production.json')), true, flags: JSON_THROW_ON_ERROR);
    $entries = json_decode(file_get_contents(resource_path('data/communities.json')), true, flags: JSON_THROW_ON_ERROR);
    expect(array_column($entries, 'communityName'))->toBe($snapshot['names'])
        ->and(array_unique(array_column($entries, 'slug')))->toHaveCount(count($entries));

    foreach ($entries as $entry) {
        expect($entry['slug'])->toMatch('/^[a-z0-9]+(?:-[a-z0-9]+)*$/')->not->toStartWith('community-')->not->toStartWith('datacenter-')
            ->and($entry['displayName'])->not->toBeEmpty()
            ->and($entry['shortName'])->not->toBeEmpty()
            ->and($entry['description'])->not->toBeEmpty()
            ->and($entry['sources'])->not->toBeEmpty()
            ->and($entry['reviewedAt'])->toMatch('/^\d{4}-\d{2}-\d{2}$/');
        foreach ($entry['description'] as $paragraph) {
            expect($paragraph)->toBeString()->not->toBeEmpty()->not->toContain('<', '>');
        }
        foreach ($entry['links'] as $link) {
            expect($link['label'])->not->toBeEmpty()
                ->and($link['href'])->toStartWith('https://')->not->toContain('/portal', '/web/find');
        }
        if ($entry['logo'] === null) {
            expect($entry['logoNote'])->not->toBeEmpty();
        } else {
            $path = public_path($entry['logo']['src']);
            expect($entry['logo']['src'])->toStartWith('/images/communities/')
                ->and(is_file($path))->toBeTrue()
                ->and($entry['logoSource'])->toStartWith('https://');
            $size = getimagesize($path);
            expect([$entry['logo']['width'], $entry['logo']['height']])->toBe([$size[0], $size[1]]);
        }
    }
});

it('keeps catalogue bookmarks and independent page switches working', function (string $method, string $suffix, string $flag): void {
    $query = '?from=Find%20menu&tag=one&tag=two';
    $old = '/data-centres'.$suffix.$query;
    $new = '/communities'.$suffix.$query;
    expect(route($suffix === '' ? 'data-centres.index' : 'data-centres.description', absolute: false))->toBe('/data-centres'.$suffix);
    $other = $suffix === '' ? 'community_description_enabled' : 'communities_enabled';
    config(['public_pages.'.$flag => true, 'public_pages.'.$other => false]);
    $this->call($method, $old)->assertMovedPermanently()->assertRedirect($new);
    $this->call($method, $new)->assertOk();
    config(['public_pages.'.$flag => false, 'public_pages.'.$other => true]);
    $this->call($method, $old)->assertNotFound();
    $this->call($method, $new)->assertNotFound();
})->with(['GET', 'HEAD'])->with([['', 'communities_enabled'], ['/description', 'community_description_enabled']]);

it('resolves old and new filter names to the same scoped resources, facets and count', function (string $scope): void {
    $sample = $scope === 'igsn';
    $first = ($this->publishCommunity)('First group', sample: $sample);
    $second = ($this->publishCommunity)('Second group', sample: $sample);
    ($this->publishCommunity)('Other group', sample: $sample);
    ($this->publishCommunity)('First group', sample: ! $sample);
    app(CommunityNameService::class)->rename($first->community, 'Renamed group');
    $selected = ['First group', 'Second group'];
    $path = '/'.$scope.'-search';
    $baseline = null;
    foreach ([['community' => $selected], ['datacenter' => $selected], ['datacenter' => ['Other group'], 'community' => $selected]] as $filter) {
        $query = http_build_query([...$filter, 'q' => 'Publication']);
        $list = $this->get($path.'?'.$query)->assertOk();
        expect(collect($list->inertiaProps('resources'))->pluck('id')->sort()->values()->all())->toBe([$first->id, $second->id]);
        $count = $this->getJson($path.'/count?'.$query)->assertOk()->assertJsonPath('total', 2);
        $result = [$list->inertiaProps('communityFacets'), $count->json('filter_fingerprint')];
        $baseline ??= $result;
        expect($result)->toBe($baseline)->and($result[0])->not->toBeEmpty()->and($result[1])->not->toBeEmpty();
    }
    $this->getJson($path.'/count?datacenter[]=Unknown')->assertOk()->assertJsonPath('total', 0);
})->with(['doi', 'igsn']);

it('redirects published catalogue image URLs to their relocated files', function (string $old, string $new, string $method, string $query): void {
    $this->call($method, $old.$query)->assertMovedPermanently()->assertHeader('Location', $new.$query);
    expect(is_file(public_path($new)))->toBeTrue();
})->with([
    ['/images/data-centres/25_arbodat.png', '/images/communities/25_arbodat.png'],
    ['/images/data-centres/dome.webp', '/images/communities/dome.webp'],
    ['/images/find/data-centres.png', '/images/find/communities.png'],
])->with([
    'GET without a query' => ['GET', ''],
    'GET with repeated and encoded query values' => ['GET', '?v=1&variant=dark&variant=light%20mode'],
    'HEAD with a cache version' => ['HEAD', '?v=1'],
]);
