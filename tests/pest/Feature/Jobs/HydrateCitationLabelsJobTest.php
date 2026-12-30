<?php

declare(strict_types=1);

use App\Jobs\HydrateCitationLabelsJob;
use App\Models\IdentifierType;
use App\Models\LandingPage;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\SuggestedRelation;
use App\Models\User;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\Citations\CitationLabelHydrationService;
use App\Services\RelationDiscoveryService;
use App\Services\ResourceStorageService;
use Database\Seeders\DescriptionTypeSeeder;
use Database\Seeders\IdentifierTypeSeeder;
use Database\Seeders\RelationTypeSeeder;
use Database\Seeders\ResourceTypeSeeder;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Http\Client\Events\RequestSending;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;

covers(HydrateCitationLabelsJob::class, CitationLabelHydrationService::class);

const SLOW_ARTICLE_DOI = '10.1126/science.169.3946.635';

beforeEach(function (): void {
    $this->seed([TitleTypeSeeder::class, ResourceTypeSeeder::class, IdentifierTypeSeeder::class, RelationTypeSeeder::class, DescriptionTypeSeeder::class]);
    config([
        'queue.default' => 'database',
        'queue.connections.database.after_commit' => false,
        'datacite.citation_labels.exhaustive_retry_delay_ms' => 0,
    ]);
    $this->travelTo(now()->startOfSecond());
    Http::preventStrayRequests();
    $this->agencyAnswers = false;
    Http::fake(['https://doi.org/*' => fn () => $this->agencyAnswers
        ? Http::response(json_decode((string) file_get_contents(base_path('tests/fixtures/citations/ordinary-water.json')), true))
        : Http::failedConnection('cURL error 28: Operation timed out')]);
});

/** @return array<string, mixed> */
function resourceDataWithRelatedWork(string $identifier, string $identifierType = 'DOI', ?string $citationLabel = null): array
{
    return [
        'resourceId' => null,
        'year' => 2026,
        'resourceType' => ResourceType::query()->value('id'),
        'titles' => [['title' => 'Citing dataset', 'titleType' => 'MainTitle']],
        'authors' => [['type' => 'person', 'firstName' => 'Jane', 'lastName' => 'Doe', 'position' => 0]],
        'descriptions' => [['descriptionType' => 'Abstract', 'description' => 'Test abstract.']],
        'relatedIdentifiers' => [[
            'identifier' => $identifier,
            'identifierType' => $identifierType,
            'relationType' => 'IsSupplementTo',
            ...($citationLabel === null ? [] : ['citationLabel' => $citationLabel]),
        ]],
    ];
}

function unlabelledRelatedWork(string $identifier = SLOW_ARTICLE_DOI): RelatedIdentifier
{
    return RelatedIdentifier::query()->create([
        'resource_id' => Resource::factory()->create()->id,
        'identifier' => $identifier,
        'identifier_type_id' => IdentifierType::query()->where('slug', 'DOI')->value('id'),
        'relation_type_id' => RelationType::query()->where('slug', 'IsSupplementTo')->value('id'),
        'position' => 0,
    ]);
}

function workNextCitationLookup(): void
{
    Artisan::call('queue:work', ['connection' => 'database', '--once' => true, '--sleep' => 0, '--tries' => 3]);
}

/** Seconds until the waiting lookup is due, or null when none is waiting. */
function nextCitationLookupIn(): ?int
{
    $availableAt = DB::table('jobs')->value('available_at');

    return $availableAt === null ? null : (int) $availableAt - now()->timestamp;
}

it('loads a citation in the background when the service was too slow during saving', function (): void {
    [$resource] = app(ResourceStorageService::class)->store(resourceDataWithRelatedWork(SLOW_ARTICLE_DOI), User::factory()->create()->id);
    $relatedWork = $resource->relatedIdentifiers()->sole();
    $page = LandingPage::factory()->published()->create(['resource_id' => $resource->id]);
    $renderData = $this->spy(LandingPageRenderDataCacheService::class);
    expect($relatedWork->citation_label)->toBeNull();

    $this->agencyAnswers = true;
    workNextCitationLookup();

    $relatedWork->refresh();
    expect($relatedWork->citation_label)->toContain('Frank, H. S. (1970)')->toContain('The structure of ordinary water')
        ->and(implode('', array_column($relatedWork->citation_label_parts, 'text')))->toBe($relatedWork->citation_label)
        ->and(nextCitationLookupIn())->toBeNull();
    $renderData->shouldHaveReceived('forgetById')->with($page->id);
});

it('keeps the loaded citation when the editor that is still open saves again', function (): void {
    $userId = User::factory()->create()->id;
    $data = resourceDataWithRelatedWork(SLOW_ARTICLE_DOI);
    [$resource] = app(ResourceStorageService::class)->store($data, $userId);
    $this->agencyAnswers = true;
    workNextCitationLookup();
    $relatedWork = $resource->relatedIdentifiers()->sole();

    // The editor still knows the entry without a label, and the service is slow again.
    Cache::flush();
    $this->agencyAnswers = false;
    $data['resourceId'] = $resource->id;
    $data['relatedIdentifiers'][0] += ['id' => $relatedWork->id, 'originalCitationLabelHash' => hash('sha256', '')];
    [$saved] = app(ResourceStorageService::class)->store($data, $userId);

    expect($saved->relatedIdentifiers()->sole())
        ->id->toBe($relatedWork->id)
        ->citation_label->toBe($relatedWork->citation_label)
        ->citation_label_parts->toEqual($relatedWork->citation_label_parts);
});

it('waits longer after every failed attempt and leaves the rest to the nightly run', function (): void {
    $relatedWork = unlabelledRelatedWork();
    HydrateCitationLabelsJob::schedule($relatedWork->resource_id);

    $delays = [];
    while (($delay = nextCitationLookupIn()) !== null) {
        $delays[] = $delay;
        $this->travel($delay)->seconds();
        workNextCitationLookup();
    }

    expect($delays)->toBe([0, 60, 300, 1800])
        ->and(DB::table('failed_jobs')->count())->toBe(0)
        ->and($relatedWork->fresh()->citation_label)->toBeNull();

    $this->agencyAnswers = true;
    $this->artisan('related-identifiers:hydrate-citation-labels')->assertSuccessful();
    expect($relatedWork->fresh()->citation_label)->toContain('The structure of ordinary water');
});

it('starts a new lookup after the previous one has ended', function (): void {
    $relatedWork = unlabelledRelatedWork();
    HydrateCitationLabelsJob::schedule($relatedWork->resource_id);
    HydrateCitationLabelsJob::schedule($relatedWork->resource_id);
    expect(DB::table('jobs')->count())->toBe(1);

    $this->agencyAnswers = true;
    workNextCitationLookup();
    $relatedWork->update(['citation_label' => null]);
    HydrateCitationLabelsJob::schedule($relatedWork->resource_id);

    expect(DB::table('jobs')->count())->toBe(1);
});

it('keeps a label that a curator entered in the meantime', function (): void {
    $relatedWork = unlabelledRelatedWork();
    HydrateCitationLabelsJob::schedule($relatedWork->resource_id);
    $relatedWork->update(['citation_label' => 'Label from the curator']);

    $this->agencyAnswers = true;
    workNextCitationLookup();

    expect($relatedWork->fresh()->citation_label)->toBe('Label from the curator')
        ->and(nextCitationLookupIn())->toBeNull();
    Http::assertNothingSent();
});

it('does not store a citation for an entry that is edited while the lookup is running', function (Closure $edit, ?string $label): void {
    $relatedWork = unlabelledRelatedWork();
    $this->agencyAnswers = true;
    Event::listen(RequestSending::class, fn () => RelatedIdentifier::query()->whereKey($relatedWork->id)->get()->each($edit));
    $hydration = app(CitationLabelHydrationService::class);

    $result = $hydration->hydrate($hydration->pending($relatedWork->resource_id));

    expect($result)->toBe(['updated' => 0, 'unresolved' => 0])
        ->and($relatedWork->fresh()?->citation_label)->toBe($label);
})->with([
    'label entered' => [fn (RelatedIdentifier $row) => $row->update(['citation_label' => 'Label from the curator']), 'Label from the curator'],
    'identifier changed' => [fn (RelatedIdentifier $row) => $row->update(['identifier' => '10.5880/another.dataset']), null],
    'entry removed' => [fn (RelatedIdentifier $row) => $row->delete(), null],
]);

it('does not queue a lookup when nothing can be looked up', function (string $identifier, string $type, ?string $label): void {
    Queue::fake();

    (void) app(ResourceStorageService::class)->store(resourceDataWithRelatedWork($identifier, $type, $label), User::factory()->create()->id);

    Queue::assertNotPushed(HydrateCitationLabelsJob::class);
})->with([
    'existing label' => [SLOW_ARTICLE_DOI, 'DOI', 'Label from the curator'],
    'website' => ['https://example.org/page', 'URL', null],
    'other identifier type' => ['1234/5678', 'Handle', null],
]);

it('does not block the request when there is no queue worker', function (): void {
    config(['queue.default' => 'sync']);
    $relatedWork = unlabelledRelatedWork();

    HydrateCitationLabelsJob::schedule($relatedWork->resource_id);

    Http::assertNothingSent();
});

it('does not queue a lookup for a save that is rolled back', function (): void {
    $relatedWork = unlabelledRelatedWork();

    DB::beginTransaction();
    HydrateCitationLabelsJob::schedule($relatedWork->resource_id);
    DB::rollBack();
    expect(DB::table('jobs')->count())->toBe(0);

    HydrateCitationLabelsJob::schedule($relatedWork->resource_id);
    expect(DB::table('jobs')->count())->toBe(1);
});

it('also looks up the citation of an accepted relation suggestion', function (): void {
    Queue::fake();
    $resource = Resource::factory()->create();
    $suggestion = SuggestedRelation::query()->create([
        'resource_id' => $resource->id,
        'identifier' => SLOW_ARTICLE_DOI,
        'identifier_type_id' => IdentifierType::query()->where('slug', 'DOI')->value('id'),
        'relation_type_id' => RelationType::query()->where('slug', 'IsSupplementTo')->value('id'),
        'source' => 'scholexplorer',
        'source_title' => 'The structure of ordinary water',
        'source_type' => 'journal-article',
        'discovered_at' => now(),
    ]);

    app(RelationDiscoveryService::class)->acceptRelation($suggestion, syncDataCite: false);

    expect($resource->relatedIdentifiers()->sole()->citation_label)->toBeNull();
    Queue::assertPushed(HydrateCitationLabelsJob::class, fn (HydrateCitationLabelsJob $job): bool => $job->resourceId === $resource->id);
});
