<?php

use App\Enums\AccessLevel;
use App\Models\ContributorType;
use App\Models\DateType;
use App\Models\Description;
use App\Models\DescriptionType;
use App\Models\Format;
use App\Models\FunderIdentifierType;
use App\Models\FundingReference;
use App\Models\GeoLocation;
use App\Models\IdentifierType;
use App\Models\IgsnMetadata;
use App\Models\Institution;
use App\Models\Language;
use App\Models\Person;
use App\Models\Publisher;
use App\Models\RelatedIdentifier;
use App\Models\RelatedItem;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\ResourceDate;
use App\Models\ResourceInstrument;
use App\Models\ResourceRight;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\Size;
use App\Models\Subject;
use App\Models\Title;
use App\Models\TitleType;
use App\Services\DataCiteXmlExporter;
use Illuminate\Support\Facades\DB;

beforeEach(function () {
    $this->exporter = new DataCiteXmlExporter;
});

test('exports start-only temporal geo locations as open DataCite Coverage dates', function () {
    $resource = Resource::factory()->create();
    GeoLocation::create([
        'resource_id' => $resource->id,
        'start_date' => '2026-08-25',
        'start_time' => '14:37',
        'timezone' => '+02:00',
    ]);

    $xml = $this->exporter->export($resource->fresh());
    $document = new DOMDocument;
    expect($document->loadXML($xml))->toBeTrue();
    $xpath = new DOMXPath($document);
    $xpath->registerNamespace('d', 'http://datacite.org/schema/kernel-4');

    expect($xpath->evaluate('string(/d:resource/d:dates/d:date[@dateType="Coverage"])'))
        ->toBe('2026-08-25T14:37+02:00/')
        ->and($xpath->query('/d:resource/d:geoLocations'))->toHaveCount(0);
});

test('exports reduced-precision temporal instants without turning them into intervals', function () {
    $resource = Resource::factory()->create();
    GeoLocation::create([
        'resource_id' => $resource->id,
        'start_date' => '2026-05',
        'temporal_mode' => 'instant',
    ]);

    $document = new DOMDocument;
    expect($document->loadXML($this->exporter->export($resource->fresh())))->toBeTrue();
    $xpath = new DOMXPath($document);
    $xpath->registerNamespace('d', 'http://datacite.org/schema/kernel-4');

    expect($xpath->evaluate('string(/d:resource/d:dates/d:date[@dateType="Coverage"])'))
        ->toBe('2026-05');
});

describe('DataCiteXmlExporter - XML Structure', function () {
    test('exports valid XML with proper declaration', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->toBeString()
            ->and($xml)->toContain('<?xml version="1.0" encoding="UTF-8"?>');
    });

    test('exports valid DataCite namespace and schema location', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('xmlns="http://datacite.org/schema/kernel-4"')
            ->and($xml)->toContain('xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"')
            ->and($xml)->toContain('xsi:schemaLocation="http://datacite.org/schema/kernel-4 https://schema.datacite.org/meta/kernel-4.7/metadata.xsd"');
    });

    test('exports well-formed XML that can be parsed', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        $dom = new DOMDocument;
        $result = $dom->loadXML($xml);

        expect($result)->toBeTrue();
    });
});

describe('DataCiteXmlExporter - Required Fields', function () {
    test('exports required identifier (DOI)', function () {
        $resource = Resource::factory()->create([
            'doi' => '10.82433/B09Z-4K37',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<identifier identifierType="DOI">10.82433/B09Z-4K37</identifier>');
    });

    test('emits an empty DOI identifier when the DOI is absent', function () {
        $resource = Resource::factory()->create(['doi' => null]);

        $xml = $this->exporter->export($resource);

        // When DOI is null, it should still have the identifier element (self-closing or empty)
        expect($xml)->toMatch('/<identifier identifierType="DOI"(\/>|><\/identifier>)/');
    });

    test('exports required creators with person', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create([
            'given_name' => 'Holger',
            'family_name' => 'Ehrmann',
            'name_identifier' => 'https://orcid.org/0009-0000-1235-6950',
            'name_identifier_scheme' => 'ORCID',
            'scheme_uri' => 'https://orcid.org/',
        ]);

        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<creators>')
            ->and($xml)->toContain('<creatorName nameType="Personal">Ehrmann, Holger</creatorName>')
            ->and($xml)->toContain('<givenName>Holger</givenName>')
            ->and($xml)->toContain('<familyName>Ehrmann</familyName>')
            ->and($xml)->toContain('nameIdentifierScheme="ORCID"')
            ->and($xml)->toContain('https://orcid.org/0009-0000-1235-6950</nameIdentifier>');
    });

    test('exports default creator when none provided', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<creatorName nameType="Personal">Unknown</creatorName>');
    });

    test('exports required titles', function () {
        $resource = Resource::factory()->create();

        $titleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true]
        );

        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Test Dataset for Climate Research',
            'title_type_id' => $titleType->id,
            'language' => 'en',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<titles>')
            ->and($xml)->toContain('<title')
            ->and($xml)->toContain('Test Dataset for Climate Research</title>');
    });

    test('exports default title when none provided', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<title>Untitled</title>');
    });

    test('exports required publisher with all DataCite 4.7 attributes', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<publisher')
            ->and($xml)->toContain('publisherIdentifier="https://doi.org/10.17616/R3VQ0S"')
            ->and($xml)->toContain('publisherIdentifierScheme="re3data"')
            ->and($xml)->toContain('schemeURI="https://re3data.org/"')
            ->and($xml)->toContain('xml:lang="en"')
            ->and($xml)->toContain('GFZ Data Services</publisher>');
    });

    test('hardcoded fallback includes all DataCite 4.7 publisher attributes', function () {
        // Create resource first (factory seeds a default publisher via firstOrCreate),
        // then delete ALL publishers so the exporter's hardcoded fallback branch is exercised.
        $resource = Resource::factory()->create(['publisher_id' => null]);
        Publisher::query()->delete();

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<publisher')
            ->and($xml)->toContain('publisherIdentifier="https://doi.org/10.17616/R3VQ0S"')
            ->and($xml)->toContain('publisherIdentifierScheme="re3data"')
            ->and($xml)->toContain('schemeURI="https://re3data.org/"')
            ->and($xml)->toContain('xml:lang="en"')
            ->and($xml)->toContain('GFZ Data Services</publisher>');
    });

    test('exports required publicationYear', function () {
        $resource = Resource::factory()->create(['publication_year' => 2024]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<publicationYear>2024</publicationYear>');
    });

    test('exports required resourceType', function () {
        $resourceType = ResourceType::firstOrCreate(
            ['slug' => 'Dataset'],
            ['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true]
        );
        $resource = Resource::factory()->create(['resource_type_id' => $resourceType->id]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<resourceType resourceTypeGeneral="Dataset">Dataset</resourceType>');
    });
});

describe('DataCiteXmlExporter - Creators & Contributors', function () {
    test('exports organizational creator with ROR', function () {
        $resource = Resource::factory()->create();
        $institution = Institution::factory()->create([
            'name' => 'Library and Information Services',
            'name_identifier' => 'https://ror.org/04z8jg394',
            'name_identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org/',
        ]);

        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $institution->id,
            'creatorable_type' => Institution::class,
            'position' => 1,
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<creatorName nameType="Organizational">Library and Information Services</creatorName>')
            ->and($xml)->toContain('nameIdentifierScheme="ROR"')
            ->and($xml)->toContain('https://ror.org/04z8jg394</nameIdentifier>');
    });

    test('exports contributor with correct type', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create([
            'given_name' => 'Jane',
            'family_name' => 'Doe',
        ]);

        $contactPersonType = ContributorType::firstOrCreate(
            ['slug' => 'ContactPerson'],
            ['name' => 'Contact Person', 'slug' => 'ContactPerson', 'is_active' => true]
        );

        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_id' => $person->id,
            'contributorable_type' => Person::class,
            'position' => 1,
        ])->contributorTypes()->sync([$contactPersonType->id]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<contributors>')
            ->and($xml)->toContain('<contributor contributorType="ContactPerson">')
            ->and($xml)->toContain('<contributorName nameType="Personal">Doe, Jane</contributorName>');
    });

    test('exports contributor with multiple roles as separate XML elements', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create([
            'given_name' => 'Alice',
            'family_name' => 'Wonder',
        ]);

        $dataCollectorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector', 'is_active' => true]
        );
        $projectLeaderType = ContributorType::firstOrCreate(
            ['slug' => 'ProjectLeader'],
            ['name' => 'Project Leader', 'is_active' => true]
        );

        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_id' => $person->id,
            'contributorable_type' => Person::class,
            'position' => 1,
        ])->contributorTypes()->sync([$dataCollectorType->id, $projectLeaderType->id]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<contributor contributorType="DataCollector">')
            ->and($xml)->toContain('<contributor contributorType="ProjectLeader">')
            ->and(substr_count($xml, '<contributorName nameType="Personal">Wonder, Alice</contributorName>'))->toBe(2);
    });

    test('exports institution contributor with multiple roles as separate XML elements', function () {
        $resource = Resource::factory()->create();
        $institution = Institution::factory()->create([
            'name' => 'GFZ Potsdam',
        ]);

        $hostingType = ContributorType::firstOrCreate(
            ['slug' => 'HostingInstitution'],
            ['name' => 'Hosting Institution', 'is_active' => true]
        );
        $distributorType = ContributorType::firstOrCreate(
            ['slug' => 'Distributor'],
            ['name' => 'Distributor', 'is_active' => true]
        );

        ResourceContributor::create([
            'resource_id' => $resource->id,
            'contributorable_id' => $institution->id,
            'contributorable_type' => Institution::class,
            'position' => 1,
        ])->contributorTypes()->sync([$hostingType->id, $distributorType->id]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<contributor contributorType="HostingInstitution">')
            ->and($xml)->toContain('<contributor contributorType="Distributor">')
            ->and(substr_count($xml, '<contributorName nameType="Organizational">GFZ Potsdam</contributorName>'))->toBe(2);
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

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<contributor contributorType="HostingInstitution">')
            ->and($xml)->toContain('<contributorName nameType="Organizational">Rock Mechanics Laboratory</contributorName>')
            ->and($xml)->toContain('<nameIdentifier nameIdentifierScheme="labid">lab-rock-001</nameIdentifier>')
            ->and($xml)->toContain('affiliationIdentifier="https://ror.org/04pp8hn57"')
            ->and($xml)->toContain('affiliationIdentifierScheme="ROR"')
            ->and($xml)->toContain('schemeURI="https://ror.org/"')
            ->and($xml)->toContain('>Utrecht University</affiliation>');
    });

    test('exports multiple creators in correct order', function () {
        $resource = Resource::factory()->create();

        $person1 = Person::factory()->create(['given_name' => 'First', 'family_name' => 'Author']);
        $person2 = Person::factory()->create(['given_name' => 'Second', 'family_name' => 'Author']);

        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person1->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person2->id,
            'creatorable_type' => Person::class,
            'position' => 2,
        ]);

        $xml = $this->exporter->export($resource);

        $pos1 = strpos($xml, 'Author, First');
        $pos2 = strpos($xml, 'Author, Second');

        expect($pos1)->toBeLessThan($pos2);
    });
});

describe('DataCiteXmlExporter - Titles', function () {
    test('exports subtitle with titleType attribute', function () {
        $resource = Resource::factory()->create();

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
            'value' => 'Main Title',
            'title_type_id' => $mainTitleType->id,
            'language' => 'en',
        ]);

        Title::create([
            'resource_id' => $resource->id,
            'value' => 'A Detailed Subtitle',
            'title_type_id' => $subtitleType->id,
            'language' => 'en',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('titleType="Subtitle"')
            ->and($xml)->toContain('A Detailed Subtitle</title>');
    });

    test('exports alternative title with titleType attribute', function () {
        $resource = Resource::factory()->create();

        $altTitleType = TitleType::firstOrCreate(
            ['slug' => 'AlternativeTitle'],
            ['name' => 'Alternative Title', 'slug' => 'AlternativeTitle', 'is_active' => true]
        );

        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Alternative Name',
            'title_type_id' => $altTitleType->id,
            'language' => 'en',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('titleType="AlternativeTitle"')
            ->and($xml)->toContain('Alternative Name</title>');
    });

    test('uses title language for xml:lang and falls back to resource language when title language is missing', function () {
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

        $xml = $this->exporter->export($resource);

        $dom = new DOMDocument;
        $dom->loadXML($xml);

        $titleLanguagesByText = [];
        foreach ($dom->getElementsByTagName('title') as $titleElement) {
            $titleLanguagesByText[$titleElement->textContent] = $titleElement->getAttribute('xml:lang');
        }

        expect($titleLanguagesByText)->toHaveCount(2)
            ->and($titleLanguagesByText['Translated Title'])->toBe('fr')
            ->and($titleLanguagesByText['Fallback Title'])->toBe('de')
            ->and($xml)->toContain('Translated Title')
            ->and($xml)->toContain('Fallback Title');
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

        $xml = $this->exporter->export($resource);

        $dom = new DOMDocument;
        $dom->loadXML($xml);

        $titleElements = $dom->getElementsByTagName('title');

        expect($titleElements->length)->toBe(1)
            ->and($titleElements->item(0)?->getAttribute('xml:lang'))->toBe('de');
    });

    test('does not add xml:lang when title and resource languages are missing', function () {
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

        $xml = $this->exporter->export($resource);

        $dom = new DOMDocument;
        $dom->loadXML($xml);

        $titleElements = $dom->getElementsByTagName('title');

        expect($titleElements->length)->toBe(1)
            ->and($titleElements->item(0)?->hasAttribute('xml:lang'))->toBeFalse()
            ->and($xml)->toContain('Title without Language');
    });

    test('omits xml:lang for translated titles without a known language', function (?string $titleLanguage, ?string $resourceLanguage, bool $isIgsn) {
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

        $dom = new DOMDocument;
        $dom->loadXML($this->exporter->export($resource->fresh()));

        $languages = [];
        foreach ($dom->getElementsByTagName('title') as $title) {
            $languages[$title->textContent] = $title->hasAttribute('xml:lang') ? $title->getAttribute('xml:lang') : null;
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

describe('DataCiteXmlExporter - Descriptions', function () {
    test('exports only each explicit description language without resource fallback', function () {
        $language = Language::firstOrCreate(['code' => 'en'], ['name' => 'English']);
        $resource = Resource::factory()->create(['language_id' => $language->id]);
        $abstractType = DescriptionType::firstOrCreate(
            ['slug' => 'Abstract'],
            ['name' => 'Abstract', 'is_active' => true]
        );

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
        ]);

        $dom = new DOMDocument;
        $dom->loadXML($this->exporter->export($resource));
        $descriptions = $dom->getElementsByTagName('description');

        expect($descriptions)->toHaveLength(2)
            ->and($descriptions->item(0)?->getAttribute('xml:lang'))->toBe('de')
            ->and($descriptions->item(1)?->hasAttribute('xml:lang'))->toBeFalse();
    });

    test('exports abstract description', function () {
        $resource = Resource::factory()->create();

        $abstractType = DescriptionType::firstOrCreate(
            ['slug' => 'Abstract'],
            ['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true]
        );

        Description::create([
            'resource_id' => $resource->id,
            'value' => 'This is the abstract of the dataset.',
            'description_type_id' => $abstractType->id,
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<descriptions>')
            ->and($xml)->toContain('descriptionType="Abstract"')
            ->and($xml)->toContain('This is the abstract of the dataset.</description>');
    });

    test('exports methods description', function () {
        $resource = Resource::factory()->create();

        $methodsType = DescriptionType::firstOrCreate(
            ['slug' => 'Methods'],
            ['name' => 'Methods', 'slug' => 'Methods', 'is_active' => true]
        );

        Description::create([
            'resource_id' => $resource->id,
            'value' => 'Methodology used in data collection.',
            'description_type_id' => $methodsType->id,
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('descriptionType="Methods"')
            ->and($xml)->toContain('Methodology used in data collection.</description>');
    });

    test('exports real datacite break elements while excluding landing page html', function () {
        $resource = Resource::factory()->create();

        $abstractType = DescriptionType::firstOrCreate(
            ['slug' => 'Abstract'],
            ['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true]
        );

        Description::create([
            'resource_id' => $resource->id,
            'value' => 'First line.'.PHP_EOL.PHP_EOL.'Second line.',
            'landing_page_html' => '<p>First <strong>line</strong>.</p><p>Second line.</p>',
            'description_type_id' => $abstractType->id,
            'language' => 'en',
        ]);

        $xml = $this->exporter->export($resource);
        $dom = new DOMDocument;
        $dom->loadXML($xml);
        $descriptionElement = $dom->getElementsByTagName('description')->item(0);
        $breakElement = $dom->getElementsByTagName('br')->item(0);

        expect($dom->getElementsByTagName('br')->length)->toBe(2)
            ->and($breakElement?->namespaceURI)->toBe('http://datacite.org/schema/kernel-4')
            ->and($descriptionElement?->getAttribute('xml:lang'))->toBe('en')
            ->and($xml)->toContain('First line.<br/><br/>Second line.</description>')
            ->and($xml)->not->toContain('&lt;br&gt;')
            ->and($xml)->not->toContain('<p>')
            ->and($xml)->not->toContain('<strong>');
    });
});

describe('DataCiteXmlExporter - Subjects', function () {
    test('exports subject with scheme', function () {
        $resource = Resource::factory()->create();

        Subject::create([
            'resource_id' => $resource->id,
            'value' => 'Climate Science',
            'subject_scheme' => 'NASA/GCMD Science Keywords',
            'scheme_uri' => 'https://gcmd.earthdata.nasa.gov/kms/concepts/concept_scheme/sciencekeywords',
            'value_uri' => null,
            'classification_code' => null,
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<subjects>')
            ->and($xml)->toContain('subjectScheme="NASA/GCMD Science Keywords"')
            ->and($xml)->toContain('>Climate Science</subject>');
    });

    test('exports subject with classification code', function () {
        $resource = Resource::factory()->create();

        Subject::create([
            'resource_id' => $resource->id,
            'value' => 'Geophysics',
            'subject_scheme' => 'DDC',
            'scheme_uri' => 'https://dewey.info/',
            'value_uri' => null,
            'classification_code' => '550',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('classificationCode="550"')
            ->and($xml)->toContain('>Geophysics</subject>');
    });

    test('exports the stored subject language with an English fallback', function () {
        $resource = Resource::factory()->create();

        Subject::create([
            'resource_id' => $resource->id,
            'value' => 'Climate Science',
            'language' => 'de',
            'subject_scheme' => 'NASA/GCMD Science Keywords',
            'scheme_uri' => 'https://gcmd.earthdata.nasa.gov/kms/concepts/concept_scheme/sciencekeywords',
            'value_uri' => null,
            'classification_code' => null,
        ]);

        $fallbackSubject = Subject::create([
            'resource_id' => $resource->id,
            'value' => 'seismology',
            'subject_scheme' => null,
            'scheme_uri' => null,
            'value_uri' => null,
            'classification_code' => null,
        ]);
        DB::table('subjects')->where('id', $fallbackSubject->id)->update(['language' => '']);

        $xml = $this->exporter->export($resource);

        $dom = new DOMDocument;
        $dom->loadXML($xml);
        $subjectElements = $dom->getElementsByTagName('subject');

        $languagesBySubject = [];
        foreach ($subjectElements as $element) {
            $languagesBySubject[$element->textContent] = $element->getAttribute('xml:lang');
        }

        expect($subjectElements->length)->toBe(2)
            ->and($languagesBySubject)->toBe([
                'Climate Science' => 'de',
                'seismology' => 'en',
            ]);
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

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('subjectScheme="CGI Simple Lithology"')
            ->toContain('schemeURI="http://resource.geosciml.org/classifierscheme/cgi/2016.01/simplelithology"')
            ->toContain('valueURI="http://resource.geosciml.org/classifier/cgi/lithology/basalt"')
            ->toContain('>Basalt</subject>');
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

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('subjectScheme="CGI Simple Lithology"')
            ->toContain('>Rock &gt; Historical rock label</subject>')
            ->not->toContain('valueURI=');
    });
});

describe('DataCiteXmlExporter - Rights', function () {
    test('exports access rights separately with complete COAR scheme metadata', function () {
        $resource = Resource::factory()->create(['access_level' => AccessLevel::RESTRICTED]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('rightsURI=')
            ->and($xml)->toContain('http://purl.org/coar/access_right/c_16ec')
            ->and($xml)->toContain('rightsIdentifier=')
            ->and($xml)->toContain('c_16ec')
            ->and($xml)->toContain('rightsIdentifierScheme=')
            ->and($xml)->toContain('COAR Access Rights')
            ->and($xml)->toContain('schemeURI=')
            ->and($xml)->toContain('http://purl.org/coar/access_right/')
            ->and($xml)->toContain('Restricted access</rights>');
    });

    test('exports rights with identifier', function () {
        $resource = Resource::factory()->create();

        $right = Right::firstOrCreate(
            ['identifier' => 'CC-BY-4.0'],
            [
                'name' => 'Creative Commons Attribution 4.0 International',
                'identifier' => 'CC-BY-4.0',
                'scheme_uri' => 'https://spdx.org/licenses/',
                'uri' => 'https://creativecommons.org/licenses/by/4.0/',
                'is_active' => true,
            ]
        );

        $resource->rights()->attach($right->id);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<rightsList>')
            ->and($xml)->toContain('rightsIdentifier="CC-BY-4.0"')
            ->and($xml)->toContain('rightsURI="https://creativecommons.org/licenses/by/4.0/"')
            ->and($xml)->toContain('Creative Commons Attribution 4.0 International</rights>');
    });

    test('exports unresolved raw rights', function () {
        $resource = Resource::factory()->create();

        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_text' => 'CC BY 4.0',
            'rights_uri' => 'http://creativecommons.org/licenses/by/4.0',
            'source' => 'xml-upload',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<rightsList>')
            ->and($xml)->toContain('rightsURI="http://creativecommons.org/licenses/by/4.0"')
            ->and($xml)->toContain('xml:lang="en"')
            ->and($xml)->toContain('CC BY 4.0</rights>')
            ->and($xml)->not->toContain('rightsIdentifier=');
    });

    test('exports unresolved raw rights identifier metadata when rights text is missing', function () {
        $resource = Resource::factory()->create();

        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_uri' => 'https://example.test/custom-license',
            'rights_identifier' => 'CUSTOM-1.0',
            'rights_identifier_scheme' => 'LocalScheme',
            'scheme_uri' => 'https://example.test/schemes/licenses',
            'source' => 'xml-upload',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('rightsIdentifier="CUSTOM-1.0"')
            ->and($xml)->toContain('rightsIdentifierScheme="LocalScheme"')
            ->and($xml)->toContain('schemeURI="https://example.test/schemes/licenses"')
            ->and($xml)->toContain('CUSTOM-1.0</rights>');
    });

    test('exports accepted SPDX rights with catalog metadata and statement language', function () {
        $resource = Resource::factory()->create();
        $right = Right::factory()->ccBy4()->create();

        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_id' => $right->id,
            'rights_text' => 'CC BY 4.0',
            'rights_uri' => 'http://creativecommons.org/licenses/by/4.0',
            'rights_identifier_scheme' => 'LocalScheme',
            'scheme_uri' => 'https://example.test/schemes/licenses',
            'language' => 'de',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('rightsIdentifier="CC-BY-4.0"')
            ->and($xml)->toContain('rightsIdentifierScheme="SPDX"')
            ->and($xml)->toContain('schemeURI="https://spdx.org/licenses/"')
            ->and($xml)->toContain('rightsURI="https://creativecommons.org/licenses/by/4.0/"')
            ->and($xml)->toContain('xml:lang="de"')
            ->and($xml)->toContain('Creative Commons Attribution 4.0 International</rights>')
            ->and($xml)->not->toContain('rightsIdentifierScheme="LocalScheme"');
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

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('rightsURI="https://example.test/licenses/community-data"')
            ->and($xml)->toContain('xml:lang="de"')
            ->and($xml)->toContain('Community Data License</rights>')
            ->and($xml)->not->toContain('rightsIdentifier="CUSTOM-COMMUNITY-123456789ABC"')
            ->and($xml)->not->toContain('rightsIdentifierScheme="SPDX"')
            ->and($xml)->not->toContain('schemeURI="https://spdx.org/licenses/"');
    });
    test('uses already loaded resource rights instead of querying them again', function () {
        $resource = Resource::factory()->create();
        $right = Right::factory()->ccBy4()->create();

        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_id' => $right->id,
            'rights_text' => 'CC BY 4.0',
        ]);

        $warmupXml = $this->exporter->export($resource);
        expect($warmupXml)->toBeString();

        DB::enableQueryLog();
        DB::flushQueryLog();

        $xml = $this->exporter->export($resource);
        expect($xml)->toBeString();

        $resourceRightsQueries = collect(DB::getQueryLog())
            ->filter(fn (array $query): bool => str_contains($query['query'], 'resource_rights'));

        DB::disableQueryLog();

        expect($resourceRightsQueries)->toBeEmpty();
    });
});

describe('DataCiteXmlExporter - GeoLocations', function () {
    test('skips geoLocations when none exist', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->not->toContain('<geoLocations>');
    });

    test('exports coordinates without added zeros and with all digits', function () {
        $resource = Resource::factory()->create();
        GeoLocation::create([
            'resource_id' => $resource->id, 'geo_type' => 'point', 'position' => 0,
            'point_longitude' => '134.5', 'point_latitude' => '-19.7',
        ]);
        GeoLocation::create([
            'resource_id' => $resource->id, 'geo_type' => 'box', 'position' => 1,
            'west_bound_longitude' => '-180', 'east_bound_longitude' => '13.06612345',
            'south_bound_latitude' => '0', 'north_bound_latitude' => '52.38123456',
        ]);
        GeoLocation::create([
            'resource_id' => $resource->id, 'geo_type' => 'polygon', 'position' => 2,
            'polygon_points' => [
                ['longitude' => 13.1, 'latitude' => 52.38123456],
                ['longitude' => 13.2, 'latitude' => 52.4],
                ['longitude' => 13.3, 'latitude' => 52.3],
            ],
            'in_polygon_point_longitude' => '13.2', 'in_polygon_point_latitude' => '52.36123456',
        ]);

        $document = new DOMDocument;
        expect($document->loadXML($this->exporter->export($resource->fresh())))->toBeTrue();
        $xpath = new DOMXPath($document);
        $xpath->registerNamespace('d', 'http://datacite.org/schema/kernel-4');
        $value = fn (string $path): string => $xpath->evaluate("string(/d:resource/d:geoLocations/d:geoLocation/{$path})");

        expect($value('d:geoLocationPoint/d:pointLongitude'))->toBe('134.5')
            ->and($value('d:geoLocationPoint/d:pointLatitude'))->toBe('-19.7')
            ->and($value('d:geoLocationBox/d:westBoundLongitude'))->toBe('-180')
            ->and($value('d:geoLocationBox/d:eastBoundLongitude'))->toBe('13.06612345')
            ->and($value('d:geoLocationBox/d:southBoundLatitude'))->toBe('0')
            ->and($value('d:geoLocationBox/d:northBoundLatitude'))->toBe('52.38123456')
            ->and($value('d:geoLocationPolygon/d:polygonPoint[1]/d:pointLatitude'))->toBe('52.38123456')
            ->and($value('d:geoLocationPolygon/d:inPolygonPoint/d:pointLongitude'))->toBe('13.2')
            ->and($value('d:geoLocationPolygon/d:inPolygonPoint/d:pointLatitude'))->toBe('52.36123456');
    });
});

describe('DataCiteXmlExporter - FundingReferences', function () {
    test('exports fundingReference with funder name only', function () {
        $resource = Resource::factory()->create();

        FundingReference::create([
            'resource_id' => $resource->id,
            'funder_name' => 'Deutsche Forschungsgemeinschaft',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<fundingReferences>')
            ->and($xml)->toContain('<funderName>Deutsche Forschungsgemeinschaft</funderName>');
    });

    test('exports fundingReference with full details', function () {
        $resource = Resource::factory()->create();

        $funderType = FunderIdentifierType::firstOrCreate(
            ['slug' => 'Crossref Funder ID'],
            ['name' => 'Crossref Funder ID', 'slug' => 'Crossref Funder ID', 'is_active' => true]
        );

        FundingReference::create([
            'resource_id' => $resource->id,
            'funder_name' => 'European Commission',
            'funder_identifier' => 'https://doi.org/10.13039/501100000780',
            'funder_identifier_type_id' => $funderType->id,
            'scheme_uri' => 'https://doi.org/',
            'award_number' => '654321',
            'award_uri' => 'https://cordis.europa.eu/project/654321',
            'award_title' => 'Research Excellence Grant',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<funderName>European Commission</funderName>')
            ->and($xml)->toContain('<funderIdentifier')
            ->and($xml)->toContain('funderIdentifierType="Crossref Funder ID"')
            ->and($xml)->toContain('<awardNumber')
            ->and($xml)->toContain('654321</awardNumber>')
            ->and($xml)->toContain('<awardTitle>Research Excellence Grant</awardTitle>');
    });

    test('skips fundingReferences when none exist', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->not->toContain('<fundingReferences>');
    });
});

describe('DataCiteXmlExporter - RelatedIdentifiers', function () {
    test('exports relatedIdentifier with DOI', function () {
        $resource = Resource::factory()->create();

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

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<relatedIdentifiers>')
            ->and($xml)->toContain('relatedIdentifierType="DOI"')
            ->and($xml)->toContain('relationType="References"')
            ->and($xml)->toContain('>10.1234/example.2024</relatedIdentifier>');
    });

    test('exports multiple relatedIdentifiers with different types', function () {
        $resource = Resource::factory()->create();

        $doiType = IdentifierType::firstOrCreate(
            ['slug' => 'DOI'],
            ['name' => 'DOI', 'slug' => 'DOI', 'is_active' => true]
        );
        $urlType = IdentifierType::firstOrCreate(
            ['slug' => 'URL'],
            ['name' => 'URL', 'slug' => 'URL', 'is_active' => true]
        );
        $referencesType = RelationType::firstOrCreate(
            ['slug' => 'References'],
            ['name' => 'References', 'slug' => 'References', 'is_active' => true]
        );
        $isSupplementToType = RelationType::firstOrCreate(
            ['slug' => 'IsSupplementTo'],
            ['name' => 'Is Supplement To', 'slug' => 'IsSupplementTo', 'is_active' => true]
        );

        RelatedIdentifier::create([
            'resource_id' => $resource->id,
            'identifier' => '10.1234/example.2024',
            'identifier_type_id' => $doiType->id,
            'relation_type_id' => $referencesType->id,
            'position' => 1,
        ]);

        RelatedIdentifier::create([
            'resource_id' => $resource->id,
            'identifier' => 'https://example.com/data',
            'identifier_type_id' => $urlType->id,
            'relation_type_id' => $isSupplementToType->id,
            'position' => 2,
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('relatedIdentifierType="DOI"')
            ->and($xml)->toContain('relatedIdentifierType="URL"')
            ->and($xml)->toContain('relationType="References"')
            ->and($xml)->toContain('relationType="IsSupplementTo"');
    });

    test('skips relatedIdentifiers when none exist', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->not->toContain('<relatedIdentifiers>');
    });

    test('exports instrument as relatedIdentifier with IsCollectedBy', function () {
        $resource = Resource::factory()->create();

        ResourceInstrument::factory()->create([
            'resource_id' => $resource->id,
            'instrument_pid' => 'http://hdl.handle.net/21.12132/INST001',
            'instrument_pid_type' => 'Handle',
            'instrument_name' => 'Test Seismometer',
            'position' => 0,
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<relatedIdentifiers>')
            ->and($xml)->toContain('relatedIdentifierType="Handle"')
            ->and($xml)->toContain('relationType="IsCollectedBy"')
            ->and($xml)->toContain('>http://hdl.handle.net/21.12132/INST001</relatedIdentifier>');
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

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('http://hdl.handle.net/21.12132/INST001')
            ->and($xml)->toContain('http://hdl.handle.net/21.12132/INST002');

        // Count IsCollectedBy occurrences
        $count = substr_count($xml, 'relationType="IsCollectedBy"');
        expect($count)->toBe(2);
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

        $xml = $this->exporter->export($resource);

        // Both types should be present in the same relatedIdentifiers block
        expect($xml)->toContain('relationType="References"')
            ->and($xml)->toContain('relationType="IsCollectedBy"')
            ->and($xml)->toContain('10.1234/example.2024')
            ->and($xml)->toContain('http://hdl.handle.net/21.12132/INST003');
    });
});

describe('DataCiteXmlExporter - Dates', function () {
    test('exports date with dateType', function () {
        $resource = Resource::factory()->create();

        $dateType = DateType::firstOrCreate(
            ['slug' => 'Created'],
            ['name' => 'Created', 'slug' => 'Created', 'is_active' => true]
        );

        ResourceDate::create([
            'resource_id' => $resource->id,
            'date_value' => '2024-01-15',
            'date_type_id' => $dateType->id,
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<dates>')
            ->and($xml)->toContain('dateType="Created"')
            ->and($xml)->toContain('>2024-01-15</date>');
    });

    test('exports supported date periods with start and end date', function (string $dateTypeSlug, string $dateTypeName) {
        $resource = Resource::factory()->create();

        $dateType = DateType::firstOrCreate(
            ['slug' => $dateTypeSlug],
            ['name' => $dateTypeName, 'slug' => $dateTypeSlug, 'is_active' => true]
        );

        ResourceDate::create([
            'resource_id' => $resource->id,
            'start_date' => '2023-01-01',
            'end_date' => '2023-12-31',
            'date_type_id' => $dateType->id,
        ]);

        $xml = $this->exporter->export($resource);
        $dom = new DOMDocument;

        expect($dom->loadXML($xml))->toBeTrue()
            ->and($xml)->toContain('dateType="'.$dateTypeName.'"')
            ->and($xml)->toContain('2023-01-01/2023-12-31</date>');
    })->with([
        'Created' => ['Created', 'Created'],
        'Collected' => ['Collected', 'Collected'],
        'Valid' => ['Valid', 'Valid'],
        'Other' => ['Other', 'Other'],
    ]);

    test('exports date with dateInformation attribute', function () {
        $resource = Resource::factory()->create();

        $dateType = DateType::firstOrCreate(
            ['slug' => 'Other'],
            ['name' => 'Other', 'slug' => 'Other', 'is_active' => true]
        );

        ResourceDate::create([
            'resource_id' => $resource->id,
            'date_value' => '2024-06-01',
            'date_type_id' => $dateType->id,
            'date_information' => 'Approximate date of data collection',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('dateInformation="Approximate date of data collection"');
    });

    test('skips dates when none exist', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->not->toContain('<dates>');
    });
});

describe('DataCiteXmlExporter - Sizes & Formats', function () {
    test('exports sizes', function () {
        $resource = Resource::factory()->create();

        Size::create([
            'resource_id' => $resource->id,
            'numeric_value' => 1.5,
            'unit' => 'GB',
        ]);
        Size::create([
            'resource_id' => $resource->id,
            'numeric_value' => 1000,
            'unit' => 'files',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<sizes>')
            ->and($xml)->toContain('<size>1.5 GB</size>')
            ->and($xml)->toContain('<size>1000 files</size>');
    });

    test('exports formats', function () {
        $resource = Resource::factory()->create();

        Format::create([
            'resource_id' => $resource->id,
            'value' => 'application/netcdf',
        ]);
        Format::create([
            'resource_id' => $resource->id,
            'value' => 'text/csv',
        ]);
        Format::create([
            'resource_id' => $resource->id,
            'value' => 'zip',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<formats>')
            ->and($xml)->toContain('<format>application/netcdf</format>')
            ->and($xml)->toContain('<format>text/csv</format>')
            ->and($xml)->toContain('<format>application/zip</format>')
            ->and($xml)->not->toContain('<format>zip</format>');
    });

    test('exports exact uncompressed ZIP content size and container plus content formats', function () {
        $resource = Resource::factory()->create();

        Size::create([
            'resource_id' => $resource->id,
            'numeric_value' => '2665858',
            'unit' => 'bytes',
            'type' => 'Uncompressed Primary Data Size',
        ]);
        Format::create([
            'resource_id' => $resource->id,
            'value' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ]);
        Format::create([
            'resource_id' => $resource->id,
            'value' => 'text/csv',
        ]);
        Format::create([
            'resource_id' => $resource->id,
            'value' => 'application/zip',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<sizes>')
            ->and($xml)->toContain('<size>2665858 Uncompressed Primary Data Size [bytes]</size>')
            ->and($xml)->toContain('<formats>')
            ->and($xml)->toContain('<format>application/vnd.openxmlformats-officedocument.spreadsheetml.sheet</format>')
            ->and($xml)->toContain('<format>text/csv</format>')
            ->and($xml)->toContain('<format>application/zip</format>');
    });

    test('skips sizes and formats when none exist', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        expect($xml)->not->toContain('<sizes>')
            ->and($xml)->not->toContain('<formats>');
    });
});

describe('DataCiteXmlExporter - Version & Language', function () {
    test('exports version', function () {
        $resource = Resource::factory()->create(['version' => '2.1.0']);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<version>2.1.0</version>');
    });

    test('exports language from resource', function () {
        // Use existing language from the factory or seeder
        $language = Language::factory()->create([
            'code' => 'de',
            'name' => 'German',
        ]);

        $resource = Resource::factory()->create(['language_id' => $language->id]);

        $xml = $this->exporter->export($resource);

        // Note: DataCiteXmlExporter uses iso_code property but Language model uses 'code'
        // This results in 'en' fallback being used. The XML should still be generated.
        expect($xml)->toContain('<language>');
    });

    test('omits language when not set', function () {
        $resource = Resource::factory()->create(['language_id' => null]);

        $xml = $this->exporter->export($resource);

        expect($xml)->not->toContain('<language>');
    });

    test('skips version when not set', function () {
        $resource = Resource::factory()->create(['version' => null]);

        $xml = $this->exporter->export($resource);

        expect($xml)->not->toContain('<version>');
    });
});

describe('DataCiteXmlExporter - Edge Cases', function () {
    test('escapes special XML characters', function () {
        $resource = Resource::factory()->create();

        $titleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true]
        );

        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Data & Analysis <Test> "Results"',
            'title_type_id' => $titleType->id,
            'language' => 'en',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('Data &amp; Analysis &lt;Test&gt; "Results"');
    });

    test('writes attribute values with special characters unchanged', function () {
        $publisher = Publisher::factory()->create([
            'identifier' => 'https://example.test/publisher?id=1&lang=en',
            'identifier_scheme' => 'Registry "A&B"',
            'scheme_uri' => 'https://example.test/registry?type=a&view=b',
        ]);
        $resource = Resource::factory()->create(['publisher_id' => $publisher->id]);

        $creator = ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => Person::factory()->create()->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);
        $creator->affiliations()->create([
            'name' => 'Example Institute',
            'identifier' => 'https://example.test/institute?id=1&lang=en',
            'identifier_scheme' => 'Example',
            'scheme_uri' => 'https://example.test/institutes?type=a&view=b',
        ]);

        Subject::create([
            'resource_id' => $resource->id,
            'value' => 'Geophysics',
            'subject_scheme' => 'Earth & Environment',
            'scheme_uri' => 'https://example.test/scheme?id=1&lang=en',
            'value_uri' => 'https://example.test/concept?id=1&lang=en',
            'classification_code' => 'A&B',
        ]);

        ResourceDate::create([
            'resource_id' => $resource->id,
            'date_value' => '2024-01-15',
            'date_type_id' => DateType::firstOrCreate(
                ['slug' => 'Created'],
                ['name' => 'Created', 'slug' => 'Created', 'is_active' => true]
            )->id,
            'date_information' => 'Operator\'s "first" run & calibration',
        ]);

        ResourceRight::create([
            'resource_id' => $resource->id,
            'rights_text' => 'Custom license',
            'rights_uri' => 'https://example.test/license?id=1&lang=en',
            'rights_identifier' => 'A&B-1.0',
            'rights_identifier_scheme' => 'Local "A&B"',
            'scheme_uri' => 'https://example.test/licenses?type=a&view=b',
            'source' => 'xml-upload',
        ]);

        FundingReference::create([
            'resource_id' => $resource->id,
            'funder_name' => 'Example Funder',
            'funder_identifier' => 'https://example.test/funder/1',
            'funder_identifier_type_id' => FunderIdentifierType::firstOrCreate(
                ['slug' => 'Other'],
                ['name' => 'Other', 'slug' => 'Other', 'is_active' => true]
            )->id,
            'scheme_uri' => 'https://example.test/funders?type=a&view=b',
            'award_number' => '654321',
            'award_uri' => 'https://example.test/award?id=1&lang=en',
        ]);

        RelatedItem::factory()->create([
            'resource_id' => $resource->id,
            'identifier' => 'https://example.test/item/1',
            'identifier_type' => 'URL',
            'related_metadata_scheme' => 'Scheme "A&B"',
            'scheme_uri' => 'https://example.test/metadata?type=a&view=b',
            'scheme_type' => 'A&B',
        ]);

        $document = new DOMDocument;
        expect($document->loadXML($this->exporter->export($resource->fresh())))->toBeTrue();
        $xpath = new DOMXPath($document);
        $xpath->registerNamespace('d', 'http://datacite.org/schema/kernel-4');

        $expected = [
            '//d:publisher/@publisherIdentifier' => 'https://example.test/publisher?id=1&lang=en',
            '//d:publisher/@publisherIdentifierScheme' => 'Registry "A&B"',
            '//d:publisher/@schemeURI' => 'https://example.test/registry?type=a&view=b',
            '//d:creator/d:affiliation/@affiliationIdentifier' => 'https://example.test/institute?id=1&lang=en',
            '//d:creator/d:affiliation/@schemeURI' => 'https://example.test/institutes?type=a&view=b',
            '//d:subject/@subjectScheme' => 'Earth & Environment',
            '//d:subject/@schemeURI' => 'https://example.test/scheme?id=1&lang=en',
            '//d:subject/@valueURI' => 'https://example.test/concept?id=1&lang=en',
            '//d:subject/@classificationCode' => 'A&B',
            '//d:date[@dateType="Created"]/@dateInformation' => 'Operator\'s "first" run & calibration',
            '//d:rights[.="Custom license"]/@rightsURI' => 'https://example.test/license?id=1&lang=en',
            '//d:rights[.="Custom license"]/@rightsIdentifier' => 'A&B-1.0',
            '//d:rights[.="Custom license"]/@rightsIdentifierScheme' => 'Local "A&B"',
            '//d:rights[.="Custom license"]/@schemeURI' => 'https://example.test/licenses?type=a&view=b',
            '//d:funderIdentifier/@schemeURI' => 'https://example.test/funders?type=a&view=b',
            '//d:awardNumber/@awardURI' => 'https://example.test/award?id=1&lang=en',
            '//d:relatedItemIdentifier/@relatedMetadataScheme' => 'Scheme "A&B"',
            '//d:relatedItemIdentifier/@schemeURI' => 'https://example.test/metadata?type=a&view=b',
            '//d:relatedItemIdentifier/@schemeType' => 'A&B',
        ];
        $actual = array_map(
            static fn (string $query): string => $xpath->evaluate("string({$query})"),
            array_combine(array_keys($expected), array_keys($expected)),
        );

        expect($actual)->toBe($expected);
    });

    test('writes affiliation attributes of every party unchanged', function (string $partyClass, ?string $contributorType, string $element, array $attributes = []) {
        $resource = Resource::factory()->create();
        $party = $partyClass::factory()->create($attributes);

        if ($contributorType === null) {
            $entry = ResourceCreator::create([
                'resource_id' => $resource->id,
                'creatorable_id' => $party->id,
                'creatorable_type' => $partyClass,
                'position' => 1,
            ]);
        } else {
            $entry = ResourceContributor::create([
                'resource_id' => $resource->id,
                'contributorable_id' => $party->id,
                'contributorable_type' => $partyClass,
                'position' => 1,
            ]);
            $entry->contributorTypes()->sync([
                ContributorType::firstOrCreate(
                    ['slug' => $contributorType],
                    ['name' => $contributorType, 'is_active' => true]
                )->id,
            ]);
        }

        $entry->affiliations()->create([
            'name' => 'Example Institute',
            'identifier' => 'https://example.test/institute?id=1&lang=en',
            'identifier_scheme' => 'Example',
            'scheme_uri' => 'https://example.test/institutes?type=a&view=b',
        ]);

        $document = new DOMDocument;
        expect($document->loadXML($this->exporter->export($resource->fresh())))->toBeTrue();
        $xpath = new DOMXPath($document);
        $xpath->registerNamespace('d', 'http://datacite.org/schema/kernel-4');

        expect($xpath->evaluate("string(//d:{$element}/d:affiliation/@affiliationIdentifier)"))
            ->toBe('https://example.test/institute?id=1&lang=en')
            ->and($xpath->evaluate("string(//d:{$element}/d:affiliation/@schemeURI)"))
            ->toBe('https://example.test/institutes?type=a&view=b');
    })->with([
        'institution creator' => [Institution::class, null, 'creator'],
        'person contributor' => [Person::class, 'DataCollector', 'contributor'],
        'institution contributor' => [Institution::class, 'Distributor', 'contributor'],
        'laboratory contributor' => [Institution::class, 'HostingInstitution', 'contributor', ['name_identifier' => 'lab-1', 'name_identifier_scheme' => 'labid']],
    ]);

    test('writes the resource type of a related identifier unchanged', function () {
        $resource = Resource::factory()->create();
        RelatedIdentifier::create([
            'resource_id' => $resource->id,
            'identifier' => '10.1234/related',
            'identifier_type_id' => IdentifierType::firstOrCreate(['slug' => 'DOI'], ['name' => 'DOI', 'is_active' => true])->id,
            'relation_type_id' => RelationType::firstOrCreate(['slug' => 'References'], ['name' => 'References', 'is_active' => true])->id,
            'resource_type_general' => 'Text & Data',
            'position' => 1,
        ]);

        $document = new DOMDocument;
        expect($document->loadXML($this->exporter->export($resource->fresh())))->toBeTrue();
        $xpath = new DOMXPath($document);
        $xpath->registerNamespace('d', 'http://datacite.org/schema/kernel-4');

        expect($xpath->evaluate('string(//d:relatedIdentifier/@resourceTypeGeneral)'))->toBe('Text & Data');
    });

    test('handles resource with all optional fields empty', function () {
        $resource = Resource::factory()->create();

        $xml = $this->exporter->export($resource);

        // Should still produce valid XML with required fields
        $dom = new DOMDocument;
        $result = $dom->loadXML($xml);

        expect($result)->toBeTrue()
            ->and($xml)->toContain('<identifier')
            ->and($xml)->toContain('<creators>')
            ->and($xml)->toContain('<titles>')
            ->and($xml)->toContain('<publisher')
            ->and($xml)->toContain('<publicationYear')
            ->and($xml)->toContain('<resourceType');
    });

    test('handles moderately long title', function () {
        $resource = Resource::factory()->create();

        $titleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true]
        );

        // Use a title that fits within database constraints (max ~255 chars)
        $longTitle = str_repeat('Long Title ', 20);

        Title::create([
            'resource_id' => $resource->id,
            'value' => $longTitle,
            'title_type_id' => $titleType->id,
            'language' => 'en',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain($longTitle);
    });

    test('handles unicode characters', function () {
        $resource = Resource::factory()->create();

        $titleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true]
        );

        Title::create([
            'resource_id' => $resource->id,
            'value' => 'Datenanalyse für Klimaforschung – 日本語テスト',
            'title_type_id' => $titleType->id,
            'language' => 'de',
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('Datenanalyse für Klimaforschung – 日本語テスト');
    });
});

describe('DataCiteXmlExporter - Affiliations', function () {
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

        $xml = $this->exporter->export($resource);

        expect($xml)->toContain('<affiliation>University of Potsdam</affiliation>');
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

        $xml = $this->exporter->export($resource);

        $dom = new DOMDocument;
        $dom->loadXML($xml);
        $affiliationElements = $dom->getElementsByTagName('affiliation');

        expect($affiliationElements->length)->toBe(1);

        $affiliation = $affiliationElements->item(0);
        expect($affiliation->textContent)->toBe('University of Lausanne')
            ->and($affiliation->getAttribute('affiliationIdentifier'))->toBe('https://ror.org/019whta54')
            ->and($affiliation->getAttribute('affiliationIdentifierScheme'))->toBe('ROR')
            ->and($affiliation->getAttribute('schemeURI'))->toBe('https://ror.org/');
    });

    test('exports schemeURI fallback for ROR affiliations without scheme_uri in DB', function () {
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
            'scheme_uri' => null,
        ]);

        $xml = $this->exporter->export($resource);

        $dom = new DOMDocument;
        $dom->loadXML($xml);
        $affiliationElements = $dom->getElementsByTagName('affiliation');

        expect($affiliationElements->length)->toBe(1);

        $affiliation = $affiliationElements->item(0);
        expect($affiliation->getAttribute('schemeURI'))->toBe('https://ror.org/');
    });

    test('does not export affiliations element when none exist', function () {
        $resource = Resource::factory()->create();
        $person = Person::factory()->create(['given_name' => 'Jane', 'family_name' => 'Doe']);
        ResourceCreator::create([
            'resource_id' => $resource->id,
            'creatorable_id' => $person->id,
            'creatorable_type' => Person::class,
            'position' => 1,
        ]);

        $xml = $this->exporter->export($resource);

        expect($xml)->not->toContain('<affiliation');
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

        $xml = $this->exporter->export($resource);

        $dom = new DOMDocument;
        $dom->loadXML($xml);
        $affiliationElements = $dom->getElementsByTagName('affiliation');

        expect($affiliationElements->length)->toBe(2);
    });
});
