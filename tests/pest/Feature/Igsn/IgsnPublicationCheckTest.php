<?php

declare(strict_types=1);

use App\Jobs\VerifyIgsnPublicationJob;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\LandingPageDomain;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\ResourceType;
use App\Models\Title;
use App\Models\User;
use App\Services\Igsn\IgsnDoiResolutionService;
use App\Services\Igsn\IgsnPublicationCheckService;
use App\Services\IgsnRegistrationDependenciesService;
use App\Services\Resources\ResourceListingProjectorService;
use App\Services\SizeFormat\SizeFormatDownloadTargetResolverService;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;

require_once __DIR__.'/../../Support/DataCitePublicationFixtures.php';
require_once __DIR__.'/../../Support/GuzzleCurlOptionFixtures.php';

uses(RefreshDatabase::class);

beforeEach(function (): void {
    config([
        'app.url' => 'https://samples.example',
        'datacite.test_mode' => false,
        'datacite.production.endpoint' => 'https://api.datacite.org',
        'datacite.production.igsn_prefix' => '10.60510',
        'datacite.production.igsn_client_id' => 'igsn.repo',
        'datacite.production.igsn_username' => 'igsn.repo',
        'datacite.production.igsn_password' => 'test-only',
        'queue.default' => 'database',
    ]);
    Queue::fake();
    Http::preventStrayRequests();
    app()->instance(SizeFormatDownloadTargetResolverService::class, new SizeFormatDownloadTargetResolverService(fn () => ['93.184.216.34']));
});

function auditSample(string $identifier = 'SAMPLE-42', bool $title = true): Resource
{
    $sample = Resource::factory()->create(['doi' => $identifier, 'resource_type_id' => ResourceType::firstOrCreate(
        ['slug' => 'physical-object'], ['name' => 'Physical Object', 'is_active' => true])->id]);
    IgsnMetadata::create(['resource_id' => $sample->id, 'upload_status' => 'uploaded', 'csv_filename' => 'import.csv', 'registration_needs_verification' => true]);
    if ($title) {
        Title::factory()->create(['resource_id' => $sample->id]);
    }

    return $sample->fresh();
}

test('published requires a findable DOI resolving through legacy redirects to the configured public page', function (bool $external): void {
    $sample = auditSample(title: false);
    $attrs = $external ? ['template' => 'external', 'external_domain_id' => LandingPageDomain::factory()->withDomain('https://external.example/')->create()->id, 'external_path' => 'sample?id=42'] : [];
    LandingPage::factory()->published()->create(['resource_id' => $sample->id, ...$attrs]);
    $sample->refresh();
    $target = $sample->igsnPublicationTarget();
    expect($sample->publicStatus())->toBe('draft');
    $doi = '10.60510/sample-42';
    Http::fake([
        'https://api.datacite.org/*' => Http::response(dataCiteRecord($doi, 'findable', 'igsn.repo', ['url' => 'https://old.example/legacy'])),
        'https://doi.org/*' => Http::response('', 302, ['Location' => 'https://old.example/legacy']),
        'https://old.example/*' => Http::response('', 301, ['Location' => $target]),
        $target => Http::response('<html><meta name="citation_doi" content="'.$doi.'"><h1>Sample 42</h1></html>', 200, ['Content-Type' => 'text/html', 'X-ERNIE-Resource-Id' => (string) $sample->id]),
    ]);
    $checker = app(IgsnPublicationCheckService::class);
    $check = $checker->observe($sample);
    expect($check['result'])->toBe('published')->and($checker->apply($sample->id, $check))->toBeTrue();
    expect($sample->refresh()->publicStatus())->toBe('published')->and($sample->igsnMetadata->registrationOperation())->toBe('update');
    $this->actingAs(User::factory()->curator()->create())->get('/igsns?status=published&sort=upload_status')->assertInertia(fn ($page) => $page
        ->where('sort.key', 'publicstatus')->where('igsns.0.published_doi', $doi)->where('igsns.0.publicstatus', 'published'));
    $this->getJson('/igsns/count?status=published')->assertJsonPath('filtered_total', 1);
    Http::assertSentCount(4);
    Http::assertNotSent(fn (Request $request) => $request->method() !== 'GET' || (! str_starts_with($request->url(), 'https://api.datacite.org/') && $request->hasHeader('Authorization')));
})->with([false, true]);

test('the inventory reads external DOIs anonymously as a single DataCite path segment', function (string $doi, string $encodedDoi, bool $needsVerification): void {
    $sample = auditSample($doi);
    $sample->igsnMetadata->update(['registration_needs_verification' => $needsVerification]);
    LandingPage::factory()->published()->for($sample)->create();
    $target = $sample->refresh()->igsnPublicationTarget();
    $recordUrl = 'https://api.datacite.org/dois/'.$encodedDoi;
    $record = dataCiteRecord($doi, 'findable', 'external.repo', ['url' => $target, 'types' => ['resourceTypeGeneral' => 'PhysicalObject']]);
    Http::fake([
        $recordUrl => Http::response($record),
        'https://api.datacite.org/dois?*' => Http::response(['data' => [$record['data']]]),
        'https://doi.org/*' => Http::response('', 302, ['Location' => $target]),
        $target => Http::response('<h1>Sample</h1>', 200, ['Content-Type' => 'text/html', 'X-ERNIE-Resource-Id' => (string) $sample->id]),
    ]);

    $this->artisan('igsn:verify-publication', ['--apply' => true])->assertSuccessful();

    Http::assertSent(fn (Request $request): bool => $request->url() === $recordUrl
        && $request->method() === 'GET' && ! $request->hasHeader('Authorization'));
    expect($sample->refresh()->publicStatus())->toBe('published')
        ->and($sample->igsnMetadata->publication_check['owned'])->toBeFalse()
        ->and($sample->hasConfirmedIgsnRegistration())->toBeFalse();
    $this->actingAs(User::factory()->curator()->create())->get('/igsns')->assertInertia(fn ($props) => $props
        ->where('igsns.0.published_doi', $doi)->where('igsns.0.registration_operation', $needsVerification ? 'verify' : 'register'));
    $this->postJson('/igsns/registration-plan', ['ids' => [$sample->id]])->assertOk()
        ->assertJsonPath('plan.already_registered', 0);
    Http::assertNotSent(fn (Request $request): bool => str_contains($request->url(), 'client-type=igsnCatalog'));

    $child = auditSample('CHILD-42');
    $child->igsnMetadata->update(['parent_resource_id' => $sample->id, 'registration_needs_verification' => false]);
    LandingPage::factory()->published()->for($child)->create();
    $this->postJson('/igsns/registration-plan', ['ids' => [$child->id]])->assertOk()
        ->assertJsonCount(0, 'plan.parents')->assertJsonPath('plan.total', 1);
    expect(app(IgsnRegistrationDependenciesService::class)->assertReady($child, simulation: false))->toBe($doi);
})->with([
    ['10.1234/abc', '10.1234%2Fabc', true],
    ['10.1234/collection/Core+42', '10.1234%2Fcollection%2FCore%2B42', false],
]);

test('resolution accepts DOI suffixes and encoded spaces on public landing pages', function (string $doi, string $target): void {
    Http::fake([
        'https://doi.org/'.$doi => Http::response('', 302, ['Location' => $target]),
        $target => Http::response('<h1>Sample</h1>', 200, ['Content-Type' => 'text/html']),
    ]);

    $result = app(IgsnDoiResolutionService::class)->resolve($doi, $target);

    expect($result['result'])->toBe('published');
    Http::assertSentCount(2);
})->with([
    ['10.60510/preview', 'https://external.example/sample'],
    ['10.60510/login', 'https://external.example/sample'],
    ['10.60510/sample-42', 'https://external.example/Rock%20Sample?id=Core%2042'],
]);

test('resolution validates characters in the initial DOI before sending a request', function (string $doi): void {
    Http::fake();

    expect(app(IgsnDoiResolutionService::class)->resolve($doi, 'https://external.example/sample')['result'])->toBe('invalid_redirect');
    Http::assertNothingSent();
})->with(["10.60510/sample\t42", '10.60510/sample\\42']);

test('resolution rejects the wrong sample, inaccessible pages and redirects to previews', function (string $location, int $status, string $body, string $type, string $expected): void {
    Http::fake([
        'https://doi.org/*' => Http::response('', 302, ['Location' => $location]),
        'https://external.example/*' => Http::response($body, $status, ['Content-Type' => $type, 'Retry-After' => '180']),
    ]);
    $result = app(IgsnDoiResolutionService::class)->resolve('10.60510/sample-42', 'https://external.example/item?id=42');
    expect($result['result'])->toBe($expected)->and(json_encode($result))->not->toContain('secret');
    if ($expected === 'retry') {
        expect($result['retry_after'])->toBe(180);
    }
    if ($expected === 'invalid_redirect') {
        Http::assertSentCount(1);
    }
})->with([
    ['https://external.example/item?id=24', 200, '<h1>Other sample</h1>', 'text/html', 'wrong_target'],
    ['https://external.example/item?id=42', 200, '<meta name="citation_doi" content="10.60510/other">', 'text/html', 'wrong_doi'],
    ['https://external.example/item?id=42', 200, '<input type="password">', 'text/html', 'login_required'],
    ['https://external.example/item?id=42', 200, '<h1>This sample has been withdrawn</h1>', 'text/html', 'tombstone'],
    ['https://external.example/item?id=42', 410, '<h1>Gone</h1>', 'text/html', 'http_410'],
    ['https://external.example/item?id=42', 200, 'data', 'application/octet-stream', 'not_html'],
    ['https://external.example/item?id=42', 503, 'unavailable', 'text/plain', 'retry'],
    ['https://external.example/item?preview=secret', 200, 'a', 'text/html', 'invalid_redirect'],
    ['https://external.example/login', 200, 'a', 'text/html', 'invalid_redirect'],
    ['https://external.example/%70review/sample', 200, 'a', 'text/html', 'invalid_redirect'],
    ['https://external.example/item%0A42', 200, 'a', 'text/html', 'invalid_redirect'],
    ['https://external.example/item%5C42', 200, 'a', 'text/html', 'invalid_redirect'],
    ['https://doi.org/10.60510/sample-42', 200, 'a', 'text/html', 'invalid_redirect'],
]);

test('sample status batches load affiliations once per author type', function (string $batch): void {
    $samples = new Collection([auditSample('sample-1'), auditSample('sample-2')]);
    foreach ($samples as $sample) {
        ResourceCreator::factory()->for($sample)->create()->affiliations()->create(['name' => 'Creator Institute']);
        ResourceContributor::factory()->for($sample)->create()->affiliations()->create(['name' => 'Contributor Institute']);
    }

    DB::enableQueryLog();
    try {
        if ($batch === 'projection') {
            app(ResourceListingProjectorService::class)->refreshMany($samples->modelKeys());
        } else {
            Http::fake(['https://api.datacite.org/*' => Http::response([], 404)]);
            $this->artisan('igsn:verify-publication', ['--dry-run' => true])->assertSuccessful();
        }
        $queries = collect(DB::getQueryLog())->pluck('query')
            ->filter(fn (string $sql): bool => str_contains($sql, 'affiliations') && str_contains($sql, 'affiliatable_type'));
    } finally {
        DB::disableQueryLog();
        DB::flushQueryLog();
    }

    expect($queries)->toHaveCount(2);
})->with(['projection', 'audit']);

test('the inventory resumes a dry run, preserves checkpoints and classifies non-findable production DOIs', function (): void {
    $sample = auditSample();
    $draft = auditSample('draft-42', false);
    $external = auditSample('10.1234/foreign');
    Resource::factory()->create();
    Http::fake([
        '*sample-42' => Http::response(dataCiteRecord('10.60510/sample-42', 'registered', 'igsn.repo')),
        '*draft-42' => Http::response(dataCiteRecord('10.60510/draft-42', 'draft', 'igsn.repo')),
        '*foreign' => Http::response([], 404),
    ]);
    $report = tempnam(sys_get_temp_dir(), 'igsn-audit');
    try {
        $this->artisan('igsn:verify-publication', ['--dry-run' => true, '--report' => $report])->assertSuccessful();
        expect(file_get_contents($report))->toContain('curation', 'draft', 'not_findable');
        expect($sample->fresh()->igsnMetadata->publication_check)->toBeNull();
        $items = DB::table('igsn_publication_audit_items');
        expect($items->count())->toBe(3);
        $run = $items->value('run_id');
        $this->artisan('igsn:verify-publication', ['--apply' => true, '--resume' => $run])->assertSuccessful();
        $this->artisan('igsn:verify-publication', ['--apply' => true, '--resume' => $run])->assertSuccessful();
        Http::assertSentCount(3);
        expect($sample->refresh()->igsnMetadata->registrationOperation())->toBe('update')
            ->and($draft->refresh()->igsnMetadata->registrationOperation())->toBe('register')
            ->and($external->refresh()->igsnMetadata->registrationOperation())->toBe('verify')
            ->and($items->whereNotNull('applied_at')->count())->toBe(3);
    } finally {
        unlink($report);
    }
});

test('retryable failures retain publication evidence and an older or changed target cannot overwrite a newer check', function (): void {
    $sample = auditSample();
    $page = LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
    $sample->refresh();
    $target = $sample->igsnPublicationTarget();
    $doi = '10.60510/sample-42';
    Http::fake([
        'https://api.datacite.org/*' => Http::response(dataCiteRecord($doi, 'findable', 'igsn.repo')),
        'https://doi.org/*' => Http::sequence()->push('', 302, ['Location' => $target])->pushStatus(503)->pushStatus(404)->pushStatus(404),
        $target => Http::response('<h1>Sample</h1>', 200, ['Content-Type' => 'text/html', 'X-ERNIE-Resource-Id' => (string) $sample->id]),
    ]);
    $checker = app(IgsnPublicationCheckService::class);
    $positive = $checker->observe($sample);
    expect($checker->apply($sample->id, $positive))->toBeTrue();
    $this->travel(2)->minutes();
    $temporary = $checker->observe($sample->refresh());
    expect($temporary['result'])->toBe('retry')->and($checker->apply($sample->id, $temporary))->toBeTrue()
        ->and($sample->refresh()->publicStatus())->toBe('published')->and($checker->apply($sample->id, $positive))->toBeFalse();
    $first404 = $checker->observe($sample);
    expect($first404['reason'])->toBe('resolver_404')->and($checker->apply($sample->id, $first404))->toBeTrue();
    $this->travel(2)->minutes();
    $second404 = $checker->observe($sample->refresh());
    expect($second404['result'])->toBe('http_404')->and($checker->apply($sample->id, $second404))->toBeTrue()
        ->and($sample->refresh()->publicStatus())->toBe('curation');
    $page->unpublish();
    expect($checker->apply($sample->id, $second404))->toBeFalse();
});

test('a recently registered production DOI is rechecked before a DataCite 404 clears its registration', function (): void {
    $sample = auditSample();
    $sample->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    Http::fakeSequence()->pushStatus(404)->pushStatus(404);
    $checker = app(IgsnPublicationCheckService::class);
    $first = $checker->observe($sample);
    expect($first['reason'])->toBe('datacite_404')->and($checker->apply($sample->id, $first))->toBeTrue()
        ->and($sample->refresh()->igsnMetadata->isRegistered())->toBeTrue();
    $this->travel(2)->minutes();
    $second = $checker->observe($sample);
    expect($second['state'])->toBe('missing')->and($checker->apply($sample->id, $second))->toBeTrue()
        ->and($sample->fresh()->igsnMetadata->registrationOperation())->toBe('register');
});

test('only production and valid run parameters can apply an inventory', function (): void {
    foreach ([['--apply' => true, '--dry-run' => true], ['--resume' => 'invalid'], ['--limit' => 0]] as $options) {
        $this->artisan('igsn:verify-publication', $options)->assertFailed();
    }
    config(['datacite.test_mode' => true]);
    $sample = auditSample();
    LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
    $this->artisan('igsn:verify-publication', ['--apply' => true])->assertFailed();
    (new VerifyIgsnPublicationJob($sample->id))->handle(app(IgsnPublicationCheckService::class));
    Queue::assertNotPushed(VerifyIgsnPublicationJob::class);
    Http::assertNothingSent();
});

test('only authorized reviewers see tokenized sample previews in listings and setup', function (): void {
    $sample = auditSample();
    $page = LandingPage::factory()->draft()->create(['resource_id' => $sample->id]);
    $parent = auditSample('PARENT-42');
    $sample->igsnMetadata->update(['parent_resource_id' => $parent->id]);
    $url = "/resources/{$sample->id}/landing-page";
    $user = User::factory()->curator()->create();
    $this->actingAs($user)->putJson($url.'/review-status', ['landing_page_id' => $page->id, 'enabled' => true])
        ->assertOk()->assertJsonPath('review_status.public_status', 'review');
    $this->get('/igsns?status=review')->assertInertia(fn ($inertia) => $inertia->where('igsns.0.review_url', $page->preview_url));
    $this->getJson("/igsns/{$parent->id}/children")->assertOk()->assertJsonPath('igsns.0.review_url', $page->preview_url);
    $this->actingAs(User::factory()->beginner()->create())->get('/igsns?status=review')
        ->assertInertia(fn ($inertia) => $inertia->where('igsns.0.review_url', null)->where('canSendReviewLinks', false));
    $this->getJson("/igsns/{$parent->id}/children")->assertOk()->assertJsonPath('igsns.0.review_url', null);
    $this->getJson($url)->assertOk()->assertJsonMissingPath('landing_page.preview_url')->assertJsonMissingPath('landing_page.preview_token');
    $this->postJson($url.'/preview', ['template' => 'default_gfz_igsn'])
        ->assertCreated()->assertJsonPath('preview_url', route('landing-page.preview.show', $sample))
        ->assertSessionHas("landing_page_preview.{$sample->id}.template", 'default_gfz_igsn');
    $this->putJson($url.'/review-status', ['landing_page_id' => $page->id, 'enabled' => false])->assertForbidden();
    $this->actingAs($user)->putJson($url.'/review-status', ['landing_page_id' => $page->id, 'enabled' => false])
        ->assertOk()->assertJsonPath('review_status.public_status', 'curation');
    Http::assertNothingSent();
});

test('resuming a completed audit rechecks changed public targets and skips unchanged samples', function (): void {
    $sample = auditSample();
    $page = LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
    $target = $sample->refresh()->igsnPublicationTarget();
    auditSample('second');
    Http::fake([
        'https://api.datacite.org/*sample-42' => Http::response(dataCiteRecord('10.60510/sample-42', 'findable', 'igsn.repo')),
        'https://api.datacite.org/*second' => Http::response(dataCiteRecord('10.60510/second', 'registered', 'igsn.repo')),
        'https://doi.org/*' => Http::response('', 302, ['Location' => $target]),
        $target => Http::response('<h1>Sample 42</h1>', 200, ['Content-Type' => 'text/html', 'X-ERNIE-Resource-Id' => (string) $sample->id]),
    ]);
    $this->artisan('igsn:verify-publication', ['--apply' => true])->assertSuccessful();
    expect($sample->refresh()->publicStatus())->toBe('published');
    $items = DB::table('igsn_publication_audit_items');
    $run = $items->value('run_id');
    $page->unpublish();
    $this->artisan('igsn:verify-publication', ['--apply' => true, '--resume' => $run])->assertSuccessful();
    expect($items->where('resource_id', $sample->id)->value('attempts'))->toBe(2)
        ->and($sample->refresh()->igsnMetadata->publication_check['result'])->toBe('no_public_page')
        ->and($sample->publicStatus())->toBe('review');
    Http::assertSentCount(5);
});

test('a concurrent resume cannot apply an observation after another worker has claimed the checkpoint', function (): void {
    $sample = auditSample();
    Http::fake(function () use ($sample) {
        DB::table('igsn_publication_audit_items')->where('resource_id', $sample->id)->update([
            'attempts' => 1, 'retry_at' => now()->addMinute(),
            'observation' => json_encode(['result' => 'retry', 'reason' => 'resolver_http_503'], JSON_THROW_ON_ERROR),
        ]);

        return Http::response(dataCiteRecord('10.60510/sample-42', 'registered', 'igsn.repo'));
    });
    $this->artisan('igsn:verify-publication', ['--apply' => true])->assertFailed();
    expect($sample->refresh()->igsnMetadata->publication_check)->toBeNull()
        ->and(DB::table('igsn_publication_audit_items')->value('attempts'))->toBe(1);
});

test('a sample removed during verification remains in the inventory as removed on resume', function (): void {
    $sample = auditSample();
    Http::fake(function () use ($sample) {
        $sample->delete();

        return Http::response(dataCiteRecord('10.60510/sample-42', 'registered', 'igsn.repo'));
    });
    $this->artisan('igsn:verify-publication', ['--apply' => true])->assertFailed();
    $items = DB::table('igsn_publication_audit_items');
    $this->travel(2)->minutes();
    $this->artisan('igsn:verify-publication', ['--apply' => true, '--resume' => $items->value('run_id')])->assertSuccessful();
    expect($items->where('observation->result', 'removed')->count())->toBe(1);
    Http::assertSentCount(1);
});

test('an inventory retry waits for its deadline, then finishes on resume', function (): void {
    $sample = auditSample('10.1234/foreign');
    Http::fakeSequence()->push([], 503, ['Retry-After' => '180'])->push([], 404);
    $this->artisan('igsn:verify-publication', ['--apply' => true])->assertFailed();
    $items = DB::table('igsn_publication_audit_items');
    $options = ['--apply' => true, '--resume' => $items->value('run_id')];
    $this->artisan('igsn:verify-publication', $options)->assertFailed();
    expect($sample->fresh()->igsnMetadata->publication_check)->toBeNull()->and($items->value('attempts'))->toBe(1);
    $this->travel(4)->minutes();
    $this->artisan('igsn:verify-publication', $options)->assertSuccessful();
    expect($items->value('attempts'))->toBe(2)->and($items->value('retry_at'))->toBeNull()
        ->and($sample->fresh()->igsnMetadata->publication_check['result'])->toBe('not_findable');
});

test('wrong internal resource identity and a generic public homepage do not establish publication', function (): void {
    $target = 'https://external.example/';
    Http::fake([
        'https://doi.org/*' => Http::response('', 302, ['Location' => $target]),
        $target => Http::response('<h1>Home</h1>', 200, ['Content-Type' => 'text/html', 'X-ERNIE-Resource-Id' => '42']),
    ]);
    $resolver = app(IgsnDoiResolutionService::class);
    expect($resolver->resolve('10.1234/a', $target, 7)['result'])->toBe('wrong_resource')
        ->and($resolver->resolve('10.1234/b', $target)['result'])->toBe('generic_page');
});

test('external landing pages accept reordered object parameters and tracking on redirects', function (): void {
    $reached = 'https://external.example/item?collection=A&utm_source=doi&id=42';
    Http::fake([
        'https://doi.org/*' => Http::response('', 302, ['Location' => $reached]),
        $reached => Http::response('<h1>Sample 42</h1>', 200, ['Content-Type' => 'text/html']),
    ]);
    $resolver = app(IgsnDoiResolutionService::class);
    expect($resolver->resolve('10.1234/42', 'https://external.example/item?id=42&collection=A')['result'])->toBe('published')
        ->and($resolver->resolve('10.1234/42', 'https://external.example/item?id=42&collection=B')['result'])->toBe('wrong_target');
});

test('resolver requests use only curl options Guzzle accepts and abort bodies above 8 MiB', function (): void {
    $limit = 8 * 1024 * 1024;
    Http::fake(function (Request $request, array $options) use ($limit) {
        assertGuzzleAcceptsCurlOptions($options);
        expect($options['curl'])->not->toHaveKey(CURLOPT_MAXFILESIZE_LARGE)
            ->and($options['progress'](0, $limit, 0, 0))->toBeFalse()
            ->and($options['progress'](0, $limit + 1, 0, 0))->toBeTrue()
            ->and($options['progress']($limit + 1, 0, 0, 0))->toBeTrue();

        return Http::response('<h1>Sample</h1>', 200, ['Content-Type' => 'text/html']);
    });

    expect(app(IgsnDoiResolutionService::class)->resolve('10.60510/sample-42', 'https://doi.org/10.60510/sample-42')['result'])
        ->toBe('published');
    Http::assertSentCount(1);
});

test('an unexpected verification failure keeps its cause in the retry observation', function (): void {
    $sample = auditSample();
    LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
    Http::fake([
        'https://api.datacite.org/*' => Http::response(dataCiteRecord('10.60510/sample-42', 'findable', 'igsn.repo')),
        'https://doi.org/*' => fn () => throw new InvalidArgumentException('Passing CURLOPT_X is not supported.'),
    ]);

    $check = app(IgsnPublicationCheckService::class)->observe($sample->refresh());

    expect($check['result'])->toBe('retry')
        ->and($check['reason'])->toBe('verification_unavailable')
        ->and($check['error'])->toBe('InvalidArgumentException: Passing CURLOPT_X is not supported.');
});

test('the resolver honors a host cooldown without requesting another sample', function (): void {
    Http::fake(['https://doi.org/*' => Http::response('', 429, ['Retry-After' => 180])]);
    $resolver = app(IgsnDoiResolutionService::class);
    $this->freezeTime();
    expect($resolver->resolve('10.1234/first', 'https://samples.example/a')['retry_after'])->toBe(180)
        ->and($resolver->resolve('10.1234/second', 'https://samples.example/b')['reason'])->toBe('resolver_cooldown');
    Http::assertSentCount(1);
});

test('the audit recognizes ambiguous and invalid identifiers and reports orphaned physical objects', function (): void {
    $sample = auditSample();
    auditSample('10.60510/sample-42');
    $invalid = auditSample('10273/only-a-handle');
    Resource::factory()->create(['resource_type_id' => $sample->resource_type_id, 'doi' => null]);
    $this->artisan('igsn:verify-publication', ['--apply' => true])->assertSuccessful();
    expect($sample->fresh()->igsnMetadata->publication_check['result'])->toBe('ambiguous_identifier')
        ->and($invalid->fresh()->igsnMetadata->publication_check['result'])->toBe('invalid_identifier')
        ->and(DB::table('igsn_publication_audit_items')->where('observation->result', 'missing_metadata')->count())->toBe(1);
    Http::assertNothingSent();
});

test('publishing a sample queues a production check and its parent registration survives a wrong landing page', function (): void {
    $sample = auditSample();
    LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
    Queue::assertPushed(VerifyIgsnPublicationJob::class, fn ($job) => $job->resourceId === $sample->id && $job->queue === 'datacite');
    Http::fake(['https://api.datacite.org/*' => Http::response(dataCiteRecord('10.60510/sample-42', 'registered', 'igsn.repo'))]);
    (new VerifyIgsnPublicationJob($sample->id))->handle(app(IgsnPublicationCheckService::class));
    expect($sample->refresh()->assignedIgsnDoi())->toBe('10.60510/sample-42')->and($sample->publicStatus())->toBe('curation');
    expect(app(IgsnRegistrationDependenciesService::class)->registeredForPlanning(new Collection([$sample]), false))
        ->toHaveKey($sample->id);
});

test('diagnostic URLs retain object selectors and redact credentials and preview tokens', function (): void {
    expect(IgsnDoiResolutionService::reportUrl('https://db.example/sample?id=24&token=secret#fragment'))->toBe('https://db.example/sample?id=24')
        ->and(IgsnDoiResolutionService::reportUrl('https://db.example/preview/secret'))->toBeNull()
        ->and(IgsnDoiResolutionService::reportUrl('https://person:secret@db.example/sample'))->toBeNull();
});
