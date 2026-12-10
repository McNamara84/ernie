<?php

declare(strict_types=1);

use App\Enums\UserRole;
use App\Models\Resource;
use App\Models\Subject;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Foundation\Vite;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

uses(RefreshDatabase::class);

beforeEach(function (): void {
    /** @var TestCase $this */
    config()->set('cache.default', 'file');
    app(Vite::class)
        ->useHotFile(storage_path('framework/testing-vite.hot'))
        ->useBuildDirectory('build');
    $this->actingAs(User::factory()->create(['role' => UserRole::CURATOR]));
});

it('shows stored free-text, GCMD and GEMET keywords together when reopening a resource', function (): void {
    $resource = Resource::factory()->create();
    $subjects = Subject::factory()->for($resource);
    $gemet = $subjects->state([
        'subject_scheme' => 'GEMET - GEneral Multilingual Environmental Thesaurus',
        'scheme_uri' => 'https://www.eionet.europa.eu/gemet/',
    ]);

    // Interleave the schemes so that filtering any one of them leaves gaps in the original keys.
    $subjects->create(['value' => 'seismology']);
    $subjects->gcmd()->create(['value' => 'EARTHQUAKES']);
    $gemet->create(['value' => 'Air pollution', 'value_uri' => 'https://www.eionet.europa.eu/gemet/concept/197']);
    $subjects->create(['value' => 'geophysics']);
    $subjects->gcmd()->create();
    $gemet->create(['value' => 'Environmental monitoring', 'value_uri' => 'https://www.eionet.europa.eu/gemet/concept/2054']);

    visit('/editor?resourceId='.$resource->id)
        ->waitForText('seismology')
        ->assertSee('geophysics')
        ->assertSee('EARTHQUAKES')
        ->assertSee('Air pollution')
        ->assertSee('Environmental monitoring')
        ->assertNoSmoke();
});

it('shows imported GEMET and MSL subjects only once in the editor', function (): void {
    $xml = file_get_contents(base_path('tests/pest/dataset-examples/issue-1199-subjects.xml'));
    expect($xml)->toBeString();

    $upload = $this->postJson('/dashboard/upload-xml', [
        'file' => UploadedFile::fake()->createWithContent('issue-1199-subjects.xml', $xml),
    ])->assertOk();
    $resourceId = (int) $upload->json('resourceId');
    expect($resourceId)->toBeGreaterThan(0);

    $page = visit('/editor?resourceId='.$resourceId)
        ->waitForText('geophysics')
        ->assertNoSmoke()
        ->assertCount('button[aria-label="Remove geophysics"]', 1)
        ->assertCount('button[aria-label="Remove Materials > Mineralogy"]', 1);

    expect($page->script('() => document.querySelectorAll(`[aria-label="Remove geophysics"], [aria-label="Remove Materials > Mineralogy"]`).length'))
        ->toBe(2);
})->group('browser', 'uploads');
