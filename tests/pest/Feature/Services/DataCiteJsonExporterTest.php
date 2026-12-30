<?php

use App\Enums\AccessLevel;
use App\Models\ContributorType;
use App\Models\DateType;
use App\Models\Description;
use App\Models\DescriptionType;
use App\Models\Format;
use App\Models\GeoLocation;
use App\Models\Institution;
use App\Models\Language;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\ResourceDate;
use App\Models\ResourceRight;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\Size;
use App\Models\Subject;
use App\Models\Title;
use App\Models\TitleType;
use App\Services\DataCiteJsonExporter;
use App\Services\JsonSchemaValidator;
use Illuminate\Support\Facades\DB;

beforeEach(function () {
    $this->exporter = new DataCiteJsonExporter;
});

test('exports and deduplicates temporal geo locations as DataCite Coverage dates', function () {
    $resource = Resource::factory()->create();
    $titleType = TitleType::firstOrCreate(
        ['slug' => 'MainTitle'],
        ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true],
    );
    Title::create([
        'resource_id' => $resource->id,
        'title_type_id' => $titleType->id,
        'value' => 'Temporal coverage export',
    ]);
    foreach ([0, 1] as $position) {
        GeoLocation::create([
            'resource_id' => $resource->id,
            'start_date' => '2026-08-25',
            'end_date' => '2026-08-27',
            'start_time' => '14:37',
            'end_time' => '17:37:42',
            'timezone' => '+02:00',
            'position' => $position,
        ]);
    }

    $attributes = $this->exporter->export($resource->fresh())['data']['attributes'];
    $coverageDates = array_values(array_filter(
        $attributes['dates'],
        static fn (array $date): bool => $date['dateType'] === 'Coverage',
    ));

    expect($coverageDates)->toBe([[
        'dateType' => 'Coverage',
        'date' => '2026-08-25T14:37+02:00/2026-08-27T17:37:42+02:00',
    ]])->and($attributes)->not->toHaveKey('geoLocations')
        ->and((new JsonSchemaValidator)->validate($attributes))->toBeTrue();
});

test('exports reduced-precision temporal instants without turning them into intervals', function () {
    $resource = Resource::factory()->create();
    GeoLocation::create([
        'resource_id' => $resource->id,
        'start_date' => '2026',
        'temporal_mode' => 'instant',
    ]);

    $attributes = $this->exporter->export($resource->fresh())['data']['attributes'];
    $coverage = collect($attributes['dates'])->firstWhere('dateType', 'Coverage');

    expect($coverage)->toBe([
        'dateType' => 'Coverage',
        'date' => '2026',
    ]);
});

describe('DataCiteJsonExporter - JSON Structure', function () {
    test('exports valid JSON with proper structure', function () {
        $resource = Resource::factory()->create();

        $result = $this->exporter->export($resource);

        expect($result)->toBeArray()
            ->and($result)->toHaveKey('data')
            ->and($result['data'])->toHaveKey('type', 'dois')
            ->and($result['data'])->toHaveKey('attributes');
    });

    test('exports required attributes', function () {
        $resource = Resource::factory()->create([
            'doi' => '10.82433/TEST-1234',
            'publication_year' => 2024,
        ]);

        $result = $this->exporter->export($resource);
        $attributes = $result['data']['attributes'];

        expect($attributes)->toHaveKey('doi', '10.82433/TEST-1234')
            ->and($attributes)->toHaveKey('publicationYear', '2024')
            ->and($attributes)->toHaveKey('titles')
            ->and($attributes)->toHaveKey('creators')
            ->and($attributes)->toHaveKey('publisher')
            ->and($attributes)->toHaveKey('types')
            ->and($attributes)->not->toHaveKey('identifiers')
            ->and($attributes)->not->toHaveKey('schemaVersion');
    });
});

describe('DataCiteJsonExporter - Sizes & Formats', function () {
    test('exports sizes and formats', function () {
        $resource = Resource::factory()->create();

        Size::create([
            'resource_id' => $resource->id,
            'numeric_value' => 2,
            'unit' => 'MB',
        ]);
        Format::create([
            'resource_id' => $resource->id,
            'value' => 'text/csv',
        ]);
        Format::create([
            'resource_id' => $resource->id,
            'value' => 'zip',
        ]);

        $result = $this->exporter->export($resource->fresh());
        $attributes = $result['data']['attributes'];

        expect($attributes)->toHaveKey('sizes', ['2 MB'])
            ->and($attributes)->toHaveKey('formats', ['text/csv', 'application/zip']);
    });

    test('omits sizes and formats when none exist', function () {
        $resource = Resource::factory()->create();

        $attributes = $this->exporter->export($resource)['data']['attributes'];

        expect($attributes)->not->toHaveKey('sizes')
            ->and($attributes)->not->toHaveKey('formats');
    });

    test('exports exact uncompressed primary bytes without converting them to KB', function () {
        $resource = Resource::factory()->create();
        Size::create([
            'resource_id' => $resource->id,
            'numeric_value' => '2665858',
            'unit' => 'bytes',
            'type' => 'Uncompressed Primary Data Size',
        ]);

        $attributes = $this->exporter->export($resource->fresh())['data']['attributes'];

        expect($attributes['sizes'])->toBe(['2665858 Uncompressed Primary Data Size [bytes]']);
    });
});

describe('DataCiteJsonExporter - Titles', function () {
    test('exports main title', function () {
        $resource = Resource::factory()->create();
        $mainTitleType = TitleType::firstOrCreate(['slug' => 'main-title'], ['name' => 'Main Title']);
        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Test Main Title',
            'title_type_id' => $mainTitleType->id,
            'position' => 1,
        ]);

        $result = $this->exporter->export($resource);
        $titles = $result['data']['attributes']['titles'];

        expect($titles)->toBeArray()
            ->and($titles[0])->toHaveKey('title', 'Test Main Title');
    });

    test('exports subtitle with correct titleType', function () {
        $resource = Resource::factory()->create();
        $subtitleType = TitleType::firstOrCreate(['slug' => 'subtitle'], ['name' => 'Subtitle']);
        Title::create([
            'resource_id' => $resource->id,
            'value' => 'A Subtitle',
            'title_type_id' => $subtitleType->id,
            'position' => 1,
        ]);

        $result = $this->exporter->export($resource);
        $titles = $result['data']['attributes']['titles'];

        expect($titles[0])->toHaveKey('title', 'A Subtitle')
            ->and($titles[0])->toHaveKey('titleType', 'Subtitle');
    });

    test('exports alternative title with correct titleType', function () {
        $resource = Resource::factory()->create();
        $alternativeType = TitleType::firstOrCreate(['slug' => 'alternative-title'], ['name' => 'Alternative Title']);
        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Alternative Title Text',
            'title_type_id' => $alternativeType->id,
            'position' => 1,
        ]);

        $result = $this->exporter->export($resource);
        $titles = $result['data']['attributes']['titles'];

        expect($titles[0])->toHaveKey('titleType', 'AlternativeTitle');
    });

    test('exports the DataCite title type for every stored slug', function (string $slug, string $expected) {
        $titleType = TitleType::firstOrCreate(['slug' => $slug], ['name' => $slug]);
        $title = Title::factory()->create(['title_type_id' => $titleType->id]);

        $titles = $this->exporter->export($title->resource)['data']['attributes']['titles'];

        expect($titles[0]['titleType'])->toBe($expected);
    })->with([
        ['Subtitle', 'Subtitle'],
        ['AlternativeTitle', 'AlternativeTitle'],
        ['TranslatedTitle', 'TranslatedTitle'],
        ['Other', 'Other'],
        ['translated-title', 'TranslatedTitle'],
        ['UnknownType', 'Other'],
    ]);
});

describe('DataCiteJsonExporter - Creators', function () {
    test('exports person creator with name and ORCID', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create([
            'given_name' => 'Jane',
            'family_name' => 'Doe',
            'name_identifier' => 'https://orcid.org/0000-0002-1234-5678',
            'name_identifier_scheme' => 'ORCID',
            'scheme_uri' => 'https://orcid.org/',
        ]);

        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        expect($creators)->toBeArray()
            ->and($creators[0])->toHaveKey('name', 'Doe, Jane')
            ->and($creators[0])->toHaveKey('nameType', 'Personal')
            ->and($creators[0])->toHaveKey('givenName', 'Jane')
            ->and($creators[0])->toHaveKey('familyName', 'Doe')
            ->and($creators[0])->toHaveKey('nameIdentifiers');

        $nameIdentifiers = $creators[0]['nameIdentifiers'];
        expect($nameIdentifiers[0])->toHaveKey('nameIdentifier', 'https://orcid.org/0000-0002-1234-5678')
            ->and($nameIdentifiers[0])->toHaveKey('nameIdentifierScheme', 'ORCID');
    });

    test('exports institutional creator', function () {
        $resource = Resource::factory()->create();
        $institution = Institution::factory()->create([
            'name' => 'GFZ Potsdam',
            'name_identifier' => 'https://ror.org/04z8jg394',
            'name_identifier_scheme' => 'ROR',
        ]);

        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $institution->id,
            'creatorable_type' => Institution::class,
            'position' => 1,
        ]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        expect($creators[0])->toHaveKey('name', 'GFZ Potsdam')
            ->and($creators[0])->toHaveKey('nameType', 'Organizational');
    });

    test('returns fallback creator when no creators exist', function () {
        $resource = Resource::factory()->create();

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        expect($creators)->toHaveCount(1)
            ->and($creators[0])->toHaveKey('name', 'Unknown')
            ->and($creators[0])->toHaveKey('nameType', 'Personal');
    });
});

describe('DataCiteJsonExporter - Contributors', function () {
    test('exports person contributor with contributorType', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create([
            'given_name' => 'John',
            'family_name' => 'Smith',
        ]);
        // Use the correct slug format matching the seeder (PascalCase for DataCite compliance)
        $contactPersonType = ContributorType::firstOrCreate(
            ['slug' => 'ContactPerson'],
            ['name' => 'Contact Person']
        );

        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_id' => $person->id,
            'contributorable_type' => Person::class,
            'position' => 1,
        ])->contributorTypes()->sync([$contactPersonType->id]);

        $result = $this->exporter->export($resource);
        $contributors = $result['data']['attributes']['contributors'];

        // Exporter now uses slug for DataCite compliance (PascalCase)
        expect($contributors)->toBeArray()
            ->and($contributors[0])->toHaveKey('name', 'Smith, John')
            ->and($contributors[0])->toHaveKey('contributorType', 'ContactPerson');
    });

    test('omits contributors key when no contributors exist', function () {
        $resource = Resource::factory()->create();

        $result = $this->exporter->export($resource);
        $attributes = $result['data']['attributes'];

        expect($attributes)->not->toHaveKey('contributors');
    });

    test('exports contributor with multiple roles as separate JSON entries', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create([
            'given_name' => 'Alice',
            'family_name' => 'Wonder',
        ]);

        $dataCollectorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        $projectLeaderType = ContributorType::firstOrCreate(
            ['slug' => 'ProjectLeader'],
            ['name' => 'Project Leader']
        );

        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_id' => $person->id,
            'contributorable_type' => Person::class,
            'position' => 1,
        ])->contributorTypes()->sync([$dataCollectorType->id, $projectLeaderType->id]);

        $result = $this->exporter->export($resource);
        $contributors = $result['data']['attributes']['contributors'];

        expect($contributors)->toHaveCount(2)
            ->and(collect($contributors)->pluck('contributorType')->sort()->values()->all())
            ->toBe(['DataCollector', 'ProjectLeader'])
            ->and($contributors[0]['name'])->toBe('Wonder, Alice')
            ->and($contributors[1]['name'])->toBe('Wonder, Alice');
    });

    test('exports institution contributor with multiple roles as separate JSON entries', function () {
        $resource = Resource::factory()->create();
        $institution = Institution::factory()->create([
            'name' => 'GFZ Potsdam',
        ]);

        $hostingType = ContributorType::firstOrCreate(
            ['slug' => 'HostingInstitution'],
            ['name' => 'Hosting Institution']
        );
        $distributorType = ContributorType::firstOrCreate(
            ['slug' => 'Distributor'],
            ['name' => 'Distributor']
        );

        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_id' => $institution->id,
            'contributorable_type' => Institution::class,
            'position' => 1,
        ])->contributorTypes()->sync([$hostingType->id, $distributorType->id]);

        $result = $this->exporter->export($resource);
        $contributors = $result['data']['attributes']['contributors'];

        expect($contributors)->toHaveCount(2)
            ->and(collect($contributors)->pluck('contributorType')->sort()->values()->all())
            ->toBe(['Distributor', 'HostingInstitution'])
            ->and($contributors[0]['name'])->toBe('GFZ Potsdam')
            ->and($contributors[1]['name'])->toBe('GFZ Potsdam');
    });

    test('exports an MSL laboratory with labid and ROR affiliation', function () {
        $resource = Resource::factory()->create();
        $laboratory = Institution::factory()->create([
            'name' => 'Rock Mechanics Laboratory',
            'name_identifier' => 'lab-rock-001',
            'name_identifier_scheme' => 'labid',
            'scheme_uri' => null,
        ]);
        $contributor = ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_id' => $laboratory->id,
            'contributorable_type' => Institution::class,
            'position' => 1,
        ]);
        $contributor->affiliations()->create([
            'name' => 'Utrecht University',
            'identifier' => 'https://ror.org/04pp8hn57',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org/',
        ]);

        $result = $this->exporter->export($resource);
        $contributors = $result['data']['attributes']['contributors'];

        expect($contributors)->toHaveCount(1)
            ->and($contributors[0])->toMatchArray([
                'name' => 'Rock Mechanics Laboratory',
                'nameType' => 'Organizational',
                'contributorType' => 'HostingInstitution',
                'nameIdentifiers' => [[
                    'nameIdentifier' => 'lab-rock-001',
                    'nameIdentifierScheme' => 'labid',
                ]],
                'affiliation' => [[
                    'name' => 'Utrecht University',
                    'affiliationIdentifier' => 'https://ror.org/04pp8hn57',
                    'affiliationIdentifierScheme' => 'ROR',
                    'schemeUri' => 'https://ror.org/',
                ]],
            ]);
    });
});

describe('DataCiteJsonExporter - Descriptions', function () {
    test('exports each explicit description language without resource or IGSN fallback', function () {
        $resourceLanguage = Language::firstOrCreate(['code' => 'en'], ['name' => 'English']);
        $resource = Resource::factory()->create(['language_id' => $resourceLanguage->id]);
        $abstractType = DescriptionType::firstOrCreate(['slug' => 'Abstract'], ['name' => 'Abstract']);

        Description::create([
            'resource_id' => $resource->id,
            'value' => 'Deutscher Abstract.',
            'description_type_id' => $abstractType->id,
            'language' => 'de',
        ]);
        Description::create([
            'resource_id' => $resource->id,
            'value' => 'Abstract without language.',
            'description_type_id' => $abstractType->id,
            'language' => null,
        ]);
        Description::create([
            'resource_id' => $resource->id,
            'value' => 'Canadian English abstract.',
            'description_type_id' => $abstractType->id,
            'language' => 'EN_ca',
        ]);

        $descriptions = $this->exporter->export($resource)['data']['attributes']['descriptions'];

        expect($descriptions)->toHaveCount(3)
            ->and($descriptions[0]['lang'])->toBe('de')
            ->and($descriptions[1])->not->toHaveKey('lang')
            ->and($descriptions[2]['lang'])->toBe('en-ca');
    });

    test('exports abstract description', function () {
        $resource = Resource::factory()->create();
        $abstractType = DescriptionType::firstOrCreate(
            ['slug' => 'abstract'],
            ['name' => 'Abstract']
        );
        Description::create([
            'resource_id' => $resource->id,
            'value' => 'This is the abstract text.',
            'description_type_id' => $abstractType->id,
            'position' => 1,
        ]);

        $result = $this->exporter->export($resource);
        $descriptions = $result['data']['attributes']['descriptions'];

        expect($descriptions)->toBeArray()
            ->and($descriptions[0])->toHaveKey('description', 'This is the abstract text.')
            ->and($descriptions[0]['descriptionType'])->toBeIn(['Abstract', 'abstract']);
    });

    test('exports methods description', function () {
        $resource = Resource::factory()->create();
        $methodsType = DescriptionType::firstOrCreate(
            ['slug' => 'methods'],
            ['name' => 'Methods']
        );
        Description::create([
            'resource_id' => $resource->id,
            'value' => 'Methodology description.',
            'description_type_id' => $methodsType->id,
            'position' => 1,
        ]);

        $result = $this->exporter->export($resource);
        $descriptions = $result['data']['attributes']['descriptions'];

        expect($descriptions[0]['descriptionType'])->toBeIn(['Methods', 'methods']);
    });

    test('exports datacite breaks while excluding landing page html', function () {
        $resource = Resource::factory()->create();
        $abstractType = DescriptionType::firstOrCreate(
            ['slug' => 'Abstract'],
            ['name' => 'Abstract']
        );

        Description::create([
            'resource_id' => $resource->id,
            'value' => 'First paragraph.'.PHP_EOL.PHP_EOL.'Second paragraph.',
            'landing_page_html' => '<p>First <strong>paragraph</strong>.</p><p>Second paragraph.</p>',
            'description_type_id' => $abstractType->id,
        ]);

        $result = $this->exporter->export($resource);
        $descriptions = $result['data']['attributes']['descriptions'];

        expect($descriptions[0]['description'])->toBe('First paragraph.<br><br>Second paragraph.')
            ->and($descriptions[0]['description'])->not->toContain('<p>')
            ->and($descriptions[0]['description'])->not->toContain('<strong>');
    });

    test('escapes tag-like plain text while preserving comparison operators', function () {
        $resource = Resource::factory()->create();
        $abstractType = DescriptionType::firstOrCreate(
            ['slug' => 'Abstract'],
            ['name' => 'Abstract']
        );

        Description::create([
            'resource_id' => $resource->id,
            'value' => 'Math x < 5.'.chr(10).'<strong>bold</strong> and <script>alert(1)</script>.',
            'description_type_id' => $abstractType->id,
        ]);

        $result = $this->exporter->export($resource);
        $description = $result['data']['attributes']['descriptions'][0]['description'];

        expect($description)
            ->toBe('Math x < 5.<br>&lt;strong>bold&lt;/strong> and &lt;script>alert(1)&lt;/script>.')
            ->and($description)->not->toContain('<strong>')
            ->and($description)->not->toContain('<script>');
    });
});

describe('DataCiteJsonExporter - Resource Types', function () {
    test('exports resource type', function () {
        $resourceType = ResourceType::firstOrCreate(
            ['slug' => 'dataset'],
            ['name' => 'Dataset']
        );
        $resource = Resource::factory()->create([
            'resource_type_id' => $resourceType->id,
        ]);

        $result = $this->exporter->export($resource);
        $types = $result['data']['attributes']['types'];

        expect($types)->toHaveKey('resourceTypeGeneral', 'Dataset')
            ->and($types)->toHaveKey('resourceType', 'Dataset');
    });
});

describe('DataCiteJsonExporter - Rights/Licenses', function () {
    test('exports access rights separately with complete COAR scheme metadata', function () {
        $resource = Resource::factory()->create(['access_level' => AccessLevel::EMBARGOED]);

        $rights = $this->exporter->export($resource)['data']['attributes']['rightsList'];

        expect($rights)->toBe([[
            'rights' => 'Embargoed access',
            'rightsUri' => 'http://purl.org/coar/access_right/c_f1cf',
            'rightsIdentifier' => 'c_f1cf',
            'rightsIdentifierScheme' => 'COAR Access Rights',
            'schemeUri' => 'http://purl.org/coar/access_right/',
        ]]);
    });

    test('does not duplicate an imported equivalent COAR rights URI', function () {
        $resource = Resource::factory()->create(['access_level' => AccessLevel::OPEN]);
        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_text' => 'Open access',
            'rights_uri' => 'https://purl.org/coar/access_right/c_abf2',
            'source' => 'datacite-import',
        ]);

        $rights = $this->exporter->export($resource)['data']['attributes']['rightsList'];

        expect($rights)->toHaveCount(1)
            ->and($rights[0]['rightsUri'])->toBe('https://purl.org/coar/access_right/c_abf2');
    });

    test('exports license information', function () {
        $resource = Resource::factory()->create();
        $license = Right::firstOrCreate(
            ['identifier' => 'CC-BY-4.0'],
            [
                'name' => 'Creative Commons Attribution 4.0 International',
                'uri' => 'https://creativecommons.org/licenses/by/4.0/',
                'scheme_uri' => 'https://spdx.org/licenses/',
            ]
        );
        $resource->rights()->attach($license->id);

        $result = $this->exporter->export($resource);
        $rightsList = $result['data']['attributes']['rightsList'];

        expect($rightsList)->toBeArray()
            ->and($rightsList[0])->toHaveKey('rights', 'Creative Commons Attribution 4.0 International')
            ->and($rightsList[0])->toHaveKey('rightsIdentifier', 'CC-BY-4.0');
    });

    test('exports unresolved imported rights from raw resource_rights fields', function () {
        $resource = Resource::factory()->create();

        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_text' => 'CC BY 4.0',
            'rights_uri' => 'http://creativecommons.org/licenses/by/4.0',
            'source' => 'xml-upload',
        ]);

        $result = $this->exporter->export($resource);
        $rightsList = $result['data']['attributes']['rightsList'];

        expect($rightsList)->toHaveCount(1)
            ->and($rightsList[0])->toMatchArray([
                'rights' => 'CC BY 4.0',
                'rightsUri' => 'http://creativecommons.org/licenses/by/4.0',
                'lang' => 'en',
            ])
            ->and($rightsList[0])->not->toHaveKey('rightsIdentifier');
    });

    test('exports unresolved imported rights identifier metadata when rights text is missing', function () {
        $resource = Resource::factory()->create();

        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_uri' => 'https://example.test/custom-license',
            'rights_identifier' => 'CUSTOM-1.0',
            'rights_identifier_scheme' => 'LocalScheme',
            'scheme_uri' => 'https://example.test/schemes/licenses',
            'source' => 'json-upload',
        ]);

        $result = $this->exporter->export($resource);
        $rights = $result['data']['attributes']['rightsList'][0];

        expect($rights)->toMatchArray([
            'rights' => 'CUSTOM-1.0',
            'rightsUri' => 'https://example.test/custom-license',
            'rightsIdentifier' => 'CUSTOM-1.0',
            'rightsIdentifierScheme' => 'LocalScheme',
            'schemeUri' => 'https://example.test/schemes/licenses',
        ]);
    });

    test('exports accepted SPDX rights using catalog values and statement language', function () {
        $resource = Resource::factory()->create();
        $license = Right::factory()->ccBy4()->create();

        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_id' => $license->id,
            'rights_text' => 'CC BY 4.0',
            'rights_uri' => 'http://creativecommons.org/licenses/by/4.0',
            'rights_identifier_scheme' => 'LocalScheme',
            'scheme_uri' => 'https://example.test/schemes/licenses',
            'language' => 'de',
            'source' => 'xml-upload',
        ]);

        $result = $this->exporter->export($resource);
        $rights = $result['data']['attributes']['rightsList'][0];

        expect($rights)->toMatchArray([
            'rights' => 'Creative Commons Attribution 4.0 International',
            'rightsUri' => 'https://creativecommons.org/licenses/by/4.0/',
            'rightsIdentifier' => 'CC-BY-4.0',
            'rightsIdentifierScheme' => 'SPDX',
            'schemeUri' => 'https://spdx.org/licenses/',
            'lang' => 'de',
        ]);
    });

    test('exports linked custom rights without internal identifiers', function () {
        $resource = Resource::factory()->create();
        $customRight = Right::query()->create([
            'identifier' => 'CUSTOM-COMMUNITY-123456789ABC',
            'name' => 'Community Data License',
            'uri' => 'https://example.test/licenses/community-data',
            'scheme_uri' => null,
        ]);

        ResourceRight::query()->create([
            'resource_id' => $resource->id,
            'rights_id' => $customRight->id,
            'language' => 'de',
        ]);

        $result = $this->exporter->export($resource);
        $rights = $result['data']['attributes']['rightsList'][0];

        expect($rights)->toMatchArray([
            'rights' => 'Community Data License',
            'rightsUri' => 'https://example.test/licenses/community-data',
            'lang' => 'de',
        ])
            ->and($rights)->not->toHaveKey('rightsIdentifier')
            ->and($rights)->not->toHaveKey('rightsIdentifierScheme')
            ->and($rights)->not->toHaveKey('schemeUri');
    });
    test('uses already loaded resource rights instead of querying them again', function () {
        $resource = Resource::factory()->create();
        $license = Right::factory()->ccBy4()->create();

        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_id' => $license->id,
            'rights_text' => 'CC BY 4.0',
        ]);

        $this->exporter->export($resource);

        DB::enableQueryLog();
        DB::flushQueryLog();

        $this->exporter->export($resource);

        $resourceRightsQueries = collect(DB::getQueryLog())
            ->filter(fn (array $query): bool => str_contains($query['query'], 'resource_rights'));

        DB::disableQueryLog();

        expect($resourceRightsQueries)->toBeEmpty();
    });
});

describe('DataCiteJsonExporter - Subjects/Keywords', function () {
    test('exports GCMD subject with scheme', function () {
        $resource = Resource::factory()->create();
        $subject = Subject::create([
            'resource_id' => $resource->id,
            'value' => 'EARTH SCIENCE > SOLID EARTH > ROCKS/MINERALS',
            'subject_scheme' => 'NASA/GCMD Earth Science Keywords',
            'scheme_uri' => 'https://gcmd.earthdata.nasa.gov/KeywordViewer/',
        ]);

        $result = $this->exporter->export($resource);
        $subjects = $result['data']['attributes']['subjects'];

        expect($subjects)->toBeArray()
            ->and($subjects[0])->toHaveKey('subject', 'EARTH SCIENCE > SOLID EARTH > ROCKS/MINERALS')
            ->and($subjects[0])->toHaveKey('subjectScheme', 'NASA/GCMD Earth Science Keywords');
    });

    test('exports free keyword without scheme', function () {
        $resource = Resource::factory()->create();
        Subject::create([
            'resource_id' => $resource->id,
            'value' => 'seismology',
            'subject_scheme' => null,
            'scheme_uri' => null,
        ]);

        $result = $this->exporter->export($resource);
        $subjects = $result['data']['attributes']['subjects'];

        expect($subjects[0])->toHaveKey('subject', 'seismology')
            ->and($subjects[0])->not->toHaveKey('subjectScheme');
    });

    test('exports classificationCode when set', function () {
        $resource = Resource::factory()->create();
        Subject::create([
            'resource_id' => $resource->id,
            'value' => 'Geophysics',
            'subject_scheme' => 'DDC',
            'scheme_uri' => 'https://dewey.info/',
            'value_uri' => null,
            'classification_code' => '550',
        ]);

        $result = $this->exporter->export($resource);
        $subjects = $result['data']['attributes']['subjects'];

        expect($subjects[0])->toHaveKey('classificationCode', '550')
            ->and($subjects[0])->toHaveKey('subjectScheme', 'DDC');
    });

    test('exports the stored subject language with an English fallback', function () {
        $resource = Resource::factory()->create();
        Subject::create([
            'resource_id' => $resource->id,
            'value' => 'Climate Science',
            'language' => 'de',
            'subject_scheme' => 'NASA/GCMD Science Keywords',
            'scheme_uri' => 'https://gcmd.earthdata.nasa.gov/kms/concepts/concept_scheme/sciencekeywords',
        ]);

        $fallbackSubject = Subject::create([
            'resource_id' => $resource->id,
            'value' => 'seismology',
            'subject_scheme' => null,
            'scheme_uri' => null,
        ]);
        DB::table('subjects')->where('id', $fallbackSubject->id)->update(['language' => '']);

        $result = $this->exporter->export($resource);
        $subjects = collect($result['data']['attributes']['subjects'])->keyBy('subject');

        expect($subjects)->toHaveCount(2);
        expect($subjects['Climate Science'])->toHaveKey('lang', 'de')
            ->and($subjects['seismology'])->toHaveKey('lang', 'en');
    });

    test('exports resolved CGI Simple Lithology subjects with canonical scheme and concept URIs', function () {
        $resource = Resource::factory()->create();
        Subject::create([
            'resource_id' => $resource->id,
            'value' => 'Basalt',
            'subject_scheme' => 'CGI Simple Lithology',
            'scheme_uri' => 'http://resource.geosciml.org/classifierscheme/cgi/2016.01/simplelithology',
            'value_uri' => 'http://resource.geosciml.org/classifier/cgi/lithology/basalt',
            'breadcrumb_path' => 'Rock > Igneous material > Igneous rock > Basalt',
        ]);

        $subject = $this->exporter->export($resource)['data']['attributes']['subjects'][0];

        expect($subject)->toMatchArray([
            'subject' => 'Basalt',
            'subjectScheme' => 'CGI Simple Lithology',
            'schemeUri' => 'http://resource.geosciml.org/classifierscheme/cgi/2016.01/simplelithology',
            'valueUri' => 'http://resource.geosciml.org/classifier/cgi/lithology/basalt',
            'lang' => 'en',
        ]);
    });

    test('preserves the full breadcrumb for unresolved legacy CGI Simple Lithology subjects', function () {
        $resource = Resource::factory()->create();
        Subject::create([
            'resource_id' => $resource->id,
            'value' => 'Historical rock label',
            'subject_scheme' => 'CGI Simple Lithology',
            'scheme_uri' => 'http://resource.geosciml.org/classifierscheme/cgi/2016.01/simplelithology',
            'value_uri' => null,
            'classification_code' => null,
            'breadcrumb_path' => 'Rock > Historical rock label',
        ]);

        $subject = $this->exporter->export($resource)['data']['attributes']['subjects'][0];

        expect($subject)->toMatchArray([
            'subject' => 'Rock > Historical rock label',
            'subjectScheme' => 'CGI Simple Lithology',
            'schemeUri' => 'http://resource.geosciml.org/classifierscheme/cgi/2016.01/simplelithology',
        ])->not->toHaveKey('valueUri');
    });
});

use App\Models\IdentifierType;
use App\Models\IgsnMetadata;
use App\Models\Publisher;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\ResourceInstrument;

describe('DataCiteJsonExporter - Publisher', function () {
    test('returns default publisher with full DataCite 4.7 fields when none set', function () {
        // Create default publisher with all fields
        Publisher::firstOrCreate(
            ['name' => 'GFZ Data Services'],
            [
                'name' => 'GFZ Data Services',
                'identifier' => 'https://doi.org/10.17616/R3VQ0S',
                'identifier_scheme' => 're3data',
                'scheme_uri' => 'https://re3data.org/',
                'language' => 'en',
                'is_default' => true,
            ]
        );

        $resource = Resource::factory()->create(['publisher_id' => null]);

        $result = $this->exporter->export($resource);
        $publisher = $result['data']['attributes']['publisher'];

        expect($publisher)
            ->toHaveKey('name', 'GFZ Data Services')
            ->toHaveKey('publisherIdentifier', 'https://doi.org/10.17616/R3VQ0S')
            ->toHaveKey('publisherIdentifierScheme', 're3data')
            ->toHaveKey('schemeUri', 'https://re3data.org/')
            ->toHaveKey('lang', 'en');
    });

    test('exports publisher with all DataCite 4.7 fields when resource has publisher', function () {
        $resource = Resource::factory()->create();

        $result = $this->exporter->export($resource);
        $publisher = $result['data']['attributes']['publisher'];

        expect($publisher)
            ->toHaveKey('name', 'GFZ Data Services')
            ->toHaveKey('publisherIdentifier', 'https://doi.org/10.17616/R3VQ0S')
            ->toHaveKey('publisherIdentifierScheme', 're3data')
            ->toHaveKey('schemeUri', 'https://re3data.org/')
            ->toHaveKey('lang', 'en');
    });

    test('exports custom publisher with identifier', function () {
        $publisher = Publisher::factory()->create([
            'name' => 'Custom Publisher',
            'identifier' => 'https://ror.org/01234567',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org/',
            'language' => 'de',
        ]);
        $resource = Resource::factory()->create([
            'publisher_id' => $publisher->id,
        ]);

        $result = $this->exporter->export($resource);
        $publisherData = $result['data']['attributes']['publisher'];

        expect($publisherData)
            ->toHaveKey('name', 'Custom Publisher')
            ->toHaveKey('publisherIdentifier', 'https://ror.org/01234567')
            ->toHaveKey('publisherIdentifierScheme', 'ROR')
            ->toHaveKey('schemeUri', 'https://ror.org/')
            ->toHaveKey('lang', 'de');
    });

    test('preserves imported publisher data from DataCite', function () {
        // Simulate an imported publisher with different data
        $importedPublisher = Publisher::factory()->create([
            'name' => 'External Repository',
            'identifier' => 'https://ror.org/99999999',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org/',
            'language' => 'fr',
            'is_default' => false,
        ]);
        $resource = Resource::factory()->create([
            'publisher_id' => $importedPublisher->id,
        ]);

        $result = $this->exporter->export($resource);
        $publisherData = $result['data']['attributes']['publisher'];

        // Should use the resource's assigned publisher, not the default
        expect($publisherData)
            ->toHaveKey('name', 'External Repository')
            ->toHaveKey('publisherIdentifier', 'https://ror.org/99999999')
            ->toHaveKey('lang', 'fr');
    });

    test('hardcoded fallback includes all DataCite 4.7 publisher fields', function () {
        // Create resource first (factory seeds a default publisher via firstOrCreate),
        // then delete ALL publishers and clear the resource's publisher_id so the
        // exporter's hardcoded fallback branch is actually exercised.
        $resource = Resource::factory()->create(['publisher_id' => null]);
        Publisher::query()->delete();

        $result = $this->exporter->export($resource);
        $publisherData = $result['data']['attributes']['publisher'];

        expect($publisherData)
            ->toHaveKey('name', 'GFZ Data Services')
            ->toHaveKey('publisherIdentifier', 'https://doi.org/10.17616/R3VQ0S')
            ->toHaveKey('publisherIdentifierScheme', 're3data')
            ->toHaveKey('schemeUri', 'https://re3data.org/')
            ->toHaveKey('lang', 'en');
    });

    test('exports full publisher when resource has GFZ publisher assigned', function () {
        $publisher = Publisher::factory()->gfz()->create();
        $resource = Resource::factory()->create(['publisher_id' => $publisher->id]);

        $result = $this->exporter->export($resource);
        $publisherData = $result['data']['attributes']['publisher'];

        expect($publisherData)
            ->toHaveKey('name', 'GFZ Data Services')
            ->toHaveKey('publisherIdentifier', 'https://doi.org/10.17616/R3VQ0S')
            ->toHaveKey('publisherIdentifierScheme', 're3data')
            ->toHaveKey('schemeUri', 'https://re3data.org/')
            ->toHaveKey('lang', 'en');
    });
});

describe('DataCiteJsonExporter - Optional Fields', function () {
    test('exports language when present', function () {
        $language = Language::firstOrCreate(
            ['code' => 'en'],
            ['name' => 'English', 'active' => true]
        );
        $resource = Resource::factory()->create([
            'language_id' => $language->id,
        ]);

        $result = $this->exporter->export($resource);
        $attributes = $result['data']['attributes'];

        expect($attributes)->toHaveKey('language', 'en');
    });

    test('exports version when present', function () {
        $resource = Resource::factory()->create(['version' => '2.1.0']);

        $result = $this->exporter->export($resource);
        $attributes = $result['data']['attributes'];

        expect($attributes)->toHaveKey('version', '2.1.0');
    });

    test('omits language when not set', function () {
        $resource = Resource::factory()->create(['language_id' => null]);

        $result = $this->exporter->export($resource);
        $attributes = $result['data']['attributes'];

        expect($attributes)->not->toHaveKey('language');
    });

    test('omits version when not set', function () {
        $resource = Resource::factory()->create(['version' => null]);

        $result = $this->exporter->export($resource);
        $attributes = $result['data']['attributes'];

        expect($attributes)->not->toHaveKey('version');
    });
});

describe('DataCiteJsonExporter - IGSN Contributors as Creators', function () {
    beforeEach(function () {
        // Ensure Physical Object resource type exists for IGSN tests
        $this->physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'datacite_type' => 'PhysicalObject']
        );
    });

    test('includes person contributors as creators for IGSN resources', function () {
        // Create IGSN resource with Physical Object type
        $resource = Resource::factory()->create([
            'resource_type_id' => $this->physicalObjectType->id,
        ]);
        IgsnMetadata::create([
            'resource_id' => $resource->id,
            'sample_type' => 'Rock',
            'upload_status' => 'pending',
        ]);

        // Add a creator
        $creator = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
        ]);
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $creator->id,
            'position' => 1,
        ]);

        // Add person contributors
        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        $contributor1 = Person::factory()->create([
            'family_name' => 'Doe',
            'given_name' => 'Jane',
        ]);
        $contributor2 = Person::factory()->create([
            'family_name' => 'Brown',
            'given_name' => 'Bob',
        ]);
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $contributor1->id,
            'position' => 1,
        ])->contributorTypes()->sync([$contributorType->id]);
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $contributor2->id,
            'position' => 2,
        ])->contributorTypes()->sync([$contributorType->id]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        // Should have 3 creators: 1 original + 2 from contributors
        expect($creators)->toHaveCount(3);
        expect($creators[0]['name'])->toBe('Smith, John');
        expect($creators[1]['name'])->toBe('Doe, Jane');
        expect($creators[2]['name'])->toBe('Brown, Bob');
    });

    test('does not include contributors as creators for non-IGSN resources', function () {
        // Create regular resource without IGSN metadata
        $resource = Resource::factory()->create();

        // Add a creator
        $creator = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
        ]);
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $creator->id,
            'position' => 1,
        ]);

        // Add person contributor
        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        $contributor = Person::factory()->create([
            'family_name' => 'Doe',
            'given_name' => 'Jane',
        ]);
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $contributor->id,
            'position' => 1,
        ])->contributorTypes()->sync([$contributorType->id]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        // Should only have 1 creator (the original)
        expect($creators)->toHaveCount(1);
        expect($creators[0]['name'])->toBe('Smith, John');
    });

    test('avoids duplicate creators when person is both creator and contributor in IGSN', function () {
        // Create IGSN resource with Physical Object type
        $resource = Resource::factory()->create([
            'resource_type_id' => $this->physicalObjectType->id,
        ]);
        IgsnMetadata::create([
            'resource_id' => $resource->id,
            'sample_type' => 'Rock',
            'upload_status' => 'pending',
        ]);

        // Create person with ORCID
        $person = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
            'name_identifier' => '0000-0001-2345-6789',
            'name_identifier_scheme' => 'ORCID',
        ]);

        // Add as both creator and contributor
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $person->id,
            'position' => 1,
        ]);

        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $person->id,
            'position' => 1,
        ])->contributorTypes()->sync([$contributorType->id]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        // Should only have 1 creator (duplicate avoided)
        expect($creators)->toHaveCount(1);
        expect($creators[0]['name'])->toBe('Smith, John');
    });

    test('avoids duplicates by name when person has no ORCID', function () {
        // Create IGSN resource with Physical Object type
        $resource = Resource::factory()->create([
            'resource_type_id' => $this->physicalObjectType->id,
        ]);
        IgsnMetadata::create([
            'resource_id' => $resource->id,
            'sample_type' => 'Rock',
            'upload_status' => 'pending',
        ]);

        // Create person without ORCID - use same person as creator and contributor
        $person = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
            'name_identifier' => null,
            'name_identifier_scheme' => null,
        ]);

        // Add as both creator and contributor
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $person->id,
            'position' => 1,
        ]);

        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $person->id,
            'position' => 1,
        ])->contributorTypes()->sync([$contributorType->id]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        // Should only have 1 creator (duplicate avoided by name)
        expect($creators)->toHaveCount(1);
    });

    test('avoids duplicates when creator has ORCID but contributor does not', function () {
        // Create IGSN resource with Physical Object type
        $resource = Resource::factory()->create([
            'resource_type_id' => $this->physicalObjectType->id,
        ]);
        IgsnMetadata::create([
            'resource_id' => $resource->id,
            'sample_type' => 'Rock',
            'upload_status' => 'pending',
        ]);

        // Create person with ORCID as creator
        $personWithOrcid = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
            'name_identifier' => '0000-0001-2345-6789',
            'name_identifier_scheme' => 'ORCID',
        ]);

        // Create same person without ORCID as contributor (e.g., data entry error)
        $personWithoutOrcid = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
            'name_identifier' => null,
            'name_identifier_scheme' => null,
        ]);

        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $personWithOrcid->id,
            'position' => 1,
        ]);

        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $personWithoutOrcid->id,
            'position' => 1,
        ])->contributorTypes()->sync([$contributorType->id]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        // Should only have 1 creator (duplicate detected by name even though ORCID differs)
        expect($creators)->toHaveCount(1);
        expect($creators[0]['name'])->toBe('Smith, John');
    });

    test('avoids duplicates when ORCID is stored as URL vs bare ID', function () {
        // Create IGSN resource with Physical Object type
        $resource = Resource::factory()->create([
            'resource_type_id' => $this->physicalObjectType->id,
        ]);
        IgsnMetadata::create([
            'resource_id' => $resource->id,
            'sample_type' => 'Rock',
            'upload_status' => 'pending',
        ]);

        // Create person with ORCID as full URL (as stored by PersonFactory::withOrcid())
        $personWithUrlOrcid = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
            'name_identifier' => 'https://orcid.org/0000-0001-2345-6789',
            'name_identifier_scheme' => 'ORCID',
        ]);

        // Create same person with ORCID as bare ID
        $personWithBareOrcid = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
            'name_identifier' => '0000-0001-2345-6789',
            'name_identifier_scheme' => 'ORCID',
        ]);

        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $personWithUrlOrcid->id,
            'position' => 1,
        ]);

        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $personWithBareOrcid->id,
            'position' => 1,
        ])->contributorTypes()->sync([$contributorType->id]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        // Should only have 1 creator (ORCID normalized, duplicate detected)
        expect($creators)->toHaveCount(1);
        expect($creators[0]['name'])->toBe('Smith, John');
    });

    test('excludes institution contributors from creators array in IGSN export', function () {
        // Create IGSN resource with Physical Object type
        $resource = Resource::factory()->create([
            'resource_type_id' => $this->physicalObjectType->id,
        ]);
        IgsnMetadata::create([
            'resource_id' => $resource->id,
            'sample_type' => 'Rock',
            'upload_status' => 'pending',
        ]);

        // Add a person creator
        $creator = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
        ]);
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $creator->id,
            'position' => 1,
        ]);

        // Add institution contributor
        $institution = Institution::factory()->create(['name' => 'Test Lab']);
        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'HostingInstitution'],
            ['name' => 'Hosting Institution']
        );
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Institution::class,
            'contributorable_id' => $institution->id,
            'position' => 1,
        ])->contributorTypes()->sync([$contributorType->id]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        // Should only have 1 creator (institution excluded)
        expect($creators)->toHaveCount(1);
        expect($creators[0]['name'])->toBe('Smith, John');
    });

    test('preserves contributors in contributors element for IGSN resources', function () {
        // Create IGSN resource with Physical Object type
        $resource = Resource::factory()->create([
            'resource_type_id' => $this->physicalObjectType->id,
        ]);
        IgsnMetadata::create([
            'resource_id' => $resource->id,
            'sample_type' => 'Rock',
            'upload_status' => 'pending',
        ]);

        // Add a creator
        $creator = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
        ]);
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $creator->id,
            'position' => 1,
        ]);

        // Add person contributors
        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        $contributor1 = Person::factory()->create([
            'family_name' => 'Doe',
            'given_name' => 'Jane',
        ]);
        $contributor2 = Person::factory()->create([
            'family_name' => 'Brown',
            'given_name' => 'Bob',
        ]);
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $contributor1->id,
            'position' => 1,
        ])->contributorTypes()->sync([$contributorType->id]);
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $contributor2->id,
            'position' => 2,
        ])->contributorTypes()->sync([$contributorType->id]);

        $result = $this->exporter->export($resource);
        $contributors = $result['data']['attributes']['contributors'];

        // Contributors should still appear in the contributors element
        expect($contributors)->toHaveCount(2);
        expect($contributors[0]['name'])->toBe('Doe, Jane');
        expect($contributors[0]['contributorType'])->toBe('DataCollector');
        expect($contributors[1]['name'])->toBe('Brown, Bob');
    });

    test('maintains creator order: original creators first, then contributors', function () {
        // Create IGSN resource with Physical Object type
        $resource = Resource::factory()->create([
            'resource_type_id' => $this->physicalObjectType->id,
        ]);
        IgsnMetadata::create([
            'resource_id' => $resource->id,
            'sample_type' => 'Rock',
            'upload_status' => 'pending',
        ]);

        // Add creators
        $creator1 = Person::factory()->create(['family_name' => 'First', 'given_name' => 'Creator']);
        $creator2 = Person::factory()->create(['family_name' => 'Second', 'given_name' => 'Creator']);
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $creator1->id,
            'position' => 1,
        ]);
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $creator2->id,
            'position' => 2,
        ]);

        // Add contributor
        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        $contributor = Person::factory()->create(['family_name' => 'Third', 'given_name' => 'Contributor']);
        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_type' => Person::class,
            'contributorable_id' => $contributor->id,
            'position' => 1,
        ])->contributorTypes()->sync([$contributorType->id]);

        $result = $this->exporter->export($resource);
        $creators = $result['data']['attributes']['creators'];

        // Verify order: creators first, then contributors
        expect($creators)->toHaveCount(3);
        expect($creators[0]['name'])->toBe('First, Creator');
        expect($creators[1]['name'])->toBe('Second, Creator');
        expect($creators[2]['name'])->toBe('Third, Contributor');
    });
});

describe('DataCiteJsonExporter - Affiliations', function () {
    test('exports affiliation with name only (no ROR)', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create(['given_name' => 'Jane', 'family_name' => 'Doe']);
        $creator = ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        $creator->affiliations()->create([
            'name' => 'University of Potsdam',
            'identifier' => null,
            'identifier_scheme' => null,
            'scheme_uri' => null,
        ]);

        $result = $this->exporter->export($resource);
        $affiliations = $result['data']['attributes']['creators'][0]['affiliation'];

        expect($affiliations)->toHaveCount(1)
            ->and($affiliations[0])->toHaveKey('name', 'University of Potsdam')
            ->and($affiliations[0])->not->toHaveKey('affiliationIdentifier')
            ->and($affiliations[0])->not->toHaveKey('affiliationIdentifierScheme')
            ->and($affiliations[0])->not->toHaveKey('schemeUri');
    });

    test('exports affiliation with name and ROR identifier', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create(['given_name' => 'Jane', 'family_name' => 'Doe']);
        $creator = ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        $creator->affiliations()->create([
            'name' => 'University of Lausanne',
            'identifier' => 'https://ror.org/019whta54',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org/',
        ]);

        $result = $this->exporter->export($resource);
        $affiliations = $result['data']['attributes']['creators'][0]['affiliation'];

        expect($affiliations)->toHaveCount(1)
            ->and($affiliations[0])->toHaveKey('name', 'University of Lausanne')
            ->and($affiliations[0])->toHaveKey('affiliationIdentifier', 'https://ror.org/019whta54')
            ->and($affiliations[0])->toHaveKey('affiliationIdentifierScheme', 'ROR')
            ->and($affiliations[0])->toHaveKey('schemeUri', 'https://ror.org/');
    });

    test('exports schemeUri fallback for ROR affiliations without scheme_uri in DB', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create(['given_name' => 'Jane', 'family_name' => 'Doe']);
        $creator = ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        // Simulate older record without scheme_uri
        $creator->affiliations()->create([
            'name' => 'GFZ Potsdam',
            'identifier' => 'https://ror.org/04z8jg394',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => null,
        ]);

        $result = $this->exporter->export($resource);
        $affiliations = $result['data']['attributes']['creators'][0]['affiliation'];

        expect($affiliations)->toHaveCount(1)
            ->and($affiliations[0])->toHaveKey('affiliationIdentifier', 'https://ror.org/04z8jg394')
            ->and($affiliations[0])->toHaveKey('affiliationIdentifierScheme', 'ROR')
            ->and($affiliations[0])->toHaveKey('schemeUri', 'https://ror.org/');
    });

    test('does not export ROR URL as affiliation name for legacy records', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create(['given_name' => 'Jane', 'family_name' => 'Doe']);
        $creator = ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        // Simulate legacy bug: ROR URL stored in name field
        $creator->affiliations()->create([
            'name' => 'https://ror.org/04z8jg394',
            'identifier' => 'https://ror.org/04z8jg394',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org/',
        ]);

        $result = $this->exporter->export($resource);
        $affiliations = $result['data']['attributes']['creators'][0]['affiliation'];

        expect($affiliations)->toHaveCount(1)
            ->and($affiliations[0]['name'])->not->toContain('ror.org')
            ->and($affiliations[0])->toHaveKey('affiliationIdentifier', 'https://ror.org/04z8jg394');
    });

    test('does not export empty affiliations array', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create(['given_name' => 'Jane', 'family_name' => 'Doe']);
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        $result = $this->exporter->export($resource);
        $creator = $result['data']['attributes']['creators'][0];

        expect($creator)->not->toHaveKey('affiliation');
    });

    test('exports multiple affiliations for one creator', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create(['given_name' => 'Jane', 'family_name' => 'Doe']);
        $creator = ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        $creator->affiliations()->create([
            'name' => 'GFZ Potsdam',
            'identifier' => 'https://ror.org/04z8jg394',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org/',
        ]);
        $creator->affiliations()->create([
            'name' => 'University of Potsdam',
            'identifier' => null,
            'identifier_scheme' => null,
            'scheme_uri' => null,
        ]);

        $result = $this->exporter->export($resource);
        $affiliations = $result['data']['attributes']['creators'][0]['affiliation'];

        expect($affiliations)->toHaveCount(2)
            ->and($affiliations[0])->toHaveKey('name', 'GFZ Potsdam')
            ->and($affiliations[0])->toHaveKey('affiliationIdentifier', 'https://ror.org/04z8jg394')
            ->and($affiliations[1])->toHaveKey('name', 'University of Potsdam')
            ->and($affiliations[1])->not->toHaveKey('affiliationIdentifier');
    });

    test('exports contributor affiliations', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create(['given_name' => 'John', 'family_name' => 'Smith']);
        $contributorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector']
        );
        $contributor = ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_id' => $person->id,
            'contributorable_type' => Person::class,
            'position' => 1,
        ]);
        $contributor->contributorTypes()->sync([$contributorType->id]);

        $contributor->affiliations()->create([
            'name' => 'GFZ Potsdam',
            'identifier' => 'https://ror.org/04z8jg394',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org/',
        ]);

        $result = $this->exporter->export($resource);
        $contributors = $result['data']['attributes']['contributors'];

        expect($contributors[0])->toHaveKey('affiliation')
            ->and($contributors[0]['affiliation'][0])->toHaveKey('affiliationIdentifier', 'https://ror.org/04z8jg394')
            ->and($contributors[0]['affiliation'][0])->toHaveKey('name', 'GFZ Potsdam');
    });
});

describe('DataCiteJsonExporter - Instruments as RelatedIdentifiers', function () {
    test('exports instrument as relatedIdentifier with IsCollectedBy', function () {
        $resource = Resource::factory()->create();

        ResourceInstrument::factory()->create([
            'resource_id' => $resource->id,
            'instrument_pid' => 'http://hdl.handle.net/21.12132/INST001',
            'instrument_pid_type' => 'Handle',
            'instrument_name' => 'Test Seismometer',
            'position' => 0,
        ]);

        $result = $this->exporter->export($resource);
        $relatedIdentifiers = $result['data']['attributes']['relatedIdentifiers'];

        expect($relatedIdentifiers)->toHaveCount(1)
            ->and($relatedIdentifiers[0])->toHaveKey('relatedIdentifier', 'http://hdl.handle.net/21.12132/INST001')
            ->and($relatedIdentifiers[0])->toHaveKey('relatedIdentifierType', 'Handle')
            ->and($relatedIdentifiers[0])->toHaveKey('relationType', 'IsCollectedBy');
    });

    test('exports multiple instruments as relatedIdentifiers', function () {
        $resource = Resource::factory()->create();

        ResourceInstrument::factory()->create([
            'resource_id' => $resource->id,
            'instrument_pid' => 'http://hdl.handle.net/21.12132/INST001',
            'instrument_pid_type' => 'Handle',
            'instrument_name' => 'Seismometer',
            'position' => 0,
        ]);

        ResourceInstrument::factory()->create([
            'resource_id' => $resource->id,
            'instrument_pid' => 'http://hdl.handle.net/21.12132/INST002',
            'instrument_pid_type' => 'Handle',
            'instrument_name' => 'Magnetometer',
            'position' => 1,
        ]);

        $result = $this->exporter->export($resource);
        $relatedIdentifiers = $result['data']['attributes']['relatedIdentifiers'];

        expect($relatedIdentifiers)->toHaveCount(2);

        $instrumentPids = array_column($relatedIdentifiers, 'relatedIdentifier');
        expect($instrumentPids)->toContain('http://hdl.handle.net/21.12132/INST001')
            ->and($instrumentPids)->toContain('http://hdl.handle.net/21.12132/INST002');
    });

    test('exports instruments alongside regular relatedIdentifiers', function () {
        $resource = Resource::factory()->create();

        // Add a regular relatedIdentifier
        $doiType = IdentifierType::firstOrCreate(
            ['slug' => 'DOI'],
            ['name' => 'DOI', 'slug' => 'DOI', 'is_active' => true]
        );
        $relationType = RelationType::firstOrCreate(
            ['slug' => 'References'],
            ['name' => 'References', 'slug' => 'References', 'is_active' => true]
        );

        RelatedIdentifier::create([
            'resource_id' => $resource->id,
            'identifier' => '10.1234/example.2024',
            'identifier_type_id' => $doiType->id,
            'relation_type_id' => $relationType->id,
            'position' => 1,
        ]);

        // Add an instrument
        ResourceInstrument::factory()->create([
            'resource_id' => $resource->id,
            'instrument_pid' => 'http://hdl.handle.net/21.12132/INST003',
            'instrument_pid_type' => 'Handle',
            'instrument_name' => 'GPS Receiver',
            'position' => 0,
        ]);

        $result = $this->exporter->export($resource);
        $relatedIdentifiers = $result['data']['attributes']['relatedIdentifiers'];

        expect($relatedIdentifiers)->toHaveCount(2);

        $relationTypes = array_column($relatedIdentifiers, 'relationType');
        expect($relationTypes)->toContain('References')
            ->and($relationTypes)->toContain('IsCollectedBy');
    });

    test('omits relatedIdentifiers when no instruments and no related identifiers exist', function () {
        $resource = Resource::factory()->create();

        $result = $this->exporter->export($resource);

        expect($result['data']['attributes'])->not->toHaveKey('relatedIdentifiers');
    });
});

describe('DataCiteJsonExporter - Date periods', function () {
    test('exports Created, Collected, Valid, and Other periods as RKMS-ISO8601 interval strings that validate against DataCite JSON schema', function (string $dateTypeSlug, string $dateTypeName) {
        $resource = Resource::factory()->create([
            'doi' => '10.5880/date-period.'.strtolower($dateTypeName),
            'publication_year' => 2026,
        ]);

        $mainTitleType = TitleType::firstOrCreate(['slug' => 'main-title'], ['name' => 'Main Title']);
        Title::create([
            'resource_id' => $resource->id,
            'value' => $dateTypeName.' Period Export Test',
            'title_type_id' => $mainTitleType->id,
        ]);

        $dateType = DateType::firstOrCreate(
            ['slug' => $dateTypeSlug],
            ['name' => $dateTypeName, 'slug' => $dateTypeSlug, 'is_active' => true]
        );

        ResourceDate::create([
            'resource_id' => $resource->id,
            'date_type_id' => $dateType->id,
            'start_date' => '2024-01-01',
            'end_date' => '2024-12-31',
        ]);

        $result = $this->exporter->export($resource->fresh());
        $attributes = $result['data']['attributes'];

        expect($attributes['dates'])->toContain([
            'dateType' => $dateTypeName,
            'date' => '2024-01-01/2024-12-31',
        ]);

        expect((new JsonSchemaValidator)->validate($attributes))->toBeTrue();
    })->with([
        'Created' => ['Created', 'Created'],
        'Collected' => ['Collected', 'Collected'],
        'Valid' => ['Valid', 'Valid'],
        'Other' => ['Other', 'Other'],
    ]);
});
describe('DataCiteJsonExporter - Title-Level Languages', function () {
    test('uses title language for lang and falls back to resource language when title language is missing', function () {
        $french = Language::firstOrCreate(
            ['code' => 'fr'],
            ['code' => 'fr', 'name' => 'French', 'active' => true, 'elmo_active' => true]
        );

        $german = Language::firstOrCreate(
            ['code' => 'de'],
            ['code' => 'de', 'name' => 'German', 'active' => true, 'elmo_active' => true]
        );

        $resource = Resource::factory()->create([
            'language_id' => $german->id,
        ]);

        $mainTitleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true]
        );

        $subtitleType = TitleType::firstOrCreate(
            ['slug' => 'Subtitle'],
            ['name' => 'Subtitle', 'slug' => 'Subtitle', 'is_active' => true]
        );

        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Translated Title',
            'title_type_id' => $subtitleType->id,
            'language' => $french->code,
        ]);

        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Fallback Title',
            'title_type_id' => $mainTitleType->id,
            'language' => null,
        ]);

        $json = $this->exporter->export($resource);

        $titles = $json['data']['attributes']['titles'];

        $titleLanguagesByText = [];
        foreach ($titles as $title) {
            $titleLanguagesByText[$title['title']] = $title['lang'] ?? null;
        }

        expect($titleLanguagesByText)->toHaveCount(2)
            ->and($titleLanguagesByText['Translated Title'])->toBe('fr')
            ->and($titleLanguagesByText['Fallback Title'])->toBe('de');
    });

    test('ignores invalid title language values and falls back to resource language', function () {
        $german = Language::firstOrCreate(
            ['code' => 'de'],
            ['code' => 'de', 'name' => 'German', 'active' => true, 'elmo_active' => true]
        );

        $resource = Resource::factory()->create([
            'language_id' => $german->id,
        ]);

        $mainTitleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true]
        );

        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Legacy Invalid Language Title',
            'title_type_id' => $mainTitleType->id,
            'language' => 'not valid',
        ]);

        $json = $this->exporter->export($resource);

        $titles = $json['data']['attributes']['titles'];

        expect($titles)->toHaveCount(1)
            ->and($titles[0]['lang'])->toBe('de');
    });

    test('does not add lang when title and resource languages are missing', function () {
        $resource = Resource::factory()->create([
            'language_id' => null,
        ]);

        $mainTitleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true]
        );

        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Title without Language',
            'title_type_id' => $mainTitleType->id,
            'language' => null,
        ]);

        $json = $this->exporter->export($resource);

        $titles = $json['data']['attributes']['titles'];

        expect($titles)->toHaveCount(1)
            ->and($titles[0])->not->toHaveKey('lang');
    });

    test('omits lang for translated titles without a known language', function (?string $titleLanguage, ?string $resourceLanguage, bool $isIgsn) {
        $resource = Resource::factory()->create([
            'language_id' => $resourceLanguage === null
                ? null
                : Language::firstOrCreate(['code' => $resourceLanguage], ['name' => 'English'])->id,
        ]);
        if ($isIgsn) {
            IgsnMetadata::create(['resource_id' => $resource->id, 'upload_status' => IgsnMetadata::STATUS_UPLOADED]);
        }
        Title::factory()->for($resource)->create(['value' => 'Magnetic measurements', 'language' => null]);
        Title::factory()->for($resource)->subtitle()->create(['value' => 'Results from 2026', 'language' => null]);
        Title::factory()->for($resource)->translatedTitle()->create(['value' => 'Magnetische Messungen', 'language' => $titleLanguage]);

        $languages = [];
        foreach ($this->exporter->export($resource->fresh())['data']['attributes']['titles'] as $title) {
            $languages[$title['title']] = $title['lang'] ?? null;
        }

        expect($languages)->toBe([
            'Magnetic measurements' => 'en',
            'Results from 2026' => 'en',
            'Magnetische Messungen' => null,
        ]);
    })->with([
        'no language' => [null, 'en', false],
        'invalid language' => ['not valid', 'en', false],
        'IGSN without a Resource language' => [null, null, true],
    ]);
});

describe('DataCiteJsonExporter - canonical API contract', function () {
    test('exports a closed polygon using canonical DataCite point entries', function () {
        $resource = Resource::factory()->create();
        $titleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true],
        );
        Title::create([
            'resource_id' => $resource->id,
            'title_type_id' => $titleType->id,
            'value' => 'Polygon resource',
        ]);
        GeoLocation::create([
            'resource_id' => $resource->id,
            'geo_type' => 'polygon',
            'polygon_points' => [
                ['longitude' => 12.0, 'latitude' => 51.0],
                ['longitude' => 14.0, 'latitude' => 51.0],
                ['longitude' => 14.0, 'latitude' => 53.0],
            ],
            'in_polygon_point_longitude' => 13.0,
            'in_polygon_point_latitude' => 52.0,
        ]);

        $attributes = $this->exporter->export($resource->fresh())['data']['attributes'];
        $polygon = $attributes['geoLocations'][0]['geoLocationPolygon'];

        expect($polygon)->toHaveCount(5)
            ->and($polygon[0])->toBe([
                'polygonPoint' => ['pointLongitude' => 12.0, 'pointLatitude' => 51.0],
            ])
            ->and($polygon[3])->toBe($polygon[0])
            ->and($polygon[4])->toBe([
                'inPolygonPoint' => ['pointLongitude' => 13.0, 'pointLatitude' => 52.0],
            ])
            ->and((new JsonSchemaValidator)->validate($attributes))->toBeTrue();
    });

    test('preserves related identifier metadata scheme fields with canonical casing', function () {
        $resource = Resource::factory()->create();
        $titleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true],
        );
        Title::create([
            'resource_id' => $resource->id,
            'title_type_id' => $titleType->id,
            'value' => 'Metadata resource',
        ]);
        $identifierType = IdentifierType::firstOrCreate(
            ['slug' => 'URL'],
            ['name' => 'URL', 'slug' => 'URL', 'is_active' => true],
        );
        $relationType = RelationType::firstOrCreate(
            ['slug' => 'HasMetadata'],
            ['name' => 'Has Metadata', 'slug' => 'HasMetadata', 'is_active' => true],
        );

        RelatedIdentifier::create([
            'resource_id' => $resource->id,
            'identifier' => 'https://example.org/schema.xml',
            'identifier_type_id' => $identifierType->id,
            'relation_type_id' => $relationType->id,
            'related_metadata_scheme' => 'Example',
            'scheme_uri' => 'https://example.org/schema',
            'scheme_type' => 'XSD',
            'position' => 1,
        ]);

        $attributes = $this->exporter->export($resource->fresh())['data']['attributes'];
        $related = $attributes['relatedIdentifiers'][0];

        expect($related)->toMatchArray([
            'relatedIdentifier' => 'https://example.org/schema.xml',
            'relatedIdentifierType' => 'URL',
            'relationType' => 'HasMetadata',
            'relatedMetadataScheme' => 'Example',
            'schemeUri' => 'https://example.org/schema',
            'schemeType' => 'XSD',
        ])->and($related)->not->toHaveKey('schemeURI')
            ->and((new JsonSchemaValidator)->validate($attributes))->toBeTrue();
    });
});
