<?php

declare(strict_types=1);

use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\DataCite\DataCiteProfileResourceService;
use App\Support\DataCite\Profile\DataCiteProfile;
use Database\Seeders\DateTypeSeeder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Inertia\Testing\AssertableInertia as Assert;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

covers(DataCiteProfileResourceService::class);

it('saves a complete v2 input and re-exports its source after an editor change', function (string $format) {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    $xml = file_get_contents(__DIR__.'/../Fixtures/DataCiteProfile/minimal.xml');
    $xml = str_replace('</resource>', '<dates><date dateType="Other">circa 1900</date></dates></resource>', $xml);
    $profile = DataCiteProfile::installed();
    $input = $profile->convert($xml, 'xml', $format);
    $route = $format === 'xml' ? 'upload-xml' : 'upload-json';
    $file = fn () => UploadedFile::fake()->createWithContent('example.'.$format, $input);
    $this->postJson('/editor/'.$route.'/preview?revision=v2', ['file' => $file()])->assertStatus(409)->assertJsonPath('profileDraft', true);
    $id = $this->postJson('/dashboard/'.$route.'?revision=v2', ['file' => $file()])->assertOk()->json('resourceId');
    $this->assertDatabaseHas('resource_datacite_sources', ['resource_id' => $id, 'revision' => 'v2']);
    $result = $this->get('/resources/'.$id.'/export-datacite-json?revision=v2')->assertOk()->json();
    expect($result['doi'])->toBe('10.9999/pegel')->and($result['dates'])->toBe([['dateType' => 'Other', 'date' => 'circa 1900']]);
    $resource = Resource::findOrFail($id);
    $publication = app(DataCiteProfileResourceService::class)->registrationAttributes($resource, []);
    expect($result['publicationYear'])->toBe(2026)
        ->and($publication['publicationYear'])->toBe('2026')->and($publication['dates'][0]['date'])->toBe('circa 1900');
    $resource->titles()->update(['value' => 'Edited title']);
    $edited = $this->get('/resources/'.$id.'/export-datacite-json?revision=v2')->assertOk()->json();
    expect($edited['titles'][0]['title'])->toBe('Edited title')->and($edited['dates'])->toBe($result['dates'])
        ->and($edited['publisher'])->toBe(['name' => 'Datenarchiv']);
    $landing = LandingPage::factory()->published()->create(['resource_id' => $id, 'doi_prefix' => '10.9999/pegel', 'slug' => 'profile']);
    $this->get($landing->getPublicPath().'/metadata/datacite.jsonld?revision=v2')->assertOk()
        ->assertJsonPath('titles.title.0.value.@value', 'Edited title');
    $landing->update(['is_published' => false]);
    $this->get($landing->getPublicPath().'/metadata/datacite.xml?revision=v2')->assertNotFound();
    $batch = $this->postJson('/resources/batch-export', ['ids' => [$id], 'format' => 'jsonld', 'revision' => 'v2'])->assertOk();
    $zip = new ZipArchive;
    expect($zip->open($batch->baseResponse->getFile()->getPathname()))->toBeTrue();
    $round = $profile->convert($zip->getFromIndex(0), 'jsonld', 'json');
    $zip->close();
    expect(DataCiteProfile::parse($round)->titles[0]->title)->toBe('Edited title');
})->with(['xml', 'json', 'jsonld']);

it('accepts nested XML content in JSON uploads and reports excess nesting before import', function (string $format) {
    $this->actingAs(User::factory()->curator()->create());
    $open = str_repeat('<group>', 275).'leaf'.str_repeat('</group>', 275);
    $xml = str_replace('</creatorName>', '</creatorName><affiliation>'.$open.'</affiliation>', file_get_contents(__DIR__.'/../Fixtures/DataCiteProfile/minimal.xml'));
    $input = DataCiteProfile::installed()->convert($xml, 'xml', $format);
    $this->postJson('/editor/upload-json/preview', ['file' => UploadedFile::fake()->createWithContent('open.'.$format, $input)])
        ->assertStatus(409)->assertJsonPath('profileDraft', true);

    $depth = DataCiteProfile::MAX_JSON_DEPTH;
    $input = '{"value":'.str_repeat('[', $depth).'0'.str_repeat(']', $depth).'}';
    $this->postJson('/dashboard/upload-json', ['file' => UploadedFile::fake()->createWithContent('limit.'.$format, $input)])
        ->assertUnprocessable()->assertJsonPath('error.code', 'json_parse_error');
    $this->assertDatabaseCount('resources', 0);
})->with(['json', 'jsonld']);

it('preserves an XML-only identifier, Unicode year and open content through the saved draft', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    $xml = file_get_contents(__DIR__.'/../Fixtures/DataCiteProfile/extended.xml');
    $upload = UploadedFile::fake()->createWithContent('extended.xml', $xml);
    $id = $this->postJson('/dashboard/upload-xml?revision=v2', ['file' => $upload])->assertOk()->json('resourceId');
    $this->assertDatabaseHas('resources', ['id' => $id, 'doi' => null, 'publication_year' => 7]);
    $expected = DataCiteProfile::installed()->convert($xml, 'xml', 'json');
    $this->get('/resources/'.$id.'/export-datacite-json?revision=v2')->assertOk()->assertContent($expected);
});

it('updates the retained XML atomically when the editor saves a draft', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    $xml = str_replace('</resource>', '<subjects/></resource>', file_get_contents(__DIR__.'/../Fixtures/DataCiteProfile/minimal.xml'));
    $response = $this->postJson('/dashboard/upload-xml?revision=v2', ['file' => UploadedFile::fake()->createWithContent('editor.xml', $xml)])->assertOk();
    $id = $response->json('resourceId');
    $projection = session($response->json('sessionKey'));
    $draft = [
        'resourceId' => $id,
        'intent' => 'autosave',
        'year' => '2026',
        'resourceType' => $projection['resourceType'],
        'authors' => $projection['authors'],
        'titles' => [['title' => 'Edited in the form', 'titleType' => 'main-title', 'language' => 'de']],
    ];
    $this->postJson(route('editor.resources.store-draft'), $draft)->assertSuccessful();
    $record = DB::table('resource_datacite_sources')->where('resource_id', $id)->first();
    expect($record->source_xml)->toContain('Edited in the form', '<subjects/>')
        ->and($record->baseline_xml)->toContain('Edited in the form');
    $this->get('/resources/'.$id.'/export-datacite-json?revision=v2')->assertOk()->assertJsonPath('titles.0.title', 'Edited in the form');
});

it('saves a title edit with seeded lifecycle dates and preserves the imported date history', function (string $dates) {
    $this->seed(DateTypeSeeder::class);
    $this->actingAs(User::factory()->curator()->create());
    $xml = str_replace('</resource>', $dates.'</resource>', file_get_contents(__DIR__.'/../Fixtures/DataCiteProfile/minimal.xml'));
    $upload = $this->postJson('/dashboard/upload-xml?revision=v2', ['file' => UploadedFile::fake()->createWithContent('minimal.xml', $xml)])->assertOk();
    $id = $upload->json('resourceId');
    $projection = session($upload->json('sessionKey'));
    $baseline = DB::table('resource_datacite_sources')->where('resource_id', $id)->value('baseline_xml');
    expect($baseline)->toContain('dateType="Accepted"');

    $this->postJson(route('editor.resources.store-draft'), [
        'resourceId' => $id, 'intent' => 'autosave', 'year' => '2026',
        'resourceType' => $projection['resourceType'], 'authors' => $projection['authors'],
        'titles' => [['title' => 'Revised', 'titleType' => 'main-title', 'language' => 'de']],
    ])->assertSuccessful();

    $record = DB::table('resource_datacite_sources')->where('resource_id', $id)->first();
    expect($record->baseline_xml)->toContain('dateType="Updated"');
    $profile = DataCiteProfile::installed();
    $expected = $profile->convert(str_replace('Pegelstand', 'Revised', $xml), 'xml', 'json');
    expect($profile->convert($record->source_xml, 'xml', 'json'))->toBe($expected);
    $this->get("/resources/$id/export-datacite-json?revision=v2")->assertOk()->assertContent($expected);
})->with([
    'absent dates' => '',
    'explicit empty wrapper' => '<dates/>',
    'historical dates' => '<dates><date dateType="Updated" dateInformation="as reported">winter 1900</date><date dateType="Other">circa 1910</date><date dateType="Updated">1920</date></dates>',
]);

it('merges an editable date without changing interleaved system dates or suppressing a real conflict', function () {
    $service = app(DataCiteProfileResourceService::class);
    $source = '<resource><dates><date dateType="Issued">historical</date><date dateType="Other">old</date><date dateType="Accepted">1900</date></dates></resource>';
    $before = '<resource><dates><date dateType="Accepted">today</date><date dateType="Other">old</date></dates></resource>';
    $after = str_replace(['>old<', '</dates>'], ['>new<', '<date dateType="Updated">today</date></dates>'], $before);
    expect($service->reconcile($source, $before, $after))->toContain(str_replace('>old<', '>new<', $source))
        ->and(fn () => $service->reconcile(str_replace('>old<', '>different<', $source), $before, $after))->toThrow(ConflictHttpException::class);
});

it('reads the complete batch in one snapshot and bulk loads its sources and relationships', function () {
    $this->actingAs(User::factory()->curator()->create());
    $fixture = file_get_contents(__DIR__.'/../Fixtures/DataCiteProfile/minimal.xml');
    $ids = [];
    foreach (['first', 'second', 'third'] as $name) {
        $xml = str_replace(['pegel', 'Pegelstand'], [$name, $name], $fixture);
        $ids[] = $this->postJson('/dashboard/upload-xml?revision=v2', ['file' => UploadedFile::fake()->createWithContent('batch.xml', $xml)])->assertOk()->json('resourceId');
    }
    DB::table('resource_datacite_sources')->where('resource_id', $ids[1])->delete();
    $this->app->forgetInstance(DataCiteProfile::class);
    $initializations = 0;
    $this->app->resolving(DataCiteProfile::class, function () use (&$initializations) {
        $initializations++;
    });
    $service = app(DataCiteProfileResourceService::class);
    DB::enableQueryLog();
    try {
        $batch = $service->exportBatch(array_reverse($ids), 'json');
        [$first, $content] = $batch->current();
        $queries = collect(DB::getQueryLog())->pluck('query');
    } finally {
        DB::disableQueryLog();
    }
    foreach (['resources', 'resource_datacite_sources', 'titles', 'resource_creators', 'dates', 'related_items'] as $table) {
        expect($queries->filter(fn (string $sql) => preg_match('/\bfrom ["\x60]'.$table.'["\x60]/i', $sql)))->toHaveCount(1, $table);
    }
    if (DB::getDriverName() === 'mysql') {
        expect($queries->first(fn (string $sql) => str_contains($sql, 'from `resources`')))->toContain('order by `id` asc', 'lock in share mode');
    }
    expect($first->id)->toBe($ids[0])->and(DataCiteProfile::parse($content)->titles[0]->title)->toBe('first');
    Resource::findOrFail($ids[1])->titles()->update(['value' => 'Later edit']);
    $batch->next();
    expect(DataCiteProfile::parse($batch->current()[1])->titles[0]->title)->toBe('second');
    $batch->next();
    expect(DataCiteProfile::parse($batch->current()[1])->titles[0]->title)->toBe('third');
    expect($initializations)->toBe(1);
    expect($service->export(Resource::findOrFail($ids[1]), 'json'))->toContain('Later edit');
    expect(fn () => $service->exportBatch([$ids[0], max($ids) + 1], 'json')->current())->toThrow(NotFoundHttpException::class);
});

it('returns service unavailable for a batch when the profile cannot be initialized', function () {
    $this->actingAs(User::factory()->curator()->create());
    $resource = Resource::factory()->create();
    $this->app->bind(DataCiteProfile::class, fn () => throw new RuntimeException('Pinned DataCite dependency unavailable'));
    $this->postJson('/resources/batch-export', ['ids' => [$resource->id], 'format' => 'datacite-xml', 'revision' => 'v2'])
        ->assertServiceUnavailable();
});

it('rejects invalid strict uploads and overlapping edits without saving a partial source', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    $root = resource_path('data/scheme/datacite/4.7/v2/examples/');
    $file = UploadedFile::fake()->createWithContent('invalid.json', file_get_contents($root.'invalid-publisher.json'));
    $this->postJson('/dashboard/upload-json', ['file' => $file])->assertUnprocessable();
    $this->assertDatabaseCount('resource_datacite_sources', 0);
    $service = app(DataCiteProfileResourceService::class);
    $source = '<resource><titles><title>preserved</title><title>duplicate</title></titles></resource>';
    expect(fn () => $service->reconcile($source, '<resource><titles><title>projected</title></titles></resource>', '<resource><titles><title>edit</title></titles></resource>'))
        ->toThrow(ConflictHttpException::class, '/resource/titles');
});

it('serves assigned IGSNs in both profiles and rejects an incomplete batch as a whole', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    $xml = str_replace('Dataset', 'PhysicalObject', file_get_contents(__DIR__.'/../Fixtures/DataCiteProfile/minimal.xml'));
    $id = $this->postJson('/dashboard/upload-xml?revision=v2', ['file' => UploadedFile::fake()->createWithContent('sample.xml', $xml)])->assertOk()->json('resourceId');
    $this->get('/igsns/'.$id.'/export/json?revision=v2')->assertNotFound();
    IgsnMetadata::create(['resource_id' => $id, 'upload_status' => IgsnMetadata::STATUS_REGISTERED]);
    $this->get('/igsns/'.$id.'/export/json?revision=v2')->assertOk()
        ->assertDownload("resource-{$id}-datacite-4.7-v2.json")
        ->assertJsonPath('doi', '10.9999/pegel')->assertJsonPath('publicationYear', 2026);
    $this->get('/igsns/'.$id.'/export/jsonld?revision=v2')->assertOk()
        ->assertDownload("resource-{$id}-datacite-4.7-v2.jsonld")
        ->assertHeader('Content-Type', 'application/ld+json; charset=UTF-8')
        ->assertJsonPath('identifier.value', '10.9999/pegel')->assertJsonPath('publicationYear.value', '2026');
    $draft = Resource::factory()->create(['doi' => null]);
    $this->getJson('/resources/'.$draft->id.'/export-datacite-xml?revision=v2')->assertUnprocessable();
    $this->postJson('/resources/batch-export', ['ids' => [$id, $draft->id], 'format' => 'datacite-xml', 'revision' => 'v2'])->assertUnprocessable();
});

it('retains imported DataCite subjects when adding IGSN classifications to v2 downloads and registration', function () {
    $this->actingAs(User::factory()->curator()->create());
    ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object']);
    $xml = str_replace(['Dataset', '</resource>'], [
        'PhysicalObject',
        '<subjects><subject xml:lang="de" subjectScheme="Geology" valueURI="https://example.org/rock">Rock</subject></subjects></resource>',
    ], file_get_contents(__DIR__.'/../Fixtures/DataCiteProfile/minimal.xml'));
    $id = $this->postJson('/dashboard/upload-xml?revision=v2', [
        'file' => UploadedFile::fake()->createWithContent('sample.xml', $xml),
    ])->assertOk()->json('resourceId');
    $sample = Resource::findOrFail($id);
    expect($sample->isIgsn())->toBeTrue();
    $sample->igsnMetadata()->create(['upload_status' => IgsnMetadata::STATUS_REGISTERED]);
    $sample->igsnClassifications()->create(['value' => 'Igneous', 'position' => 0]);

    $export = $this->get("/igsns/{$id}/export/json?revision=v2")->assertOk()->json('subjects');
    $registration = app(DataCiteProfileResourceService::class)->registrationAttributes($sample);
    expect($export)->toEqual([
        ['subject' => 'Rock', 'lang' => 'de', 'subjectScheme' => 'Geology', 'valueUri' => 'https://example.org/rock'],
        ['subject' => 'Igneous', 'lang' => 'en'],
    ])->and($registration['subjects'])->toEqual($export);
});

it('applies current parent visibility to retained IGSN landing-page and batch downloads', function (string $format, string $batchFormat) {
    $type = ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object']);
    $fixture = file_get_contents(__DIR__.'/../Fixtures/DataCiteProfile/minimal.xml');
    $service = app(DataCiteProfileResourceService::class);
    $profile = app(DataCiteProfile::class);
    $downloads = [];

    foreach (['flagged', 'unpublished', 'public'] as $state) {
        $parent = Resource::factory()->create(['doi' => '10.9999/parent-'.$state, 'resource_type_id' => $type->id]);
        $parent->igsnMetadata()->create(['upload_status' => IgsnMetadata::STATUS_REGISTERED, 'is_private' => $state === 'flagged']);
        $parentPage = LandingPage::factory()->published()->create(['resource_id' => $parent->id]);
        $child = Resource::factory()->create(['doi' => '10.9999/child-'.$state, 'resource_type_id' => $type->id]);
        $declaration = $state === 'unpublished' ? ['description_json' => ['parent_igsn_handle' => $parent->doi]] : ['parent_resource_id' => $parent->id];
        $child->igsnMetadata()->create(['upload_status' => IgsnMetadata::STATUS_REGISTERED] + $declaration);
        $childPage = LandingPage::factory()->published()->create(['resource_id' => $child->id, 'doi_prefix' => $child->doi, 'slug' => 'sample']);
        $links = <<<XML
            <relatedIdentifiers>
              <relatedIdentifier relatedIdentifierType="IGSN" relationType="IsPartOf">{$parent->doi}</relatedIdentifier>
              <relatedIdentifier relatedIdentifierType="URL" relationType="IsPartOf">https://doi.org/{$parent->doi}</relatedIdentifier>
              <relatedIdentifier relatedIdentifierType="DOI" relationType="IsPartOf">10.9999/collection</relatedIdentifier>
              <relatedIdentifier relatedIdentifierType="URL" relationType="HasMetadata" relatedMetadataScheme="Catalogue">https://example.org/catalogue</relatedIdentifier>
            </relatedIdentifiers>
            XML;
        $xml = str_replace(['10.9999/pegel', 'Dataset', '</resource>'], [$child->doi, 'PhysicalObject', $links.'</resource>'], $fixture);
        $service->remember($child, $xml);
        if ($state === 'unpublished') {
            $parentPage->unpublish();
        }

        $single = $this->get($childPage->getPublicPath().'/metadata/datacite.'.$format.'?revision=v2')->assertOk()->getContent();
        $record = DataCiteProfile::decode($profile->convert($single, $format, 'json'), associative: true);
        $expected = [];
        if ($state !== 'unpublished') {
            $expected[] = ['relatedIdentifier' => $parent->doi, 'relatedIdentifierType' => 'DOI', 'relationType' => 'IsPartOf', 'resourceTypeGeneral' => 'PhysicalObject'];
        }
        $expected[] = ['relatedIdentifier' => '10.9999/collection', 'relatedIdentifierType' => 'DOI', 'relationType' => 'IsPartOf'];
        $expected[] = ['relatedIdentifier' => 'https://example.org/catalogue', 'relatedIdentifierType' => 'URL', 'relationType' => 'HasMetadata', 'relatedMetadataScheme' => 'Catalogue'];
        expect($record['relatedIdentifiers'])->toEqual($expected);
        $this->assertDatabaseHas('resource_datacite_sources', ['resource_id' => $child->id, 'source_xml' => $xml]);
        $downloads[$child->id] = $single;
    }

    $batch = $this->actingAs(User::factory()->curator()->create())->postJson('/resources/batch-export', [
        'ids' => array_keys($downloads), 'format' => $batchFormat, 'revision' => 'v2',
    ])->assertOk();
    $zip = new ZipArchive;
    expect($zip->open($batch->baseResponse->getFile()->getPathname()))->toBeTrue();
    expect($zip->numFiles)->toBe(count($downloads));
    foreach (array_values($downloads) as $index => $single) {
        expect($zip->getFromIndex($index))->toBe($single);
    }
    $zip->close();
})->with(['XML' => ['xml', 'datacite-xml'], 'JSON' => ['json', 'datacite-json'], 'JSON-LD' => ['jsonld', 'jsonld']]);

it('publishes the v2 field reference, files and examples with immutable cache headers', function () {
    $base = '/schemas/datacite/4.7/v2/';
    $formats = [
        'json' => ['DataCite 4.7 JSON (XSD profile)', 'schema.json'],
        'jsonld' => ['DataCite 4.7 JSON-LD (XSD profile)', 'schema-jsonld.json'],
    ];
    $this->get($base.'docs')->assertOk()->assertInertia(fn (Assert $p) => $p
        ->where('documentation.home.cards.0.title', $formats['json'][0])
        ->where('documentation.home.cards.1.title', $formats['jsonld'][0]));

    foreach ($formats as $format => [$title, $schema]) {
        $doc = $this->get($base.'docs/'.$format)->assertOk()->assertInertia(fn (Assert $p) => $p
            ->where('documentation.revision', 'v2')
            ->where('documentation.copy.title', $title));
        $example = $doc->inertiaProps('documentation.examples.full');
        $this->get($example['url'])->assertOk()->assertContent($example['code']);
        expect($doc->inertiaProps('documentation.schemaUrl'))->toEndWith($base.$schema);
    }
    $manifest = $this->get($base.'manifest.json')->assertOk();
    // Stage published this manifest from 9956c4de with immutable caching. It was
    // republished once without the withdrawn offline validator ZIP.
    expect(hash('sha256', $manifest->getContent()))->toBe(
        '4232bbe777d6b071ffddda890ba345b8ef26332809a62a235420b115772ff6d4',
        'Use a new revision to change the published v2 manifest.',
    );
    foreach ($manifest->json('files') as $name => $entry) {
        $result = $this->get($base.$name, ['Origin' => 'https://other.example'])->assertOk()->assertHeader('ETag', '"'.$entry['sha256'].'"');
        expect($result->headers->get('Content-Type'))->toStartWith($entry['mediaType']);
        expect(hash('sha256', $result->getContent()))->toBe($entry['sha256']);
    }
    $cached = $this->head($base.'schema-jsonld.json')->assertOk();
    expect($cached->headers->get('Cache-Control'))->toContain('immutable');
    $this->get($base.'schema-jsonld.json', ['If-None-Match' => $cached->headers->get('ETag')])->assertStatus(304);
    $this->get($base.'src/ProfileCodec.php')->assertNotFound();
});
