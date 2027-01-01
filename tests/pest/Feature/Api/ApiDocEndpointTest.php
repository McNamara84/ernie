<?php

declare(strict_types=1);

use App\Enums\PortalSort;
use App\Enums\ScienceTopic;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Opis\JsonSchema\Errors\ErrorFormatter;
use Opis\JsonSchema\Validator;

use function Pest\Laravel\get;
use function Pest\Laravel\getJson;

function containsArrayKeyRecursively(mixed $value, string $key): bool
{
    if (! is_array($value)) {
        return false;
    }

    if (array_key_exists($key, $value)) {
        return true;
    }

    foreach ($value as $nestedValue) {
        if (containsArrayKeyRecursively($nestedValue, $key)) {
            return true;
        }
    }

    return false;
}

it('renders the API documentation with Swagger UI', function () {
    get('/api/v1/doc')
        ->assertOk()
        ->assertSee('<title>API Documentation</title>', false)
        ->assertSee('<main id="main-content"', false)
        ->assertSee('<h1 class="text-3xl font-bold text-zinc-900 dark:text-zinc-50">', false)
        ->assertSee('id="swagger-ui"', false)
        ->assertSee('Interactive API documentation', false)
        ->assertDontSee('unpkg.com');
});

it('returns the OpenAPI documentation as JSON', function () {
    $response = getJson('/api/v1/doc')
        ->assertOk();

    $spec = $response->json();
    expect($spec['paths']['/{doiPrefix}/{slug}/metadata/datacite.{format}']['get']['tags'])->toBe(['DataCite']);

    $response
        ->assertJsonPath('openapi', '3.2.1')
        ->assertJsonPath('info.summary', 'Read-only metadata, vocabulary, and citation endpoints for ERNIE integrations.')
        ->assertJsonPath('servers.0.name', 'Current ERNIE deployment')
        ->assertJsonPath('security', [])
        ->assertJsonPath('tags.0.name', 'Editor Configuration')
        ->assertJsonPath('tags.1.name', 'Vocabularies')
        ->assertJsonPath('tags.0.summary', 'Metadata types and editor option endpoints')
        ->assertJsonPath('tags.3.name', 'Portal')
        ->assertJsonPath('tags.4.name', 'Changelog')
        ->assertJsonPath('paths./api/changelog.get.tags.0', 'Changelog')
        ->assertJsonPath('paths./api/changelog.get.security.0.LaravelSession', [])
        ->assertJsonPath('paths./api/changelog.get.responses.401.description', 'Authentication required. The request must include a valid ERNIE session.')
        ->assertJsonMissingPath('paths./api/changelog.get.responses.403')
        ->assertJsonPath('paths./api/changelog.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/ChangelogRelease')
        ->assertJsonPath('paths./api/changelog.get.responses.500.content.application/json.schema.$ref', '#/components/schemas/ErrorResponse')
        ->assertJsonPath('components.schemas.ChangelogRelease.properties.features.items.$ref', '#/components/schemas/ChangelogEntry')
        ->assertJsonPath('components.schemas.ChangelogRelease.properties.improvements.items.$ref', '#/components/schemas/ChangelogEntry')
        ->assertJsonPath('components.schemas.ChangelogRelease.properties.fixes.items.$ref', '#/components/schemas/ChangelogEntry')
        ->assertJsonPath('components.schemas.ChangelogEntry.properties.references.items.$ref', '#/components/schemas/ChangelogReference')
        ->assertJsonPath('components.schemas.ChangelogReference.properties.type.enum.1', 'pull_request')
        ->assertJsonPath('components.schemas.ChangelogReference.properties.url.pattern', '^https://github\\.com/[^/]+/[^/]+/(issues|pull)/[1-9][0-9]*$')
        ->assertJsonPath('paths./api/v1/resource-types/elmo.get.tags.0', 'Editor Configuration')
        ->assertJsonPath('paths./api/v1/resource-types/elmo.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/title-types/elmo.get.tags.0', 'Editor Configuration')
        ->assertJsonPath('paths./api/v1/title-types/elmo.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/licenses/elmo.get.tags.0', 'Editor Configuration')
        ->assertJsonPath('paths./api/v1/licenses/elmo.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/languages/elmo.get.tags.0', 'Editor Configuration')
        ->assertJsonPath('paths./api/v1/languages/elmo.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/roles/authors/elmo.get.tags.0', 'Editor Configuration')
        ->assertJsonPath('paths./api/v1/roles/authors/elmo.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/roles/contributor-persons/elmo.get.tags.0', 'Editor Configuration')
        ->assertJsonPath('paths./api/v1/roles/contributor-persons/elmo.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/roles/contributor-institutions/elmo.get.tags.0', 'Editor Configuration')
        ->assertJsonPath('paths./api/v1/roles/contributor-institutions/elmo.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-science-keywords.get.tags.0', 'Vocabularies')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-science-keywords.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-platforms.get.tags.0', 'Vocabularies')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-platforms.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-instruments.get.tags.0', 'Vocabularies')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-instruments.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/vocabularies/msl-laboratories.get.tags.0', 'Vocabularies')
        ->assertJsonPath('paths./api/v1/vocabularies/msl-laboratories.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/resource-types/elmo.get.summary', 'List resource types enabled for ELMO')
        ->assertJsonPath('paths./api/v1/title-types/elmo.get.summary', 'List title types enabled for ELMO')
        ->assertJsonPath('paths./api/v1/licenses/elmo.get.summary', 'List licenses enabled for ELMO')
        ->assertJsonPath('paths./api/v1/languages/elmo.get.summary', 'List languages enabled for ELMO')
        ->assertJsonPath('paths./api/v1/roles/authors/elmo.get.summary', 'List author roles active for ELMO')
        ->assertJsonPath('paths./api/v1/roles/contributor-persons/elmo.get.summary', 'List contributor person roles active for ELMO')
        ->assertJsonPath('paths./api/v1/roles/contributor-institutions/elmo.get.summary', 'List contributor institution roles active for ELMO')
        ->assertJsonPath('paths./api/v1/relation-types.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/RelationType')
        ->assertJsonPath('paths./api/v1/relation-types/ernie.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/RelationType')
        ->assertJsonPath('paths./api/v1/relation-types/elmo.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/RelationType')
        ->assertJsonPath('paths./api/v1/identifier-types.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/IdentifierType')
        ->assertJsonPath('paths./api/v1/identifier-types/ernie.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/IdentifierType')
        ->assertJsonPath('paths./api/v1/identifier-types/elmo.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/ElmoIdentifierType')
        ->assertJsonPath('components.schemas.ElmoIdentifierType.allOf.0.$ref', '#/components/schemas/IdentifierType')
        ->assertJsonPath('components.schemas.ElmoIdentifierType.allOf.1.required.0', 'pattern')
        ->assertJsonPath('components.schemas.ElmoIdentifierType.allOf.1.properties.checksum.properties.mode.const', 'advisory')
        ->assertJsonPath('components.schemas.RelationType.properties.description.type.0', 'string')
        ->assertJsonPath('components.schemas.RelationType.properties.description.type.1', 'null')
        ->assertJsonPath('components.schemas.RelationType.required.3', 'description')
        ->assertJsonPath('components.schemas.IdentifierType.properties.description.type.0', 'string')
        ->assertJsonPath('components.schemas.IdentifierType.properties.description.type.1', 'null')
        ->assertJsonPath('components.schemas.IdentifierType.required.3', 'description')
        ->assertJsonPath('components.schemas.IdentifierType.required.4', 'patterns')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-science-keywords.get.summary', 'Get GCMD Science Keywords vocabulary')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-platforms.get.summary', 'Get GCMD Platforms vocabulary')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-instruments.get.summary', 'Get GCMD Instruments vocabulary')
        ->assertJsonPath('paths./api/v1/vocabularies/msl-laboratories.get.summary', 'Get MSL laboratories vocabulary')
        ->assertJsonPath('paths./api/v1/vocabularies/msl-laboratories.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/MslLaboratoriesResponse')
        ->assertJsonPath('paths./api/v1/vocabularies/msl-laboratories.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/vocabularies/msl-laboratories.get.responses.404.description', 'Thesaurus is disabled or the local vocabulary file is missing')
        ->assertJsonPath('paths./api/v1/vocabularies/msl-laboratories.get.responses.500.description', 'The local vocabulary file is unreadable or corrupted')
        // ROR affiliations endpoint
        ->assertJsonPath('paths./api/v1/ror-affiliations/elmo.get.tags.0', 'Vocabularies')
        ->assertJsonPath('paths./api/v1/ror-affiliations/elmo.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/ror-affiliations/elmo.get.summary', 'Get ROR affiliations for ELMO')
        ->assertJsonPath('paths./api/v1/ror-affiliations/elmo.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/RorAffiliations')
        ->assertJsonPath('paths./api/v1/ror-affiliations/elmo.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/ror-affiliations/elmo.get.responses.404.description', 'ROR is disabled or data file not found')
        // RAiD projects endpoint
        ->assertJsonPath('paths./api/v1/vocabularies/raid-projects.get.tags.0', 'Vocabularies')
        ->assertJsonPath('paths./api/v1/vocabularies/raid-projects.get.security.0.ElmoApiKey', [])
        ->assertJsonPath('paths./api/v1/vocabularies/raid-projects.get.summary', 'Get RAiD projects for ELMO')
        ->assertJsonPath('paths./api/v1/vocabularies/raid-projects.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/RaidProjects')
        ->assertJsonPath('paths./api/v1/vocabularies/raid-projects.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/vocabularies/raid-projects.get.responses.404.description', 'RAiD is disabled or data file not found')
        // Authenticated Related Work citation label endpoint
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.tags.0', 'DataCite')
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.security.0.LaravelSession', [])
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.parameters.0.name', 'identifier')
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.parameters.0.required', true)
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.parameters.0.schema.maxLength', 2183)
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.parameters.1.name', 'identifierType')
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.parameters.1.schema.enum.0', 'DOI')
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.parameters.1.schema.enum.1', 'URL')
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/RelatedIdentifierCitationLabelResponse')
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.responses.401.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.responses.404.content.application/json.schema.$ref', '#/components/schemas/ErrorResponse')
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.responses.422.content.application/json.schema.oneOf.0.$ref', '#/components/schemas/ValidationErrorResponse')
        ->assertJsonPath('paths./api/v1/related-identifiers/citation-label.get.responses.429.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('components.schemas.RelatedIdentifierCitationLabelResponse.additionalProperties', false)
        ->assertJsonPath('components.schemas.RelatedIdentifierCitationLabelResponse.required', ['citation', 'identifier', 'identifier_type'])
        ->assertJsonPath('components.schemas.RelatedIdentifierCitationLabelResponse.properties.citation_proof.type', 'string')
        ->assertJsonPath('components.schemas.RelatedIdentifierCitationLabelResponse.properties.identifier_type.enum.1', 'URL')
        ->assertJsonPath('components.schemas.ErrorResponse.required.0', 'error')
        // Public portal keyword suggestion, count, resource preview, and map endpoints
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.tags.0', 'Portal')
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.security', [])
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.parameters.0.name', 'portal')
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.parameters.0.schema.enum.0', 'doi')
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.parameters.1.name', 'q')
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.parameters.1.required', true)
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.parameters.1.schema.minLength', 2)
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.parameters.1.schema.maxLength', 100)
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/PortalKeywordSuggestionResponse')
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.responses.422.content.application/json.schema.$ref', '#/components/schemas/ValidationErrorResponse')
        ->assertJsonPath('paths./{portal}-search/free-keyword-suggestions.get.responses.429.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('components.schemas.PortalKeywordSuggestionResponse.properties.data.maxItems', 20)
        ->assertJsonPath('components.schemas.PortalKeywordSuggestionResponse.properties.data.items.$ref', '#/components/schemas/PortalKeywordSuggestion')
        ->assertJsonPath('components.schemas.PortalKeywordSuggestion.properties.scheme.type', 'null')
        ->assertJsonPath('components.schemas.PortalKeywordSuggestion.properties.count.minimum', 1)
        ->assertJsonPath('paths./{portal}-search/count.get.tags.0', 'Portal')
        ->assertJsonPath('paths./{portal}-search/count.get.security', [])
        ->assertJsonPath('paths./{portal}-search/count.get.parameters.0.name', 'portal')
        ->assertJsonPath('paths./{portal}-search/count.get.parameters.1.name', 'q')
        ->assertJsonPath('paths./{portal}-search/count.get.parameters.7.name', 'thesaurus_keywords[]')
        ->assertJsonPath('paths./{portal}-search/count.get.parameters.19.name', 'year_to')
        ->assertJsonPath('paths./{portal}-search/count.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/PortalCountResponse')
        ->assertJsonPath('paths./{portal}-search/count.get.responses.422.content.application/json.schema.$ref', '#/components/schemas/PortalFilterErrorResponse')
        ->assertJsonPath('paths./{portal}-search/count.get.responses.429.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('paths./{portal}-search/count.get.responses.500.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('components.schemas.PortalCountResponse.properties.filter_fingerprint.pattern', '^[a-f0-9]{64}$')
        ->assertJsonPath('components.schemas.PortalCountResponse.properties.count_status.enum.0', 'ready')
        ->assertJsonPath('paths./{portal}-search/resources/{resourceId}/preview.get.tags.0', 'Portal')
        ->assertJsonPath('paths./{portal}-search/resources/{resourceId}/preview.get.security', [])
        ->assertJsonPath('paths./{portal}-search/resources/{resourceId}/preview.get.parameters.0.name', 'portal')
        ->assertJsonPath('paths./{portal}-search/resources/{resourceId}/preview.get.parameters.1.name', 'resourceId')
        ->assertJsonPath('paths./{portal}-search/resources/{resourceId}/preview.get.parameters.1.schema.minimum', 1)
        ->assertJsonPath('paths./{portal}-search/resources/{resourceId}/preview.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/PortalResourcePreviewResponse')
        ->assertJsonPath('paths./{portal}-search/resources/{resourceId}/preview.get.responses.404.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('paths./{portal}-search/resources/{resourceId}/preview.get.responses.429.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('paths./{portal}-search/resources/{resourceId}/preview.get.responses.503.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('components.schemas.PortalResourcePreviewResponse.properties.citation.$ref', '#/components/schemas/PortalResourcePreviewCitation')
        ->assertJsonPath('components.schemas.PortalResourcePreviewResponse.properties.abstract.type.1', 'null')
        ->assertJsonPath('components.schemas.PortalResourcePreviewCitation.properties.styleId.enum.0', 'apa-7')
        ->assertJsonPath('components.schemas.PortalResourcePreviewCitation.properties.text.minLength', 1)
        ->assertJsonPath('paths./{portal}-search/map.get.tags.0', 'Portal')
        ->assertJsonPath('paths./{portal}-search/map.get.security', [])
        ->assertJsonPath('paths./{portal}-search/map.get.parameters.0.name', 'portal')
        ->assertJsonPath('paths./{portal}-search/map.get.parameters.7.name', 'zoom')
        ->assertJsonPath('paths./{portal}-search/map.get.parameters.7.schema.minimum', 0)
        ->assertJsonPath('paths./{portal}-search/map.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/PortalMapResponse')
        ->assertJsonPath('paths./{portal}-search/map.get.responses.422.content.application/json.schema.$ref', '#/components/schemas/PortalFilterErrorResponse')
        ->assertJsonPath('paths./{portal}-search/map.get.responses.429.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('paths./{portal}-search/map.get.responses.500.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('paths./{portal}-search/map.get.responses.503.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('components.schemas.PortalMapResponse.properties.features.items.$ref', '#/components/schemas/PortalMapFeature')
        ->assertJsonPath('components.schemas.PortalMapResponse.properties.schemaVersion.enum.0', 4)
        ->assertJsonPath('components.schemas.PortalMapClusterFeature.properties.navigationBounds.$ref', '#/components/schemas/PortalMapBounds')
        ->assertJsonPath('paths./{portal}-search/map/clusters/{clusterId}.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/PortalMapClusterMembersResponse')
        ->assertJsonPath('paths./{portal}-search/map/clusters/{clusterId}.get.responses.404.content.application/json.schema.$ref', '#/components/schemas/MessageResponse')
        ->assertJsonPath('components.schemas.PortalMapClusterMembersResponse.properties.members.items.$ref', '#/components/schemas/PortalMapResourceFeature')
        ->assertJsonPath('components.schemas.PortalMapClusterMembersPagination.properties.perPage.maximum', 100)
        ->assertJsonPath('components.schemas.PortalMapResourceSummary.properties.presentation.$ref', '#/components/schemas/PortalMapPresentation')
        ->assertJsonPath('components.schemas.PortalMapResourceSummary.properties.igsn.oneOf.0.$ref', '#/components/schemas/PortalMapIgsnSummary')
        ->assertJsonPath('components.schemas.PortalMapClusterFeature.properties.composition.$ref', '#/components/schemas/PortalMapComposition')
        ->assertJsonPath('components.schemas.PortalMapMeta.properties.visualizationDimension.$ref', '#/components/schemas/PortalMapVisualizationDimension')
        ->assertJsonPath('components.schemas.PortalMapPresentation.additionalProperties', false)
        ->assertJsonPath('components.schemas.PortalMapIgsnSummary.additionalProperties', false)
        ->assertJsonPath('components.schemas.PortalMapComposition.additionalProperties', false)
        ->assertJsonPath('components.schemas.PortalMapMeta.properties.coarsened.type', 'boolean')
        // PID schemas
        ->assertJsonPath('components.schemas.RaidProjects.description', 'Public RAiD project records with metadata wrapper')
        ->assertJsonPath('components.schemas.RaidProject.properties.raidId.type.0', 'string')
        ->assertJsonPath('components.schemas.RaidProject.properties.raidId.type.1', 'null')
        ->assertJsonPath('components.schemas.RaidProject.properties.raidId.format', 'uri')
        ->assertJsonPath('components.schemas.RaidProject.properties.url.type.0', 'string')
        ->assertJsonPath('components.schemas.RaidProject.properties.url.type.1', 'null')
        ->assertJsonPath('components.schemas.RaidProject.properties.url.format', 'uri')
        ->assertJsonPath('components.schemas.RaidProject.properties.downloadUrl.type.1', 'null')
        ->assertJsonPath(
            'components.schemas.RaidProject.properties.downloadUrl.description',
            'Download link of the RAiD record. Only set for RAiDs of the Australian Research Data Commons; null for RAiDs of other registration agencies.'
        )
        ->assertJsonPath('components.schemas.PidAvailability.example.raid.displayName', 'RAiD (Research Activity Identifier)')
        ->assertJsonPath('components.schemas.RorAffiliations.description', 'ROR affiliations data with metadata wrapper')
        ->assertJsonPath('components.schemas.MslLaboratoriesResponse.additionalProperties', false)
        ->assertJsonPath('components.schemas.MslLaboratoriesResponse.properties.version.type', 'string')
        ->assertJsonPath('components.schemas.MslLaboratoriesResponse.properties.version.pattern', '^\\d+(?:\\.\\d+)+$')
        ->assertJsonPath('components.schemas.MslLaboratoriesResponse.properties.lastUpdated.format', 'date-time')
        ->assertJsonPath('components.schemas.MslLaboratoriesResponse.properties.total.minimum', 0)
        ->assertJsonPath('components.schemas.MslLaboratoriesResponse.properties.data.minItems', 0)
        ->assertJsonPath('components.schemas.MslLaboratoriesResponse.properties.data.items.$ref', '#/components/schemas/MslLaboratory')
        ->assertJsonPath('components.schemas.MslLaboratory.additionalProperties', false)
        ->assertJsonPath('components.schemas.MslLaboratory.properties.identifier.type', 'string')
        ->assertJsonPath('components.schemas.MslLaboratory.properties.identifier.minLength', 1)
        ->assertJsonPath('components.schemas.MslLaboratory.properties.display_name.type', 'string')
        ->assertJsonPath('components.schemas.MslLaboratory.properties.affiliation_ror.type.0', 'string')
        ->assertJsonPath('components.schemas.MslLaboratory.properties.affiliation_ror.type.1', 'null')
        ->assertJsonPath('components.schemas.MslLaboratory.properties.affiliation_ror.pattern', '^https://ror\\.org/[0-9A-Za-z]{9}$')
        ->assertJsonPath('components.schemas.MslLaboratory.properties.scientific_domain.type', 'string')
        ->assertJsonPath('components.schemas.MslLaboratory.properties.country.type', 'string')
        ->assertJsonMissingPath('components.schemas.MslLaboratoriesResponse.properties.source')
        ->assertJsonPath('paths./api/v1/resource-types/elmo.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/ElmoResourceType')
        ->assertJsonPath('paths./api/v1/resource-types/elmo.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/title-types/elmo.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/TitleType')
        ->assertJsonPath('paths./api/v1/title-types/elmo.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/licenses/elmo.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/License')
        ->assertJsonPath('paths./api/v1/licenses/elmo.get.responses.200.content.application/json.example.0.uri', 'https://creativecommons.org/licenses/by/4.0/')
        ->assertJsonPath('paths./api/v1/licenses/elmo.get.responses.200.content.application/json.example.0.scheme_uri', 'https://spdx.org/licenses/')
        ->assertJsonPath('paths./api/v1/licenses/elmo/{resourceTypeSlug}.get.responses.200.content.application/json.example.0.uri', 'https://spdx.org/licenses/MIT.html')
        ->assertJsonPath('paths./api/v1/licenses/elmo/{resourceTypeSlug}.get.responses.200.content.application/json.example.0.scheme_uri', 'https://spdx.org/licenses/')
        ->assertJsonPath('components.schemas.License.properties.uri.type.0', 'string')
        ->assertJsonPath('components.schemas.License.properties.uri.type.1', 'null')
        ->assertJsonPath('components.schemas.License.properties.uri.format', 'uri')
        ->assertJsonPath('components.schemas.License.properties.scheme_uri.type.0', 'string')
        ->assertJsonPath('components.schemas.License.properties.scheme_uri.type.1', 'null')
        ->assertJsonPath('components.schemas.License.properties.scheme_uri.format', 'uri')
        ->assertJsonPath('components.schemas.License.required.3', 'uri')
        ->assertJsonPath('components.schemas.License.required.4', 'scheme_uri')
        ->assertJsonPath('paths./api/v1/licenses/elmo.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/languages/elmo.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/Language')
        ->assertJsonPath('paths./api/v1/languages/elmo.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-science-keywords.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/GcmdScienceKeywords')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-science-keywords.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-science-keywords.get.responses.404.description', 'Vocabulary file not found')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-platforms.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/GcmdPlatforms')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-platforms.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-platforms.get.responses.404.description', 'Vocabulary file not found')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-instruments.get.responses.200.content.application/json.schema.$ref', '#/components/schemas/GcmdInstruments')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-instruments.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/vocabularies/gcmd-instruments.get.responses.404.description', 'Vocabulary file not found')
        ->assertJsonPath('paths./api/v1/roles/authors/elmo.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/Role')
        ->assertJsonPath('paths./api/v1/roles/authors/elmo.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/roles/contributor-persons/elmo.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/Role')
        ->assertJsonPath('paths./api/v1/roles/contributor-persons/elmo.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        ->assertJsonPath('paths./api/v1/roles/contributor-institutions/elmo.get.responses.200.content.application/json.schema.items.$ref', '#/components/schemas/Role')
        ->assertJsonPath('paths./api/v1/roles/contributor-institutions/elmo.get.responses.401.$ref', '#/components/responses/UnauthorizedError')
        // Verify the UnauthorizedError component is properly defined
        ->assertJsonPath('components.responses.UnauthorizedError.description', 'Authentication failed. Either the API key is invalid/missing, or the server has no API key configured.')
        ->assertJsonMissingPath('paths./api/v1/resource-types.get')
        ->assertJsonMissingPath('paths./api/v1/resource-types/ernie.get')
        ->assertJsonMissingPath('paths./api/v1/title-types.get')
        ->assertJsonMissingPath('paths./api/v1/title-types/ernie.get')
        ->assertJsonMissingPath('paths./api/v1/licenses.get')
        ->assertJsonPath('paths./api/v1/licenses/ernie.get.security', [])
        ->assertJsonMissingPath('paths./api/v1/languages.get')
        ->assertJsonMissingPath('paths./api/v1/languages/ernie.get')
        ->assertJsonMissingPath('paths./api/v1/roles/authors/ernie.get')
        ->assertJsonMissingPath('paths./api/v1/roles/contributor-persons/ernie.get')
        ->assertJsonMissingPath('paths./api/v1/roles/contributor-institutions/ernie.get')
        ->assertJsonMissingPath('components.securitySchemes.ErnieApiKey')
        ->assertJsonMissingPath('components.schemas.ResourceType')
        ->assertJsonMissingPath('components.schemas.ErnieResourceType')
        ->assertJsonPath('components.securitySchemes.ElmoApiKey.name', 'X-API-Key')
        ->assertJsonPath('components.securitySchemes.ElmoApiKey.type', 'apiKey')
        ->assertJsonPath('components.securitySchemes.LaravelSession.in', 'cookie')
        ->assertJsonPath('components.schemas.Role.properties.slug.type', 'string')
        ->assertJsonPath('components.schemas.ElmoResourceType.properties.id.type', 'integer')
        ->assertJsonPath('components.schemas.ElmoResourceType.properties.name.type', 'string')
        ->assertJsonPath('components.schemas.TitleType.properties.slug.type', 'string')
        ->assertJsonPath('components.schemas.Language.properties.code.type', 'string')
        ->assertJsonMissingPath('paths./api/v1/citation-lookup.get.responses.200.content.application/json.schema.properties.subtitle.nullable')
        ->assertJsonMissingPath('components.schemas.DateType.properties.description.nullable')
        ->assertJsonPath('components.schemas.GcmdScienceKeywords.description', 'GCMD Science Keywords from NASA Knowledge Management System')
        ->assertJsonPath('components.schemas.GcmdPlatforms.description', 'GCMD Platforms from NASA Knowledge Management System')
        ->assertJsonPath('components.schemas.GcmdInstruments.description', 'GCMD Instruments from NASA Knowledge Management System');

    expect(data_get($spec, 'paths./api/v1/citation-lookup.get.responses.200.content.application/json.schema.properties.subtitle.type'))
        ->toBeArray()
        ->toContain('string', 'null');

    expect(data_get($spec, 'components.schemas.DateType.properties.description.type'))
        ->toBeArray()
        ->toContain('string', 'null');

    expect(data_get($spec, 'components.schemas.PortalMapResourceSummary.required'))
        ->toBeArray()
        ->toContain('presentation', 'igsn')
        ->and(data_get($spec, 'components.schemas.PortalMapClusterFeature.required'))
        ->toBeArray()
        ->toContain('composition')
        ->and(data_get($spec, 'components.schemas.PortalMapMeta.required'))
        ->toBeArray()
        ->toContain('visualizationDimension', 'totalResources', 'resourcesWithoutPosition');

    $igsnFilterParameters = [
        'sample_types[]',
        'materials[]',
        'classifications[]',
        'geological_ages[]',
        'geological_units[]',
    ];

    expect(collect(data_get($spec, 'paths./{portal}-search/count.get.parameters'))->pluck('name')->all())
        ->toContain('topic', ...$igsnFilterParameters)
        ->and(collect(data_get($spec, 'paths./{portal}-search/map.get.parameters'))->pluck('name')->all())
        ->toContain('portal', 'viewport[north]', 'viewport[width]', 'zoom', 'include_extent', 'topic', 'type[]', 'north', 'date_type', ...$igsnFilterParameters)
        ->and(collect(data_get($spec, 'paths./{portal}-search/map/clusters/{clusterId}.get.parameters'))->pluck('name')->all())
        ->toContain(
            'portal',
            'clusterId',
            'viewport[north]',
            'viewport[width]',
            'page',
            'q',
            'topic',
            'type',
            'type[]',
            'community[]',
            'keywords[]',
            'free_keywords[]',
            'thesaurus_keywords[]',
            'north',
            'south',
            'east',
            'west',
            'date_type',
            'year_from',
            'year_to',
            ...$igsnFilterParameters,
        )
        ->not->toContain('zoom');
});

it('publishes the ORCID search parameters and schemas matching its API responses', function () {
    $path = '/api/v1/orcid/search';
    $docUrl = url('/api/v1/doc');
    $document = getJson($docUrl)->assertOk();
    $operation = $document->json('paths')[$path]['get'];
    $parameters = array_column($operation['parameters'], null, 'name');

    expect($operation['security'])->toBe([])
        ->and($parameters['q']['required'])->toBeTrue()
        ->and($parameters['q']['schema'])->toMatchArray(['minLength' => 2, 'maxLength' => 200])
        ->and($parameters['mode']['required'])->toBeFalse()
        ->and($parameters['mode']['schema']['enum'])->toBe(['person'])
        ->and($parameters['limit']['schema'])->toMatchArray(['default' => 10, 'minimum' => 1, 'maximum' => 50]);

    Http::fake([
        '*/expanded-search/*' => Http::sequence()
            ->push(['num-found' => 2, 'expanded-result' => [['orcid-id' => '0000-0002-1825-0097']]])
            ->pushStatus(429)
            ->pushStatus(503),
        '*/v3.0/search*' => Http::sequence()
            ->push(['num-found' => 0, 'result' => []])
            ->pushStatus(500),
    ]);
    $personSearch = $path.'?'.http_build_query(['q' => 'Carberry, Josiah', 'mode' => 'person', 'limit' => 1]);
    $validator = new Validator;
    $validator->resolver()->registerRaw($document->getContent(), $docUrl);

    $responses = [
        getJson($personSearch)->assertOk(),
        getJson($path.'?q=Carberry')->assertOk(),
        getJson($path.'?q=Carberry')->assertStatus(400),
        getJson($path)->assertUnprocessable(),
        getJson($path.'?q=Carberry,,GFZ&mode=person')->assertUnprocessable(),
        getJson($personSearch)->assertStatus(429),
        getJson($personSearch)->assertStatus(503),
    ];

    $this->withServerVariables(['REMOTE_ADDR' => '192.0.2.75']);
    for ($attempt = 0; $attempt < 30; $attempt++) {
        getJson($path)->assertUnprocessable();
    }
    $responses[] = getJson($path)->assertTooManyRequests()->assertHeader('Retry-After')->assertJsonMissingPath('success');

    foreach ($responses as $response) {
        $schema = $operation['responses'][$response->status()]['content']['application/json']['schema']['$ref'];
        $result = $validator->validate($response->getData(), $docUrl.$schema);
        expect((new ErrorFormatter)->formatOutput($result->error(), 'basic'))->toBe(['valid' => true]);
    }
});

it('documents the complete DOI-only science-topic contract for each public filter endpoint', function (string $path) {
    $spec = getJson('/api/v1/doc')->assertOk()->json();
    $parameters = collect($spec['paths'][$path]['get']['parameters'])->where('name', 'topic');

    expect($parameters)->toHaveCount(1);
    $parameter = $parameters->first();

    expect($parameter)->toMatchArray([
        'in' => 'query',
        'required' => false,
        'schema' => ['$ref' => '#/components/schemas/PortalScienceTopic'],
    ])
        ->and($parameter['description'])->toContain('DOI portal only', 'IGSN portal ignores', 'HTTP 422')
        ->and($spec['components']['schemas']['PortalScienceTopic']['type'])->toBe('string')
        ->and($spec['components']['schemas']['PortalScienceTopic']['enum'])
        ->toBe(array_map(static fn (ScienceTopic $topic): string => $topic->value, ScienceTopic::cases()))
        ->and($parameter['example'])->toBe(ScienceTopic::Volcanism->value)
        ->and($spec['paths'][$path]['get']['responses']['422']['content']['application/json']['schema']['$ref'])
        ->toBe('#/components/schemas/PortalFilterErrorResponse')
        ->and($spec['components']['schemas']['PortalFilterErrorResponse']['anyOf'])->toBe([
            ['$ref' => '#/components/schemas/ValidationErrorResponse'],
            ['$ref' => '#/components/schemas/MessageResponse'],
        ]);
})->with([
    'count' => '/{portal}-search/count',
    'map' => '/{portal}-search/map',
    'cluster members' => '/{portal}-search/map/clusters/{clusterId}',
]);

it('publishes the map area filter on every portal operation that uses search bounds', function () {
    $response = getJson('/api/v1/doc')->assertOk();
    $parameter = $response->json('components.parameters.PortalMapFilter');

    expect($parameter)->toMatchArray([
        'name' => 'map_filter',
        'in' => 'query',
        'required' => false,
        'schema' => ['type' => 'string', 'default' => '1'],
        'example' => '0',
    ]);

    $reference = ['$ref' => '#/components/parameters/PortalMapFilter'];
    $operations = collect($response->json('paths'))
        ->filter(static fn (array $path): bool => in_array($reference, $path['get']['parameters'] ?? [], true));

    expect($operations->keys()->all())->toEqualCanonicalizing([
        '/{portal}-search',
        '/{portal}-search/count',
        '/{portal}-search/map',
        '/{portal}-search/map/clusters/{clusterId}',
    ]);

    $page = $operations['/{portal}-search']['get'];
    $count = $operations['/{portal}-search/count']['get'];
    $pageFilters = collect($page['parameters'])->where('in', 'query')->pluck('name')->all();
    $countFilters = collect($count['parameters'])->where('in', 'query')->pluck('name')->all();

    expect($pageFilters)->toEqualCanonicalizing([...$countFilters, 'page', 'sort'])
        ->and($page['responses']['200']['content'])->toHaveKeys(['text/html', 'application/json']);
});

it('documents the publication years on every portal search and the orders of the result page', function () {
    $paths = getJson('/api/v1/doc')->assertOk()->json('paths');

    foreach (['/{portal}-search', '/{portal}-search/count', '/{portal}-search/map', '/{portal}-search/map/clusters/{clusterId}'] as $endpoint) {
        $parameters = collect($paths[$endpoint]['get']['parameters'])->keyBy('name');
        expect($parameters)->toHaveKeys(['publication_year_from', 'publication_year_to']);
    }

    expect(collect($paths['/{portal}-search']['get']['parameters'])->firstWhere('name', 'sort')['schema']['enum'])
        ->toBe(array_column(PortalSort::cases(), 'value'));
});

it('serves an OpenAPI 3.2 document without legacy nullable keywords', function () {
    $spec = getJson('/api/v1/doc')
        ->assertOk()
        ->json();

    expect($spec['openapi'])->toBe('3.2.1')
        ->and($spec['info']['license'])->not->toHaveKey('url')
        ->and(containsArrayKeyRecursively($spec, 'nullable'))->toBeFalse();
});

it('returns 500 when the OpenAPI file is missing (JSON)', function () {
    File::shouldReceive('exists')
        ->once()
        ->with(resource_path('data/openapi.json'))
        ->andReturn(false);

    getJson('/api/v1/doc')
        ->assertStatus(500)
        ->assertJson(['message' => 'API specification unavailable']);
});

it('returns 500 when the OpenAPI file is missing (HTML)', function () {
    File::shouldReceive('exists')
        ->once()
        ->with(resource_path('data/openapi.json'))
        ->andReturn(false);

    get('/api/v1/doc')
        ->assertStatus(500)
        ->assertSee('API documentation unavailable');
});

it('returns 500 when the OpenAPI file contains invalid JSON', function () {
    File::shouldReceive('exists')
        ->once()
        ->with(resource_path('data/openapi.json'))
        ->andReturn(true);

    File::shouldReceive('get')
        ->once()
        ->with(resource_path('data/openapi.json'))
        ->andReturn('{invalid');

    getJson('/api/v1/doc')
        ->assertStatus(500)
        ->assertJson(['message' => 'API specification unavailable']);
});

it('dynamically replaces URLs with current APP_URL', function () {
    // Mirror the same normalization as the controller (trim trailing slashes)
    $appUrl = rtrim((string) config('app.url'), '/');

    getJson('/api/v1/doc')
        ->assertOk()
        ->assertJsonPath('servers.0.url', $appUrl)
        ->assertJsonPath('info.termsOfService', $appUrl.'/legal-notice');
});

it('documents the answer to query parameters that are not valid UTF-8', function (): void {
    $spec = getJson('/api/v1/doc')->assertOk()->json();

    foreach ([
        '/{portal}-search',
        '/{portal}-search/free-keyword-suggestions',
        '/{portal}-search/count',
        '/{portal}-search/map',
        '/{portal}-search/map/clusters/{clusterId}',
    ] as $path) {
        expect($spec['paths'][$path]['get']['responses']['400'] ?? null)
            ->toBe(['$ref' => '#/components/responses/PortalMalformedQueryError']);
    }

    $example = $spec['components']['responses']['PortalMalformedQueryError']['content']['application/json']['example'];
    getJson('/doi-search/count?q=M%FCller')->assertStatus(400)->assertJson($example);
});

it('documents the canonical and deprecated community query keys with the same constraints', function (): void {
    $paths = getJson('/api/v1/doc')->assertOk()->json('paths');
    foreach (['/{portal}-search', '/{portal}-search/count', '/{portal}-search/map', '/{portal}-search/map/clusters/{clusterId}'] as $endpoint) {
        $parameters = collect($paths[$endpoint]['get']['parameters'])->keyBy('name');
        expect($parameters['datacenter[]']['deprecated'])->toBeTrue()
            ->and($parameters['datacenter[]']['schema'])->toBe($parameters['community[]']['schema']);
    }
});
