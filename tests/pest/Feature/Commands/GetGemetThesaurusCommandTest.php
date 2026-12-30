<?php

declare(strict_types=1);

use App\Console\Commands\GetGemetThesaurus;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;

covers(GetGemetThesaurus::class);

function fakeGemetApiResponses(): void
{
    $superGroups = [
        [
            'uri' => 'http://www.eionet.europa.eu/gemet/supergroup/1234',
            'preferredLabel' => ['string' => 'THE ENVIRONMENT, MAN AND NATURE', 'language' => 'en'],
            'definition' => ['string' => 'Super group definition', 'language' => 'en'],
        ],
    ];

    $groups = [
        [
            'uri' => 'http://www.eionet.europa.eu/gemet/group/5678',
            'preferredLabel' => ['string' => 'ATMOSPHERE', 'language' => 'en'],
            'definition' => ['string' => 'Group definition', 'language' => 'en'],
        ],
    ];

    $broaderConcept = [
        // The real GEMET API returns broader relations with the group/ prefix
        // even when referencing a SuperGroup. The GemetApiService normalizes
        // this to supergroup/ automatically.
        'uri' => 'http://www.eionet.europa.eu/gemet/group/1234',
        'preferredLabel' => ['string' => 'THE ENVIRONMENT, MAN AND NATURE', 'language' => 'en'],
    ];

    // The API builds member URIs from the namespace of the requested group,
    // so concepts arrive with the group/ prefix as well.
    $groupMembers = [
        [
            'uri' => 'http://www.eionet.europa.eu/gemet/group/100',
            'preferredLabel' => ['string' => 'air pollution', 'language' => 'en'],
            'definition' => ['string' => 'Concept definition', 'language' => 'en'],
        ],
        [
            'uri' => 'http://www.eionet.europa.eu/gemet/group/101',
            'preferredLabel' => ['string' => 'climate change', 'language' => 'en'],
            'definition' => ['string' => 'Another concept', 'language' => 'en'],
        ],
        [
            // Not part of the RDF export, which lists only concepts with relations.
            'uri' => 'http://www.eionet.europa.eu/gemet/group/102',
            'preferredLabel' => ['string' => 'crop residue', 'language' => 'en'],
            'definition' => ['string' => 'Concept without relations', 'language' => 'en'],
        ],
    ];

    Http::fake(function (Request $request) use ($superGroups, $groups, $broaderConcept, $groupMembers) {
        $url = $request->url();
        if (str_contains($url, 'gemet-skoscore.rdf')) {
            return Http::response('<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:skos="http://www.w3.org/2004/02/skos/core#" xml:base="http://www.eionet.europa.eu/gemet/"><skos:Concept rdf:about="concept/100"><skos:narrower rdf:resource="concept/101" /></skos:Concept><skos:Concept rdf:about="concept/101"><skos:broader rdf:resource="concept/100" /></skos:Concept></rdf:RDF>');
        }
        $thesaurusUri = $request->data()['thesaurus_uri'] ?? '';
        $relationUri = $request->data()['relation_uri'] ?? '';

        if (str_contains($url, 'getTopmostConcepts') && $thesaurusUri === 'http://www.eionet.europa.eu/gemet/supergroup/') {
            return Http::response($superGroups, 200);
        }

        if (str_contains($url, 'getTopmostConcepts') && $thesaurusUri === 'http://www.eionet.europa.eu/gemet/group/') {
            return Http::response($groups, 200);
        }

        if (str_contains($url, 'getRelatedConcepts') && $relationUri === 'http://www.w3.org/2004/02/skos/core#broader') {
            return Http::response($broaderConcept, 200);
        }

        if (str_contains($url, 'getRelatedConcepts') && $relationUri === 'http://www.eionet.europa.eu/gemet/2004/06/gemet-schema.rdf#groupMember') {
            return Http::response($groupMembers, 200);
        }

        return Http::response([], 404);
    });
}

it('successfully fetches and saves GEMET thesaurus', function (): void {
    Storage::fake('local');
    fakeGemetApiResponses();

    $exitCode = Artisan::call('get-gemet-thesaurus');
    $output = Artisan::output();

    expect($exitCode)->toBe(0)
        ->and($output)
        ->toContain('Fetching GEMET Thesaurus from EEA API')
        ->toContain('Fetched 1 super groups')
        ->toContain('Fetched 1 groups')
        ->toContain('Mapped 1 groups to super groups')
        ->toContain('gemet-thesaurus.json');
});

it('builds correct hierarchy with concepts nested under groups and supergroups', function (): void {
    Storage::fake('local');
    fakeGemetApiResponses();

    Artisan::call('get-gemet-thesaurus');

    $json = json_decode(Storage::get('gemet-thesaurus.json'), true);

    // Hierarchy: SuperGroup → Group → Concepts (not just 4 flat root nodes)
    expect($json['data'])->toHaveCount(1)
        ->and($json['data'][0]['text'])->toBe('THE ENVIRONMENT, MAN AND NATURE')
        ->and($json['data'][0]['children'])->toHaveCount(1)
        ->and($json['data'][0]['children'][0]['text'])->toBe('ATMOSPHERE')
        ->and($json['data'][0]['children'][0]['children'])->toHaveCount(3)
        ->and($json['data'][0]['children'][0]['children'][0]['text'])->toBe('air pollution')
        ->and($json['data'][0]['children'][0]['children'][1]['text'])->toBe('climate change');
});

it('stores concept URIs for concepts and keeps the URIs of groups and supergroups', function (): void {
    Storage::fake('local');
    fakeGemetApiResponses();

    Artisan::call('get-gemet-thesaurus');

    $superGroup = json_decode(Storage::get('gemet-thesaurus.json'), true)['data'][0];
    $hierarchy = json_decode(Storage::get('subject-hierarchies/gemet-thesaurus.json'), true);
    $concepts = [
        'http://www.eionet.europa.eu/gemet/concept/100',
        'http://www.eionet.europa.eu/gemet/concept/101',
        'http://www.eionet.europa.eu/gemet/concept/102',
    ];

    expect($superGroup['id'])->toBe('http://www.eionet.europa.eu/gemet/supergroup/1234')
        ->and($superGroup['children'][0]['id'])->toBe('http://www.eionet.europa.eu/gemet/group/5678')
        ->and(array_column($superGroup['children'][0]['children'], 'id'))->toBe($concepts)
        ->and(array_column($hierarchy['concepts'], 'id'))->toBe([
            ...$concepts,
            'http://www.eionet.europa.eu/gemet/group/5678',
            'http://www.eionet.europa.eu/gemet/supergroup/1234',
        ]);
});

it('fails when SuperGroups API request fails', function (): void {
    Http::fake(function (Request $request) {
        if (str_contains($request->url(), 'getTopmostConcepts') && ($request->data()['thesaurus_uri'] ?? '') === 'http://www.eionet.europa.eu/gemet/supergroup/') {
            return Http::response([], 500);
        }

        return Http::response([], 404);
    });

    $exitCode = Artisan::call('get-gemet-thesaurus');
    $output = Artisan::output();

    expect($exitCode)->toBe(1)
        ->and($output)->toContain('Error');
});

it('fails when Groups API request fails', function (): void {
    Http::fake(function (Request $request) {
        if (str_contains($request->url(), 'getTopmostConcepts') && ($request->data()['thesaurus_uri'] ?? '') === 'http://www.eionet.europa.eu/gemet/supergroup/') {
            return Http::response([
                ['uri' => 'http://test', 'preferredLabel' => ['string' => 'Test', 'language' => 'en'], 'definition' => ['string' => '', 'language' => 'en']],
            ], 200);
        }

        if (str_contains($request->url(), 'getTopmostConcepts') && ($request->data()['thesaurus_uri'] ?? '') === 'http://www.eionet.europa.eu/gemet/group/') {
            return Http::response([], 500);
        }

        return Http::response([], 404);
    });

    $exitCode = Artisan::call('get-gemet-thesaurus');
    $output = Artisan::output();

    expect($exitCode)->toBe(1)
        ->and($output)->toContain('Error');
});

it('reports zero GEMET groups and supergroups for empty responses', function (): void {
    Http::fake(function (Request $request) {
        if (str_contains($request->url(), 'getTopmostConcepts')) {
            return Http::response([], 200);
        }

        return Http::response([], 404);
    });

    Artisan::call('get-gemet-thesaurus');
    $output = Artisan::output();

    expect($output)
        ->toContain('Fetched 0 super groups')
        ->toContain('Fetched 0 groups');
});
