<?php

declare(strict_types=1);

use App\Enums\AccessLevel;
use App\Models\Affiliation;
use App\Models\ContributorType;
use App\Models\DateType;
use App\Models\Description;
use App\Models\DescriptionType;
use App\Models\FunderIdentifierType;
use App\Models\FundingReference;
use App\Models\GeoLocation;
use App\Models\IdentifierType;
use App\Models\Institution;
use App\Models\Person;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\ResourceDate;
use App\Models\ResourceRight;
use App\Models\Right;
use App\Models\Subject;
use App\Models\Title;
use App\Services\Editor\EditorDataTransformer;
use Database\Seeders\DateTypeSeeder;
use Database\Seeders\DescriptionTypeSeeder;
use Database\Seeders\ResourceTypeSeeder;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;

uses(RefreshDatabase::class);

covers(EditorDataTransformer::class);

beforeEach(function (): void {
    foreach (['metaworks', 'legacy_metaworks', 'igsn_legacy'] as $connection) {
        config(["database.connections.{$connection}" => ['driver' => 'retired']]);
    }
    $this->transformer = new EditorDataTransformer;
    $this->resource = Resource::factory()->create(['publication_year' => 2025, 'version' => '1.0']);
});

// =========================================================================
// transformResource
// =========================================================================

describe('transformResource', function (): void {
    it('reports completed transformation groups in order without changing the payload', function (): void {
        $this->resource->load([
            'resourceType', 'language', 'titles.titleType', 'rights', 'resourceRights.right',
            'creators.creatorable', 'creators.affiliations',
            'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes',
            'descriptions.descriptionType', 'dates.dateType', 'subjects', 'geoLocations',
            'relatedIdentifiers.identifierType', 'relatedIdentifiers.relationType',
            'fundingReferences.funderIdentifierType', 'instruments', 'community', 'landingPage.externalDomain',
        ]);

        $phases = [];
        $withProgress = $this->transformer->transformResource(
            $this->resource,
            function (string $phase) use (&$phases): void {
                $phases[] = $phase;
            },
        );
        $withoutProgress = $this->transformer->transformResource($this->resource);

        expect($phases)->toBe(['people', 'identification', 'content', 'related'])
            ->and($withProgress)->toBe($withoutProgress);
    });

    it('returns all expected top-level keys', function (): void {
        $this->resource->load([
            'titles.titleType', 'rights', 'creators.creatorable', 'creators.affiliations',
            'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes',
            'descriptions.descriptionType', 'dates.dateType', 'subjects', 'geoLocations',
            'relatedIdentifiers.identifierType', 'relatedIdentifiers.relationType',
            'fundingReferences', 'language',
        ]);

        $result = $this->transformer->transformResource($this->resource);

        expect($result)->toHaveKeys([
            'doi', 'year', 'version', 'language', 'resourceType', 'initialAccessLevel', 'resourceId',
            'titles', 'initialLicenses', 'authors', 'contributors',
            'descriptions', 'dates', 'gcmdKeywords', 'freeKeywords',
            'coverages', 'relatedWorks', 'fundingReferences', 'mslLaboratories',
        ]);
    });

    it('returns correct scalar values', function (): void {
        $this->resource->load([
            'titles.titleType', 'rights', 'creators.creatorable', 'creators.affiliations',
            'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes',
            'descriptions.descriptionType', 'dates.dateType', 'subjects', 'geoLocations',
            'relatedIdentifiers.identifierType', 'relatedIdentifiers.relationType',
            'fundingReferences', 'language',
        ]);

        $result = $this->transformer->transformResource($this->resource);

        expect($result['year'])->toBe('2025')
            ->and($result['version'])->toBe('1.0')
            ->and($result['resourceId'])->toBe((string) $this->resource->id);
    });

    it('returns empty string for null doi', function (): void {
        $resource = Resource::factory()->create(['doi' => null]);
        $resource->load([
            'titles.titleType', 'rights', 'creators.creatorable', 'creators.affiliations',
            'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes',
            'descriptions.descriptionType', 'dates.dateType', 'subjects', 'geoLocations',
            'relatedIdentifiers.identifierType', 'relatedIdentifiers.relationType',
            'fundingReferences', 'language',
        ]);

        $result = $this->transformer->transformResource($resource);

        expect($result['doi'])->toBe('');
    });

    it('returns empty string for null version', function (): void {
        $resource = Resource::factory()->create(['version' => null]);
        $resource->load([
            'titles.titleType', 'rights', 'creators.creatorable', 'creators.affiliations',
            'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes',
            'descriptions.descriptionType', 'dates.dateType', 'subjects', 'geoLocations',
            'relatedIdentifiers.identifierType', 'relatedIdentifiers.relationType',
            'fundingReferences', 'language',
        ]);

        $result = $this->transformer->transformResource($resource);

        expect($result['version'])->toBe('');
    });

    it('returns empty string for null access level', function (): void {
        $resource = Resource::factory()->create(['access_level' => null]);
        $resource->load([
            'titles.titleType', 'rights', 'creators.creatorable', 'creators.affiliations',
            'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes',
            'descriptions.descriptionType', 'dates.dateType', 'subjects', 'geoLocations',
            'relatedIdentifiers.identifierType', 'relatedIdentifiers.relationType',
            'fundingReferences', 'language',
        ]);

        $result = $this->transformer->transformResource($resource);

        expect($result['initialAccessLevel'])->toBe('');
    });

    it('returns the persisted access level value', function (): void {
        $resource = Resource::factory()->create(['access_level' => AccessLevel::RESTRICTED]);
        $resource->load([
            'titles.titleType', 'rights', 'creators.creatorable', 'creators.affiliations',
            'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes',
            'descriptions.descriptionType', 'dates.dateType', 'subjects', 'geoLocations',
            'relatedIdentifiers.identifierType', 'relatedIdentifiers.relationType',
            'fundingReferences', 'language',
        ]);

        $result = $this->transformer->transformResource($resource);

        expect($result['initialAccessLevel'])->toBe(AccessLevel::RESTRICTED->value);
    });
});

// =========================================================================
// transformTitles
// =========================================================================

describe('transformTitles', function (): void {
    it('transforms main title', function (): void {
        Title::factory()->create([
            'resource_id' => $this->resource->id,
            'value' => 'Test Dataset Title',
        ]);
        $this->resource->load('titles.titleType');

        $result = $this->transformer->transformTitles($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['title'])->toBe('Test Dataset Title')
            ->and($result[0]['titleType'])->toBe('main-title');
    });

    it('transforms alternative title with kebab-case type', function (): void {
        Title::factory()->alternativeTitle()->create([
            'resource_id' => $this->resource->id,
            'value' => 'Alt Title',
        ]);
        $this->resource->load('titles.titleType');

        $result = $this->transformer->transformTitles($this->resource);

        expect($result[0]['titleType'])->toBe('alternative-title');
    });

    it('transforms subtitle', function (): void {
        Title::factory()->subtitle()->create([
            'resource_id' => $this->resource->id,
            'value' => 'A Subtitle',
        ]);
        $this->resource->load('titles.titleType');

        $result = $this->transformer->transformTitles($this->resource);

        expect($result[0]['titleType'])->toBe('subtitle');
    });

    it('includes language field for titles', function (): void {
        Title::factory()->create([
            'resource_id' => $this->resource->id,
            'value' => 'German Title',
            'language' => 'de',
        ]);
        Title::factory()->alternativeTitle()->create([
            'resource_id' => $this->resource->id,
            'value' => 'English Alt',
            'language' => 'en',
        ]);
        Title::factory()->create([
            'resource_id' => $this->resource->id,
            'value' => 'No Language Title',
            'language' => null,
        ]);
        $this->resource->load('titles.titleType');

        $result = $this->transformer->transformTitles($this->resource);

        $languages = array_column($result, 'language');
        expect($languages)->toContain('de')
            ->and($languages)->toContain('en')
            ->and($languages)->toContain(null);
    });
});

// =========================================================================
// transformLicenses
// =========================================================================

describe('transformLicenses', function (): void {
    it('returns a linked CRC806 fallback as the selected SPDX license', function (): void {
        $right = Right::query()->create([
            'identifier' => 'CC-BY-NC-ND-4.0',
            'name' => 'Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 International',
            'uri' => 'https://creativecommons.org/licenses/by-nc-nd/4.0',
            'scheme_uri' => 'https://spdx.org/licenses/',
            'is_active' => true,
        ]);
        ResourceRight::query()->create([
            'resource_id' => $this->resource->id,
            'rights_id' => $right->id,
            'rights_text' => 'CC BY-NC-ND',
            'rights_uri' => 'https://creativecommons.org/licenses/by-nc-nd/4.0',
            'rights_identifier' => 'CC-BY-NC-ND-4.0',
            'rights_identifier_scheme' => 'SPDX',
            'scheme_uri' => 'https://spdx.org/licenses/',
            'source' => 'legacy-crc806',
        ]);
        $this->resource->load('rights');

        expect($this->transformer->transformLicenses($this->resource))
            ->toBe(['CC-BY-NC-ND-4.0']);
    });

    it('returns license identifiers', function (): void {
        $right = Right::factory()->ccBy4()->create();
        $this->resource->rights()->attach($right->id);
        $this->resource->load('rights');

        $result = $this->transformer->transformLicenses($this->resource);

        expect($result)->toBeArray()
            ->and($result[0])->toBe('CC-BY-4.0');
    });

    it('returns empty array when no licenses attached', function (): void {
        $this->resource->load('rights');

        $result = $this->transformer->transformLicenses($this->resource);

        expect($result)->toBeEmpty();
    });
    it('keeps custom catalog rights out of SPDX license identifiers', function (): void {
        $spdxRight = Right::factory()->ccBy4()->create();
        $customRight = Right::query()->create([
            'identifier' => 'CUSTOM-COMMUNITY-123456789ABC',
            'name' => 'Community Data License',
            'uri' => 'https://example.test/licenses/community-data',
            'scheme_uri' => null,
        ]);

        ResourceRight::query()->create([
            'resource_id' => $this->resource->id,
            'rights_id' => $spdxRight->id,
        ]);
        ResourceRight::query()->create([
            'resource_id' => $this->resource->id,
            'rights_id' => $customRight->id,
        ]);
        $this->resource->load(['rights', 'resourceRights.right']);

        expect($this->transformer->transformLicenses($this->resource))->toBe(['CC-BY-4.0']);
    });
});

// =========================================================================
// transformRawRights
// =========================================================================

describe('transformRawRights', function (): void {
    it('returns cleaned imported rights statements for editor round-trips', function (): void {
        ResourceRight::create([
            'resource_id' => $this->resource->id,
            'rights_text' => 'CC BY 4.0',
            'rights_uri' => 'http://creativecommons.org/licenses/by/4.0',
            'rights_identifier' => 'CC-BY-4.0',
            'rights_identifier_scheme' => 'SPDX',
            'scheme_uri' => 'https://spdx.org/licenses/',
            'language' => 'en',
            'source' => 'xml-upload',
        ]);
        ResourceRight::create([
            'resource_id' => $this->resource->id,
            'rights_text' => null,
            'rights_uri' => null,
            'rights_identifier' => null,
        ]);
        $this->resource->load('resourceRights');

        $result = $this->transformer->transformRawRights($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0])->toMatchArray([
                'rights' => 'CC BY 4.0',
                'rightsUri' => 'http://creativecommons.org/licenses/by/4.0',
                'rightsIdentifier' => 'CC-BY-4.0',
                'rightsIdentifierScheme' => 'SPDX',
                'schemeUri' => 'https://spdx.org/licenses/',
                'lang' => 'en',
                'source' => 'xml-upload',
            ])
            ->and($result[0]['sourceResourceRightId'])->toBeInt();
    });
    it('returns linked custom catalog rights as editable raw rights rows', function (): void {
        $customRight = Right::query()->create([
            'identifier' => 'CUSTOM-COMMUNITY-123456789ABC',
            'name' => 'Community Data License',
            'uri' => 'https://example.test/licenses/community-data',
            'scheme_uri' => null,
        ]);
        $resourceRight = ResourceRight::query()->create([
            'resource_id' => $this->resource->id,
            'rights_id' => $customRight->id,
        ]);
        $this->resource->load('resourceRights.right');

        $result = $this->transformer->transformRawRights($this->resource);

        expect($result)->toBe([
            [
                'sourceResourceRightId' => $resourceRight->id,
                'rights' => 'Community Data License',
                'rightsUri' => 'https://example.test/licenses/community-data',
            ],
        ]);
    });
});

// =========================================================================
// transformCreators
// =========================================================================

describe('transformCreators', function (): void {
    it('passes an unstructured creator snapshot through the editor payload', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Global',
            'family_name' => 'Identity',
        ]);
        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
            'name_snapshot' => 'The Artist',
            'given_name_snapshot' => null,
            'family_name_snapshot' => null,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        expect($this->transformer->transformCreators($this->resource)['authors'][0])->toMatchArray([
            'firstName' => '',
            'lastName' => '',
            'nameSnapshot' => 'The Artist',
        ]);
    });

    it('passes a structured creator snapshot through the editor payload', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Philipp',
            'family_name' => 'Sommer',
        ]);
        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
            'name_snapshot' => 'Philipp Sommer',
            'given_name_snapshot' => 'Philipp S.',
            'family_name_snapshot' => 'Sommer',
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        expect($this->transformer->transformCreators($this->resource)['authors'][0])->toMatchArray([
            'firstName' => 'Philipp S.',
            'lastName' => 'Sommer',
            'nameSnapshot' => 'Philipp Sommer',
        ]);
    });

    it('keeps distinct resource spellings that share one person as separate authors', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Philipp',
            'family_name' => 'Sommer',
        ]);
        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
            'name_snapshot' => 'Sommer, Philipp',
            'given_name_snapshot' => 'Philipp',
            'family_name_snapshot' => 'Sommer',
        ]);
        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 2,
            'name_snapshot' => 'Sommer, Philipp S.',
            'given_name_snapshot' => 'Philipp S.',
            'family_name_snapshot' => 'Sommer',
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $authors = $this->transformer->transformCreators($this->resource)['authors'];

        expect($authors)->toHaveCount(2)
            ->and(array_column($authors, 'nameSnapshot'))->toBe([
                'Sommer, Philipp',
                'Sommer, Philipp S.',
            ]);
    });

    it('groups legacy creator rows while preserving a separate author for the same identity and name', function (): void {
        $person = Person::factory()->create(['given_name' => 'Ada', 'family_name' => 'Lovelace']);
        foreach ([false, false, true] as $position => $separate) {
            ResourceCreator::factory()->forPerson($person)->create([
                'resource_id' => $this->resource->id,
                'position' => $position,
                'keep_separate_in_editor' => $separate,
            ]);
        }

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);
        $authors = $this->transformer->transformCreators($this->resource)['authors'];

        expect(array_column($authors, 'position'))->toBe([0, 2])
            ->and(array_column($authors, 'lastName'))->toBe(['Lovelace', 'Lovelace'])
            ->and($authors[1]['keepSeparateInEditor'])->toBeTrue();
    });

    it('transforms person creator to author', function (): void {
        $person = Person::factory()->withOrcid('0000-0002-1825-0097')->create([
            'given_name' => 'John',
            'family_name' => 'Doe',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'])->toHaveCount(1)
            ->and($result['authors'][0]['type'])->toBe('person')
            ->and($result['authors'][0]['firstName'])->toBe('John')
            ->and($result['authors'][0]['lastName'])->toBe('Doe')
            ->and($result['authors'][0]['orcid'])->toBeString()
            ->and($result['authors'][0]['orcidVerified'])->toBeTrue();
    });

    it('sets orcidVerified to true for creator with ORCID stored as URL', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Julia',
            'family_name' => 'URL',
            'name_identifier' => 'https://orcid.org/0000-0002-1825-0097',
            'name_identifier_scheme' => 'ORCID',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['orcidVerified'])->toBeTrue();
    });

    it('sets orcidVerified to true for creator with www.orcid.org URL', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Julia',
            'family_name' => 'WWW',
            'name_identifier' => 'https://www.orcid.org/0000-0002-1825-0097',
            'name_identifier_scheme' => 'ORCID',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['orcidVerified'])->toBeTrue();
    });

    it('sets orcidVerified to false for person creator without orcid', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Alice',
            'family_name' => 'Wonder',
            'name_identifier' => null,
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['orcidVerified'])->toBeFalse();
    });

    it('sets orcidVerified to true for person contributor with orcid', function (): void {
        $person = Person::factory()->withOrcid('0000-0002-1825-0097')->create([
            'given_name' => 'Bob',
            'family_name' => 'Builder',
        ]);

        ResourceContributor::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['contributors'][0]['orcidVerified'])->toBeTrue();
    });

    it('sets orcidVerified to false for person contributor without orcid', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Carol',
            'family_name' => 'Danvers',
            'name_identifier' => null,
        ]);

        ResourceContributor::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['contributors'][0]['orcidVerified'])->toBeFalse();
    });

    it('sets orcidVerified to false for creator with non-ORCID identifier scheme', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Eve',
            'family_name' => 'Torres',
            'name_identifier' => 'https://isni.org/isni/0000000121032683',
            'name_identifier_scheme' => 'ISNI',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['orcidVerified'])->toBeFalse();
    });

    it('sets orcidVerified to true for creator with null scheme (legacy data)', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Frank',
            'family_name' => 'Legacy',
            'name_identifier' => '0000-0001-2345-6789',
            'name_identifier_scheme' => null,
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['orcidVerified'])->toBeTrue();
    });

    it('sets orcidVerified to false for creator with whitespace-only identifier', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Grace',
            'family_name' => 'Hopper',
            'name_identifier' => '   ',
            'name_identifier_scheme' => 'ORCID',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['orcidVerified'])->toBeFalse();
    });

    it('sets orcidVerified to false for contributor with non-ORCID identifier scheme', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Harold',
            'family_name' => 'Finch',
            'name_identifier' => 'https://isni.org/isni/0000000121032683',
            'name_identifier_scheme' => 'ISNI',
        ]);

        ResourceContributor::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['contributors'][0]['orcidVerified'])->toBeFalse();
    });

    it('sets orcidVerified to false for creator with invalid ORCID checksum', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Ivan',
            'family_name' => 'Badcheck',
            'name_identifier' => '0000-0002-1825-0000',
            'name_identifier_scheme' => 'ORCID',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['orcidVerified'])->toBeFalse();
    });

    it('sets orcidVerified to false for creator with malformed ORCID string', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Jane',
            'family_name' => 'Malformed',
            'name_identifier' => 'not-an-orcid',
            'name_identifier_scheme' => 'ORCID',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['orcidVerified'])->toBeFalse();
    });

    it('sets orcidVerified to true for creator with mixed-case scheme', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Kate',
            'family_name' => 'Case',
            'name_identifier' => '0000-0002-1825-0097',
            'name_identifier_scheme' => 'Orcid',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['orcidVerified'])->toBeTrue();
    });

    it('transforms institution creator to author', function (): void {
        $institution = Institution::factory()->withRor()->create(['name' => 'GFZ Potsdam']);

        ResourceCreator::factory()->forInstitution($institution)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'])->toHaveCount(1)
            ->and($result['authors'][0]['type'])->toBe('institution')
            ->and($result['authors'][0]['institutionName'])->toBe('GFZ Potsdam');
    });

    it('exposes rorId only for ROR institution identifiers', function (string $identifier, ?string $scheme, string $rorId): void {
        $institution = Institution::factory()->create([
            'name_identifier' => $identifier,
            'name_identifier_scheme' => $scheme,
        ]);
        ResourceCreator::factory()->forInstitution($institution)->create(['resource_id' => $this->resource->id]);
        ResourceContributor::factory()->forInstitution($institution)->create(['resource_id' => $this->resource->id]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);
        $result = $this->transformer->transformCreators($this->resource);

        $identity = ['identifier' => $identifier, 'identifierType' => $scheme, 'rorId' => $rorId];
        expect($result['authors'][0])->toMatchArray($identity)
            ->and($result['contributors'][0])->toMatchArray($identity);
    })->with([
        'ROR' => ['https://ror.org/04z8jg394', 'ROR', 'https://ror.org/04z8jg394'],
        'lowercase ROR' => ['https://ror.org/04z8jg394', 'ror', 'https://ror.org/04z8jg394'],
        'GRID' => ['grid.1234.5', 'GRID', ''],
        'ISNI' => ['https://isni.org/isni/0000000121032683', 'ISNI', ''],
        'custom' => ['org-1234', 'Example', ''],
        'untyped' => ['org-1234', null, ''],
    ]);

    it('filters out MSL laboratories from authors', function (): void {
        $lab = Institution::factory()->create([
            'name' => 'Test Lab',
            'name_identifier' => 'lab-001',
            'name_identifier_scheme' => 'labid',
        ]);

        ResourceCreator::factory()->forInstitution($lab)->create([
            'resource_id' => $this->resource->id,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'])->toBeEmpty();
    });

    it('sorts authors by position', function (): void {
        $person1 = Person::factory()->create(['given_name' => 'Alice']);
        $person2 = Person::factory()->create(['given_name' => 'Bob']);

        ResourceCreator::factory()->forPerson($person2)->create([
            'resource_id' => $this->resource->id,
            'position' => 2,
        ]);
        ResourceCreator::factory()->forPerson($person1)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['firstName'])->toBe('Alice')
            ->and($result['authors'][1]['firstName'])->toBe('Bob');
    });

    it('collects unique affiliations from creators', function (): void {
        $person = Person::factory()->create();
        $creator = ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
        ]);

        Affiliation::create([
            'affiliatable_type' => ResourceCreator::class,
            'affiliatable_id' => $creator->id,
            'name' => 'GFZ Potsdam',
            'identifier' => 'https://ror.org/04z8jg394',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org',
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['affiliations'])->toHaveCount(1)
            ->and($result['authors'][0]['affiliations'][0]['value'])->toBe('GFZ Potsdam')
            ->and($result['authors'][0]['affiliations'][0]['rorId'])->toBe('https://ror.org/04z8jg394');
    });

    it('transforms person contributor', function (): void {
        $person = Person::factory()->create(['given_name' => 'Jane', 'family_name' => 'Smith']);
        ResourceContributor::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['contributors'])->toHaveCount(1)
            ->and($result['contributors'][0]['type'])->toBe('person')
            ->and($result['contributors'][0]['firstName'])->toBe('Jane')
            ->and($result['contributors'][0]['lastName'])->toBe('Smith');
    });

    it('transforms institution contributor', function (): void {
        $institution = Institution::factory()->create(['name' => 'Partner Institute']);
        ResourceContributor::factory()->forInstitution($institution)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['contributors'])->toHaveCount(1)
            ->and($result['contributors'][0]['type'])->toBe('institution')
            ->and($result['contributors'][0]['institutionName'])->toBe('Partner Institute');
    });

    it('includes contributor affiliations', function (): void {
        $person = Person::factory()->create();
        $contributor = ResourceContributor::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
        ]);

        Affiliation::create([
            'affiliatable_type' => ResourceContributor::class,
            'affiliatable_id' => $contributor->id,
            'name' => 'MIT',
            'identifier' => 'https://ror.org/042nb2s44',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org',
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['contributors'][0]['affiliations'])->toHaveCount(1)
            ->and($result['contributors'][0]['affiliations'][0]['value'])->toBe('MIT');
    });

    it('loads creator contact fields onto the author row', function (): void {
        $person = Person::factory()->create([
            'given_name' => 'Jane',
            'family_name' => 'Contact',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
            'is_contact' => true,
            'email' => 'jane.contact@example.org',
            'website' => 'https://jane.example.org',
        ]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'])->toHaveCount(1)
            ->and($result['authors'][0]['isContact'])->toBeTrue()
            ->and($result['authors'][0]['email'])->toBe('jane.contact@example.org')
            ->and($result['authors'][0]['website'])->toBe('https://jane.example.org')
            ->and($result['contributors'])->toBeEmpty();
    });

    it('merges a matching ContactPerson contributor into the author row for editor loading', function (): void {
        $contactType = ContributorType::firstOrCreate(
            ['slug' => 'ContactPerson'],
            ['name' => 'Contact Person', 'category' => 'person'],
        );
        $person = Person::factory()->create([
            'given_name' => 'Mira',
            'family_name' => 'Merge',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
            'is_contact' => false,
        ]);
        $contributor = ResourceContributor::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 2,
            'email' => 'mira.merge@example.org',
            'website' => 'https://mira.example.org',
        ]);
        $contributor->contributorTypes()->sync([$contactType->id]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'])->toHaveCount(1)
            ->and($result['authors'][0]['isContact'])->toBeTrue()
            ->and($result['authors'][0]['email'])->toBe('mira.merge@example.org')
            ->and($result['authors'][0]['website'])->toBe('https://mira.example.org')
            ->and($result['contributors'])->toBeEmpty();
    });

    it('keeps standalone ContactPerson contributors visible in the contributors section', function (): void {
        $contactType = ContributorType::firstOrCreate(
            ['slug' => 'ContactPerson'],
            ['name' => 'Contact Person', 'category' => 'person'],
        );
        $author = Person::factory()->create([
            'given_name' => 'Anna',
            'family_name' => 'Author',
        ]);
        $contact = Person::factory()->create([
            'given_name' => 'Chris',
            'family_name' => 'Contact',
        ]);

        ResourceCreator::factory()->forPerson($author)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);
        $contributor = ResourceContributor::factory()->forPerson($contact)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
            'email' => 'chris.contact@example.org',
            'website' => 'https://chris.example.org',
        ]);
        $contributor->contributorTypes()->sync([$contactType->id]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['isContact'])->toBeFalse()
            ->and($result['contributors'])->toHaveCount(1)
            ->and($result['contributors'][0]['type'])->toBe('person')
            ->and($result['contributors'][0]['firstName'])->toBe('Chris')
            ->and($result['contributors'][0]['roles'])->toBe(['Contact Person'])
            ->and($result['contributors'][0]['email'])->toBe('chris.contact@example.org')
            ->and($result['contributors'][0]['website'])->toBe('https://chris.example.org');
    });

    it('does not merge ContactPerson contributors through an empty ORCID identity key', function (): void {
        $contactType = ContributorType::firstOrCreate(
            ['slug' => 'ContactPerson'],
            ['name' => 'Contact Person', 'category' => 'person'],
        );
        $author = Person::factory()->create([
            'given_name' => 'Avery',
            'family_name' => 'Author',
            'name_identifier' => 'orcid.org/',
            'name_identifier_scheme' => 'ORCID',
        ]);
        $contact = Person::factory()->create([
            'given_name' => 'Bailey',
            'family_name' => 'Contact',
            'name_identifier' => 'https://orcid.org/',
            'name_identifier_scheme' => 'ORCID',
        ]);

        ResourceCreator::factory()->forPerson($author)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);
        $contributor = ResourceContributor::factory()->forPerson($contact)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
            'email' => 'bailey.contact@example.org',
        ]);
        $contributor->contributorTypes()->sync([$contactType->id]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'])->toHaveCount(1)
            ->and($result['authors'][0]['firstName'])->toBe('Avery')
            ->and($result['authors'][0]['isContact'])->toBeFalse()
            ->and($result['contributors'])->toHaveCount(1)
            ->and($result['contributors'][0]['firstName'])->toBe('Bailey')
            ->and($result['contributors'][0]['roles'])->toBe(['Contact Person'])
            ->and($result['contributors'][0]['email'])->toBe('bailey.contact@example.org');
    });

    it('does not merge same-name ContactPerson contributors when valid ORCIDs differ', function (): void {
        $contactType = ContributorType::firstOrCreate(
            ['slug' => 'ContactPerson'],
            ['name' => 'Contact Person', 'category' => 'person'],
        );
        $author = Person::factory()->create([
            'given_name' => 'Morgan',
            'family_name' => 'Shared',
            'name_identifier' => 'https://orcid.org/0000-0002-1825-0097',
            'name_identifier_scheme' => 'ORCID',
        ]);
        $contact = Person::factory()->create([
            'given_name' => 'Morgan',
            'family_name' => 'Shared',
            'name_identifier' => 'https://orcid.org/0000-0002-1694-233X',
            'name_identifier_scheme' => 'ORCID',
        ]);

        ResourceCreator::factory()->forPerson($author)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);
        $contributor = ResourceContributor::factory()->forPerson($contact)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
            'email' => 'morgan.contact@example.org',
        ]);
        $contributor->contributorTypes()->sync([$contactType->id]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'])->toHaveCount(1)
            ->and($result['authors'][0]['firstName'])->toBe('Morgan')
            ->and($result['authors'][0]['isContact'])->toBeFalse()
            ->and($result['contributors'])->toHaveCount(1)
            ->and($result['contributors'][0]['firstName'])->toBe('Morgan')
            ->and($result['contributors'][0]['roles'])->toBe(['Contact Person'])
            ->and($result['contributors'][0]['email'])->toBe('morgan.contact@example.org');
    });

    it('merges only the ContactPerson role when a matching contributor has additional roles', function (): void {
        $contactType = ContributorType::firstOrCreate(
            ['slug' => 'ContactPerson'],
            ['name' => 'Contact Person', 'category' => 'person'],
        );
        $collectorType = ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector', 'category' => 'person'],
        );
        $person = Person::factory()->create([
            'given_name' => 'Dana',
            'family_name' => 'Dual',
        ]);

        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);
        $contributor = ResourceContributor::factory()->forPerson($person)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
            'email' => 'dana.dual@example.org',
        ]);
        $contributor->contributorTypes()->sync([$contactType->id, $collectorType->id]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'][0]['isContact'])->toBeTrue()
            ->and($result['authors'][0]['email'])->toBe('dana.dual@example.org')
            ->and($result['contributors'])->toHaveCount(1)
            ->and($result['contributors'][0]['firstName'])->toBe('Dana')
            ->and($result['contributors'][0]['roles'])->toBe(['Data Collector'])
            ->and($result['contributors'][0]['email'])->toBe('');
    });

    it('keeps institution ContactPerson contributors visible', function (): void {
        $contactType = ContributorType::firstOrCreate(
            ['slug' => 'ContactPerson'],
            ['name' => 'Contact Person', 'category' => 'person'],
        );
        $institution = Institution::factory()->create([
            'name' => 'Contact Institute',
        ]);

        $contributor = ResourceContributor::factory()->forInstitution($institution)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);
        $contributor->contributorTypes()->sync([$contactType->id]);

        $this->resource->load(['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes']);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['authors'])->toBeEmpty()
            ->and($result['contributors'])->toHaveCount(1)
            ->and($result['contributors'][0]['type'])->toBe('institution')
            ->and($result['contributors'][0]['institutionName'])->toBe('Contact Institute')
            ->and($result['contributors'][0]['roles'])->toBe(['Contact Person']);
    });
});

// =========================================================================
// transformDescriptions
// =========================================================================

describe('transformDescriptions', function (): void {
    beforeEach(function (): void {
        $this->seed(DescriptionTypeSeeder::class);
    });

    it('maps the Abstract description to the frontend type', function (): void {
        $abstractType = DescriptionType::where('slug', 'Abstract')->first();
        Description::create([
            'resource_id' => $this->resource->id,
            'description_type_id' => $abstractType->id,
            'value' => 'Test abstract content',
        ]);
        $this->resource->load('descriptions.descriptionType');

        $result = $this->transformer->transformDescriptions($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['type'])->toBe('Abstract')
            ->and($result[0]['description'])->toBe('Test abstract content');
    });

    it('maps the series-information slug to SeriesInformation', function (): void {
        $seriesInfoType = DescriptionType::where('slug', 'SeriesInformation')->first();
        Description::create([
            'resource_id' => $this->resource->id,
            'description_type_id' => $seriesInfoType->id,
            'value' => 'Test series info',
        ]);
        $this->resource->load('descriptions.descriptionType');

        $result = $this->transformer->transformDescriptions($this->resource);

        expect($result[0]['type'])->toBe('SeriesInformation');
    });

    it('maps the technical-info slug to TechnicalInfo', function (): void {
        $techType = DescriptionType::where('slug', 'TechnicalInfo')->first();
        Description::create([
            'resource_id' => $this->resource->id,
            'description_type_id' => $techType->id,
            'value' => 'Technical details',
        ]);
        $this->resource->load('descriptions.descriptionType');

        $result = $this->transformer->transformDescriptions($this->resource);

        expect($result[0]['type'])->toBe('TechnicalInfo');
    });

    it('falls back to Other for unknown description types', function (): void {
        $otherType = DescriptionType::where('slug', 'Other')->first();
        Description::create([
            'resource_id' => $this->resource->id,
            'description_type_id' => $otherType->id,
            'value' => 'Test other content',
        ]);
        $this->resource->load('descriptions.descriptionType');

        $result = $this->transformer->transformDescriptions($this->resource);

        expect($result[0]['type'])->toBe('Other');
    });

    it('includes language field for descriptions', function (): void {
        $abstractType = DescriptionType::where('slug', 'Abstract')->first();
        Description::create([
            'resource_id' => $this->resource->id,
            'description_type_id' => $abstractType->id,
            'value' => 'French abstract',
            'language' => 'fr',
        ]);
        Description::create([
            'resource_id' => $this->resource->id,
            'description_type_id' => $abstractType->id,
            'value' => 'No language abstract',
            'language' => null,
        ]);
        $this->resource->load('descriptions.descriptionType');

        $result = $this->transformer->transformDescriptions($this->resource);

        expect($result[0]['language'])->toBe('fr')
            ->and($result[1]['language'])->toBeNull();
    });

    it('prefers landing page html for editor round-trips when available', function (): void {
        $abstractType = DescriptionType::where('slug', 'Abstract')->first();

        Description::create([
            'resource_id' => $this->resource->id,
            'description_type_id' => $abstractType->id,
            'value' => 'Plain text fallback',
            'landing_page_html' => '<p>Plain text <strong>with formatting</strong></p>',
        ]);
        $this->resource->load('descriptions.descriptionType');

        $result = $this->transformer->transformDescriptions($this->resource);

        expect($result[0]['description'])->toBe('<p>Plain text <strong>with formatting</strong></p>');
    });
});

// =========================================================================
// transformDates
// =========================================================================

describe('transformDates', function (): void {
    it('transforms date with start and end values', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Collected', 'name' => 'Collected']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'start_date' => '2024-01-15',
            'end_date' => '2024-06-30',
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['dateType'])->toBe('Collected')
            ->and($result[0]['dateMode'])->toBe('range')
            ->and($result[0]['startDate'])->toBe('2024-01-15')
            ->and($result[0]['endDate'])->toBe('2024-06-30');
    });

    it('clears unsupported stored date range end dates in single mode for editor hydration', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Available', 'name' => 'Available']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'start_date' => '2024-01-01',
            'end_date' => '2024-12-31',
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['dateType'])->toBe('Available')
            ->and($result[0]['dateMode'])->toBe('single')
            ->and($result[0]['startDate'])->toBe('2024-01-01')
            ->and($result[0]['endDate'])->toBe('');
    });

    it('falls back to date_value for imported single dates', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Submitted', 'name' => 'Submitted']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'date_value' => '2026-02-10',
            'start_date' => null,
            'end_date' => null,
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['dateType'])->toBe('Submitted')
            ->and($result[0]['dateMode'])->toBe('single')
            ->and($result[0]['startDate'])->toBe('2026-02-10')
            ->and($result[0]['endDate'])->toBe('');
    });

    it('preserves repeated date types, order, and date information', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Collected', 'name' => 'Collected']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'date_value' => '2024-01-01',
            'date_information' => 'First collection event',
        ]);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'date_value' => '2024-02-01',
            'date_information' => 'Second collection event',
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result)->toHaveCount(2)
            ->and(array_column($result, 'dateType'))->toBe(['Collected', 'Collected'])
            ->and(array_column($result, 'startDate'))->toBe(['2024-01-01', '2024-02-01'])
            ->and(array_column($result, 'dateInformation'))->toBe(['First collection event', 'Second collection event']);
    });

    it('excludes coverage, accepted, issued, and updated date types', function (): void {
        foreach (['coverage', 'accepted', 'issued', 'updated'] as $slug) {
            $dateType = DateType::factory()->create(['slug' => $slug, 'name' => ucfirst($slug)]);
            ResourceDate::create([
                'resource_id' => $this->resource->id,
                'date_type_id' => $dateType->id,
                'start_date' => '2024-01-01',
            ]);
        }
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result)->toBeEmpty();
    });

    it('excludes coverage, accepted, issued, and updated even when only date_value is populated', function (): void {
        foreach (['coverage', 'accepted', 'issued', 'updated'] as $slug) {
            $dateType = DateType::factory()->create(['slug' => $slug, 'name' => ucfirst($slug)]);
            ResourceDate::create([
                'resource_id' => $this->resource->id,
                'date_type_id' => $dateType->id,
                'date_value' => '2024-01-01',
            ]);
        }
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result)->toBeEmpty();
    });

    it('transforms Created date periods for editor hydration', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Created', 'name' => 'Created']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'start_date' => '2020-01-01',
            'end_date' => '2020-12-31',
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['dateType'])->toBe('Created')
            ->and($result[0]['dateMode'])->toBe('range')
            ->and($result[0]['startDate'])->toBe('2020-01-01')
            ->and($result[0]['endDate'])->toBe('2020-12-31');
    });

    it('preserves ISO 8601 datetime+timezone values', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Submitted', 'name' => 'Submitted']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'start_date' => '2022-10-06T09:35+01:00',
            'end_date' => null,
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result[0]['startDate'])->toBe('2022-10-06T09:35+01:00')
            ->and($result[0]['endDate'])->toBe('');
    });

    it('preserves partial date precision (YYYY)', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Valid', 'name' => 'Valid']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'start_date' => '2024',
            'end_date' => null,
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result[0]['startDate'])->toBe('2024');
    });

    it('preserves partial date precision (YYYY-MM)', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Available', 'name' => 'Available']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'start_date' => '2024-06',
            'end_date' => null,
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result[0]['startDate'])->toBe('2024-06');
    });

    it('returns empty string for null date values', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Submitted', 'name' => 'Submitted']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'start_date' => null,
            'end_date' => null,
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result[0]['startDate'])->toBe('')
            ->and($result[0]['endDate'])->toBe('');
    });

    it('returns empty string for unparseable date values', function (): void {
        $dateType = DateType::factory()->create(['slug' => 'Available', 'name' => 'Available']);
        ResourceDate::create([
            'resource_id' => $this->resource->id,
            'date_type_id' => $dateType->id,
            'start_date' => 'not-a-date',
            'end_date' => null,
        ]);
        $this->resource->load('dates.dateType');

        $result = $this->transformer->transformDates($this->resource);

        expect($result[0]['startDate'])->toBe('');
    });

    it('loads imported DataCite editable dates into the editor payload', function (): void {
        test()->seed(ResourceTypeSeeder::class);
        test()->seed(TitleTypeSeeder::class);
        test()->seed(DateTypeSeeder::class);

        $resource = Resource::factory()->create();
        foreach (['Collected' => '2025-06-03', 'Issued' => '2026-02-10', 'Available' => '2027-06', 'Created' => '2024-01-15'] as $type => $date) {
            $resource->dates()->create([
                'date_type_id' => DateType::where('name', $type)->sole()->id,
                'date_value' => $date,
            ]);
        }

        $resource->load('dates.dateType');

        $result = collect($this->transformer->transformDates($resource))->keyBy('dateType');

        expect($resource->dates)->toHaveCount(4)
            ->and($result)->toHaveCount(3)
            ->and($result->keys()->all())->toContain('Collected')
            ->and($result->keys()->all())->toContain('Created')
            ->and($result->keys()->all())->toContain('Available')
            ->and($result->keys()->all())->not->toContain('Issued')
            ->and($result['Collected']['dateMode'])->toBe('single')
            ->and($result['Collected']['startDate'])->toBe('2025-06-03')
            ->and($result['Collected']['endDate'])->toBe('')
            ->and($result['Created']['dateMode'])->toBe('single')
            ->and($result['Created']['startDate'])->toBe('2024-01-15')
            ->and($result['Available']['dateMode'])->toBe('single')
            ->and($result['Available']['startDate'])->toBe('2027-06');
    });
});

// =========================================================================
// transformFreeKeywords / transformGcmdKeywords
// =========================================================================

describe('transformFreeKeywords', function (): void {
    it('returns only free text keywords (no scheme)', function (): void {
        Subject::factory()->create([
            'resource_id' => $this->resource->id,
            'value' => 'seismology',
            'subject_scheme' => null,
        ]);
        Subject::factory()->gcmd()->create([
            'resource_id' => $this->resource->id,
            'value' => 'Earth Science',
        ]);
        $this->resource->load('subjects');

        $result = $this->transformer->transformFreeKeywords($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0])->toBe('seismology');
    });
});

describe('transformGcmdKeywords', function (): void {
    it('returns controlled keywords with scheme info', function (): void {
        Subject::factory()->gcmd()->create([
            'resource_id' => $this->resource->id,
            'value' => 'Earthquakes',
            'value_uri' => 'https://gcmd.earthdata.nasa.gov/kms/concept/uuid-123',
        ]);
        $this->resource->load('subjects');

        $result = $this->transformer->transformGcmdKeywords($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['text'])->toBe('Earthquakes')
            ->and($result[0]['id'])->toBe('https://gcmd.earthdata.nasa.gov/kms/concept/uuid-123')
            ->and($result[0]['scheme'])->toBe('GCMD Science Keywords')
            ->and($result[0]['language'])->toBe('en');
    });

    it('excludes free text keywords', function (): void {
        Subject::factory()->create([
            'resource_id' => $this->resource->id,
            'value' => 'free keyword',
            'subject_scheme' => null,
        ]);
        $this->resource->load('subjects');

        $result = $this->transformer->transformGcmdKeywords($this->resource);

        expect($result)->toBeEmpty();
    });

    it('returns sequential array keys when free keywords precede GCMD keywords', function (): void {
        // Create free-text keywords first (these will be filtered OUT, creating gaps in keys)
        Subject::factory()->count(5)->create([
            'resource_id' => $this->resource->id,
            'subject_scheme' => null,
        ]);
        // Create GCMD keywords after (their collection keys will be 5, 6, 7)
        Subject::factory()->gcmd()->count(3)->create([
            'resource_id' => $this->resource->id,
        ]);
        $this->resource->load('subjects');

        $result = $this->transformer->transformGcmdKeywords($this->resource);

        expect($result)->toHaveCount(3)
            ->and(array_keys($result))->toBe([0, 1, 2]);
    });

    it('includes classificationCode in transformed keywords', function (): void {
        Subject::factory()->create([
            'resource_id' => $this->resource->id,
            'value' => 'Nanobiotechnology',
            'subject_scheme' => 'ANZSRC Fields of Research',
            'scheme_uri' => 'https://www.abs.gov.au/statistics/classifications/australian-and-new-zealand-standard-research-classification-anzsrc',
            'value_uri' => null,
            'classification_code' => '310607',
        ]);
        $this->resource->load('subjects');

        $result = $this->transformer->transformGcmdKeywords($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['classificationCode'])->toBe('310607')
            ->and($result[0]['id'])->toBe('310607')
            ->and($result[0]['text'])->toBe('Nanobiotechnology');
    });

    it('returns no classificationCode key when not set', function (): void {
        Subject::factory()->gcmd()->create([
            'resource_id' => $this->resource->id,
            'value' => 'Earthquakes',
            'classification_code' => null,
        ]);
        $this->resource->load('subjects');

        $result = $this->transformer->transformGcmdKeywords($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0])->not->toHaveKey('classificationCode');
    });

    it('prefers breadcrumb_path for editor path while keeping the narrow label', function (): void {
        Subject::factory()->create([
            'resource_id' => $this->resource->id,
            'value' => 'Seismology',
            'subject_scheme' => 'Science Keywords',
            'value_uri' => 'https://gcmd.earthdata.nasa.gov/kms/concept/uuid-seismology',
            'breadcrumb_path' => 'EARTH SCIENCE > SOLID EARTH > SEISMOLOGY',
        ]);
        $this->resource->load('subjects');

        $result = $this->transformer->transformGcmdKeywords($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['text'])->toBe('SEISMOLOGY')
            ->and($result[0]['path'])->toBe('EARTH SCIENCE > SOLID EARTH > SEISMOLOGY');
    });

    it('derives path and narrow label from legacy full-path values when breadcrumb_path is missing', function (): void {
        Subject::factory()->create([
            'resource_id' => $this->resource->id,
            'value' => 'EARTH SCIENCE > SOLID EARTH > SEISMOLOGY',
            'subject_scheme' => 'Science Keywords',
            'value_uri' => 'https://gcmd.earthdata.nasa.gov/kms/concept/uuid-seismology',
            'breadcrumb_path' => null,
        ]);
        $this->resource->load('subjects');

        $result = $this->transformer->transformGcmdKeywords($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['text'])->toBe('SEISMOLOGY')
            ->and($result[0]['path'])->toBe('EARTH SCIENCE > SOLID EARTH > SEISMOLOGY');
    });
});

describe('transformGemetKeywords', function (): void {
    it('returns sequential array keys when non-GEMET keywords precede GEMET keywords', function (): void {
        // Create GCMD keywords first (these will be filtered OUT, creating gaps in keys)
        Subject::factory()->gcmd()->count(4)->create([
            'resource_id' => $this->resource->id,
        ]);
        // Create GEMET keywords after (their collection keys will be 4, 5)
        Subject::factory()->count(2)->create([
            'resource_id' => $this->resource->id,
            'value' => 'Environmental monitoring',
            'language' => 'de',
            'subject_scheme' => 'GEMET - GEneral Multilingual Environmental Thesaurus',
            'scheme_uri' => 'https://www.eionet.europa.eu/gemet/',
            'value_uri' => 'https://www.eionet.europa.eu/gemet/concept/'.fake()->numberBetween(1000, 9999),
        ]);
        $this->resource->load('subjects');

        $result = $this->transformer->transformGemetKeywords($this->resource);

        expect($result)->toHaveCount(2)
            ->and(array_keys($result))->toBe([0, 1])
            ->and($result[0]['text'])->toBe('Environmental monitoring')
            ->and($result[0]['scheme'])->toBe('GEMET - GEneral Multilingual Environmental Thesaurus')
            ->and($result[0]['language'])->toBe('de');
    });
});

// =========================================================================
// transformCoverages
// =========================================================================

describe('transformCoverages', function (): void {
    it('transforms geoLocations with point coordinates', function (): void {
        GeoLocation::factory()->withPoint(13.0, 52.0)->create([
            'resource_id' => $this->resource->id,
            'place' => 'Potsdam, Germany',
        ]);
        $this->resource->load('geoLocations');

        $result = $this->transformer->transformCoverages($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['description'])->toBe('Potsdam, Germany')
            ->and($result[0]['timezone'])->toBe('');
    });

    it('returns empty strings for null coordinates', function (): void {
        GeoLocation::factory()->create([
            'resource_id' => $this->resource->id,
            'place' => 'Unknown',
        ]);
        $this->resource->load('geoLocations');

        $result = $this->transformer->transformCoverages($this->resource);

        expect($result[0]['latMin'])->toBe('')
            ->and($result[0]['latMax'])->toBe('')
            ->and($result[0]['lonMin'])->toBe('')
            ->and($result[0]['lonMax'])->toBe('');
    });

    it('hydrates optional temporal coverage fields without defaults', function (): void {
        GeoLocation::factory()->create([
            'resource_id' => $this->resource->id,
            'start_date' => '2026-08-25',
            'end_date' => null,
            'start_time' => '14:37:30',
            'end_time' => null,
            'timezone' => '+02:00',
            'position' => 3,
        ]);
        $this->resource->load('geoLocations');

        $result = $this->transformer->transformCoverages($this->resource);

        expect($result[0])->toMatchArray([
            'startDate' => '2026-08-25',
            'endDate' => '',
            'startTime' => '14:37:30',
            'endTime' => '',
            'timezone' => '+02:00',
        ]);
    });

    it('transforms bounding box coordinates as strings', function (): void {
        GeoLocation::factory()->withBox(10.0, 15.0, 50.0, 55.0)->create([
            'resource_id' => $this->resource->id,
        ]);
        $this->resource->load('geoLocations');

        $result = $this->transformer->transformCoverages($this->resource);

        expect($result[0]['lonMin'])->toBe('10')
            ->and($result[0]['lonMax'])->toBe('15')
            ->and($result[0]['latMin'])->toBe('50')
            ->and($result[0]['latMax'])->toBe('55');
    });

    it('shows stored coordinates without added zeros', function (): void {
        GeoLocation::factory()->withPoint(52.38123456, -19.7)->create([
            'resource_id' => $this->resource->id,
        ]);
        $this->resource->load('geoLocations');

        $result = $this->transformer->transformCoverages($this->resource);

        expect($result[0]['latMin'])->toBe('-19.7')
            ->and($result[0]['lonMin'])->toBe('52.38123456');
    });

    it('transforms polygon geo locations with polygon points', function (): void {
        GeoLocation::factory()->withPolygon()->create([
            'resource_id' => $this->resource->id,
        ]);
        $this->resource->load('geoLocations');

        $result = $this->transformer->transformCoverages($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['type'])->toBe('polygon')
            ->and($result[0]['polygonPoints'])->toBeArray()
            ->and(count($result[0]['polygonPoints']))->toBeGreaterThanOrEqual(3);
    });

    it('transforms line geo locations with line points', function (): void {
        GeoLocation::factory()->withLine()->create([
            'resource_id' => $this->resource->id,
        ]);
        $this->resource->load('geoLocations');

        $result = $this->transformer->transformCoverages($this->resource);

        expect($result)->toHaveCount(1)
            ->and($result[0]['type'])->toBe('line')
            ->and($result[0]['polygonPoints'])->toBeArray()
            ->and(count($result[0]['polygonPoints']))->toBeGreaterThanOrEqual(2);
    });

    it('returns correct type for each geo location kind', function (): void {
        GeoLocation::factory()->withPoint(13.0, 52.0)->create([
            'resource_id' => $this->resource->id,
        ]);
        GeoLocation::factory()->withBox(10.0, 15.0, 50.0, 55.0)->create([
            'resource_id' => $this->resource->id,
        ]);
        GeoLocation::factory()->withLine()->create([
            'resource_id' => $this->resource->id,
        ]);
        $this->resource->load('geoLocations');

        $result = $this->transformer->transformCoverages($this->resource);

        $types = array_column($result, 'type');
        expect($types)->toContain('point')
            ->and($types)->toContain('box')
            ->and($types)->toContain('line');
    });
});

// =========================================================================
// transformRelatedIdentifiers
// =========================================================================

describe('transformRelatedIdentifiers', function (): void {
    it('transforms related identifiers sorted by position', function (): void {
        $identifierType = IdentifierType::firstOrCreate(
            ['slug' => 'DOI'],
            ['name' => 'DOI', 'is_active' => true]
        );
        $relationType = RelationType::firstOrCreate(
            ['slug' => 'Cites'],
            ['name' => 'Cites', 'is_active' => true]
        );

        RelatedIdentifier::create([
            'resource_id' => $this->resource->id,
            'identifier' => '10.5880/test.2024.002',
            'identifier_type_id' => $identifierType->id,
            'relation_type_id' => $relationType->id,
            'citation_label' => 'Doe, J. (2024): Second item. GFZ.',
            'source' => RelatedIdentifier::SOURCE_LEGACY_IGSN_DIF,
            'position' => 2,
        ]);
        RelatedIdentifier::create([
            'resource_id' => $this->resource->id,
            'identifier' => '10.5880/test.2024.001',
            'identifier_type_id' => $identifierType->id,
            'relation_type_id' => $relationType->id,
            'citation_label' => 'Doe, J. (2024): First item. GFZ.',
            'source' => RelatedIdentifier::SOURCE_RELATION_SUGGESTION_ASSISTANT,
            'position' => 1,
        ]);
        RelatedIdentifier::create([
            'resource_id' => $this->resource->id,
            'identifier' => '10.5880/test.2024.003',
            'identifier_type_id' => $identifierType->id,
            'relation_type_id' => $relationType->id,
            'position' => 3,
        ]);

        $this->resource->load('relatedIdentifiers.identifierType', 'relatedIdentifiers.relationType');

        $result = $this->transformer->transformRelatedIdentifiers($this->resource);

        expect($result)->toHaveCount(3)
            ->and($result[0]['identifier'])->toBe('10.5880/test.2024.001')
            ->and($result[1]['identifier'])->toBe('10.5880/test.2024.002')
            ->and($result[2]['identifier'])->toBe('10.5880/test.2024.003')
            ->and($result[0]['identifier_type'])->toBe('DOI')
            ->and($result[0]['relation_type'])->toBe('Cites')
            ->and($result[0]['citation_label'])->toBe('Doe, J. (2024): First item. GFZ.')
            ->and($result[0]['source'])->toBe(RelatedIdentifier::SOURCE_RELATION_SUGGESTION_ASSISTANT)
            ->and($result[0]['is_repository_curation'])->toBeTrue()
            ->and($result[1]['source'])->toBe(RelatedIdentifier::SOURCE_LEGACY_IGSN_DIF)
            ->and($result[1]['is_repository_curation'])->toBeFalse()
            ->and($result[2]['source'])->toBeNull()
            ->and($result[2]['is_repository_curation'])->toBeFalse();
    });
});

// =========================================================================
// transformFundingReferences
// =========================================================================

describe('transformFundingReferences', function (): void {
    it('transforms funding references sorted by position', function (): void {
        FundingReference::create([
            'resource_id' => $this->resource->id,
            'funder_name' => 'DFG',
            'funder_identifier' => 'https://doi.org/10.13039/501100001659',
            'award_number' => 'ABC-123',
            'award_uri' => 'https://dfg.de/award/123',
            'award_title' => 'Research Grant',
            'position' => 2,
        ]);
        FundingReference::create([
            'resource_id' => $this->resource->id,
            'funder_name' => 'EU',
            'funder_identifier' => 'https://doi.org/10.13039/501100000780',
            'award_number' => 'XYZ-789',
            'award_uri' => null,
            'award_title' => null,
            'position' => 1,
        ]);
        $this->resource->load('fundingReferences');

        $result = $this->transformer->transformFundingReferences($this->resource);

        expect($result)->toHaveCount(2)
            ->and($result[0]['funderName'])->toBe('DFG')
            ->and($result[1]['funderName'])->toBe('EU')
            ->and($result[0]['awardTitle'])->toBe('Research Grant')
            ->and($result[1]['awardUri'])->toBe('')
            ->and($result[1]['awardTitle'])->toBe('');
    });

    it('returns funderIdentifierType name from relationship', function (): void {
        $rorType = FunderIdentifierType::firstOrCreate(
            ['slug' => 'ROR'],
            ['name' => 'ROR', 'is_active' => true]
        );
        $crossrefType = FunderIdentifierType::firstOrCreate(
            ['slug' => 'Crossref Funder ID'],
            ['name' => 'Crossref Funder ID', 'is_active' => true]
        );

        FundingReference::create([
            'resource_id' => $this->resource->id,
            'funder_name' => 'DFG',
            'funder_identifier' => 'https://ror.org/018mejw64',
            'funder_identifier_type_id' => $rorType->id,
            'position' => 1,
        ]);
        FundingReference::create([
            'resource_id' => $this->resource->id,
            'funder_name' => 'EU',
            'funder_identifier' => 'https://doi.org/10.13039/501100000780',
            'funder_identifier_type_id' => $crossrefType->id,
            'position' => 2,
        ]);
        $this->resource->load('fundingReferences.funderIdentifierType');

        $result = $this->transformer->transformFundingReferences($this->resource);

        expect($result[0]['funderIdentifierType'])->toBe('ROR')
            ->and($result[1]['funderIdentifierType'])->toBe('Crossref Funder ID');
    });

    it('returns empty string for funderIdentifierType when none is set', function (): void {
        FundingReference::create([
            'resource_id' => $this->resource->id,
            'funder_name' => 'Generic Funder',
            'funder_identifier' => null,
            'funder_identifier_type_id' => null,
            'position' => 1,
        ]);
        $this->resource->load('fundingReferences.funderIdentifierType');

        $result = $this->transformer->transformFundingReferences($this->resource);

        expect($result[0]['funderIdentifierType'])->toBe('');
    });
});

// =========================================================================
// transformMslLaboratories
// =========================================================================

describe('transformMslLaboratories', function (): void {
    it('extracts MSL laboratories from contributors in their stored order', function (): void {
        $lab = Institution::factory()->create([
            'name' => 'Rock Mechanics Lab',
            'name_identifier' => 'lab-42',
            'name_identifier_scheme' => 'labid',
        ]);

        $contributor = ResourceContributor::factory()->forInstitution($lab)->create([
            'resource_id' => $this->resource->id,
            'position' => 2,
        ]);

        Affiliation::create([
            'affiliatable_type' => ResourceContributor::class,
            'affiliatable_id' => $contributor->id,
            'name' => 'Utrecht University',
            'identifier' => 'https://ror.org/04pp8hn57',
            'identifier_scheme' => 'ROR',
            'scheme_uri' => 'https://ror.org',
        ]);

        $firstLab = Institution::factory()->create([
            'name' => 'First Laboratory',
            'name_identifier' => 'lab-01',
            'name_identifier_scheme' => 'labid',
        ]);
        ResourceContributor::factory()->forInstitution($firstLab)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $this->resource->load(['contributors.contributorable', 'contributors.affiliations']);

        $result = $this->transformer->transformMslLaboratories($this->resource);

        expect($result)->toHaveCount(2)
            ->and($result[0]['identifier'])->toBe('lab-01')
            ->and($result[0]['affiliation_ror'])->toBeNull()
            ->and($result[1]['identifier'])->toBe('lab-42')
            ->and($result[1]['name'])->toBe('Rock Mechanics Lab')
            ->and($result[1]['affiliation_name'])->toBe('Utrecht University')
            ->and($result[1]['affiliation_ror'])->toBe('https://ror.org/04pp8hn57')
            ->and($result[1]['position'])->toBe(2);
    });

    it('returns empty array when no MSL labs exist', function (): void {
        $this->resource->load(['contributors.contributorable', 'contributors.affiliations']);

        $result = $this->transformer->transformMslLaboratories($this->resource);

        expect($result)->toBeEmpty();
    });

    it('excludes non-labid institutions', function (): void {
        $institution = Institution::factory()->withRor()->create(['name' => 'Regular University']);
        ResourceContributor::factory()->forInstitution($institution)->create([
            'resource_id' => $this->resource->id,
        ]);
        $this->resource->load(['contributors.contributorable', 'contributors.affiliations']);

        $result = $this->transformer->transformMslLaboratories($this->resource);

        expect($result)->toBeEmpty();
    });

    it('does not duplicate laboratories in the regular contributors form group', function (): void {
        $lab = Institution::factory()->create([
            'name' => 'Rock Mechanics Lab',
            'name_identifier' => 'lab-42',
            'name_identifier_scheme' => 'labid',
        ]);
        ResourceContributor::factory()->forInstitution($lab)->create([
            'resource_id' => $this->resource->id,
            'position' => 1,
        ]);

        $regularInstitution = Institution::factory()->create(['name' => 'Utrecht University']);
        ResourceContributor::factory()->forInstitution($regularInstitution)->create([
            'resource_id' => $this->resource->id,
            'position' => 2,
        ]);

        $this->resource->load([
            'creators.creatorable', 'creators.affiliations',
            'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes',
        ]);

        $result = $this->transformer->transformCreators($this->resource);

        expect($result['contributors'])->toHaveCount(1)
            ->and($result['contributors'][0]['institutionName'])->toBe('Utrecht University');
    });
});

// =========================================================================
// getCommonProps
// =========================================================================

describe('getCommonProps', function (): void {
    it('returns editor infrastructure without artificial metadata limits', function (): void {
        $result = $this->transformer->getCommonProps();

        expect($result)->toHaveKey('googleMapsApiKey')
            ->not->toHaveKeys(['maxTitles', 'maxLicenses']);
    });
});
