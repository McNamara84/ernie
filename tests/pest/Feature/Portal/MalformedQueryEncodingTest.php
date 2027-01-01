<?php

declare(strict_types=1);

use App\Http\Middleware\RejectMalformedQueryEncoding;
use App\Models\Community;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Title;
use App\Models\TitleType;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\withoutVite;

covers(RejectMalformedQueryEncoding::class);

const PORTAL_TEST_VIEWPORT = 'viewport[north]=54&viewport[south]=50&viewport[east]=16&viewport[west]=10&viewport[width]=1000&viewport[height]=700';

/** @return array<string, string> */
function portalUrlsWithQuery(string $portal, string $query): array
{
    return [
        'page' => "/{$portal}-search?{$query}",
        'count' => "/{$portal}-search/count?{$query}",
        'map' => "/{$portal}-search/map?".PORTAL_TEST_VIEWPORT."&zoom=8&{$query}",
        'cluster members' => "/{$portal}-search/map/clusters/z8:1:1?".PORTAL_TEST_VIEWPORT."&{$query}",
        'suggestions' => "/{$portal}-search/free-keyword-suggestions?".(str_starts_with($query, 'q=') ? $query : "q=rock&{$query}"),
    ];
}

beforeEach(function (): void {
    withoutVite();
    config(['bot_protection.enabled' => false]);
});

it('answers 400 for broken characters in every parameter of every portal endpoint', function (string $portal): void {
    $parameters = [
        'q', 'type', 'type[]', 'community[]', 'datacenter[]', 'keywords[]', 'free_keywords[]', 'thesaurus_keywords[]',
        'sample_types[]', 'materials[]', 'classifications[]', 'geological_ages[]', 'geological_units[]',
        'topic', 'date_type', 'year_from', 'year_to', 'north', 'south', 'east', 'west', 'map_filter', 'page', 'per_page',
    ];
    // The last two entries have the broken character in the name of the parameter.
    $queries = [...array_map(static fn (string $name): string => "{$name}=M%FCller", $parameters), 'community[%FF]=GFZ', '%FF=GFZ'];

    $statuses = [];
    foreach ($queries as $query) {
        foreach (portalUrlsWithQuery($portal, $query) as $endpoint => $url) {
            $statuses["{$endpoint} {$query}"] = $this->getJson($url)->status();
        }
    }

    expect(array_filter($statuses, static fn (int $status): bool => $status !== 400))->toBe([]);
})->with(['doi', 'igsn']);

it('recognizes every kind of broken byte sequence', function (string $bytes): void {
    $this->getJson("/doi-search/count?q=Rock%20{$bytes}")
        ->assertStatus(400)
        ->assertJsonPath('message', 'The address contains characters that are not valid UTF-8. Encode all query parameters as UTF-8.');
})->with([
    'umlaut in ISO-8859-1' => '%FC',
    'cut off umlaut' => '%C3',
    'byte that never occurs in UTF-8' => '%FF',
    'overlong slash' => '%C0%AF',
    'surrogate' => '%ED%A0%80',
]);

it('explains the broken address and leads visitors back to their portal', function (string $portal): void {
    $this->get("/{$portal}-search?q=M%FCller")
        ->assertStatus(400)
        ->assertSeeText('This address cannot be read.')
        ->assertSeeText('not encoded as UTF-8')
        ->assertSee('href="'.route("portal.{$portal}").'"', false);
})->with(['doi', 'igsn']);

it('does not answer a broken address from the cache of another search', function (string $portal): void {
    config(['bot_protection.enabled' => true]);

    // The caches gave all addresses with broken characters the same key.
    foreach (['q=Basalt&utm_source=%FF', 'q=Granite&utm_source=%FF'] as $query) {
        $urls = portalUrlsWithQuery($portal, $query);
        $this->getJson($urls['page'])->assertStatus(400);
        $this->getJson($urls['map'])->assertStatus(400);
    }
})->with(['doi', 'igsn']);

it('still finds entries with umlauts and other characters outside ASCII', function (string $portal, array $filters): void {
    $type = ResourceType::factory()->create($portal === 'doi'
        ? ['name' => 'Dataset', 'slug' => 'dataset']
        : ['name' => 'PhysicalObject', 'slug' => 'physical-object']);
    $community = Community::factory()->create(['name' => 'Geologie Würzburg']);
    $mainTitle = TitleType::firstOrCreate(['slug' => 'MainTitle'], ['name' => 'Main Title']);
    foreach (['Müller 岩石 🌋' => $community->id, 'Basalt' => null] as $title => $communityId) {
        $resource = Resource::factory()->create(['resource_type_id' => $type->id, 'community_id' => $communityId]);
        Title::factory()->create(['resource_id' => $resource->id, 'title_type_id' => $mainTitle->id, 'value' => $title]);
        LandingPage::factory()->published()->create(['resource_id' => $resource->id]);
        $expected ??= $resource;
    }

    $urls = portalUrlsWithQuery($portal, http_build_query($filters));
    $this->get($urls['page'])
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.id', $expected->id)
            ->where('filters.query', $filters['q'] ?? null)
            ->where('filters.community', $filters['community'] ?? []));
    $this->getJson($urls['count'])->assertOk()->assertJsonPath('total', 1);
    $this->getJson($urls['map'])->assertOk()->assertJsonPath('meta.totalResources', 1);
    $this->getJson($urls['suggestions'])->assertOk();
})->with(['doi', 'igsn'])->with([
    'umlaut' => [['q' => 'Müller']],
    'Chinese characters' => [['q' => '岩石']],
    'character with four bytes' => [['q' => 'Müller 🌋']],
    'community' => [['community' => ['Geologie Würzburg']]],
]);
