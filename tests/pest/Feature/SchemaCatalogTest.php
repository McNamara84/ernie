<?php

declare(strict_types=1);

use App\Http\Controllers\SchemaCatalogController;
use Inertia\Testing\AssertableInertia as Assert;

covers(SchemaCatalogController::class);

test('offers an anonymous catalogue whose metadata documentation and revision files are reachable', function () {
    $response = $this->get('/schemas/docs')->assertOk()->assertInertia(fn (Assert $page) => $page
        ->component('schemas/catalog')->where('auth.user', null)
        ->where('catalog.locale', 'en')->has('catalog.entries', 3)
        ->where('catalog.entries.1.title', 'DataCite 4.7 JSON (XSD profile)')
        ->where('catalog.entries.2.title', 'DataCite 4.7 JSON-LD (XSD profile)'));

    foreach ($response->inertiaProps('catalog.entries') as $entry) {
        $this->get($entry['documentationUrl'])->assertOk();
        $this->get($entry['fixedArtifactUrl'])->assertOk();
        $this->get($entry['manifestUrl'])->assertOk();
    }

    expect($response->inertiaProps('catalog'))->not->toHaveKey('guidance')->not->toHaveKey('supporting');
});

test('follows the configured published revision and falls back to English for the catalogue', function () {
    config(['app.locale' => 'de', 'igsn_core.revision' => 'v2']);

    $this->get('/schemas/docs')->assertOk()->assertInertia(fn (Assert $page) => $page
        ->where('catalog.locale', 'en')
        ->where('catalog.entries.0.revision', 'v2')
        ->where('catalog.entries.0.fixedArtifactUrl', url('/schemas/igsn/2.0/v2/core.xsd'))
        ->where('catalog.entries.1.revision', config('datacite.schemas.recommended_revision')));
});

test('describes the historical catalogue entries when DataCite v1 is recommended', function () {
    config(['datacite.schemas.recommended_revision' => 'v1']);

    $this->get('/schemas/docs')->assertOk()->assertInertia(fn (Assert $page) => $page
        ->where('catalog.entries.1.title', 'DataCite JSON')
        ->where('catalog.entries.1.fixedArtifactUrl', url('/schemas/datacite/4.7/v1/schema.json'))
        ->where('catalog.entries.2.title', 'DataCite JSON-LD')
        ->where('catalog.entries.2.kind', 'JSON-LD 1.1 context')
        ->where('catalog.entries.2.fixedArtifactUrl', url('/schemas/datacite/4.7/v1/context.jsonld'))
        ->where('catalog.entries.2.packageUrl', null));
});
