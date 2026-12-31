<?php

use App\Models\Language;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\Citations\RelatedIdentifierCitationLabelService;
use App\Services\Citations\RelatedWorkCitation;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteXmlExporter;
use App\Services\Editor\EditorDataTransformer;
use App\Services\LandingPageResourceTransformer;
use App\Services\ResourceStorageService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\Support\SubjectDuplicateFixtures as F;

use function Pest\Laravel\withoutVite;

uses(RefreshDatabase::class);

it('extracts doi, publication year, version, language, resource type and titles from uploaded xml, ignoring related item titles', function () {
    $this->actingAs(User::factory()->create());
    $type = ResourceType::create(['name' => 'Dataset', 'slug' => 'dataset']);

    $xml = <<<'XML'
<resource>
    <identifier identifierType="DOI">10.1234/xyz</identifier>
    <publicationYear>2024</publicationYear>
    <version>1.0</version>
    <language>de</language>
    <rightsList>
        <rights rightsURI="https://creativecommons.org/licenses/by/4.0/legalcode" rightsIdentifier="CC-BY-4.0" rightsIdentifierScheme="SPDX" schemeURI="https://spdx.org/licenses/">Creative Commons Attribution 4.0 International</rights>
        <rights rightsIdentifier="MIT" rightsIdentifierScheme="SPDX" schemeURI="https://spdx.org/licenses/">MIT License</rights>
    </rightsList>
    <titles>
        <title>Example Title</title>
        <title titleType="Subtitle">Example Subtitle</title>
        <title titleType="TranslatedTitle">Example TranslatedTitle</title>
        <title titleType="AlternativeTitle">Example AlternativeTitle</title>
    </titles>
    <relatedItem>
        <titles>
            <title>Example RelatedItem Title</title>
            <title titleType="TranslatedTitle">Example RelatedItem TranslatedTitle</title>
        </titles>
    </relatedItem>
    <resourceType resourceTypeGeneral="Dataset">Dataset</resourceType>
</resource>
XML;
    $file = UploadedFile::fake()->createWithContent('test.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData([
        'doi' => '10.1234/xyz',
        'year' => '2024',
        'version' => '1.0',
        'language' => 'de',
        'resourceType' => (string) $type->id,
        'titles' => [
            ['title' => 'Example Title', 'titleType' => 'main-title'],
            ['title' => 'Example Subtitle', 'titleType' => 'subtitle'],
            ['title' => 'Example TranslatedTitle', 'titleType' => 'translated-title'],
            ['title' => 'Example AlternativeTitle', 'titleType' => 'alternative-title'],
        ],
        'licenses' => ['CC-BY-4.0', 'MIT'],
        'rawRights' => [
            [
                'rights' => 'Creative Commons Attribution 4.0 International',
                'rightsUri' => 'https://creativecommons.org/licenses/by/4.0/legalcode',
                'rightsIdentifier' => 'CC-BY-4.0',
                'rightsIdentifierScheme' => 'SPDX',
                'schemeUri' => 'https://spdx.org/licenses/',
                'source' => 'xml-upload',
            ],
            [
                'rights' => 'MIT License',
                'rightsIdentifier' => 'MIT',
                'rightsIdentifierScheme' => 'SPDX',
                'schemeUri' => 'https://spdx.org/licenses/',
                'source' => 'xml-upload',
            ],
        ],
        'authors' => [],
    ]);
});

it('resolves resourceTypeGeneral to a seeded resource type whose name contains spaces', function () {
    // Regression: DataCite XML carries `resourceTypeGeneral` as a PascalCase
    // enum (e.g. `PhysicalObject`, `JournalArticle`), but the seeded
    // `resource_types.name` column is the human-readable form with spaces
    // ("Physical Object", "Journal Article"). A naive
    // `LOWER(name) = LOWER('PhysicalObject')` lookup would never match and
    // leave `resourceType` null in the import payload — silently breaking the
    // editor's resource-type selection for IGSN / journal-article imports.
    $this->actingAs(User::factory()->create());
    $physicalObject = ResourceType::create(['name' => 'Physical Object', 'slug' => 'physical-object']);

    $xml = <<<'XML'
<resource>
    <identifier identifierType="DOI">10.1234/abc</identifier>
    <titles><title>Sample</title></titles>
    <resourceType resourceTypeGeneral="PhysicalObject">Physical Object</resourceType>
</resource>
XML;
    $file = UploadedFile::fake()->createWithContent('physical.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData(['resourceType' => (string) $physicalObject->id]);
});

it('returns null when doi, publication year, version, language and resource type are missing', function () {
    $this->actingAs(User::factory()->create());

    $xml = '<resource></resource>';
    $file = UploadedFile::fake()->createWithContent('test.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData(['doi' => null, 'year' => null, 'version' => null, 'language' => null, 'resourceType' => null, 'titles' => [], 'licenses' => [], 'authors' => []]);
});

it('handles xml with a single main title', function () {
    $this->actingAs(User::factory()->create());

    $xml = '<resource><titles><title xml:lang="en">A mandatory Event</title></titles></resource>';
    $file = UploadedFile::fake()->createWithContent('test.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData([
        'titles' => [
            ['title' => 'A mandatory Event', 'titleType' => 'main-title'],
        ],
        'licenses' => [],
    ]);
});

it('extracts main title from namespaced DataCite xml wrapped in an envelope element', function () {
    // This test verifies that XPath queries using local-name() correctly extract data
    // when the DataCite resource element is nested inside a parent envelope element,
    // which is common when XML is exported from systems that bundle multiple schemas.
    $this->actingAs(User::factory()->create());
    $type = ResourceType::create(['name' => 'Book', 'slug' => 'book']);

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<envelope>
    
<resource xmlns="http://datacite.org/schema/kernel-4" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://datacite.org/schema/kernel-4 https://schema.datacite.org/meta/kernel-4/metadata.xsd">
  <identifier identifierType="DOI"/>
  <creators>
    <creator>
      <creatorName nameType="Personal">Hernandez, Sofia</creatorName>
      <givenName>Sofia</givenName>
      <familyName>Hernandez</familyName>
      <nameIdentifier nameIdentifierScheme="ORCID" schemeURI="https://orcid.org/">0000-0002-2771-9344</nameIdentifier>
    </creator>
  </creators>
  <titles>
    <title xml:lang="en">A mandatory Event</title>
  </titles>
  <publisher xml:lang="en">GFZ Data Services</publisher>
  <publicationYear>1956</publicationYear>
  <resourceType resourceTypeGeneral="Book">Dataset</resourceType>
  <subjects/>
  <dates>
    <date dateType="Created">2025-02-10</date>
  </dates>
  <language>en</language>
  <rightsList>
    <rights rightsURI="https://creativecommons.org/licenses/by/4.0/legalcode" rightsIdentifier="CC-BY-4.0" rightsIdentifierScheme="SPDX" schemeURI="https://spdx.org/licenses/" xml:lang="en">Creative Commons Attribution 4.0 International</rights>
  </rightsList>
  <descriptions>
    <description descriptionType="Abstract" xml:lang="en">dsfdf</description>
  </descriptions>
  <geoLocations/>
</resource>


    
<MD_Metadata xmlns="http://www.isotc211.org/2005/gmd" xmlns:gco="http://www.isotc211.org/2005/gco" xmlns:gsr="http://www.isotc211.org/2005/gsr" xmlns:gss="http://www.isotc211.org/2005/gss" xmlns:gts="http://www.isotc211.org/2005/gts" xmlns:gml="http://www.opengis.net/gml" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <fileIdentifier/>
  <language>
    <LanguageCode codeList="http://www.loc.gov/standards/iso639-1/" codeListValue="en">en</LanguageCode>
  </language>
  <characterSet>
    <MD_CharacterSetCode codeList="http://www.isotc211.org/2005/resources/codeList.xml#MD_CharacterSetCode" codeListValue="utf8"/>
  </characterSet>
  <hierarchyLevel>
    <MD_ScopeCode codeList="http://www.isotc211.org/2005/resources/Codelist/gmxCodelists.xml#MD_ScopeCode" codeListValue="dataset"/>
  </hierarchyLevel>
  <contact>
    <CI_ResponsibleParty>
      <organisationName>
        <gco:CharacterString>GFZ German Research Center for Geosciences</gco:CharacterString>
      </organisationName>
      <contactInfo>
        <CI_Contact>
          <onlineResource>
            <CI_OnlineResource>
              <linkage>
                <URL>https://www.gfz-potsdam.de/</URL>
              </linkage>
              <function>
                <CI_OnLineFunctionCode codeList="http://www.isotc211.org/2005/resources/Codelist/gmxCodelists.xml#CI_OnLineFunctionCode" codeListValue="information">information</CI_OnLineFunctionCode>
              </function>
            </CI_OnlineResource>
          </onlineResource>
        </CI_Contact>
      </contactInfo>
      <role>
        <CI_RoleCode codeList="http://www.isotc211.org/2005/resources/Codelist/gmxCodelists.xml#CI_RoleCode" codeListValue="pointOfContact">pointOfContact</CI_RoleCode>
      </role>
    </CI_ResponsibleParty>
  </contact>
  <dateStamp>
    <gco:Date>2025-02-10</gco:Date>
  </dateStamp>
  <referenceSystemInfo>
    <MD_ReferenceSystem>
      <referenceSystemIdentifier>
        <RS_Identifier>
          <code>
            <gco:CharacterString>urn:ogc:def:crs:EPSG:4326</gco:CharacterString>
          </code>
        </RS_Identifier>
      </referenceSystemIdentifier>
    </MD_ReferenceSystem>
  </referenceSystemInfo>
  <identificationInfo>
    <MD_DataIdentification>
      <citation>
        <CI_Citation>
          <title>
            <gco:CharacterString>A mandatory Event</gco:CharacterString>
          </title>
          <date>
            <CI_Date>
              <date>
                <gco:Date>2025-02-10</gco:Date>
              </date>
              <dateType>
                <CI_DateTypeCode codeList="http://www.isotc211.org/2005/resources/Codelist/gmxCodelists.xml#CI_DateTypeCode" codeListValue="creation">creation</CI_DateTypeCode>
              </dateType>
            </CI_Date>
          </date>
          <citedResponsibleParty xlink:href="http://orcid.org/0000-0002-2771-9344">
            <CI_ResponsibleParty>
              <individualName>
                <gco:CharacterString>Hernandez, Sofia</gco:CharacterString>
              </individualName>
              <role>
                <CI_RoleCode codeList="http://www.isotc211.org/2005/resources/Codelist/gmxCodelists.xml#CI_RoleCode" codeListValue="author">author</CI_RoleCode>
              </role>
            </CI_ResponsibleParty>
          </citedResponsibleParty>
        </CI_Citation>
      </citation>
      <abstract>
        <gco:CharacterString>dsfdf</gco:CharacterString>
      </abstract>
      <status>
        <MD_ProgressCode codeList="http://www.isotc211.org/2005/resources/Codelist/gmxCodelists.xml#MD_ProgressCode" codeListValue="Complete">Complete</MD_ProgressCode>
      </status>
      <pointOfContact>
        <CI_ResponsibleParty>
          <individualName>
            <gco:CharacterString>Ehrmann, Holger</gco:CharacterString>
          </individualName>
          <positionName>
            <gco:CharacterString/>
          </positionName>
          <contactInfo>
            <CI_Contact>
              <address>
                <CI_Address>
                  <electronicMailAddress>
                    <gco:CharacterString>holger.ehrmann@gfz-potsdam.de</gco:CharacterString>
                  </electronicMailAddress>
                </CI_Address>
              </address>
            </CI_Contact>
          </contactInfo>
          <role>
            <CI_RoleCode codeList="http://www.isotc211.org/2005/resources/Codelist/gmxCodelists.xml#CI_RoleCode" codeListValue="pointOfContact">pointOfContact</CI_RoleCode>
          </role>
        </CI_ResponsibleParty>
      </pointOfContact>
      <descriptiveKeywords/>
      <descriptiveKeywords>
        <MD_Keywords>
          <thesaurusName>
            <CI_Citation>
              <title>
                <gco:CharacterString>NASA/GCMD Earth Science Keywords</gco:CharacterString>
              </title>
            </CI_Citation>
          </thesaurusName>
        </MD_Keywords>
      </descriptiveKeywords>
      <resourceConstraints>
        <MD_Constraints>
          <useLimitation>
            <gco:CharacterString>Creative Commons Attribution 4.0 International</gco:CharacterString>
          </useLimitation>
        </MD_Constraints>
      </resourceConstraints>
      <resourceConstraints>
        <MD_LegalConstraints>
          <accessConstraints>
            <MD_RestrictionCode codeList="http://www.isotc211.org/2005/resources/codeList.xml#MD_RestrictionCode" codeListValue="otherRestrictions"/>
          </accessConstraints>
          <otherConstraints>
            <gco:CharacterString>Creative Commons Attribution 4.0 International</gco:CharacterString>
          </otherConstraints>
        </MD_LegalConstraints>
      </resourceConstraints>
      <resourceConstraints>
        <MD_SecurityConstraints>
          <classification>
            <MD_ClassificationCode codeList="http://www.isotc211.org/2005/resources/codeList.xml#MD_ClassificationCode" codeListValue="unclassified"/>
          </classification>
        </MD_SecurityConstraints>
      </resourceConstraints>
      <language>
        <gco:CharacterString>en</gco:CharacterString>
      </language>
    </MD_DataIdentification>
  </identificationInfo>
  <distributionInfo>
    <MD_Distribution>
      <transferOptions>
        <MD_DigitalTransferOptions>
          <onLine>
            <CI_OnlineResource>
              <linkage/>
              <protocol>
                <gco:CharacterString>WWW:LINK-1.0-http--link</gco:CharacterString>
              </protocol>
              <name>
                <gco:CharacterString>Download</gco:CharacterString>
              </name>
              <description>
                <gco:CharacterString>Download</gco:CharacterString>
              </description>
              <function>
                <CI_OnLineFunctionCode codeList="http://www.isotc211.org/2005/resources/Codelist/gmxCodelists.xml#CI_OnLineFunctionCode" codeListValue="information">download</CI_OnLineFunctionCode>
              </function>
            </CI_OnlineResource>
          </onLine>
        </MD_DigitalTransferOptions>
      </transferOptions>
    </MD_Distribution>
  </distributionInfo>
</MD_Metadata>


    
<DIF xmlns="http://gcmd.gsfc.nasa.gov/Aboutus/xml/dif/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Entry_ID/>
  <Entry_Title>A mandatory Event</Entry_Title>
  <Data_Set_Citation>
    <Dataset_Creator>Hernandez, Sofia</Dataset_Creator>
    <Dataset_Title>A mandatory Event</Dataset_Title>
    <Dataset_Release_Date>1956</Dataset_Release_Date>
  </Data_Set_Citation>
  <Data_Center>
    <Data_Center_Name>
      <Short_Name>Deutsches GeoForschungsZentrum GFZ</Short_Name>
      <Long_Name>GFZ</Long_Name>
    </Data_Center_Name>
    <Personnel>
      <Role>DATA CENTER CONTACT</Role>
      <Last_Name>Deutsches GeoForschungsZentrum GFZ</Last_Name>
    </Personnel>
  </Data_Center>
  <Summary>
    <Abstract>dsfdf</Abstract>
  </Summary>
  <Metadata_Name>DIF</Metadata_Name>
  <Metadata_Version>9.9.3</Metadata_Version>
</DIF>

</envelope>
XML;
    $file = UploadedFile::fake()->createWithContent('test.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData([
        'year' => '1956',
        'language' => 'en',
        'resourceType' => (string) $type->id,
        'titles' => [
            ['title' => 'A mandatory Event', 'titleType' => 'main-title'],
        ],
        'licenses' => ['CC-BY-4.0'],
    ]);
});

it('extracts authors and resolves affiliations from uploaded xml', function () {
    $this->actingAs(User::factory()->create());
    Storage::fake('local');

    $rorData = [
        [
            'prefLabel' => 'GFZ Data Services',
            'rorId' => 'https://ror.org/04wxnsj81',
            'otherLabel' => ['GFZ'],
        ],
    ];

    Storage::disk('local')->put(
        'ror/ror-affiliations.json',
        json_encode($rorData, JSON_THROW_ON_ERROR),
    );

    $xml = <<<'XML'
<resource>
    <creators>
        <creator>
            <creatorName nameType="Personal">ExampleFamilyName, ExampleGivenName</creatorName>
            <givenName>ExampleGivenName</givenName>
            <familyName>ExampleFamilyName</familyName>
            <nameIdentifier nameIdentifierScheme="ORCID" schemeURI="https://orcid.org">https://orcid.org/0000-0001-5727-2427</nameIdentifier>
            <affiliation affiliationIdentifier="https://ror.org/04wxnsj81" affiliationIdentifierScheme="ROR" schemeURI="https://ror.org">ExampleAffiliation</affiliation>
        </creator>
        <creator>
            <creatorName xml:lang="en" nameType="Organizational">ExampleOrganization</creatorName>
            <affiliation>Independent Collaboration</affiliation>
        </creator>
    </creators>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('test.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData([
        'authors' => [
            [
                'type' => 'person',
                'firstName' => 'ExampleGivenName',
                'lastName' => 'ExampleFamilyName',
                'orcid' => '0000-0001-5727-2427',
                'affiliations' => [
                    [
                        'value' => 'GFZ Data Services',
                        'rorId' => 'https://ror.org/04wxnsj81',
                    ],
                ],
            ],
            [
                'type' => 'institution',
                'institutionName' => 'ExampleOrganization',
                'affiliations' => [
                    [
                        'value' => 'Independent Collaboration',
                        'rorId' => null,
                    ],
                ],
            ],
        ],
    ]);
});

it('ignores related item creators when extracting authors', function () {
    $this->actingAs(User::factory()->create());
    Storage::fake('local');

    Storage::disk('local')->put(
        'ror/ror-affiliations.json',
        json_encode([
            [
                'prefLabel' => 'DataCite',
                'rorId' => 'https://ror.org/04wxnsj81',
            ],
        ], JSON_THROW_ON_ERROR),
    );

    $xmlContents = file_get_contents(base_path('tests/pest/dataset-examples/datacite-xml-example-full-v4.xml'));

    $this->assertIsString($xmlContents);

    $file = UploadedFile::fake()->createWithContent('datacite-xml-example-full-v4.xml', $xmlContents);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertOk();

    expect($response->sessionData('authors'))->toHaveCount(3);

    $response->assertSessionData([
        'authors' => [
            [
                'type' => 'person',
                'firstName' => 'Alex',
                'lastName' => 'Sample',
                'orcid' => '0000-0000-0000-0001',
                'affiliations' => [
                    [
                        'value' => 'Helmholtz Centre Potsdam - GFZ German Research Centre for Geosciences',
                        'rorId' => 'https://ror.org/04z8jg394',
                    ],
                    [
                        'value' => 'Fachhochschule Potsdam University of Applied Sciences',
                        'rorId' => 'https://ror.org/012m9bp23',
                    ],
                    [
                        'value' => 'Bundeswehr',
                        'rorId' => 'https://ror.org/00nmgny79',
                    ],
                ],
            ],
            [
                'type' => 'person',
                'firstName' => 'Casey',
                'lastName' => 'Example',
                'orcid' => '0000-0000-0000-0002',
                'affiliations' => [
                    [
                        'value' => 'ORCID',
                        'rorId' => 'https://ror.org/04fa4r544',
                    ],
                ],
            ],
            [
                'type' => 'institution',
                'institutionName' => 'Library and Information Services',
                'affiliations' => [
                    [
                        'value' => 'GFZ Helmholtz Centre for Geosciences',
                        'rorId' => 'https://ror.org/04z8jg394',
                    ],
                ],
            ],
        ],
    ]);
});

it('validates xml file type and size', function () {
    $this->actingAs(User::factory()->create());

    $file = UploadedFile::fake()->create('test.txt', 10, 'text/plain');

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ], ['Accept' => 'application/json']);

    $response->assertStatus(422)->assertJsonValidationErrors('file');
});

it('extracts GCMD keywords from uploaded xml', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<resource>
    <subjects>
        <subject subjectScheme="NASA/GCMD Earth Science Keywords" 
                 schemeURI="https://gcmd.earthdata.nasa.gov/kms/concepts/concept_scheme/sciencekeywords" 
                 valueURI="https://gcmd.earthdata.nasa.gov/kms/concept/b1ce822a-139b-4e11-8bbe-453f19501c36" 
                 xml:lang="en">Science Keywords &gt; EARTH SCIENCE &gt; CRYOSPHERE &gt; FROZEN GROUND &gt; ROCK GLACIERS</subject>
        <subject subjectScheme="NASA/GCMD Earth Platforms Keywords" 
                 schemeURI="https://gcmd.earthdata.nasa.gov/kms/concepts/concept_scheme/platforms" 
                 valueURI="https://gcmd.earthdata.nasa.gov/kms/concept/6438d343-2e1f-4a89-97a9-b032e651163f" 
                 xml:lang="en">Platforms &gt; Living Organism-based Platforms &gt; Living Organism</subject>
        <subject subjectScheme="NASA/GCMD Instruments" 
                 schemeURI="https://gcmd.earthdata.nasa.gov/kms/concepts/concept_scheme/instruments" 
                 valueURI="https://gcmd.earthdata.nasa.gov/kms/concept/aac79253-3894-408b-a20b-51e7101c36e3" 
                 xml:lang="en">Instruments &gt; Solar/Space Observing Instruments &gt; Radio Wave Detectors &gt; RIOMETER</subject>
    </subjects>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('test.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData([
        'gcmdKeywords' => [
            [
                'uuid' => 'b1ce822a-139b-4e11-8bbe-453f19501c36',
                'id' => 'https://gcmd.earthdata.nasa.gov/kms/concept/b1ce822a-139b-4e11-8bbe-453f19501c36',
                'scheme' => 'Science Keywords',
                'text' => 'ROCK GLACIERS',
                'path' => 'EARTH SCIENCE > CRYOSPHERE > FROZEN GROUND > ROCK GLACIERS',
            ],
            [
                'uuid' => '6438d343-2e1f-4a89-97a9-b032e651163f',
                'id' => 'https://gcmd.earthdata.nasa.gov/kms/concept/6438d343-2e1f-4a89-97a9-b032e651163f',
                'scheme' => 'Platforms',
                'text' => 'Living Organism',
                'path' => 'Living Organism-based Platforms > Living Organism',
            ],
            [
                'uuid' => 'aac79253-3894-408b-a20b-51e7101c36e3',
                'id' => 'https://gcmd.earthdata.nasa.gov/kms/concept/aac79253-3894-408b-a20b-51e7101c36e3',
                'scheme' => 'Instruments',
                'text' => 'RIOMETER',
                'path' => 'Solar/Space Observing Instruments > Radio Wave Detectors > RIOMETER',
            ],
        ],
    ]);
});

it('extracts free keywords from uploaded xml', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<resource>
    <subjects>
        <subject>climate change</subject>
        <subject>temperature</subject>
        <subject>precipitation</subject>
        <subject subjectScheme="NASA/GCMD Earth Science Keywords" 
                 schemeURI="https://gcmd.earthdata.nasa.gov/kms/concepts/concept_scheme/sciencekeywords" 
                 valueURI="https://gcmd.earthdata.nasa.gov/kms/concept/b1ce822a-139b-4e11-8bbe-453f19501c36" 
                 xml:lang="en">Science Keywords &gt; EARTH SCIENCE &gt; CRYOSPHERE &gt; FROZEN GROUND &gt; ROCK GLACIERS</subject>
    </subjects>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('test.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData([
        'freeKeywords' => [
            'climate change',
            'temperature',
            'precipitation',
        ],
        'gcmdKeywords' => [
            [
                'uuid' => 'b1ce822a-139b-4e11-8bbe-453f19501c36',
                'id' => 'https://gcmd.earthdata.nasa.gov/kms/concept/b1ce822a-139b-4e11-8bbe-453f19501c36',
                'scheme' => 'Science Keywords',
                'text' => 'ROCK GLACIERS',
                'path' => 'EARTH SCIENCE > CRYOSPHERE > FROZEN GROUND > ROCK GLACIERS',
            ],
        ],
    ]);
});

it('only extracts subjects without schema attributes as free keywords', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<resource>
    <subjects>
        <subject>free keyword 1</subject>
        <subject schemeURI="http://some-scheme.org">controlled keyword</subject>
        <subject>free keyword 2</subject>
        <subject valueURI="http://some-uri.org/value">another controlled keyword</subject>
        <subject>freekeyword3</subject>
    </subjects>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('test.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData([
        'freeKeywords' => [
            'free keyword 1',
            'free keyword 2',
            'freekeyword3',
        ],
    ]);

    // Verify that keywords with schema attributes are NOT in freeKeywords
    $data = $response->sessionData();
    expect($data['freeKeywords'])->not->toContain('controlled keyword');
    expect($data['freeKeywords'])->not->toContain('another controlled keyword');
});

it('handles empty and whitespace-only free keywords', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<resource>
    <subjects>
        <subject>valid keyword</subject>
        <subject>   </subject>
        <subject></subject>
        <subject>another valid keyword</subject>
    </subjects>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('test.xml', $xml);

    $response = $this->post(route('dashboard.upload-xml'), [
        'file' => $file,
        '_token' => csrf_token(),
    ]);

    $response->assertSessionData([
        'freeKeywords' => [
            'valid keyword',
            'another valid keyword',
        ],
    ]);
});

it('stores one GEMET and one MSL subject identically after XML and JSON uploads', function (): void {
    $this->actingAs(User::factory()->create());
    $fixture = base_path('tests/pest/dataset-examples/issue-1199-subjects.xml');
    $file = UploadedFile::fake()->createWithContent('issue-1199.xml', (string) file_get_contents($fixture));

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])->assertOk();
    $resource = Resource::query()->findOrFail((int) $response->json('resourceId'));
    $sessionData = getXmlUploadData($response);

    expect($sessionData['controlledKeywords'])->toHaveCount(2)
        ->and($sessionData['gcmdKeywords'])->toHaveCount(1)
        ->and($sessionData['mslKeywords'])->toHaveCount(1)
        ->and($sessionData['gemetKeywords'])->toHaveCount(1)
        ->and($resource->subjects)->toHaveCount(2)
        ->and($resource->subjects->where('subject_scheme', 'GEMET - GEneral Multilingual Environmental Thesaurus'))->toHaveCount(1)
        ->and($resource->subjects->where('subject_scheme', 'EPOS MSL vocabulary'))->toHaveCount(1)
        ->and($resource->subjects->where('value', 'geophysics')->first()?->language)->toBe('de')
        ->and($resource->subjects->where('value', 'Mineralogy')->first()?->breadcrumb_path)->toBe('Materials > Mineralogy');

    loadExistingResourceInEditor($this, $resource->id)->assertOk();

    $json = dataCiteJson(minimalAttributes([
        'subjects' => [
            [
                'subject' => 'geophysics',
                'subjectScheme' => 'GEMET - GEneral Multilingual Environmental Thesaurus',
                'schemeUri' => 'http://www.eionet.europa.eu/gemet/concept/',
                'valueUri' => 'http://www.eionet.europa.eu/gemet/concept/3650',
                'lang' => 'de',
            ],
            [
                'subject' => 'Materials > Mineralogy',
                'subjectScheme' => 'EPOS MSL vocabulary',
                'schemeUri' => 'https://epos-msl.uu.nl/voc',
                'valueUri' => 'https://epos-msl.uu.nl/voc/materials/mineralogy',
                'lang' => 'en',
            ],
        ],
    ]));
    $jsonResponse = $this->postJson('/dashboard/upload-json', [
        'file' => UploadedFile::fake()->createWithContent('issue-1199.json', $json),
    ])->assertOk();

    $subjectFields = static fn (Resource $resource): array => $resource->subjects()
        ->orderBy('subject_scheme')
        ->get([
            'value',
            'language',
            'subject_scheme',
            'scheme_uri',
            'value_uri',
            'classification_code',
            'breadcrumb_path',
        ])
        ->map(static fn ($subject): array => $subject->attributesToArray())
        ->all();

    $jsonResource = Resource::query()->findOrFail((int) $jsonResponse->json('resourceId'));

    expect($subjectFields($resource))->toBe($subjectFields($jsonResource));
});

describe('Controlled subject identities', function (): void {
    beforeEach(function (): void {
        F::fake();
        $this->actingAs(User::factory()->create());
    });

    it('imports equivalent controlled subjects once and preserves them through an editor roundtrip', function (string $format, string $case): void {
        $subjects = array_map(static fn (array $row): array => array_filter([
            'subject' => $row['value'], 'subjectScheme' => $row['subject_scheme'], 'schemeUri' => $row['scheme_uri'],
            'valueUri' => $row['value_uri'], 'lang' => $row['language'],
        ], static fn ($value) => $value !== null), F::rows($case));
        if ($format === 'json') {
            $content = dataCiteJson(minimalAttributes(['subjects' => $subjects]));
        } else {
            $xml = new SimpleXMLElement('<resource xmlns="http://datacite.org/schema/kernel-4"><titles><title>Issue 1531</title></titles><publisher>GFZ</publisher><publicationYear>2026</publicationYear><resourceType resourceTypeGeneral="Dataset">Dataset</resourceType><subjects/></resource>');
            foreach ($subjects as $row) {
                $node = $xml->subjects->addChild('subject', htmlspecialchars($row['subject']));
                foreach (array_diff_key($row, ['subject' => true, 'lang' => true]) as $key => $value) {
                    $node->addAttribute($key === 'schemeUri' ? 'schemeURI' : ($key === 'valueUri' ? 'valueURI' : $key), $value);
                }
            }
            $content = $xml->asXML();
        }
        $response = $this->postJson('/dashboard/upload-'.$format, ['file' => UploadedFile::fake()->createWithContent('issue-1531.'.$format, $content)])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        expect($resource->subjects)->toHaveCount(1);
        $keywords = app(EditorDataTransformer::class)->transformGcmdKeywords($resource);
        [$resource, $updated] = app(ResourceStorageService::class)->store(['resourceId' => $resource->id, 'year' => 2026,
            'titles' => [['title' => 'Issue 1531', 'titleType' => 'MainTitle']], 'authors' => [],
            'resourceType' => $resource->resource_type_id, 'gcmdKeywords' => [...$keywords, ...$keywords]], auth()->id());
        $resource->refresh();
        expect($updated)->toBeTrue()->and($resource->subjects)->toHaveCount(1)
            ->and(app(LandingPageResourceTransformer::class)->transform($resource)['subjects'])->toHaveCount(1)
            ->and(app(DataCiteJsonExporter::class)->export($resource)['data']['attributes']['subjects'])->toHaveCount(1);
        $export = app(DataCiteXmlExporter::class)->export($resource);
        expect(substr_count($export, '<subject '))->toBe(1);
    })->with(['json', 'xml'])->with(['aquifers', 'instruments']);

    it('retains unresolved GCMD subjects with an explicit legacy marker when the vocabulary is missing', function (): void {
        Storage::disk('local')->delete('gcmd-instruments.json');
        $json = dataCiteJson(minimalAttributes(['subjects' => [
            ['subject' => 'In Situ/Laboratory Instruments', 'subjectScheme' => 'GCMD Instruments'],
            ['subject' => 'In Situ/Laboratory Instruments', 'subjectScheme' => 'Instruments', 'valueUri' => F::INSTRUMENT],
        ]]));
        $response = $this->postJson('/dashboard/upload-json', ['file' => UploadedFile::fake()->createWithContent('unresolved.json', $json)])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        $keywords = app(EditorDataTransformer::class)->transformGcmdKeywords($resource);
        expect($resource->subjects)->toHaveCount(2)->and(array_column($keywords, 'isLegacy'))->toContain(true);
    });

    it('preserves a foreign concept URI even when its UUID matches a GCMD concept', function (): void {
        $foreign = str_replace('gcmd.earthdata.nasa.gov', 'example.org', F::AQUIFER);
        $subjects = array_map(static fn (string $uri): array => ['subject' => F::PATH,
            'subjectScheme' => 'Science Keywords', 'valueUri' => $uri], [F::AQUIFER, $foreign]);
        $response = $this->postJson('/dashboard/upload-json', ['file' => UploadedFile::fake()->createWithContent(
            'conflict.json', dataCiteJson(minimalAttributes(['subjects' => $subjects]))
        )])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        expect($resource->subjects)->toHaveCount(2)->and($resource->subjects->pluck('value_uri')->all())->toContain($foreign, F::AQUIFER);
    });
})->group('subject-identity');

describe('Related identifiers in the editor', function (): void {
    test('xml upload preserves related works for editor prefill', function () {
        $this->actingAs(User::factory()->create());
        withoutVite();

        $xmlPath = base_path('tests/pest/dataset-examples/datacite-example-dataset-v4.xml');
        $xmlContent = file_get_contents($xmlPath);

        expect($xmlContent)->not->toBeFalse();

        $file = UploadedFile::fake()->createWithContent('datacite-example-dataset-v4.xml', (string) $xmlContent);

        $uploadResponse = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $sessionKey = $uploadResponse->json('sessionKey');

        expect($sessionKey)->toBeString()->not->toBe('');

        $this->get(route('editor', ['xmlSession' => $sessionKey]))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('editor')
                ->has('relatedWorks', 4)
                ->where('relatedWorks.0.identifier', 'https://www.nationalgallery.org.uk/research/research-resources/research-papers/improving-our-environment')
                ->where('relatedWorks.0.identifier_type', 'URL')
                ->where('relatedWorks.0.relation_type', 'IsSupplementTo')
                ->where('relatedWorks.1.identifier', 'https://research.ng-london.org.uk/scientific/env/')
                ->where('relatedWorks.1.identifier_type', 'URL')
                ->where('relatedWorks.1.relation_type', 'IsSourceOf')
                ->where('relatedWorks.2.identifier', '10.1080/00393630.2018.1504449/')
                ->where('relatedWorks.2.identifier_type', 'DOI')
                ->where('relatedWorks.2.relation_type', 'IsSupplementedBy')
                ->where('relatedWorks.3.identifier', '10.5281/zenodo.7629200')
                ->where('relatedWorks.3.identifier_type', 'DOI')
                ->where('relatedWorks.3.relation_type', 'IsDocumentedBy')
            );
    });

    test('xml upload keeps an unsupported identifier type as incomplete and reports an unsupported relation type', function () {
        $this->actingAs(User::factory()->create());
        withoutVite();

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
        <titles>
            <title>Test</title>
        </titles>
        <publicationYear>2026</publicationYear>
        <relatedIdentifiers>
            <relatedIdentifier relatedIdentifierType="URL" relationType="IsSupplementTo">https://example.org/valid</relatedIdentifier>
            <relatedIdentifier relatedIdentifierType="NOT_A_TYPE" relationType="IsSupplementTo">https://example.org/invalid-type</relatedIdentifier>
            <relatedIdentifier relatedIdentifierType="URL" relationType="NOT_A_RELATION">https://example.org/invalid-relation</relatedIdentifier>
        </relatedIdentifiers>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('invalid-related-types.xml', $xml);

        $uploadResponse = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk()
            ->assertJsonPath('relatedIdentifiersWithoutType', 1)
            ->assertJsonPath('relatedIdentifiersNotImported', [[
                'entry' => 3,
                'identifier' => 'https://example.org/invalid-relation',
                'reason' => 'The relation type "NOT_A_RELATION" is not supported.',
            ]]);

        $sessionKey = $uploadResponse->json('sessionKey');

        $this->get(route('editor', ['xmlSession' => $sessionKey]))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('editor')
                ->has('relatedWorks', 2)
                ->where('relatedWorks.0.identifier', 'https://example.org/valid')
                ->where('relatedWorks.0.identifier_type', 'URL')
                ->where('relatedWorks.0.relation_type', 'IsSupplementTo')
                ->where('relatedWorks.1.identifier', 'https://example.org/invalid-type')
                ->where('relatedWorks.1.identifier_type', '')
                ->where('relatedWorks.1.relation_type', 'IsSupplementTo')
            );
    });

    test('xml upload accepts translation relation types', function () {
        $this->actingAs(User::factory()->create());
        withoutVite();

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
        <titles>
            <title>Test</title>
        </titles>
        <publicationYear>2026</publicationYear>
        <relatedIdentifiers>
            <relatedIdentifier relatedIdentifierType="DOI" relationType="HasTranslation">10.1000/translation.1</relatedIdentifier>
            <relatedIdentifier relatedIdentifierType="DOI" relationType="IsTranslationOf">10.1000/original.1</relatedIdentifier>
        </relatedIdentifiers>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('translation-relations.xml', $xml);

        $uploadResponse = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $sessionKey = $uploadResponse->json('sessionKey');

        $this->get(route('editor', ['xmlSession' => $sessionKey]))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('editor')
                ->has('relatedWorks', 2)
                ->where('relatedWorks.0.identifier', '10.1000/translation.1')
                ->where('relatedWorks.0.identifier_type', 'DOI')
                ->where('relatedWorks.0.relation_type', 'HasTranslation')
                ->where('relatedWorks.1.identifier', '10.1000/original.1')
                ->where('relatedWorks.1.identifier_type', 'DOI')
                ->where('relatedWorks.1.relation_type', 'IsTranslationOf')
            );
    });

    test('xml upload canonicalizes human readable related work type values', function () {
        $this->actingAs(User::factory()->create());
        withoutVite();

        $mock = Mockery::mock(RelatedIdentifierCitationLabelService::class);
        $mock->shouldReceive('lookupBestEffort')
            ->once()
            ->with('10.1000/readable.1', 'DOI', Mockery::type('float'))
            ->andReturn(new RelatedWorkCitation('Doe, J. (2026): XML imported citation. Publisher.'));
        $mock->shouldReceive('resolveBestEffortBatchForStorage')
            ->once()
            ->with(Mockery::type('array'), Mockery::type('float'))
            ->andReturnUsing(fn (array $relatedIdentifiers): array => $relatedIdentifiers);
        $this->app->instance(RelatedIdentifierCitationLabelService::class, $mock);

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
        <titles>
            <title>Test</title>
        </titles>
        <publicationYear>2026</publicationYear>
        <relatedIdentifiers>
            <relatedIdentifier relatedIdentifierType="doi" relationType="Is Cited By">10.1000/readable.1</relatedIdentifier>
        </relatedIdentifiers>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('human-readable-related-types.xml', $xml);

        $uploadResponse = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $sessionKey = $uploadResponse->json('sessionKey');

        $this->get(route('editor', ['xmlSession' => $sessionKey]))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('editor')
                ->has('relatedWorks', 1)
                ->where('relatedWorks.0.identifier', '10.1000/readable.1')
                ->where('relatedWorks.0.identifier_type', 'DOI')
                ->where('relatedWorks.0.relation_type', 'IsCitedBy')
                ->where('relatedWorks.0.citation_label', 'Doe, J. (2026): XML imported citation. Publisher.')
            );
    });
})->group('related-identifier-import');

describe('Multilingual descriptions, titles and keywords', function (): void {
    test('extracts xml:lang attribute from titles', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles>
        <title xml:lang="en">English Title</title>
        <title titleType="AlternativeTitle" xml:lang="de">Deutscher Titel</title>
      </titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('title-lang.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('titles.0.language', 'en');
        $response->assertSessionDataPath('titles.1.language', 'de');
        $response->assertSessionDataPath('titles.1.titleType', 'alternative-title');
    });

    test('title language is null when xml:lang is not present', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles>
        <title>No Language Title</title>
      </titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('title-no-lang.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('titles.0.language', null);
    });

    test('adds no xml:lang to translated titles between import and export', function () {
        $this->actingAs(User::factory()->create());
        Language::firstOrCreate(['code' => 'en'], ['name' => 'English']);

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles>
        <title>Magnetic measurements</title>
        <title titleType="TranslatedTitle">Magnetische Messungen</title>
        <title titleType="TranslatedTitle" xml:lang="fr">Mesures magnétiques</title>
      </titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <language>en</language>
    </resource>
    XML;

        $response = $this->postJson('/dashboard/upload-xml', [
            'file' => UploadedFile::fake()->createWithContent('translated-title.xml', $xml),
        ])->assertOk();
        $resource = Resource::findOrFail((int) $response->json('resourceId'));

        expect(app(DataCiteXmlExporter::class)->export($resource))
            ->toContain('<title xml:lang="en">Magnetic measurements</title>')
            ->toContain('<title titleType="TranslatedTitle">Magnetische Messungen</title>')
            ->toContain('<title titleType="TranslatedTitle" xml:lang="fr">Mesures magnétiques</title>');
    });

    test('extracts xml:lang attribute from descriptions', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <descriptions>
        <description descriptionType="Abstract" xml:lang="en">English abstract</description>
        <description descriptionType="Methods" xml:lang="de">Deutsche Methoden</description>
      </descriptions>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('desc-lang.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('descriptions.0.language', 'en');
        $response->assertSessionDataPath('descriptions.0.type', 'Abstract');
        $response->assertSessionDataPath('descriptions.1.language', 'de');
        $response->assertSessionDataPath('descriptions.1.type', 'Methods');
    });

    test('description language is null when xml:lang is not present', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <descriptions>
        <description descriptionType="Abstract">No language abstract</description>
      </descriptions>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('desc-no-lang.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('descriptions.0.language', null);
    });

    test('preserves mixed description content with line break elements', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <descriptions>
        <description descriptionType="Abstract" xml:lang="en">First paragraph.<br/><br/>Second paragraph with fire data.<br/>Third paragraph.</description>
      </descriptions>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('desc-with-breaks.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataCount(1, 'descriptions');
        $response->assertSessionDataPath('descriptions.0.type', 'Abstract');
        $response->assertSessionDataPath('descriptions.0.language', 'en');
        $response->assertSessionDataPath(
            'descriptions.0.description',
            "First paragraph.\n\nSecond paragraph with fire data.\nThird paragraph."
        );
    });

    test('preserves text inside nested mixed description elements', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <descriptions>
        <description>This keeps <em>emphasized text</em> and <custom>custom child text</custom> intact.</description>
      </descriptions>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('desc-with-nested-elements.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataCount(1, 'descriptions');
        $response->assertSessionDataPath('descriptions.0.type', 'Other');
        $response->assertSessionDataPath(
            'descriptions.0.description',
            'This keeps emphasized text and custom child text intact.'
        );
    });

    test('filters mixed descriptions that only contain line breaks and whitespace', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <descriptions>
        <description descriptionType="Methods"> <br/> <custom>   </custom> </description>
        <description descriptionType="Other">Still useful.</description>
      </descriptions>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('empty-mixed-description.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataCount(1, 'descriptions');
        $response->assertSessionDataPath('descriptions.0.type', 'Other');
        $response->assertSessionDataPath('descriptions.0.description', 'Still useful.');
    });

    test('chronostratigraphic keyword text is leaf node of path', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <subjects>
        <subject subjectScheme="International Chronostratigraphic Chart"
                 schemeURI="http://resource.geosciml.org/vocabulary/timescale/gts2020"
                 valueURI="http://resource.geosciml.org/classifier/ics/ischart/Jurassic"
                 xml:lang="en">Phanerozoic &gt; Mesozoic &gt; Jurassic</subject>
        <subject subjectScheme="International Chronostratigraphic Chart"
                 schemeURI="http://resource.geosciml.org/vocabulary/timescale/gts2020"
                 valueURI="http://resource.geosciml.org/classifier/ics/ischart/Paleozoic"
                 xml:lang="en">Phanerozoic &gt; Paleozoic</subject>
      </subjects>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('chronostrat.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $gcmdKeywords = $response->sessionData('gcmdKeywords');
        expect($gcmdKeywords)->toHaveCount(2);

        // Text should be the leaf node, not the full path
        expect($gcmdKeywords[0]['text'])->toBe('Jurassic');
        expect($gcmdKeywords[0]['path'])->toBe('Phanerozoic > Mesozoic > Jurassic');
        expect($gcmdKeywords[0]['scheme'])->toBe('International Chronostratigraphic Chart');
        expect($gcmdKeywords[0]['id'])->toBe('http://resource.geosciml.org/classifier/ics/ischart/Jurassic');

        expect($gcmdKeywords[1]['text'])->toBe('Paleozoic');
        expect($gcmdKeywords[1]['path'])->toBe('Phanerozoic > Paleozoic');
    });

    test('chronostratigraphic keyword with single-level path uses text as-is', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <subjects>
        <subject subjectScheme="International Chronostratigraphic Chart"
                 schemeURI="http://resource.geosciml.org/vocabulary/timescale/gts2020"
                 valueURI="http://resource.geosciml.org/classifier/ics/ischart/Phanerozoic"
                 xml:lang="en">Phanerozoic</subject>
      </subjects>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('chronostrat-single.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $gcmdKeywords = $response->sessionData('gcmdKeywords');
        expect($gcmdKeywords)->toHaveCount(1);
        expect($gcmdKeywords[0]['text'])->toBe('Phanerozoic');
        expect($gcmdKeywords[0]['path'])->toBe('Phanerozoic');
    });
})->group('description-import');
