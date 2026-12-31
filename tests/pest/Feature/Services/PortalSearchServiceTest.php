<?php

declare(strict_types=1);

use App\Enums\PortalScope;
use App\Models\AlternateIdentifier;
use App\Models\Community;
use App\Models\Description;
use App\Models\GeoLocation;
use App\Models\IdentifierType;
use App\Models\Institution;
use App\Models\LandingPage;
use App\Models\Person;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\ResourceType;
use App\Models\Subject;
use App\Models\Title;
use App\Models\TitleType;
use App\Services\CommunityNameService;
use App\Services\Igsn\IgsnMaterialHierarchyService;
use App\Services\KeywordSuggestionService;
use App\Services\PortalSearchService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use App\Services\Resources\ResourcePartySearchNormalizerService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

covers(PortalSearchService::class);

beforeEach(function () {
    $this->service = app(PortalSearchService::class);
    $this->titleType = TitleType::factory()->create(['name' => 'Main Title', 'slug' => 'main-title']);
});

/**
 * Create a published resource with a title and landing page.
 */
function createPublishedResourceForSearch(string $title, TitleType $titleType, ?ResourceType $resourceType = null): Resource
{
    $resource = Resource::factory()->create(
        $resourceType !== null ? ['resource_type_id' => $resourceType->id] : []
    );

    Title::factory()->create([
        'resource_id' => $resource->id,
        'title_type_id' => $titleType->id,
        'value' => $title,
    ]);

    LandingPage::factory()->create([
        'resource_id' => $resource->id,
        'is_published' => true,
        'published_at' => now(),
    ]);

    return $resource;
}

/**
 * @param  array<int, array{id: string, scheme: string, subject_schemes?: array<int, string>, descendant_ids: array<int, string>, descendant_values: array<int, string>}>  $resolvedNodes
 */
function createPortalSearchServiceWithResolvedThesaurusNodes(array $resolvedNodes): PortalSearchService
{
    return new PortalSearchService(new class($resolvedNodes) extends KeywordSuggestionService
    {
        /**
         * @param  array<int, array{id: string, scheme: string, subject_schemes?: array<int, string>, descendant_ids: array<int, string>, descendant_values: array<int, string>}>  $resolvedNodes
         */
        public function __construct(private array $resolvedNodes) {}

        /**
         * @param  array<int, string>  $selectedNodeIds
         * @return array<int, array{id: string, scheme: string, subject_schemes: array<int, string>, descendant_ids: array<int, string>, descendant_values: array<int, string>}>
         */
        public function resolveSelectedThesaurusNodes(array $selectedNodeIds, ?PortalScope $scope = null): array
        {
            return array_map(
                static fn (array $resolvedNode): array => [
                    ...$resolvedNode,
                    'subject_schemes' => $resolvedNode['subject_schemes'] ?? [$resolvedNode['scheme']],
                ],
                $this->resolvedNodes,
            );
        }
    },
        app(IgsnMaterialHierarchyService::class),
        app(ResourcePartySearchNormalizerService::class),
        app(ResourceListingProjectionRefreshService::class),
    );
}

// =========================================================================
// search()
// =========================================================================

describe('search', function () {
    it('returns only resources with published landing pages', function () {
        // Published resource
        createPublishedResourceForSearch('Published Paper', $this->titleType);

        // Unpublished resource
        $unpublished = Resource::factory()->create();
        Title::factory()->create([
            'resource_id' => $unpublished->id,
            'title_type_id' => $this->titleType->id,
            'value' => 'Unpublished Paper',
        ]);
        LandingPage::factory()->create([
            'resource_id' => $unpublished->id,
            'is_published' => false,
        ]);

        $results = $this->service->search();

        expect($results->total())->toBe(1);
    });

    it('respects per_page parameter', function () {
        for ($i = 0; $i < 5; $i++) {
            createPublishedResourceForSearch("Paper {$i}", $this->titleType);
        }

        $results = $this->service->search(['per_page' => 2]);

        expect($results->perPage())->toBe(2)
            ->and($results->total())->toBe(5);
    });

    it('caps per_page at 50', function () {
        createPublishedResourceForSearch('Single Paper', $this->titleType);

        $results = $this->service->search(['per_page' => 100]);

        expect($results->perPage())->toBe(50);
    });

    it('defaults to 20 per page', function () {
        createPublishedResourceForSearch('Paper', $this->titleType);

        $results = $this->service->search();

        expect($results->perPage())->toBe(20);
    });
});

// =========================================================================
// search with query
// =========================================================================

describe('full-text search', function () {
    it('finds resources by DOI', function () {
        $resource = createPublishedResourceForSearch('Test Paper', $this->titleType);
        $doi = $resource->doi;

        $results = $this->service->search(['query' => $doi]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($resource->id);
    });

    it('finds an IGSN by each identity Handle alias', function (string $query) {
        $resource = createPublishedResourceForSearch('Unrelated sample title', $this->titleType);
        $resource->update(['doi' => '10.60510/unrelated-resource']);
        $identifierType = IdentifierType::query()->create(['slug' => 'IGSN', 'name' => 'IGSN']);
        $relationType = RelationType::query()->create(['slug' => 'IsIdenticalTo', 'name' => 'Is Identical To']);
        RelatedIdentifier::query()->create([
            'resource_id' => $resource->id,
            'identifier_type_id' => $identifierType->id,
            'relation_type_id' => $relationType->id,
            'identifier' => '10273/GFBNO7002EXZ3001',
        ]);

        $results = $this->service->search(['query' => $query]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($resource->id);
    })->with([
        'legacy Handle' => '10273/GFBNO7002EXZ3001',
        'bare IGSN' => 'GFBNO7002EXZ3001',
        'IGSN DOI' => '10.60510/GFBNO7002EXZ3001',
        'Handle resolver URL' => 'https://hdl.handle.net/10273/GFBNO7002EXZ3001',
        'IGSN resolver URL' => 'https://igsn.org/GFBNO7002EXZ3001',
    ]);

    it('finds resources by an exact alternate identifier', function () {
        $resource = createPublishedResourceForSearch('Unrelated sample title', $this->titleType);
        $resource->update(['doi' => '10.60510/unrelated-resource']);
        AlternateIdentifier::query()->create([
            'resource_id' => $resource->id,
            'value' => 'LOCAL-SAMPLE-7002-1-A-083',
            'type' => 'Local sample name',
            'position' => 1,
        ]);

        $results = $this->service->search(['query' => 'local-sample-7002-1-a-083']);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($resource->id);
    });

    it('finds an exact alternate identifier containing whitespace', function () {
        $resource = createPublishedResourceForSearch('Unrelated sample title', $this->titleType);
        $resource->update(['doi' => '10.60510/unrelated-resource']);
        AlternateIdentifier::query()->create([
            'resource_id' => $resource->id,
            'value' => 'Local Sample 7002 A 083',
            'type' => 'Local sample name',
            'position' => 1,
        ]);

        $results = $this->service->search(['query' => 'local sample 7002 a 083']);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($resource->id);
    });

    it('does not treat identifiers from non-identity relations as resource aliases', function () {
        $resource = createPublishedResourceForSearch('Unrelated publication title', $this->titleType);
        $resource->update(['doi' => '10.5880/unrelated-resource']);
        $identifierType = IdentifierType::query()->create(['slug' => 'IGSN', 'name' => 'IGSN']);
        $relationType = RelationType::query()->create(['slug' => 'References', 'name' => 'References']);
        RelatedIdentifier::query()->create([
            'resource_id' => $resource->id,
            'identifier_type_id' => $identifierType->id,
            'relation_type_id' => $relationType->id,
            'identifier' => '10273/GFBCITEDONLY',
        ]);

        expect($this->service->search(['query' => 'GFBCITEDONLY'])->total())->toBe(0);
    });

    it('does not expand an ordinary alphabetic search term into IGSN aliases', function () {
        $resource = createPublishedResourceForSearch('Unrelated publication title', $this->titleType);
        $resource->update(['doi' => '10.5880/unrelated-resource']);
        $identifierType = IdentifierType::query()->create(['slug' => 'IGSN', 'name' => 'IGSN']);
        $relationType = RelationType::query()->create(['slug' => 'IsIdenticalTo', 'name' => 'Is Identical To']);
        RelatedIdentifier::query()->create([
            'resource_id' => $resource->id,
            'identifier_type_id' => $identifierType->id,
            'relation_type_id' => $relationType->id,
            'identifier' => '10273/OCEAN',
        ]);

        expect($this->service->search(['query' => 'ocean'])->total())->toBe(0);
    });

    it('finds resources by title', function () {
        createPublishedResourceForSearch('Seismic Activity Analysis', $this->titleType);
        createPublishedResourceForSearch('Ocean Temperature Data', $this->titleType);

        $results = $this->service->search(['query' => 'Seismic']);

        expect($results->total())->toBe(1);
    });

    it('finds resources that contain all words in any order and distance', function (string $query) {
        $resource = createPublishedResourceForSearch('Duplicate check of a gravity dataset', $this->titleType);
        createPublishedResourceForSearch('Duplicate check of a gravity model', $this->titleType);
        createPublishedResourceForSearch('Gravity dataset', $this->titleType);

        expect(collect($this->service->search(['query' => $query])->items())->pluck('id')->all())
            ->toBe([$resource->id])
            ->and($this->service->count(['query' => $query]))->toBe(1);
    })->with([
        'duplicate dataset',
        'dataset duplicate',
        'dataset  gravity Duplicate',
        '"gravity dataset" duplicate',
        '“check of a gravity dataset”',
    ]);

    it('finds a quoted phrase only if its words are next to each other', function () {
        createPublishedResourceForSearch('Duplicate check of a gravity dataset', $this->titleType);

        expect($this->service->search(['query' => '"duplicate dataset"'])->total())->toBe(0)
            ->and($this->service->search(['query' => '"dataset gravity"'])->total())->toBe(0);
    });

    it('finds words that occur in different fields', function () {
        $resource = createPublishedResourceForSearch('Gravity field of the Alps', $this->titleType);
        $resource->update(['doi' => '10.5880/words.2026.001']);
        createPublishedResourceForSearch('Gravity field of the Andes', $this->titleType);
        Subject::factory()->create(['resource_id' => $resource->id, 'value' => 'Geodesy']);
        ResourceCreator::factory()->forPerson(Person::factory()->create([
            'given_name' => 'Ada', 'family_name' => 'Lovelace',
        ]))->create(['resource_id' => $resource->id]);

        foreach (['Lovelace gravity', 'geodesy Ada Alps', 'gravity https://doi.org/10.5880/words.2026.001'] as $query) {
            expect($this->service->search(['query' => $query])->total())->toBe(1);
        }
        expect($this->service->search(['query' => 'Lovelace Andes'])->total())->toBe(0);
    });

    it('finds % and _ only where they occur in the text', function (string $query) {
        $resource = createPublishedResourceForSearch('Porosity of 40 % in core_7a', $this->titleType);
        createPublishedResourceForSearch('Porosity of 40 percent in core-7a', $this->titleType);
        $filters = ['portal_scope' => PortalScope::DOI->value, 'query' => $query];

        expect(collect($this->service->search($filters)->items())->pluck('id')->all())
            ->toBe([$resource->id])
            ->and($this->service->count($filters))->toBe(1);
    })->with(['%', '_', 'core_7a', '"40 %"']);

    it('treats _ as normal text in every searched field', function (Closure $store) {
        $resource = createPublishedResourceForSearch('First publication', $this->titleType);
        $store($resource, 'core_7a');
        $store(createPublishedResourceForSearch('Second publication', $this->titleType), 'core-7a');

        expect(collect($this->service->search(['query' => 'core_7a'])->items())->pluck('id')->all())
            ->toBe([$resource->id]);
    })->with([
        'DOI' => [fn (Resource $resource, string $value) => $resource->update(['doi' => "10.5880/{$value}"])],
        'title' => [fn (Resource $resource, string $value) => $resource->titles()->update(['value' => $value])],
        'description' => [fn (Resource $resource, string $value) => Description::factory()
            ->create(['resource_id' => $resource->id, 'value' => $value])],
        'creator family name' => [fn (Resource $resource, string $value) => ResourceCreator::factory()
            ->forPerson(Person::factory()->create(['family_name' => $value]))
            ->create(['resource_id' => $resource->id])],
        'creator given name' => [fn (Resource $resource, string $value) => ResourceCreator::factory()
            ->forPerson(Person::factory()->create(['given_name' => $value]))
            ->create(['resource_id' => $resource->id])],
        'creator full name of the resource' => [fn (Resource $resource, string $value) => ResourceCreator::factory()
            ->forPerson()->create(['resource_id' => $resource->id, 'name_snapshot' => $value])],
        'creator given name of the resource' => [fn (Resource $resource, string $value) => ResourceCreator::factory()
            ->forPerson()->create(['resource_id' => $resource->id, 'given_name_snapshot' => $value])],
        'creator family name of the resource' => [fn (Resource $resource, string $value) => ResourceCreator::factory()
            ->forPerson()->create(['resource_id' => $resource->id, 'family_name_snapshot' => $value])],
        'creator institution' => [fn (Resource $resource, string $value) => ResourceCreator::factory()
            ->forInstitution(Institution::factory()->create(['name' => $value]))
            ->create(['resource_id' => $resource->id])],
        'subject' => [fn (Resource $resource, string $value) => Subject::factory()
            ->create(['resource_id' => $resource->id, 'value' => $value])],
    ]);

    it('returns all resources when query is empty', function () {
        createPublishedResourceForSearch('Paper A', $this->titleType);
        createPublishedResourceForSearch('Paper B', $this->titleType);

        $results = $this->service->search(['query' => '']);

        expect($results->total())->toBe(2);
    });

    it('finds resources by creator family name', function () {
        $resource = createPublishedResourceForSearch('Test Paper', $this->titleType);
        $person = Person::factory()->create(['family_name' => 'Mueller', 'given_name' => 'Hans']);
        ResourceCreator::factory()->create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $person->id,
            'position' => 0,
        ]);

        $results = $this->service->search(['query' => 'Mueller']);

        expect($results->total())->toBe(1);
    });

    it('finds and displays a resource-specific creator spelling', function () {
        $resource = createPublishedResourceForSearch('Unrelated publication', $this->titleType);
        $person = Person::factory()->create(['family_name' => 'FormerFamilyName', 'given_name' => 'StaleGlobalGiven']);
        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $resource->id,
            'position' => 0,
            'name_snapshot' => 'Sommer, Philipp S.',
            'given_name_snapshot' => 'Philipp S.',
            'family_name_snapshot' => 'Sommer',
        ]);

        $results = $this->service->search(['query' => 'Philipp S.']);
        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($resource->id);

        $portalResource = $this->service->transformForPortal($results->items()[0]);

        expect($portalResource['creators'])->toBe([[
            'name' => 'Sommer',
            'givenName' => 'Philipp S.',
        ]])
            ->and($this->service->search(['query' => 'StaleGlobalGiven'])->total())->toBe(0)
            ->and($this->service->search(['query' => 'FormerFamilyName'])->total())->toBe(0);
    });

    it('finds resources by institution name', function () {
        $resource = createPublishedResourceForSearch('Test Paper', $this->titleType);
        $institution = Institution::factory()->create(['name' => 'GFZ Potsdam']);
        ResourceCreator::factory()->create([
            'resource_id' => $resource->id,
            'creatorable_type' => Institution::class,
            'creatorable_id' => $institution->id,
            'position' => 0,
        ]);

        $results = $this->service->search(['query' => 'GFZ Potsdam']);

        expect($results->total())->toBe(1);
    });

    it('finds DOI resources by normalized contributor person names', function (string $search): void {
        $resource = createPublishedResourceForSearch('Unrelated publication', $this->titleType);
        $person = Person::factory()->create(['given_name' => 'Peter', 'family_name' => 'Hans']);
        ResourceContributor::factory()->forPerson($person)->create([
            'resource_id' => $resource->id,
            'position' => 0,
        ]);

        $results = $this->service->search([
            'portal_scope' => PortalScope::DOI->value,
            'query' => $search,
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($resource->id);
    })->with(['Hans', 'Hans Peter', 'Peter Hans', 'HansPeter', 'hANS, pETER']);

    it('finds compact resource-specific creator names and contributor institutions in the DOI portal', function (): void {
        $creatorResource = createPublishedResourceForSearch('Creator snapshot publication', $this->titleType);
        $person = Person::factory()->create(['given_name' => 'Stale', 'family_name' => 'Global']);
        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $creatorResource->id,
            'name_snapshot' => 'Sommer, Philipp S.',
            'given_name_snapshot' => 'Philipp S.',
            'family_name_snapshot' => 'Sommer',
        ]);

        $institutionResource = createPublishedResourceForSearch('Institution publication', $this->titleType);
        $institution = Institution::factory()->create(['name' => 'GFZ Data Services']);
        ResourceContributor::factory()->forInstitution($institution)->create([
            'resource_id' => $institutionResource->id,
        ]);

        $snapshotResults = $this->service->search([
            'portal_scope' => PortalScope::DOI->value,
            'query' => 'SommerPhilippS',
        ]);
        $institutionResults = $this->service->search([
            'portal_scope' => PortalScope::DOI->value,
            'query' => 'DataServices',
        ]);

        expect($snapshotResults->total())->toBe(1)
            ->and($snapshotResults->items()[0]->id)->toBe($creatorResource->id)
            ->and($institutionResults->total())->toBe(1)
            ->and($institutionResults->items()[0]->id)->toBe($institutionResource->id);
    });

    it('does not use party emails or typo correction in the DOI portal', function (string $search): void {
        $resource = createPublishedResourceForSearch('Unrelated publication', $this->titleType);
        $person = Person::factory()->create(['given_name' => 'Peter', 'family_name' => 'Hans']);
        ResourceContributor::factory()->forPerson($person)->create([
            'resource_id' => $resource->id,
            'email' => 'hidden-person@example.test',
        ]);

        $results = $this->service->search([
            'portal_scope' => PortalScope::DOI->value,
            'query' => $search,
        ]);

        expect($results->total())->toBe(0);
    })->with(['hidden-person', 'hidden-person@example.test', 'Hnas']);

    it('finds contributor names in the IGSN portal', function (): void {
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'Physical Object',
            'slug' => PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE,
        ]);
        $resource = createPublishedResourceForSearch('Unrelated sample', $this->titleType, $physicalObjectType);
        $person = Person::factory()->create(['given_name' => 'Iggy', 'family_name' => 'Contributor']);
        ResourceContributor::factory()->forPerson($person)->create(['resource_id' => $resource->id]);

        $results = $this->service->search([
            'portal_scope' => PortalScope::IGSN->value,
            'query' => 'Iggy Contributor',
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($resource->id);
    });

    it('finds resources by subject value', function () {
        $resource = createPublishedResourceForSearch('Seismic Paper', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $resource->id,
            'value' => 'Volcanology',
        ]);

        // Resource without matching subject
        createPublishedResourceForSearch('Other Paper', $this->titleType);

        $results = $this->service->search(['query' => 'Volcanology']);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($resource->id);
    });

    it('finds resources by partial subject value', function () {
        $resource = createPublishedResourceForSearch('Test Paper', $this->titleType);
        Subject::factory()->gcmd()->create([
            'resource_id' => $resource->id,
            'value' => 'EARTH SCIENCE > ATMOSPHERE > ATMOSPHERIC CHEMISTRY',
        ]);

        $results = $this->service->search(['query' => 'ATMOSPHERIC']);

        expect($results->total())->toBe(1);
    });

    it('finds resources by MSL keyword value', function () {
        $resource = createPublishedResourceForSearch('Rock Paper', $this->titleType);
        Subject::factory()->msl()->create([
            'resource_id' => $resource->id,
            'value' => 'Geochemistry',
        ]);

        $results = $this->service->search(['query' => 'Geochemistry']);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($resource->id);
    });
});

// =========================================================================
// keyword filtering
// =========================================================================

describe('keyword filtering', function () {
    it('filters resources by a single keyword', function () {
        $matching = createPublishedResourceForSearch('Matching Paper', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $matching->id,
            'value' => 'Seismology',
        ]);

        $nonMatching = createPublishedResourceForSearch('Other Paper', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $nonMatching->id,
            'value' => 'Geology',
        ]);

        $results = $this->service->search(['keywords' => ['Seismology']]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matching->id);
    });

    it('applies AND logic for multiple keywords', function () {
        // Resource with both keywords
        $both = createPublishedResourceForSearch('Both Keywords', $this->titleType);
        Subject::factory()->create(['resource_id' => $both->id, 'value' => 'Seismology']);
        Subject::factory()->create(['resource_id' => $both->id, 'value' => 'Geology']);

        // Resource with only one keyword
        $oneOnly = createPublishedResourceForSearch('One Keyword', $this->titleType);
        Subject::factory()->create(['resource_id' => $oneOnly->id, 'value' => 'Seismology']);

        $results = $this->service->search(['keywords' => ['Seismology', 'Geology']]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($both->id);
    });

    it('returns all resources when keywords is empty', function () {
        createPublishedResourceForSearch('Paper A', $this->titleType);
        createPublishedResourceForSearch('Paper B', $this->titleType);

        $results = $this->service->search(['keywords' => []]);

        expect($results->total())->toBe(2);
    });

    it('returns all resources when keywords is null', function () {
        createPublishedResourceForSearch('Paper A', $this->titleType);
        createPublishedResourceForSearch('Paper B', $this->titleType);

        $results = $this->service->search(['keywords' => null]);

        expect($results->total())->toBe(2);
    });

    it('ignores empty string keywords', function () {
        createPublishedResourceForSearch('Paper A', $this->titleType);
        createPublishedResourceForSearch('Paper B', $this->titleType);

        $results = $this->service->search(['keywords' => ['', '  ']]);

        expect($results->total())->toBe(2);
    });

    it('treats empty subject schemes as free-text keywords', function () {
        $matching = createPublishedResourceForSearch('Matching Paper', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $matching->id,
            'value' => 'Seismology',
            'subject_scheme' => '',
        ]);

        $controlledOnly = createPublishedResourceForSearch('Controlled Paper', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $controlledOnly->id,
            'value' => 'Seismology',
            'subject_scheme' => 'Science Keywords',
        ]);

        $results = $this->service->search(['free_keywords' => ['Seismology']]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matching->id);
    });

    it('combines keyword filter with text search', function () {
        // Resource matching both query and keyword
        $matching = createPublishedResourceForSearch('Seismic Activity', $this->titleType);
        Subject::factory()->create(['resource_id' => $matching->id, 'value' => 'Volcanology']);

        // Resource matching only query
        createPublishedResourceForSearch('Seismic Data', $this->titleType);

        // Resource matching only keyword
        $keywordOnly = createPublishedResourceForSearch('Other Paper', $this->titleType);
        Subject::factory()->create(['resource_id' => $keywordOnly->id, 'value' => 'Volcanology']);

        $results = $this->service->search([
            'query' => 'Seismic',
            'keywords' => ['Volcanology'],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matching->id);
    });
});

// =========================================================================
// Type filtering
// =========================================================================

describe('type filtering', function () {
    it('returns all types when filter is empty array', function () {
        $datasetType = ResourceType::factory()->create([
            'name' => 'Dataset', 'slug' => 'dataset',
        ]);
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'PhysicalObject', 'slug' => 'physical-object',
        ]);

        createPublishedResourceForSearch('DOI Paper', $this->titleType, $datasetType);
        createPublishedResourceForSearch('IGSN Sample', $this->titleType, $physicalObjectType);

        $results = $this->service->search(['type' => []]);

        expect($results->total())->toBe(2);
    });

    it('filters by PhysicalObject slug', function () {
        $datasetType = ResourceType::factory()->create([
            'name' => 'Dataset', 'slug' => 'dataset',
        ]);
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'PhysicalObject', 'slug' => 'physical-object',
        ]);

        createPublishedResourceForSearch('DOI Paper', $this->titleType, $datasetType);
        createPublishedResourceForSearch('IGSN Sample', $this->titleType, $physicalObjectType);

        $results = $this->service->search(['type' => ['physical-object']]);

        expect($results->total())->toBe(1);
    });

    it('filters by Dataset slug', function () {
        $datasetType = ResourceType::factory()->create([
            'name' => 'Dataset', 'slug' => 'dataset',
        ]);
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'PhysicalObject', 'slug' => 'physical-object',
        ]);

        createPublishedResourceForSearch('DOI Paper', $this->titleType, $datasetType);
        createPublishedResourceForSearch('IGSN Sample', $this->titleType, $physicalObjectType);

        $results = $this->service->search(['type' => ['dataset']]);

        expect($results->total())->toBe(1);
    });

    it('filters by multiple slugs', function () {
        $datasetType = ResourceType::factory()->create([
            'name' => 'Dataset', 'slug' => 'dataset',
        ]);
        $softwareType = ResourceType::factory()->create([
            'name' => 'Software', 'slug' => 'software',
        ]);
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'PhysicalObject', 'slug' => 'physical-object',
        ]);

        createPublishedResourceForSearch('Paper', $this->titleType, $datasetType);
        createPublishedResourceForSearch('App', $this->titleType, $softwareType);
        createPublishedResourceForSearch('Sample', $this->titleType, $physicalObjectType);

        $results = $this->service->search(['type' => ['dataset', 'software']]);

        expect($results->total())->toBe(2);
    });

    it('supports the legacy doi type string and keeps untyped resources', function () {
        $datasetType = ResourceType::factory()->create([
            'name' => 'Dataset', 'slug' => 'dataset',
        ]);
        $softwareType = ResourceType::factory()->create([
            'name' => 'Software', 'slug' => 'software',
        ]);
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'PhysicalObject', 'slug' => 'physical-object',
        ]);

        $dataset = createPublishedResourceForSearch('Dataset DOI', $this->titleType, $datasetType);
        $software = createPublishedResourceForSearch('Software DOI', $this->titleType, $softwareType);
        $untyped = createPublishedResourceForSearch('Untyped DOI', $this->titleType);
        createPublishedResourceForSearch('IGSN Sample', $this->titleType, $physicalObjectType);

        $results = $this->service->search(['type' => 'doi']);

        expect($results->total())->toBe(3)
            ->and(array_map(static fn (Resource $resource): int => $resource->id, $results->items()))
            ->toEqualCanonicalizing([$dataset->id, $software->id, $untyped->id]);
    });

    it('supports the legacy igsn type string', function () {
        $datasetType = ResourceType::factory()->create([
            'name' => 'Dataset', 'slug' => 'dataset',
        ]);
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'PhysicalObject', 'slug' => 'physical-object',
        ]);

        createPublishedResourceForSearch('Dataset DOI', $this->titleType, $datasetType);
        $igsn = createPublishedResourceForSearch('IGSN Sample', $this->titleType, $physicalObjectType);

        $results = $this->service->search(['type' => 'igsn']);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($igsn->id);
    });
});

describe('legacy type mapping', function () {
    it('maps legacy values to the expected resource type filters', function () {
        ResourceType::factory()->create([
            'name' => 'Dataset', 'slug' => 'dataset',
        ]);
        ResourceType::factory()->create([
            'name' => 'Software', 'slug' => 'software',
        ]);
        ResourceType::factory()->create([
            'name' => 'PhysicalObject', 'slug' => 'physical-object',
        ]);

        expect(PortalSearchService::mapLegacyTypeValue(''))->toBeNull();
        expect(PortalSearchService::mapLegacyTypeValue('all'))->toBeNull();
        expect(PortalSearchService::mapLegacyTypeValue('igsn'))->toBe(['physical-object']);
        expect(PortalSearchService::mapLegacyTypeValue('custom-type'))->toBe(['custom-type']);
        expect(PortalSearchService::mapLegacyTypeValue('doi'))
            ->toEqualCanonicalizing(['dataset', 'software']);
    });
});

describe('thesaurus keyword filtering edge cases', function () {
    it('matches thesaurus keywords by value when resolved descendants have no ids', function () {
        $matching = createPublishedResourceForSearch('Controlled GNSS', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $matching->id,
            'value' => 'GNSS',
            'subject_scheme' => 'Science Keywords',
            'value_uri' => null,
        ]);

        createPublishedResourceForSearch('Unrelated Resource', $this->titleType);

        $service = createPortalSearchServiceWithResolvedThesaurusNodes([[
            'id' => 'science-earth',
            'scheme' => 'Science Keywords',
            'descendant_ids' => [],
            'descendant_values' => ['GNSS'],
        ]]);

        $results = $service->search(['thesaurus_keywords' => ['science-earth']]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matching->id);
    });

    it('matches thesaurus keywords stored as breadcrumb paths when resolved descendants have no ids', function () {
        $matching = createPublishedResourceForSearch('Controlled Seismology', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $matching->id,
            'value' => 'EARTH SCIENCE > SOLID EARTH > SEISMOLOGY',
            'subject_scheme' => 'GCMD Science Keywords',
            'value_uri' => null,
        ]);

        createPublishedResourceForSearch('Unrelated Resource', $this->titleType);

        $service = createPortalSearchServiceWithResolvedThesaurusNodes([[
            'id' => 'science-solid-earth',
            'scheme' => 'Science Keywords',
            'subject_schemes' => ['Science Keywords', 'GCMD Science Keywords'],
            'descendant_ids' => [],
            'descendant_values' => [
                'EARTH SCIENCE > SOLID EARTH',
                'SOLID EARTH',
                'EARTH SCIENCE > SOLID EARTH > SEISMOLOGY',
                'SOLID EARTH > SEISMOLOGY',
                'SEISMOLOGY',
            ],
        ]]);

        $results = $service->search(['thesaurus_keywords' => ['science-solid-earth']]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matching->id);
    });

    it('matches thesaurus keywords when stored values use different casing and separator spacing', function () {
        $matching = createPublishedResourceForSearch('Normalized Breadcrumb Path', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $matching->id,
            'value' => '  earth science> solid   earth > seismology  ',
            'subject_scheme' => 'Science Keywords',
            'value_uri' => null,
        ]);

        createPublishedResourceForSearch('Unrelated Resource', $this->titleType);

        $service = createPortalSearchServiceWithResolvedThesaurusNodes([[
            'id' => 'science-solid-earth',
            'scheme' => 'Science Keywords',
            'subject_schemes' => ['Science Keywords'],
            'descendant_ids' => [],
            'descendant_values' => [
                'EARTH SCIENCE > SOLID EARTH > SEISMOLOGY',
            ],
        ]]);

        $results = $service->search(['thesaurus_keywords' => ['science-solid-earth']]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matching->id);
    });

    it('matches thesaurus keywords when stored schemes normalize to the selected scheme', function () {
        $matching = createPublishedResourceForSearch('Normalized Scheme Alias', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $matching->id,
            'value' => 'GNSS',
            'subject_scheme' => ' NASA/GCMD Earth Science Keywords  ',
            'value_uri' => null,
        ]);

        createPublishedResourceForSearch('Unrelated Resource', $this->titleType);

        $service = createPortalSearchServiceWithResolvedThesaurusNodes([[
            'id' => 'science-earth',
            'scheme' => 'Science Keywords',
            'subject_schemes' => ['Science Keywords'],
            'descendant_ids' => [],
            'descendant_values' => ['GNSS'],
        ]]);

        $results = $service->search(['thesaurus_keywords' => ['science-earth']]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matching->id);
    });

    it('does not match duplicate labels via fallback when a different value uri is stored', function () {
        $uriMatch = createPublishedResourceForSearch('URI Match', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $uriMatch->id,
            'value' => 'GNSS',
            'subject_scheme' => 'Science Keywords',
            'value_uri' => 'science-gnss',
        ]);

        $uriLessFallback = createPublishedResourceForSearch('URI-less Fallback Match', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $uriLessFallback->id,
            'value' => 'GNSS',
            'subject_scheme' => 'Science Keywords',
            'value_uri' => null,
        ]);

        $differentUri = createPublishedResourceForSearch('Different URI Duplicate Label', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $differentUri->id,
            'value' => 'GNSS',
            'subject_scheme' => 'Science Keywords',
            'value_uri' => 'science-other-gnss',
        ]);

        $service = createPortalSearchServiceWithResolvedThesaurusNodes([[
            'id' => 'science-earth',
            'scheme' => 'Science Keywords',
            'subject_schemes' => ['Science Keywords'],
            'descendant_ids' => ['science-gnss'],
            'descendant_values' => ['GNSS'],
        ]]);

        $results = $service->search(['thesaurus_keywords' => ['science-earth']]);
        $resultIds = array_map(static fn (Resource $resource): int => $resource->id, $results->items());

        expect($resultIds)->toEqualCanonicalizing([$uriMatch->id, $uriLessFallback->id])
            ->and($resultIds)->not->toContain($differentUri->id);
    });

    it('matches a legacy MSL URI through the current node value without aliasing other URIs', function () {
        $matching = createPublishedResourceForSearch('Legacy MSL URI alias', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $matching->id,
            'value' => 'granite',
            'subject_scheme' => 'EPOS WP16 Analogue Material',
            'value_uri' => 'http://epos/WP16Vocabulary/AnalogueMaterial/Rock/Granite',
        ]);

        $differentUri = createPublishedResourceForSearch('Current MSL different URI', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $differentUri->id,
            'value' => 'granite',
            'subject_scheme' => 'EPOS MSL vocabulary',
            'value_uri' => 'https://example.test/msl/different-granite',
        ]);

        $differentLegacyCategory = createPublishedResourceForSearch('Different legacy MSL category', $this->titleType);
        Subject::factory()->create([
            'resource_id' => $differentLegacyCategory->id,
            'value' => 'granite',
            'subject_scheme' => 'EPOS WP16 Rock Physics Material',
            'value_uri' => 'http://epos/WP16Vocabulary/RockPhysicsMaterial/Rock/Granite',
        ]);

        $service = createPortalSearchServiceWithResolvedThesaurusNodes([[
            'id' => 'https://epos-msl.uu.nl/voc/materials/1.3/igneous_rock_-_intrusive-acidic_intrusive-granite',
            'scheme' => 'EPOS MSL vocabulary',
            'subject_schemes' => [
                'EPOS MSL vocabulary',
                'EPOS WP16 Analogue Material',
                'EPOS WP16 Rock Physics Material',
            ],
            'descendant_ids' => ['https://epos-msl.uu.nl/voc/materials/1.3/igneous_rock_-_intrusive-acidic_intrusive-granite'],
            'descendant_values' => ['Material > igneous rock > granite', 'granite'],
        ]]);

        $results = $service->search(['thesaurus_keywords' => [
            'https://epos-msl.uu.nl/voc/materials/1.3/igneous_rock_-_intrusive-acidic_intrusive-granite',
        ]]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matching->id)
            ->and($results->items()[0]->id)->not->toBe($differentLegacyCategory->id);
    });

    it('returns no results when a resolved thesaurus node has no matchable descendants', function () {
        createPublishedResourceForSearch('Published Resource', $this->titleType);

        $service = createPortalSearchServiceWithResolvedThesaurusNodes([[
            'id' => 'science-empty',
            'scheme' => 'Science Keywords',
            'descendant_ids' => [],
            'descendant_values' => [],
        ]]);

        $results = $service->search(['thesaurus_keywords' => ['science-empty']]);

        expect($results->total())->toBe(0);
    });
});

// =========================================================================
// transformForPortal()
// =========================================================================

describe('transformForPortal', function () {
    it('returns expected structure', function () {
        $resource = createPublishedResourceForSearch('My Seismic Data', $this->titleType);
        $resource->load(['titles.titleType', 'creators.creatorable', 'resourceType', 'geoLocations', 'landingPage']);

        $result = $this->service->transformForPortal($resource);

        expect($result)
            ->toBeArray()
            ->toHaveKeys([
                'id',
                'doi',
                'title',
                'creators',
                'year',
                'resourceType',
                'isIgsn',
                'geoLocations',
                'landingPageUrl',
            ])
            ->and($result['title'])->toBe('My Seismic Data')
            ->and($result['isIgsn'])->toBeFalse();
    });

    it('returns "Untitled" when no titles exist', function () {
        $resource = Resource::factory()->create();
        $resource->load(['titles.titleType', 'creators.creatorable', 'resourceType', 'geoLocations', 'landingPage']);

        $result = $this->service->transformForPortal($resource);

        expect($result['title'])->toBe('Untitled');
    });

    it('marks PhysicalObject as IGSN', function () {
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'PhysicalObject', 'slug' => 'physical-object',
        ]);

        $resource = createPublishedResourceForSearch('Rock Sample', $this->titleType, $physicalObjectType);
        $resource->load(['titles.titleType', 'creators.creatorable', 'resourceType', 'geoLocations', 'landingPage']);

        $result = $this->service->transformForPortal($resource);

        expect($result['isIgsn'])->toBeTrue()
            ->and($result['resourceTypeSlug'])->toBe('physical-object');
    });

    it('omits global-only coverage from portal geo locations', function () {
        $resource = createPublishedResourceForSearch('Global Dataset', $this->titleType);
        GeoLocation::factory()->withBox(-180, 180, -90, 90)->create([
            'resource_id' => $resource->id,
        ]);
        $resource->load(['titles.titleType', 'creators.creatorable', 'resourceType', 'geoLocations', 'landingPage']);

        $result = $this->service->transformForPortal($resource);

        expect($result['geoLocations'])->toBeEmpty();
    });

    it('keeps local portal geo locations when global coverage is mixed with local coverage', function () {
        $resource = createPublishedResourceForSearch('Mixed Coverage Dataset', $this->titleType);
        GeoLocation::factory()->withBox(-180, 180, -90, 90)->create([
            'resource_id' => $resource->id,
        ]);
        GeoLocation::factory()->withPoint(13.0661, 52.3806)->create([
            'resource_id' => $resource->id,
        ]);
        GeoLocation::factory()->withBox(5.87, 15.04, 47.27, 55.06)->create([
            'resource_id' => $resource->id,
        ]);
        $resource->load(['titles.titleType', 'creators.creatorable', 'resourceType', 'geoLocations', 'landingPage']);

        $result = $this->service->transformForPortal($resource);

        expect($result['geoLocations'])
            ->toHaveCount(2)
            ->and(array_column($result['geoLocations'], 'type'))
            ->toEqualCanonicalizing(['point', 'box']);
    });

    it('does not cast incomplete legacy boxes to portal bounds', function () {
        $resource = createPublishedResourceForSearch('Incomplete Box Dataset', $this->titleType);
        GeoLocation::create([
            'resource_id' => $resource->id,
            'west_bound_longitude' => 13.0,
        ]);
        $resource->load(['titles.titleType', 'creators.creatorable', 'resourceType', 'geoLocations', 'landingPage']);

        $result = $this->service->transformForPortal($resource);

        expect($result['geoLocations'])
            ->toHaveCount(1)
            ->and($result['geoLocations'][0]['type'])->toBe('unknown')
            ->and($result['geoLocations'][0]['bounds'])->toBeNull();
    });
});

// =========================================================================
// Spatial bounds filtering
// =========================================================================

describe('bounds filtering', function () {
    it('filters resources by point within bounding box', function () {
        $inside = createPublishedResourceForSearch('Inside Berlin', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $inside->id,
            'point_latitude' => 52.52,
            'point_longitude' => 13.405,
        ]);

        $outside = createPublishedResourceForSearch('Outside Rio', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $outside->id,
            'point_latitude' => -22.9,
            'point_longitude' => -43.2,
        ]);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($inside->id);
    });

    it('filters resources by bounding box overlap', function () {
        $overlapping = createPublishedResourceForSearch('Overlapping', $this->titleType);
        GeoLocation::factory()->withBox(
            west: 12.0, east: 14.0, south: 51.0, north: 53.0
        )->create([
            'resource_id' => $overlapping->id,
        ]);

        $nonOverlapping = createPublishedResourceForSearch('Non-overlapping', $this->titleType);
        GeoLocation::factory()->withBox(
            west: -50.0, east: -40.0, south: -30.0, north: -20.0
        )->create([
            'resource_id' => $nonOverlapping->id,
        ]);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($overlapping->id);
    });

    it('returns all resources when bounds is null', function () {
        $resource1 = createPublishedResourceForSearch('Paper A', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $resource1->id,
            'point_latitude' => 52.5,
            'point_longitude' => 13.4,
        ]);

        $resource2 = createPublishedResourceForSearch('Paper B', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $resource2->id,
            'point_latitude' => -22.9,
            'point_longitude' => -43.2,
        ]);

        $results = $this->service->search(['bounds' => null]);

        expect($results->total())->toBe(2);
    });

    it('includes resources with partially overlapping bounding boxes', function () {
        // Resource bbox that partially overlaps with search bounds
        $partial = createPublishedResourceForSearch('Partial Overlap', $this->titleType);
        GeoLocation::factory()->withBox(
            west: 10.0, east: 12.5, south: 49.0, north: 51.0
        )->create([
            'resource_id' => $partial->id,
        ]);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(1);
    });

    it('excludes resources with no geo locations when bounds filter is active', function () {
        // Resource WITH geo but outside bounds
        $withGeo = createPublishedResourceForSearch('Has Geo', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $withGeo->id,
            'point_latitude' => -50.0,
            'point_longitude' => -50.0,
        ]);

        // Resource WITHOUT any geo
        createPublishedResourceForSearch('No Geo', $this->titleType);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(0);
    });

    it('handles anti-meridian crossing for points', function () {
        // Point in the Pacific (east of anti-meridian)
        $pacific = createPublishedResourceForSearch('Pacific Island', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $pacific->id,
            'point_latitude' => 0.0,
            'point_longitude' => 175.0,
        ]);

        // Point in Europe (should be excluded)
        $europe = createPublishedResourceForSearch('Europe', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $europe->id,
            'point_latitude' => 52.0,
            'point_longitude' => 13.0,
        ]);

        // Anti-meridian crossing bbox: west=170, east=-170 (wraps around)
        $results = $this->service->search([
            'bounds' => ['north' => 10.0, 'south' => -10.0, 'east' => -170.0, 'west' => 170.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($pacific->id);
    });

    it('handles anti-meridian crossing for bounding boxes', function () {
        // Bounding box in western Pacific (does NOT itself cross anti-meridian)
        $pacific = createPublishedResourceForSearch('Pacific Region', $this->titleType);
        GeoLocation::factory()->withBox(
            west: 172.0, east: 178.0, south: -5.0, north: 5.0
        )->create([
            'resource_id' => $pacific->id,
        ]);

        // Bounding box in Atlantic (should be excluded)
        $atlantic = createPublishedResourceForSearch('Atlantic Region', $this->titleType);
        GeoLocation::factory()->withBox(
            west: -30.0, east: -20.0, south: 10.0, north: 20.0
        )->create([
            'resource_id' => $atlantic->id,
        ]);

        // Search bbox crossing anti-meridian
        $results = $this->service->search([
            'bounds' => ['north' => 10.0, 'south' => -10.0, 'east' => -165.0, 'west' => 165.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($pacific->id);
    });

    it('handles stored bounding box crossing anti-meridian', function () {
        // Stored bounding box that crosses anti-meridian (west=170, east=-170)
        $crossingBox = createPublishedResourceForSearch('Fiji Region', $this->titleType);
        GeoLocation::factory()->withBox(
            west: 170.0, east: -170.0, south: -20.0, north: -10.0
        )->create([
            'resource_id' => $crossingBox->id,
        ]);

        // Normal box in Europe (should be excluded)
        $europe = createPublishedResourceForSearch('Europe Region', $this->titleType);
        GeoLocation::factory()->withBox(
            west: 10.0, east: 15.0, south: 50.0, north: 55.0
        )->create([
            'resource_id' => $europe->id,
        ]);

        // Search with a normal bbox in the Pacific that overlaps the stored crossing box
        $results = $this->service->search([
            'bounds' => ['north' => -5.0, 'south' => -25.0, 'east' => 175.0, 'west' => 165.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($crossingBox->id);
    });

    it('handles both search and stored box crossing anti-meridian', function () {
        // Stored bounding box that crosses anti-meridian
        $crossingBox = createPublishedResourceForSearch('Pacific Crossing', $this->titleType);
        GeoLocation::factory()->withBox(
            west: 170.0, east: -170.0, south: -10.0, north: 10.0
        )->create([
            'resource_id' => $crossingBox->id,
        ]);

        // Search also crossing anti-meridian
        $results = $this->service->search([
            'bounds' => ['north' => 15.0, 'south' => -15.0, 'east' => -165.0, 'west' => 165.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($crossingBox->id);
    });

    it('combines bounds filter with text search', function () {
        $matchingBoth = createPublishedResourceForSearch('Seismic Berlin Data', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $matchingBoth->id,
            'point_latitude' => 52.52,
            'point_longitude' => 13.405,
        ]);

        $matchingTextOnly = createPublishedResourceForSearch('Seismic Tokyo Data', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $matchingTextOnly->id,
            'point_latitude' => 35.68,
            'point_longitude' => 139.69,
        ]);

        $results = $this->service->search([
            'query' => 'Seismic',
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matchingBoth->id);
    });

    it('combines bounds filter with keyword filter', function () {
        $matchingBoth = createPublishedResourceForSearch('Paper A', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $matchingBoth->id,
            'point_latitude' => 52.52,
            'point_longitude' => 13.405,
        ]);
        Subject::factory()->create(['resource_id' => $matchingBoth->id, 'value' => 'Seismology']);

        $matchingGeoOnly = createPublishedResourceForSearch('Paper B', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $matchingGeoOnly->id,
            'point_latitude' => 52.0,
            'point_longitude' => 13.0,
        ]);

        $results = $this->service->search([
            'keywords' => ['Seismology'],
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matchingBoth->id);
    });

    it('matches resource with multiple geo locations if any one intersects', function () {
        $resource = createPublishedResourceForSearch('Multi Geo', $this->titleType);

        // One geo location outside bounds
        GeoLocation::factory()->create([
            'resource_id' => $resource->id,
            'point_latitude' => -40.0,
            'point_longitude' => -60.0,
        ]);

        // Another geo location inside bounds
        GeoLocation::factory()->create([
            'resource_id' => $resource->id,
            'point_latitude' => 52.5,
            'point_longitude' => 13.4,
        ]);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(1);
    });

    it('matches point on boundary edge', function () {
        $resource = createPublishedResourceForSearch('Edge Point', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $resource->id,
            'point_latitude' => 50.0,
            'point_longitude' => 11.0,
        ]);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(1);
    });

    it('matches polygon with only polygon_points via bbox overlap', function () {
        // Polygon without in_polygon_point — vertices span into the search area
        $polygon = createPublishedResourceForSearch('Polygon Only', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $polygon->id,
            'polygon_points' => [
                ['latitude' => 51.0, 'longitude' => 12.0],
                ['latitude' => 53.0, 'longitude' => 12.0],
                ['latitude' => 53.0, 'longitude' => 14.0],
                ['latitude' => 51.0, 'longitude' => 14.0],
                ['latitude' => 51.0, 'longitude' => 12.0],
            ],
            'in_polygon_point_latitude' => null,
            'in_polygon_point_longitude' => null,
        ]);

        // Polygon outside search bounds
        $outside = createPublishedResourceForSearch('Polygon Outside', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $outside->id,
            'polygon_points' => [
                ['latitude' => -30.0, 'longitude' => -50.0],
                ['latitude' => -28.0, 'longitude' => -50.0],
                ['latitude' => -28.0, 'longitude' => -48.0],
                ['latitude' => -30.0, 'longitude' => -48.0],
                ['latitude' => -30.0, 'longitude' => -50.0],
            ],
            'in_polygon_point_latitude' => null,
            'in_polygon_point_longitude' => null,
        ]);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($polygon->id);
    });

    it('matches polygon via bbox overlap even when in_polygon_point is outside bounds', function () {
        // Polygon whose representative point is outside search bounds but
        // whose vertex bounding box still overlaps the search area.
        $polygon = createPublishedResourceForSearch('Polygon InPoint Outside', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $polygon->id,
            'polygon_points' => [
                ['latitude' => 49.0, 'longitude' => 12.0],
                ['latitude' => 51.0, 'longitude' => 12.0],
                ['latitude' => 51.0, 'longitude' => 14.0],
                ['latitude' => 49.0, 'longitude' => 14.0],
                ['latitude' => 49.0, 'longitude' => 12.0],
            ],
            // Representative point is south of the search bounds (50-54N)
            'in_polygon_point_latitude' => 49.5,
            'in_polygon_point_longitude' => 13.0,
        ]);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        // Should match because the polygon's bbox (49-51N) overlaps search (50-54N)
        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($polygon->id);
    });

    it('matches polygon via in_polygon_point when it is within bounds', function () {
        $polygon = createPublishedResourceForSearch('Polygon InPoint Inside', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $polygon->id,
            'polygon_points' => [
                ['latitude' => 51.0, 'longitude' => 12.0],
                ['latitude' => 53.0, 'longitude' => 12.0],
                ['latitude' => 53.0, 'longitude' => 14.0],
                ['latitude' => 51.0, 'longitude' => 14.0],
                ['latitude' => 51.0, 'longitude' => 12.0],
            ],
            'in_polygon_point_latitude' => 52.0,
            'in_polygon_point_longitude' => 13.0,
        ]);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($polygon->id);
    });

    it('excludes polygon when both in_polygon_point and bbox are outside bounds', function () {
        $polygon = createPublishedResourceForSearch('Polygon Fully Outside', $this->titleType);
        GeoLocation::factory()->create([
            'resource_id' => $polygon->id,
            'polygon_points' => [
                ['latitude' => -30.0, 'longitude' => -50.0],
                ['latitude' => -28.0, 'longitude' => -50.0],
                ['latitude' => -28.0, 'longitude' => -48.0],
                ['latitude' => -30.0, 'longitude' => -48.0],
                ['latitude' => -30.0, 'longitude' => -50.0],
            ],
            'in_polygon_point_latitude' => -29.0,
            'in_polygon_point_longitude' => -49.0,
        ]);

        $results = $this->service->search([
            'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0],
        ]);

        expect($results->total())->toBe(0);
    });
});

// =========================================================================
// Community filtering
// =========================================================================

describe('community filtering', function () {
    it('filters resources by a single community name', function () {
        $dc = Community::create(['name' => 'GFZ Data Services']);

        $matching = createPublishedResourceForSearch('Matching Paper', $this->titleType);
        $matching->update(['community_id' => $dc->id]);

        createPublishedResourceForSearch('No Community Paper', $this->titleType);

        $results = $this->service->search(['community' => ['GFZ Data Services']]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matching->id);
    });

    it('applies OR logic for multiple community names', function () {
        $dc1 = Community::create(['name' => 'GFZ Data Services']);
        $dc2 = Community::create(['name' => 'GEOFON']);
        $dc3 = Community::create(['name' => 'EPOS']);

        $inDc1 = createPublishedResourceForSearch('Paper DC1', $this->titleType);
        $inDc1->update(['community_id' => $dc1->id]);

        $inDc2 = createPublishedResourceForSearch('Paper DC2', $this->titleType);
        $inDc2->update(['community_id' => $dc2->id]);

        $inDc3 = createPublishedResourceForSearch('Paper DC3', $this->titleType);
        $inDc3->update(['community_id' => $dc3->id]);

        $results = $this->service->search(['community' => ['GFZ Data Services', 'GEOFON']]);

        expect($results->total())->toBe(2);
    });

    it('resolves historical, current and case-insensitive names with a fixed number of lookup queries', function () {
        $renamed = Community::create(['name' => 'Original Centre']);
        app(CommunityNameService::class)->rename($renamed, 'Renamed Centre');
        $direct = Community::create(['name' => 'Second Centre']);

        $first = createPublishedResourceForSearch('First Centre Paper', $this->titleType);
        $first->update(['community_id' => $renamed->id]);
        $second = createPublishedResourceForSearch('Second Centre Paper', $this->titleType);
        $second->update(['community_id' => $direct->id]);

        DB::flushQueryLog();
        DB::enableQueryLog();
        try {
            $results = $this->service->search([
                'community' => [
                    'ORIGINAL CENTRE',
                    'Renamed Centre',
                    'second centre',
                    ...array_map(static fn (int $number): string => "Missing Centre {$number}", range(1, 100)),
                ],
            ]);
            $lookupQueries = array_filter(
                DB::getQueryLog(),
                static fn (array $entry): bool => str_contains($entry['query'], 'community_name_aliases')
                    || preg_match('/from\s+[`"]?communities[`"]?/i', $entry['query']) === 1,
            );
        } finally {
            DB::disableQueryLog();
            DB::flushQueryLog();
        }

        expect($results->total())->toBe(2)
            ->and(count($lookupQueries))->toBe(2);
    });

    it('returns all resources when community filter is empty', function () {
        $dc = Community::create(['name' => 'GFZ Data Services']);

        $withDc = createPublishedResourceForSearch('With DC', $this->titleType);
        $withDc->update(['community_id' => $dc->id]);

        createPublishedResourceForSearch('Without DC', $this->titleType);

        $results = $this->service->search(['community' => []]);

        expect($results->total())->toBe(2);
    });

    it('returns all resources when community filter is null', function () {
        createPublishedResourceForSearch('Paper A', $this->titleType);
        createPublishedResourceForSearch('Paper B', $this->titleType);

        $results = $this->service->search(['community' => null]);

        expect($results->total())->toBe(2);
    });

    it('combines community filter with text search', function () {
        $dc = Community::create(['name' => 'GFZ Data Services']);

        $matchingBoth = createPublishedResourceForSearch('Seismic Data', $this->titleType);
        $matchingBoth->update(['community_id' => $dc->id]);

        $queryOnly = createPublishedResourceForSearch('Seismic Other', $this->titleType);

        $dcOnly = createPublishedResourceForSearch('Ocean Data', $this->titleType);
        $dcOnly->update(['community_id' => $dc->id]);

        $results = $this->service->search([
            'query' => 'Seismic',
            'community' => ['GFZ Data Services'],
        ]);

        expect($results->total())->toBe(1)
            ->and($results->items()[0]->id)->toBe($matchingBoth->id);
    });
});

// =========================================================================
// Community facets
// =========================================================================

describe('community facets', function () {
    beforeEach(function () {
        Cache::flush();
    });

    it('returns facets only for published resources', function () {
        $dc = Community::create(['name' => 'GFZ Data Services']);

        // Published resource
        $published = createPublishedResourceForSearch('Published', $this->titleType);
        $published->update(['community_id' => $dc->id]);

        // Unpublished resource
        $unpublished = Resource::factory()->create();
        LandingPage::factory()->create([
            'resource_id' => $unpublished->id,
            'is_published' => false,
        ]);
        $unpublished->update(['community_id' => $dc->id]);

        $facets = $this->service->getCommunityFacets();

        expect($facets)->toHaveCount(1)
            ->and($facets[0]['name'])->toBe('GFZ Data Services')
            ->and($facets[0]['count'])->toBe(1);
    });

    it('returns empty array when no communities have published resources', function () {
        Community::create(['name' => 'Empty DC']);

        $facets = $this->service->getCommunityFacets();

        expect($facets)->toBeEmpty();
    });

    it('sorts facets naturally by name regardless of resource count', function () {
        $alpha = Community::create(['name' => 'Community 2']);
        $zulu = Community::create(['name' => 'Community 10']);

        $r1 = createPublishedResourceForSearch('Paper 1', $this->titleType);
        $r1->update(['community_id' => $alpha->id]);

        $r2 = createPublishedResourceForSearch('Paper 2', $this->titleType);
        $r2->update(['community_id' => $zulu->id]);

        $r3 = createPublishedResourceForSearch('Paper 3', $this->titleType);
        $r3->update(['community_id' => $zulu->id]);

        $facets = $this->service->getCommunityFacets();
        $cachedFacets = $this->service->getCommunityFacets();

        expect($facets)->toHaveCount(2)
            ->and($facets[0])->toBe(['name' => 'Community 2', 'count' => 1])
            ->and($facets[1])->toBe(['name' => 'Community 10', 'count' => 2])
            ->and($cachedFacets)->toBe($facets);
    });

    it('counts a resource only in its single assigned community', function () {
        $dc1 = Community::create(['name' => 'DC Alpha']);
        $dc2 = Community::create(['name' => 'DC Beta']);

        $resource = createPublishedResourceForSearch('Single-DC Paper', $this->titleType);
        $resource->update(['community_id' => $dc1->id]);

        $facets = $this->service->getCommunityFacets();

        expect($facets)->toHaveCount(1)
            ->and($facets[0]['count'])->toBe(1);
    });
});
