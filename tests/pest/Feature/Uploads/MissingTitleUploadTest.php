<?php

declare(strict_types=1);

use App\Models\Resource;
use App\Models\User;
use App\Services\Editor\EditorDataTransformer;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;

uses(RefreshDatabase::class);

function titleListXml(string $titles): UploadedFile
{
    return UploadedFile::fake()->createWithContent('EMPTY.xml', <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns="http://datacite.org/schema/kernel-4">{$titles}</resource>
XML);
}

beforeEach(function () {
    $this->actingAs(User::factory()->curator()->create());
});

it('does not invent a title for an XML file without one', function (string $titles) {
    $response = $this->postJson('/dashboard/upload-xml', ['file' => titleListXml($titles)])
        ->assertSuccessful()
        ->assertJsonPath('missingMainTitle', true);

    $resource = Resource::query()->findOrFail($response->json('resourceId'));

    expect($resource->titles)->toBeEmpty()
        ->and(app(EditorDataTransformer::class)->transformTitles($resource->load('titles.titleType')))->toBe([]);
})->with([
    'no titles element' => [''],
    'an empty titles element' => ['<titles/>'],
    'an empty title' => ['<titles><title/></titles>'],
    'a title of spaces' => ['<titles><title>   </title></titles>'],
]);

it('keeps the other titles of a file without a main title', function (string $format) {
    $file = $format === 'xml'
        ? titleListXml('<titles><title titleType="Subtitle">Only a subtitle</title></titles>')
        : UploadedFile::fake()->createWithContent('EMPTY.json', dataCiteJson(minimalAttributes([
            'titles' => [['title' => 'Only a subtitle', 'titleType' => 'Subtitle']],
        ])));

    $response = $this->postJson('/dashboard/upload-'.$format, ['file' => $file])
        ->assertSuccessful()
        ->assertJsonPath('missingMainTitle', true);

    $resource = Resource::query()->with('titles.titleType')->findOrFail($response->json('resourceId'));

    expect(app(EditorDataTransformer::class)->transformTitles($resource))
        ->toBe([['title' => 'Only a subtitle', 'titleType' => 'subtitle', 'language' => null]]);
})->with(['xml', 'json']);

it('reports no missing title when the file has a main title', function (string $format) {
    $file = $format === 'xml'
        ? titleListXml('<titles><title>A title</title></titles>')
        : UploadedFile::fake()->createWithContent('titled.json', dataCiteJson(minimalAttributes()));

    $this->postJson('/dashboard/upload-'.$format, ['file' => $file])
        ->assertSuccessful()
        ->assertJsonPath('missingMainTitle', false);
})->with(['xml', 'json']);
