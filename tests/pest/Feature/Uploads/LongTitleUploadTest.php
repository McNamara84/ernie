<?php

declare(strict_types=1);

use App\Models\Resource;
use App\Models\Title;
use App\Models\User;
use App\Services\Editor\EditorDataTransformer;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;

uses(RefreshDatabase::class);

function longTitleFile(string $format, string $mainTitle, string $subtitle = 'Subtitle'): UploadedFile
{
    if ($format === 'json') {
        return UploadedFile::fake()->createWithContent('long-title.json', dataCiteJson(minimalAttributes([
            'titles' => [['title' => $mainTitle], ['title' => $subtitle, 'titleType' => 'Subtitle']],
        ])));
    }

    return UploadedFile::fake()->createWithContent('long-title.xml', <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns="http://datacite.org/schema/kernel-4">
    <titles><title>{$mainTitle}</title><title titleType="Subtitle">{$subtitle}</title></titles>
</resource>
XML);
}

beforeEach(function () {
    $this->actingAs(User::factory()->curator()->create());
});

it('imports long titles completely', function (string $format, string $title) {
    $response = $this->postJson('/dashboard/upload-'.$format, ['file' => longTitleFile($format, $title, $title.'!')])
        ->assertSuccessful()
        ->assertJsonPath('shortenedTitles', []);

    $resource = Resource::query()->findOrFail($response->json('resourceId'));

    expect($resource->titles()->orderBy('id')->pluck('value')->all())->toBe([$title, $title.'!'])
        ->and(app(EditorDataTransformer::class)->transformTitles($resource->load('titles.titleType'))[0]['title'])->toBe($title);
})->with(['xml', 'json'])->with([
    'the title from the bug report' => [str_repeat('Long title ', 42).'end.'],
    'wide characters, which count once' => [str_repeat('地', 600)],
    'the longest title that can be stored' => [str_repeat('ä', Title::MAX_LENGTH - 1)],
]);

it('reports the original of every title that is too long to be stored', function (string $format) {
    $title = str_repeat('ä', Title::MAX_LENGTH).' the end of the title';

    $response = $this->postJson('/dashboard/upload-'.$format, ['file' => longTitleFile($format, $title)])
        ->assertSuccessful()
        ->assertJsonPath('shortenedTitles', [$title]);

    expect(Resource::query()->findOrFail($response->json('resourceId'))->titles()->orderBy('id')->pluck('value')->all())
        ->toBe([str_repeat('ä', Title::MAX_LENGTH), 'Subtitle']);
})->with(['xml', 'json']);

it('returns the complete title when a file is added in the editor', function (string $format) {
    $title = str_repeat('ä', Title::MAX_LENGTH).' the end of the title';

    $this->postJson(route('editor.upload-'.$format.'.preview'), ['file' => longTitleFile($format, $title)])
        ->assertSuccessful()
        ->assertJsonPath('metadata.titles.0.title', $title)
        ->assertJsonMissingPath('shortenedTitles');
})->with(['xml', 'json']);
