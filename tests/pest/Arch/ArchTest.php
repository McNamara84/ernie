<?php

declare(strict_types=1);

/*
|--------------------------------------------------------------------------
| Architecture Tests
|--------------------------------------------------------------------------
|
| Enforce coding standards and architectural rules across the codebase.
| These tests run fast (no database) and catch structural issues early.
|
*/

describe('Strict Types', function () {
    arch('all PHP files use strict types')
        ->expect('App')
        ->toUseStrictTypes();
});

describe('Controllers', function () {
    arch('controllers extend nothing or base Controller')
        ->expect('App\Http\Controllers')
        ->toExtend('App\Http\Controllers\Controller')
        ->ignoring('App\Http\Controllers\Controller');

    arch('controllers have correct suffix')
        ->expect('App\Http\Controllers')
        ->toHaveSuffix('Controller');

    arch('controllers are not used by models')
        ->expect('App\Http\Controllers')
        ->not->toBeUsedIn('App\Models');
});

describe('Models', function () {
    arch('models extend Eloquent Model')
        ->expect('App\Models')
        ->toExtend('Illuminate\Database\Eloquent\Model');

    arch('models are not using controllers')
        ->expect('App\Models')
        ->not->toUse('App\Http\Controllers');
});

describe('Services', function () {
    arch('services have correct suffix')
        ->expect('App\Services')
        ->toHaveSuffix('Service')
        ->ignoring([
            // B2INST transport, normalization, snapshot storage and consistency signal.
            'App\Services\B2inst\B2instClient',
            'App\Services\B2inst\B2instInstrumentNormalizer',
            'App\Services\B2inst\B2instPidResolver',
            'App\Services\Pidinst\PidinstSnapshotStore',
            'App\Services\Pidinst\DataCiteInstrumentClient',
            'App\Services\Pidinst\DataCiteInstrumentNormalizer',
            'App\Services\B2inst\B2instSnapshotChanged',
            'App\Services\DataCiteJsonExporter',
            'App\Services\DataCiteXmlExporter',
            'App\Services\DataCiteLinkedDataExporter',
            'App\Services\SchemaOrgJsonLdExporter',
            'App\Services\Editor\EditorDataTransformer',
            'App\Services\LandingPageResourceTransformer',
            'App\Services\DataCiteXmlValidator',
            'App\Services\Iso19115\Iso19115XmlExporter',
            'App\Services\Iso19115\Iso19115XmlValidator',
            'App\Services\Iso19115\Iso19115JsonExporter',
            'App\Services\Iso19115\Iso19115JsonGeometryMapper',
            'App\Services\Iso19115\Iso19115JsonValidator',
            // Core export pipeline and its immutable source, result and error values.
            'App\Services\Igsn\Export\IgsnCoreXmlExporter',
            'App\Services\Igsn\Export\IgsnCoreXmlValidator',
            'App\Services\Igsn\Export\IgsnCoreSourceBuilder',
            'App\Services\Igsn\Export\IgsnCoreSchemaResolver',
            'App\Services\Igsn\Export\IgsnCoreGeometryMapper',
            'App\Services\Igsn\Export\IgsnCoreVocabulary',
            'App\Services\Igsn\Export\IgsnCoreSource',
            'App\Services\Igsn\Export\IgsnCoreExportResult',
            'App\Services\Igsn\Export\IgsnCoreValidationResult',
            'App\Services\Igsn\Export\IgsnCoreMetadataException',
            'App\Services\DataCiteServiceInterface',
            'App\Services\Traits\DataCiteExporterHelpers',
            'App\Services\Resources\ResourceQueryBuilder',
            'App\Services\Assessment\FairImprovementContext',
            'App\Services\Assessment\FairImprovementContextFactory',
            'App\Services\Assessment\FairImprovementOpportunityResolver',
            'App\Services\Assessment\FairImprovementTipCatalog',
            'App\Services\JsonSchemaValidator',
            'App\Services\DataCiteSyncResult',
            'App\Services\OaiPmh\OaiPmhXmlResponseBuilder',
            'App\Services\OaiPmh\DublinCoreMapper',
            'App\Services\OaiPmh\OaiPmhMetadataFormatRegistry',
            'App\Services\DcatAp\DcatApRdfXmlExporter',
            'App\Services\DcatAp\DcatApDataThemeResolver',
            'App\Services\DcatAp\DcatApVocabularyMapper',
            'App\Services\DcatAp\DcatApRightsMapper',
            'App\Services\DcatAp\DcatApGeometryMapper',
            'App\Services\DcatAp\RdfDocument',
            'App\Services\Assistance\AssistantManifest',
            'App\Services\Assistance\AssistantContract',
            'App\Services\Assistance\AbstractAssistant',
            'App\Services\Assistance\GenericTableAssistant',
            'App\Services\Assistance\AssistantRegistrar',
            // Award evidence values, pure matching rules and source adapters.
            'App\Services\FundingAwardUri\AwardCandidate',
            'App\Services\FundingAwardUri\AwardSourceResult',
            'App\Services\FundingAwardUri\AwardMatch',
            'App\Services\FundingAwardUri\FunderIdentity',
            'App\Services\FundingAwardUri\AwardMetadata',
            'App\Services\FundingAwardUri\AwardSource',
            'App\Services\FundingAwardUri\CachedAwardSource',
            'App\Services\FundingAwardUri\CrossrefGrantSource',
            'App\Services\FundingAwardUri\CordisAwardSource',
            'App\Services\FundingAwardUri\AwardHttpClient',
            'App\Services\FundingAwardUri\AwardEvidenceEvaluator',
            'App\Services\FundingAwardUri\FunderIdentityResolver',
            'App\Services\FundingAwardUri\FundingAwardUriInputProvider',
            // Immutable evidence DTO and pure DataCite vocabulary/rule catalog.
            'App\Services\RelationTypeCorrection\RelationEvidence',
            'App\Services\RelationTypeCorrection\RelationTypeRules',
            'App\Services\Orcid\OrcidPreflightIssue',
            'App\Services\Orcid\OrcidPreflightResult',
            'App\Services\Orcid\OrcidPreflightValidator',
            'App\Services\Citations\RelatedWorkCitation',
            'App\Services\Citations\RelatedWorkCitationFormatter',
            'App\Services\Citations\CitationFormatter',
            'App\Services\Citations\CitationLookupResult',
            'App\Services\Citations\CrossrefClient',
            'App\Services\Citations\CrossrefTypeMapper',
            'App\Services\Citations\DataCiteTypeMapper',
            'App\Services\DataCiteMemberApiClient',
            'App\Services\DataCiteRequestLimiter',
            'App\Services\DataCiteUrlUpdateRunPresenter',
            'App\Services\CrossrefFunderRor\CrossrefFunderRorFundrefIndexMappingSource',
            'App\Services\CrossrefFunderRor\CrossrefFunderRorIdentifierNormalizer',
            'App\Services\CrossrefFunderRor\CrossrefFunderRorMappingSource',
            'App\Services\CrossrefFunderRor\CrossrefFunderRorMatchInput',
            'App\Services\CrossrefFunderRor\CrossrefFunderRorMatchInputProvider',
            'App\Services\Imports\Subjects\ImportedSubjectData',
            'App\Services\Imports\Subjects\SubjectImportNormalizer',
            'App\Services\Imports\Subjects\SubjectImportResult',
            'App\Services\Xml\DataCiteXmlImportParser',
            'App\Services\Xml\DataCiteXmlImportResult',
            'App\Services\Xml\Sections\AuthorSectionParser',
            'App\Services\Xml\Sections\ContentMetadataSectionParser',
            'App\Services\Xml\Sections\ContributorSectionParser',
            'App\Services\Xml\Sections\CoverageSectionParser',
            'App\Services\Xml\Sections\DateSectionParser',
            'App\Services\Xml\Sections\DescriptionSectionParser',
            'App\Services\Xml\Sections\FundingReferenceSectionParser',
            'App\Services\Xml\Sections\IdentifierSectionParser',
            'App\Services\Xml\Sections\IsoContactSectionParser',
            'App\Services\Xml\Sections\RelatedItemSectionParser',
            'App\Services\Xml\Sections\RelatedWorkAndInstrumentSectionParser',
            'App\Services\Xml\Sections\RightsSectionParser',
            'App\Services\Xml\Sections\SubjectSectionParser',
            'App\Services\Xml\Sections\TitleSectionParser',
            'App\Services\Spdx\SpdxLicenseData',
            // Pure catalog lookup, following the existing vocabulary lookup classes.
            'App\Services\SizeFormat\MimeTypeRegistry',
            'App\Services\Spdx\SpdxLicenseLookup',
            'App\Services\Spdx\SpdxRightsMatcher',
            'App\Services\Spdx\SpdxRightsMatchInput',
            'App\Services\Spdx\SpdxRightsMatchInputProvider',
            'App\Services\Spdx\SpdxRightsMatchResult',
            'App\Services\SubjectEnrichment\SubjectEnrichmentMatchInput',
            'App\Services\SubjectEnrichment\SubjectEnrichmentMatchInputProvider',
            'App\Services\SubjectEnrichment\SubjectEnrichmentMatchResult',
            'App\Services\SubjectEnrichment\SubjectEnrichmentMatcher',
            'App\Services\SubjectEnrichment\SubjectVocabularyConcept',
            'App\Services\SubjectEnrichment\SubjectVocabularyMatchSet',
            'App\Services\SubjectEnrichment\SubjectVocabularySource',
            'App\Services\DatabaseDumps\DatabaseDumpProcessResult',
            'App\Services\DatabaseDumps\DatabaseDumpProcessRunner',
            'App\Services\DatabaseDumps\DatabaseServerInfoProvider',
            'App\Services\DatabaseDumps\SymfonyDatabaseDumpProcessRunner',
            'App\Services\DatabaseDumps\LaravelDatabaseServerInfoProvider',
            // Test-only namespace functions are not service classes. The guard
            // below ensures these names cannot hide production declarations.
            'App\Services\sleep',
            'App\Services\usleep',
        ]);

    it('keeps native delay adapters exclusively in the test harness', function (): void {
        foreach (['App\\Services\\sleep', 'App\\Services\\usleep'] as $name) {
            expect(class_exists($name) || interface_exists($name) || trait_exists($name))->toBeFalse();
            $filename = (new ReflectionFunction($name))->getFileName();
            expect($filename)->toBe(realpath(base_path('tests/pest/Helpers/NativeServiceDelays.php')));
        }
    });

    arch('services are not extending controllers')
        ->expect('App\Services')
        ->not->toExtend('App\Http\Controllers\Controller');
});

describe('Enums', function () {
    arch('enums are backed enums')
        ->expect('App\Enums')
        ->toBeEnums();
});

describe('Jobs', function () {
    arch('jobs implement ShouldQueue')
        ->expect('App\Jobs')
        ->toImplement('Illuminate\Contracts\Queue\ShouldQueue');
});

describe('Mail', function () {
    arch('mailables extend Mailable')
        ->expect('App\Mail')
        ->toExtend('Illuminate\Mail\Mailable');
});

describe('Policies', function () {
    arch('policies have correct suffix')
        ->expect('App\Policies')
        ->toHaveSuffix('Policy');
});

describe('Observers', function () {
    arch('observers have correct suffix')
        ->expect('App\Observers')
        ->toHaveSuffix('Observer');
});

describe('Value Objects & Support', function () {
    arch('support classes have no dependencies on controllers')
        ->expect('App\Support')
        ->not->toUse('App\Http\Controllers');

    // php-stdnum is a young 0.x library: keep it replaceable behind one adapter.
    arch('php-stdnum stays behind the identifier checksum adapter')
        ->expect('Stdnum')
        ->toOnlyBeUsedIn('App\Support\Identifiers\IdentifierChecksum');
});

describe('Dependency Rules', function () {
    arch('models do not depend on HTTP layer')
        ->expect('App\Models')
        ->not->toUse([
            'Illuminate\Http\Request',
            'Illuminate\Http\JsonResponse',
        ]);

    arch('enums do not depend on Eloquent')
        ->expect('App\Enums')
        ->not->toUse('Illuminate\Database\Eloquent');
});

describe('No Debugging Code', function () {
    arch('no dd() or dump() in production code')
        ->expect('App')
        ->not->toUse(['dd', 'dump', 'ray']);
});

describe('Related Item Manager', function () {
    // Keep HTTP access isolated to CrossrefClient. All other services in
    // App\Services\Citations must stay pure (no Guzzle, no Http facade,
    // no Http\Client\Factory) to remain trivially unit-testable.
    arch('only CrossrefClient performs outbound HTTP calls')
        ->expect('App\Services\Citations')
        ->not->toUse([
            'Illuminate\Http\Client\Factory',
            'Illuminate\Http\Client\PendingRequest',
            'Illuminate\Support\Facades\Http',
            'GuzzleHttp\Client',
        ])
        ->ignoring('App\Services\Citations\CrossrefClient');

    arch('citation manager models extend Eloquent Model')
        ->expect([
            'App\Models\RelatedItem',
            'App\Models\RelatedItemTitle',
            'App\Models\RelatedItemCreator',
            'App\Models\RelatedItemCreatorAffiliation',
            'App\Models\RelatedItemContributor',
            'App\Models\RelatedItemContributorAffiliation',
        ])->toExtend('Illuminate\Database\Eloquent\Model');

    arch('citation manager services do not depend on controllers')
        ->expect('App\Services\Citations')
        ->not->toUse('App\Http\Controllers');
});
