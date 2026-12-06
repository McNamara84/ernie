<?php

declare(strict_types=1);

use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\User;
use App\Services\DataCite\DataCiteProfileResourceService;
use App\Support\DataCite\Profile\DataCiteProfile;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Inertia\Testing\AssertableInertia as Assert;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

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
    expect($publication['publicationYear'])->toBe(2026)->and($publication['dates'][0]['date'])->toBe('circa 1900');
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
    $this->get('/igsns/'.$id.'/export/json?revision=v2')->assertOk()->assertJsonPath('doi', '10.9999/pegel');
    $this->get('/igsns/'.$id.'/export/jsonld?revision=v2')->assertOk()->assertJsonPath('identifier.value', '10.9999/pegel');
    $draft = Resource::factory()->create(['doi' => null]);
    $this->getJson('/resources/'.$draft->id.'/export-datacite-xml?revision=v2')->assertUnprocessable();
    $this->postJson('/resources/batch-export', ['ids' => [$id, $draft->id], 'format' => 'datacite-xml', 'revision' => 'v2'])->assertUnprocessable();
});

it('publishes the v2 field reference, offline files and examples with immutable cache headers', function () {
    $base = '/schemas/datacite/4.7/v2/';
    foreach (['json', 'jsonld'] as $format) {
        $doc = $this->get($base.'docs/'.$format)->assertOk()->assertInertia(fn (Assert $p) => $p->where('documentation.revision', 'v2'));
        $example = $doc->inertiaProps('documentation.examples.full');
        $this->get($example['url'])->assertOk()->assertContent($example['code']);
        expect($doc->inertiaProps('documentation.schemaUrl'))->toEndWith($format === 'json' ? '/schema.json' : '/schema-jsonld.json');
    }
    $manifest = $this->get($base.'manifest.json')->assertOk()->json();
    foreach ($manifest['files'] as $name => $entry) {
        $result = $this->get($base.$name, ['Origin' => 'https://other.example'])->assertOk()->assertHeader('ETag', '"'.$entry['sha256'].'"');
        expect($result->headers->get('Content-Type'))->toStartWith($entry['mediaType']);
        expect(hash('sha256', $result->getContent()))->toBe($entry['sha256']);
    }
    $cached = $this->head($base.'schema-jsonld.json')->assertOk();
    $this->get($base.'schema-jsonld.json', ['If-None-Match' => $cached->headers->get('ETag')])->assertStatus(304);
    $this->get($base.'src/ProfileCodec.php')->assertNotFound();
});
