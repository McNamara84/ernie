<?php

declare(strict_types=1);

use App\Http\Requests\Concerns\ValidatesIdentifierChecksums;
use App\Http\Requests\StoreResourceRequest;
use App\Models\Community;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\User;
use Database\Seeders\ContributorTypeSeeder;
use Database\Seeders\DescriptionTypeSeeder;
use Database\Seeders\FunderIdentifierTypeSeeder;
use Database\Seeders\IdentifierTypeSeeder;
use Database\Seeders\LanguageSeeder;
use Database\Seeders\PublisherSeeder;
use Database\Seeders\RelationTypeSeeder;
use Database\Seeders\ResourceTypeSeeder;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Support\Facades\Http;

covers(StoreResourceRequest::class, ValidatesIdentifierChecksums::class);

beforeEach(function (): void {
    Http::preventStrayRequests();
    $this->seed([
        TitleTypeSeeder::class, DescriptionTypeSeeder::class,
        IdentifierTypeSeeder::class, RelationTypeSeeder::class,
        ResourceTypeSeeder::class, ContributorTypeSeeder::class,
        LanguageSeeder::class, PublisherSeeder::class, FunderIdentifierTypeSeeder::class,
    ]);
    $this->user = User::factory()->create();
    $right = Right::factory()->create();
    $community = Community::create(['name' => 'Check digit test community']);
    $this->payload = [
        'year' => 2026, 'resourceType' => ResourceType::where('slug', 'dataset')->firstOrFail()->id,
        'accessLevel' => 'open', 'titles' => [['title' => 'Check digit test', 'titleType' => 'MainTitle']],
        'licenses' => [$right->identifier], 'community_id' => $community->id,
        'authors' => [['type' => 'person', 'firstName' => 'Ada', 'lastName' => 'Lovelace', 'isContact' => false, 'affiliations' => [], 'position' => 0]],
        'descriptions' => [['descriptionType' => 'Abstract', 'description' => 'Check digit test resource.']],
    ];
});

it('rejects a wrong check digit on the final save and names the editor section', function (array $overrides, string $key, string $message): void {
    $payload = array_replace($this->payload, $overrides);

    $this->actingAs($this->user)->postJson('/editor/resources', $payload)
        ->assertUnprocessable()
        ->assertJsonValidationErrors([$key => $message]);

    expect(Resource::count())->toBe(0);
})->with([
    'related ISBN' => [
        ['relatedIdentifiers' => [['identifier' => '978-0-306-40615-8', 'identifierType' => 'ISBN', 'relationType' => 'IsSupplementTo']]],
        'relatedIdentifiers.0.identifier',
        '[Related Work] The ISBN check digit is wrong. Please verify the ISBN.',
    ],
    'related ISSN in a portal URL' => [
        ['relatedIdentifiers' => [['identifier' => 'https://portal.issn.org/resource/ISSN/0378-5954', 'identifierType' => 'ISSN', 'relationType' => 'IsPublishedIn']]],
        'relatedIdentifiers.0.identifier',
        '[Related Work] The ISSN check digit is wrong. Please verify the ISSN.',
    ],
    'related EAN-13 of the wrong length' => [
        ['relatedIdentifiers' => [['identifier' => '400638133393', 'identifierType' => 'EAN13', 'relationType' => 'References']]],
        'relatedIdentifiers.0.identifier',
        '[Related Work] The EAN-13 must have 13 digits.',
    ],
    'related UPC' => [
        ['relatedIdentifiers' => [['identifier' => '036000291453', 'identifierType' => 'UPC', 'relationType' => 'References']]],
        'relatedIdentifiers.0.identifier',
        '[Related Work] The UPC check digit is wrong. Please verify the UPC.',
    ],
    'author ORCID' => [
        ['authors' => [['type' => 'person', 'firstName' => 'Ada', 'lastName' => 'Lovelace', 'orcid' => '0000-0002-1825-0098', 'isContact' => false, 'affiliations' => [], 'position' => 0]]],
        'authors.0.orcid',
        '[Authors] The ORCID iD check digit is wrong. Please verify the ORCID iD.',
    ],
    'author affiliation ROR' => [
        ['authors' => [['type' => 'person', 'firstName' => 'Ada', 'lastName' => 'Lovelace', 'isContact' => false, 'position' => 0,
            'affiliations' => [['value' => 'Wrong institute', 'rorId' => 'https://ror.org/03j7hsg31']]]]],
        'authors.0.affiliations.0.rorId',
        '[Authors] The ROR ID check digits are wrong. Please verify the ROR ID.',
    ],
    'institution author ROR' => [
        ['authors' => [['type' => 'institution', 'institutionName' => 'Wrong institute', 'rorId' => 'https://ror.org/03j7hsg31', 'affiliations' => [], 'position' => 0]]],
        'authors.0.rorId',
        '[Authors] The ROR ID check digits are wrong. Please verify the ROR ID.',
    ],
    'institution author ISNI identifier' => [
        ['authors' => [['type' => 'institution', 'institutionName' => 'Wrong institute', 'identifier' => '0000 0001 2103 2684', 'identifierType' => 'ISNI', 'affiliations' => [], 'position' => 0]]],
        'authors.0.identifier',
        '[Authors] The ISNI check digit is wrong. Please verify the ISNI.',
    ],
    'contributor ORCID' => [
        ['contributors' => [['type' => 'person', 'firstName' => 'Grace', 'lastName' => 'Hopper', 'orcid' => 'https://orcid.org/0000-0002-1825-0098', 'roles' => ['DataCollector'], 'affiliations' => [], 'position' => 0]]],
        'contributors.0.orcid',
        '[Contributors] The ORCID iD check digit is wrong. Please verify the ORCID iD.',
    ],
    'contributor affiliation ROR' => [
        ['contributors' => [['type' => 'person', 'firstName' => 'Grace', 'lastName' => 'Hopper', 'roles' => ['DataCollector'], 'position' => 0,
            'affiliations' => [['value' => 'Wrong institute', 'rorId' => '04z8jg39']]]]],
        'contributors.0.affiliations.0.rorId',
        '[Contributors] The ROR ID must have 9 characters, for example 04z8jg394.',
    ],
    'institution contributor ROR identifier' => [
        ['contributors' => [['type' => 'institution', 'institutionName' => 'Wrong institute', 'identifier' => 'https://ror.org/03j7hsg31', 'identifierType' => 'ROR', 'roles' => ['HostingInstitution'], 'affiliations' => [], 'position' => 0]]],
        'contributors.0.identifier',
        '[Contributors] The ROR ID check digits are wrong. Please verify the ROR ID.',
    ],
    'funder ISNI' => [
        ['fundingReferences' => [['funderName' => 'Wrong funder', 'funderIdentifier' => 'https://isni.org/isni/0000000121032684', 'funderIdentifierType' => 'ISNI']]],
        'fundingReferences.0.funderIdentifier',
        '[Funding References] The ISNI check digit is wrong. Please verify the ISNI.',
    ],
    'funder ROR detected without a type' => [
        ['fundingReferences' => [['funderName' => 'Wrong funder', 'funderIdentifier' => 'https://ror.org/03j7hsg31']]],
        'fundingReferences.0.funderIdentifier',
        '[Funding References] The ROR ID check digits are wrong. Please verify the ROR ID.',
    ],
    'MSL laboratory affiliation ROR' => [
        ['mslLaboratories' => [['identifier' => 'lab-1', 'name' => 'Rock lab', 'affiliation_name' => 'Wrong institute', 'affiliation_ror' => 'https://ror.org/03j7hsg31', 'position' => 0]]],
        'mslLaboratories.0.affiliation_ror',
        '[MSL Laboratories] The ROR ID check digits are wrong. Please verify the ROR ID.',
    ],
]);

it('saves the same values as a draft', function (): void {
    $payload = array_replace($this->payload, [
        'authors' => [['type' => 'person', 'firstName' => 'Ada', 'lastName' => 'Lovelace', 'orcid' => '0000-0002-1825-0098', 'isContact' => false, 'position' => 0,
            'affiliations' => [['value' => 'Wrong institute', 'rorId' => 'https://ror.org/03j7hsg31']]]],
        'relatedIdentifiers' => [['identifier' => '978-0-306-40615-8', 'identifierType' => 'ISBN', 'relationType' => 'IsSupplementTo']],
        'fundingReferences' => [['funderName' => 'Wrong funder', 'funderIdentifier' => '0000 0001 2103 2684', 'funderIdentifierType' => 'ISNI']],
    ]);

    $this->actingAs($this->user)->postJson('/editor/resources/draft', $payload)->assertSuccessful();

    expect(Resource::latest('id')->firstOrFail()->relatedIdentifiers()->sole()->identifier)->toBe('978-0-306-40615-8');
});

it('saves correct and unchecked identifiers on the final save', function (): void {
    $payload = array_replace($this->payload, [
        'authors' => [
            ['type' => 'person', 'firstName' => 'Ada', 'lastName' => 'Lovelace', 'orcid' => 'https://orcid.org/0000-0002-1825-0097', 'isContact' => false, 'position' => 0,
                'affiliations' => [['value' => 'GFZ', 'rorId' => 'https://ror.org/04z8jg394'], ['value' => 'Free text only']]],
            ['type' => 'institution', 'institutionName' => 'European Space Agency', 'rorId' => 'https://ror.org/03wd9za21', 'affiliations' => [], 'position' => 1],
        ],
        'relatedIdentifiers' => [
            ['identifier' => 'ISBN 978-0-306-40615-7', 'identifierType' => 'ISBN', 'relationType' => 'IsSupplementTo'],
            ['identifier' => '0378-5955', 'identifierType' => 'EISSN', 'relationType' => 'IsPublishedIn'],
            ['identifier' => '9780306406157 (pbk.)', 'identifierType' => 'ISBN', 'relationType' => 'References'],
            ['identifier' => '10.5880/GFZ.1.2.2024.001', 'identifierType' => 'DOI', 'relationType' => 'References'],
        ],
        'fundingReferences' => [
            ['funderName' => 'ISNI funder', 'funderIdentifier' => '0000 0001 2103 2683', 'funderIdentifierType' => 'ISNI'],
            ['funderName' => 'Crossref funder', 'funderIdentifier' => 'https://doi.org/10.13039/501100001659', 'funderIdentifierType' => 'Crossref Funder ID'],
            ['funderName' => 'Other funder', 'funderIdentifier' => 'internal-42', 'funderIdentifierType' => 'Other'],
        ],
    ]);

    $this->actingAs($this->user)->postJson('/editor/resources', $payload)->assertSuccessful();

    expect(Resource::latest('id')->firstOrFail()->relatedIdentifiers()->count())->toBe(4);
});

it('only checks an untyped funder identifier when the registry host starts it, like the editor', function (): void {
    // FunderIdentifierTypeDetector finds "isni.org" and "ror.org/" anywhere, but the check digits are only read
    // from an identifier that starts with the registry host. The editor warns about exactly the same values.
    $payload = array_replace($this->payload, [
        'fundingReferences' => [
            ['funderName' => 'Embedded ISNI', 'funderIdentifier' => 'https://example.org/?u=https://isni.org/isni/0000000121032684'],
            ['funderName' => 'Look-alike ISNI host', 'funderIdentifier' => 'https://isni.org.example.com/isni/0000000121032684'],
            ['funderName' => 'Embedded ROR', 'funderIdentifier' => 'https://example.org/ror.org/03j7hsg31'],
            ['funderName' => 'ROR API URL', 'funderIdentifier' => 'https://api.ror.org/organizations/03j7hsg31'],
        ],
    ]);

    $this->actingAs($this->user)->postJson('/editor/resources', $payload)->assertSuccessful();

    expect(Resource::latest('id')->firstOrFail()->fundingReferences()->count())->toBe(4);
});

it('reports every wrong identifier at once and leaves the correct ones alone', function (): void {
    $payload = array_replace($this->payload, [
        'relatedIdentifiers' => [
            ['identifier' => '978-0-306-40615-7', 'identifierType' => 'ISBN', 'relationType' => 'IsSupplementTo'],
            ['identifier' => '978-0-306-40615-8', 'identifierType' => 'ISBN', 'relationType' => 'References'],
            ['identifier' => '0378-5954', 'identifierType' => 'ISSN', 'relationType' => 'IsPublishedIn'],
        ],
    ]);

    $this->actingAs($this->user)->postJson('/editor/resources', $payload)
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['relatedIdentifiers.1.identifier', 'relatedIdentifiers.2.identifier'])
        ->assertJsonMissingValidationErrors('relatedIdentifiers.0.identifier');
});
