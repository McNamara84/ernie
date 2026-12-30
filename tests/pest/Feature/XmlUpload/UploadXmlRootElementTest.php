<?php

declare(strict_types=1);

use App\Models\Resource;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;

uses(RefreshDatabase::class);

beforeEach(function () {
    $this->actingAs(User::factory()->curator()->create());
});

it('rejects XML files without a DataCite resource element', function (string $route, string $xml) {
    $this->postJson(route($route), ['file' => UploadedFile::fake()->createWithContent('foo.xml', $xml)])
        ->assertUnprocessable()
        ->assertJsonPath('success', false)
        ->assertJsonPath('filename', 'foo.xml')
        ->assertJsonPath('error.code', 'invalid_xml_structure')
        ->assertJsonPath('message', 'The file contains no DataCite metadata. The element "resource" is missing.');

    expect(Resource::query()->count())->toBe(0);
})->with(['dashboard.upload-xml', 'editor.upload-xml.preview'])->with([
    'the file from the bug report' => ['<foo><bar/></foo>'],
    'DataCite elements without a resource element' => ['<foo><titles><title>A title</title></titles></foo>'],
    'a resource element of another schema' => ['<resource xmlns="http://schema.igsn.org/description/1.0"><title>A sample</title></resource>'],
]);

it('accepts the DataCite resource element wherever it is', function (string $route, string $xml) {
    $this->postJson(route($route), ['file' => UploadedFile::fake()->createWithContent('datacite.xml', $xml)])
        ->assertSuccessful();
})->with(['dashboard.upload-xml', 'editor.upload-xml.preview'])->with([
    'as the root element' => ['<resource xmlns="http://datacite.org/schema/kernel-4"/>'],
    'with an older schema version' => ['<resource xmlns="http://datacite.org/schema/kernel-3"/>'],
    'with a namespace prefix' => ['<d:resource xmlns:d="http://datacite.org/schema/kernel-4"/>'],
    'without a namespace' => ['<resource/>'],
    'in an ELMO envelope' => ['<envelope><resource xmlns="http://datacite.org/schema/kernel-4"/></envelope>'],
]);
