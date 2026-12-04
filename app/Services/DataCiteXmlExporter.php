<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\AccessLevel;
use App\Models\ContributorType;
use App\Models\IgsnMetadata;
use App\Models\Institution;
use App\Models\Person;
use App\Models\Publisher;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\Right;
use App\Services\Igsn\Export\IgsnParentExportService;
use App\Services\Rights\CustomRightCatalogService;
use App\Services\SizeFormat\SizeFormatFormatNormalizerService;
use App\Services\Spdx\SpdxLicenseLookup;
use App\Services\Traits\DataCiteExporterHelpers;
use App\Support\LanguageTag;
use DOMDocument;
use DOMElement;
use DOMNode;
use Illuminate\Support\Facades\Log;

/**
 * Service for exporting Resource data to DataCite XML format (v4.7)
 *
 * Implements the DataCite Metadata Schema v4.7 XML format.
 * Schema: https://schema.datacite.org/meta/kernel-4.7/metadata.xsd
 * Documentation: https://datacite-metadata-schema.readthedocs.io/en/4.7/
 *
 * DataCite 4.7 additions over 4.6:
 * - resourceTypeGeneral: Poster, Presentation
 * - relatedIdentifierType: RAiD, SWHID
 * - relationType: Other
 * - New sub-property: relationTypeInformation (12.g, 20.c)
 */
class DataCiteXmlExporter
{
    use DataCiteExporterHelpers;

    /**
     * DataCite namespace constants
     */
    private const DATACITE_NAMESPACE = 'http://datacite.org/schema/kernel-4';

    private const XSI_NAMESPACE = 'http://www.w3.org/2001/XMLSchema-instance';

    private const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

    private const SCHEMA_LOCATION = 'http://datacite.org/schema/kernel-4 https://schema.datacite.org/meta/kernel-4.7/metadata.xsd';

    private DOMDocument $dom;

    private DOMElement $root;

    /**
     * Export a Resource to DataCite XML format
     *
     * @param  Resource  $resource  The resource to export
     * @return string The DataCite XML string
     */
    #[\NoDiscard('Exported XML string must be used')]
    public function export(Resource $resource): string
    {
        // Load only missing relationships to honor caller's eager-loading
        $resource->loadMissing($this->getRequiredRelations());

        // Initialize DOM
        $this->dom = new DOMDocument('1.0', 'UTF-8');
        $this->dom->formatOutput = true;
        $this->dom->preserveWhiteSpace = false;

        // Create root element with namespaces
        $this->root = $this->dom->createElementNS(self::DATACITE_NAMESPACE, 'resource');
        $this->root->setAttributeNS(
            'http://www.w3.org/2000/xmlns/',
            'xmlns:xsi',
            self::XSI_NAMESPACE
        );
        $this->root->setAttributeNS(
            self::XSI_NAMESPACE,
            'xsi:schemaLocation',
            self::SCHEMA_LOCATION
        );
        $this->dom->appendChild($this->root);

        // Build XML structure
        $this->buildIdentifier($resource);
        $this->buildCreators($resource);
        $this->buildTitles($resource);
        $this->buildPublisher($resource);
        $this->buildPublicationYear($resource);
        $this->buildResourceType($resource);

        // Optional elements
        $this->buildSubjects($resource);
        $this->buildContributors($resource);
        $this->buildDates($resource);
        $this->buildLanguage($resource);
        $this->buildAlternateIdentifiers($resource);
        $this->buildRelatedIdentifiers($resource);
        $this->buildSizes($resource);
        $this->buildFormats($resource);
        $this->buildVersion($resource);
        $this->buildRightsList($resource);
        $this->buildDescriptions($resource);
        $this->buildGeoLocations($resource);
        $this->buildFundingReferences($resource);
        $this->buildRelatedItems($resource);

        $xml = $this->dom->saveXML();

        if ($xml === false) {
            throw new \RuntimeException('Failed to generate XML from DOM document');
        }

        return $xml;
    }

    /**
     * Build identifier element (required)
     */
    private function buildIdentifier(Resource $resource): void
    {
        $identifier = $this->dom->createElement('identifier', htmlspecialchars($resource->doi ?? ''));
        $identifier->setAttribute('identifierType', 'DOI');
        $this->root->appendChild($identifier);
    }

    /**
     * Build creators element (required)
     */
    private function buildCreators(Resource $resource): void
    {
        $creators = $this->dom->createElement('creators');

        $hasCreators = false;
        $unresolved = $resource->igsnMetadata?->unresolvedCollectorName();
        $legacyCreator = $resource->igsnMetadata?->collector['legacy_creator_id'] ?? null;
        if ($unresolved !== null) {
            $creator = $this->dom->createElement('creator');
            $name = $this->dom->createElement('creatorName');
            $name->appendChild($this->dom->createTextNode($unresolved));
            $creator->appendChild($name);
            $creators->appendChild($creator);
            $hasCreators = true;
        }
        foreach ($resource->creators as $creator) {
            if ($unresolved !== null && $creator->id === $legacyCreator) {
                continue;
            }
            $creatorElement = null;

            if ($creator->creatorable_type === Person::class) {
                $creatorElement = $this->buildPersonCreator($creator);
            } elseif ($creator->creatorable_type === Institution::class) {
                $creatorElement = $this->buildInstitutionCreator($creator);
            }

            if ($creatorElement) {
                $creators->appendChild($creatorElement);
                $hasCreators = true;
            }
        }

        // If no creators, add a default one (required by schema)
        if (! $hasCreators) {
            $creator = $this->dom->createElement('creator');
            $creatorName = $this->dom->createElement('creatorName', 'Unknown');
            $creatorName->setAttribute('nameType', 'Personal');
            $creator->appendChild($creatorName);
            $creators->appendChild($creator);
        }

        $this->root->appendChild($creators);
    }

    /**
     * Build a person creator element
     */
    private function buildPersonCreator(ResourceCreator $creator): ?DOMElement
    {
        /** @var Person|null $person */
        $person = $creator->creatorable;

        if (! $person instanceof Person) {
            return null;
        }

        $resolvedName = $this->dataCitePartyMapper()->resolvePersonName($creator, $person);
        $creatorElement = $this->dom->createElement('creator');

        // Creator name (required) - use shared helper
        $creatorName = $this->dom->createElement('creatorName', htmlspecialchars($resolvedName['name']));
        $creatorName->setAttribute('nameType', 'Personal');
        $creatorElement->appendChild($creatorName);

        // Given name (optional)
        if ($resolvedName['given_name'] !== null) {
            $givenName = $this->dom->createElement('givenName', htmlspecialchars($resolvedName['given_name']));
            $creatorElement->appendChild($givenName);
        }

        // Family name (optional)
        if ($resolvedName['family_name'] !== null) {
            $familyName = $this->dom->createElement('familyName', htmlspecialchars($resolvedName['family_name']));
            $creatorElement->appendChild($familyName);
        }

        // Name identifiers (ORCID or other) - use shared helper
        if ($nameIdData = $this->buildPersonNameIdentifier($person)) {
            $nameIdentifier = $this->dom->createElement('nameIdentifier', htmlspecialchars($nameIdData['nameIdentifier']));
            $nameIdentifier->setAttribute('nameIdentifierScheme', $nameIdData['nameIdentifierScheme']);
            $nameIdentifier->setAttribute('schemeURI', $nameIdData['schemeUri']);
            $creatorElement->appendChild($nameIdentifier);
        }

        // Affiliations - use shared helper
        foreach ($this->transformAffiliations($creator) as $affiliationData) {
            $affiliationElement = $this->dom->createElement('affiliation', htmlspecialchars($affiliationData['name'] ?? ''));

            if (isset($affiliationData['affiliationIdentifier'])) {
                $affiliationElement->setAttribute('affiliationIdentifier', htmlspecialchars($affiliationData['affiliationIdentifier']));
                $affiliationElement->setAttribute('affiliationIdentifierScheme', $affiliationData['affiliationIdentifierScheme'] ?? 'ROR');
                if (isset($affiliationData['schemeUri'])) {
                    $affiliationElement->setAttribute('schemeURI', htmlspecialchars($affiliationData['schemeUri']));
                }
            }

            $creatorElement->appendChild($affiliationElement);
        }

        return $creatorElement;
    }

    /**
     * Build an institution creator element
     */
    private function buildInstitutionCreator(ResourceCreator $creator): ?DOMElement
    {
        /** @var Institution|null $institution */
        $institution = $creator->creatorable;

        if (! $institution instanceof Institution) {
            return null;
        }

        $creatorElement = $this->dom->createElement('creator');

        // Creator name (required) - use shared helper
        $creatorName = $this->dom->createElement(
            'creatorName',
            htmlspecialchars($this->formatInstitutionName($institution))
        );
        $creatorName->setAttribute('nameType', 'Organizational');
        $creatorElement->appendChild($creatorName);

        // Name identifiers (ROR or other) - use shared helper
        if ($nameIdData = $this->buildInstitutionNameIdentifier($institution)) {
            $nameIdentifier = $this->dom->createElement('nameIdentifier', htmlspecialchars($nameIdData['nameIdentifier']));
            $nameIdentifier->setAttribute('nameIdentifierScheme', $nameIdData['nameIdentifierScheme']);
            $nameIdentifier->setAttribute('schemeURI', $nameIdData['schemeUri']);
            $creatorElement->appendChild($nameIdentifier);
        }

        // Affiliations - use shared helper
        foreach ($this->transformAffiliations($creator) as $affiliationData) {
            $affiliationElement = $this->dom->createElement('affiliation', htmlspecialchars($affiliationData['name'] ?? ''));

            if (isset($affiliationData['affiliationIdentifier'])) {
                $affiliationElement->setAttribute('affiliationIdentifier', htmlspecialchars($affiliationData['affiliationIdentifier']));
                $affiliationElement->setAttribute('affiliationIdentifierScheme', $affiliationData['affiliationIdentifierScheme'] ?? 'ROR');
                if (isset($affiliationData['schemeUri'])) {
                    $affiliationElement->setAttribute('schemeURI', htmlspecialchars($affiliationData['schemeUri']));
                }
            }

            $creatorElement->appendChild($affiliationElement);
        }

        return $creatorElement;
    }

    /**
     * Build titles element (required)
     */
    private function buildTitles(Resource $resource): void
    {
        $titles = $this->dom->createElement('titles');

        foreach ($resource->titles as $title) {
            $titleElement = $this->dom->createElement('title', htmlspecialchars($title->value));

            // Add title type if not main title (DataCite convention: MainTitle has no titleType attribute)
            if (! $title->isMainTitle()) {
                // Use null-safe operator for legacy data where titleType may be null
                /** @phpstan-ignore nullsafe.neverNull (titleType may be null in legacy data before migration) */
                $slug = $title->titleType?->slug ?? 'Other';
                $titleElement->setAttribute('titleType', $slug);
            }

            // Fallback order: valid Title.language, Resource.language, then English for IGSN exports.
            $lang = LanguageTag::validOrNull($title->language)
                ?? LanguageTag::validOrNull($resource->language?->code)
                ?? ($resource->igsnMetadata ? 'en' : null);

            if ($lang !== null) {
                $titleElement->setAttributeNS(
                    self::XML_NAMESPACE,
                    'xml:lang',
                    $lang
                );
            }

            $titles->appendChild($titleElement);
        }

        // If no titles, add a default one (required by schema)
        if ($resource->titles->isEmpty()) {
            $titleElement = $this->dom->createElement('title', 'Untitled');
            $titles->appendChild($titleElement);
        }

        $this->root->appendChild($titles);
    }

    /**
     * Build publisher element (required) according to DataCite Schema 4.6.
     *
     * Uses the resource's publisher if available, otherwise falls back
     * to the default publisher (GFZ Data Services).
     *
     * @see https://datacite-metadata-schema.readthedocs.io/en/4.7/properties/publisher/
     */
    private function buildPublisher(Resource $resource): void
    {
        $publisherModel = $resource->publisher ?? Publisher::getDefault();

        if (! $publisherModel) {
            // Ultimate fallback if no default publisher exists in database
            $publisher = $this->dom->createElement('publisher', htmlspecialchars('GFZ Data Services'));
            $publisher->setAttribute('publisherIdentifier', 'https://doi.org/10.17616/R3VQ0S');
            $publisher->setAttribute('publisherIdentifierScheme', 're3data');
            $publisher->setAttribute('schemeURI', 'https://re3data.org/');
            $publisher->setAttributeNS(self::XML_NAMESPACE, 'xml:lang', 'en');
            $this->root->appendChild($publisher);

            return;
        }

        $publisher = $this->dom->createElement('publisher', htmlspecialchars($publisherModel->name));

        if ($publisherModel->identifier) {
            $publisher->setAttribute('publisherIdentifier', htmlspecialchars($publisherModel->identifier));
            if ($publisherModel->identifier_scheme) {
                $publisher->setAttribute('publisherIdentifierScheme', htmlspecialchars($publisherModel->identifier_scheme));
            }
            if ($publisherModel->scheme_uri) {
                $publisher->setAttribute('schemeURI', htmlspecialchars($publisherModel->scheme_uri));
            }
        }

        // Use publisher's language attribute (DataCite 4.6 semantics)
        // The lang attribute refers to the language of the publisher name, not the resource
        if ($publisherModel->language) {
            $publisher->setAttributeNS(
                self::XML_NAMESPACE,
                'xml:lang',
                $publisherModel->language
            );
        }

        $this->root->appendChild($publisher);
    }

    /**
     * Build publicationYear element (required)
     */
    private function buildPublicationYear(Resource $resource): void
    {
        $publicationYear = $this->dom->createElement(
            'publicationYear',
            htmlspecialchars((string) $resource->publication_year)
        );
        $this->root->appendChild($publicationYear);
    }

    /**
     * Build resourceType element (required).
     *
     * For IGSN resources (PhysicalObject), uses sample_type and/or material
     * from IGSN metadata as the specific resourceType value.
     */
    private function buildResourceType(Resource $resource): void
    {
        $resourceType = $resource->resourceType;
        $typeName = $resourceType->name ?? 'Other';

        // Map to DataCite resourceTypeGeneral format
        $resourceTypeGeneral = match ($typeName) {
            'Physical Object' => 'PhysicalObject',
            'Book Chapter' => 'BookChapter',
            'Conference Paper' => 'ConferencePaper',
            'Conference Proceeding' => 'ConferenceProceeding',
            'Computational Notebook' => 'ComputationalNotebook',
            'Data Paper' => 'DataPaper',
            'Interactive Resource' => 'InteractiveResource',
            'Journal Article' => 'JournalArticle',
            'Output Management Plan' => 'OutputManagementPlan',
            'Peer Review' => 'PeerReview',
            'Study Registration' => 'StudyRegistration',
            default => str_replace(' ', '', $typeName),
        };

        // For PhysicalObject (IGSN), build specific resourceType from sample_type and material
        $specificType = $typeName;
        if ($resourceTypeGeneral === 'PhysicalObject' && $resource->igsnMetadata) {
            $specificType = $this->buildIgsnResourceType($resource->igsnMetadata);
        }

        $resourceTypeElement = $this->dom->createElement(
            'resourceType',
            htmlspecialchars($specificType)
        );
        $resourceTypeElement->setAttribute('resourceTypeGeneral', $resourceTypeGeneral);
        $this->root->appendChild($resourceTypeElement);
    }

    /**
     * Build specific resourceType value for IGSN from sample_type and material.
     *
     * Combines sample_type and material with a colon separator when both are available.
     * Returns "Physical Object" as fallback when neither is set.
     */
    private function buildIgsnResourceType(IgsnMetadata $igsnMetadata): string
    {
        $parts = array_filter([
            $igsnMetadata->sample_type,
            $igsnMetadata->material,
        ]);

        if (empty($parts)) {
            return 'Physical Object';
        }

        return implode(': ', $parts);
    }

    /**
     * Build subjects element (optional)
     */
    private function buildSubjects(Resource $resource): void
    {
        if ($resource->subjects->isEmpty()) {
            return;
        }

        $subjects = $this->dom->createElement('subjects');

        foreach ($resource->subjects as $subjectModel) {
            $subject = $this->dom->createElement('subject', htmlspecialchars($this->dataCiteSubjectValue($subjectModel)));
            $language = trim((string) $subjectModel->language);

            $subject->setAttributeNS(self::XML_NAMESPACE, 'xml:lang', $language !== '' ? $language : 'en');

            if ($subjectModel->subject_scheme) {
                $subject->setAttribute('subjectScheme', htmlspecialchars($subjectModel->subject_scheme));
            }

            if ($subjectModel->scheme_uri) {
                $subject->setAttribute('schemeURI', htmlspecialchars($subjectModel->scheme_uri));
            }

            if ($subjectModel->value_uri) {
                $subject->setAttribute('valueURI', htmlspecialchars($subjectModel->value_uri));
            }

            if ($subjectModel->classification_code !== null && $subjectModel->classification_code !== '') {
                $subject->setAttribute('classificationCode', htmlspecialchars($subjectModel->classification_code));
            }

            $subjects->appendChild($subject);
        }

        $this->root->appendChild($subjects);
    }

    /**
     * Build contributors element (optional)
     */
    private function buildContributors(Resource $resource): void
    {
        $operator = trim((string) $resource->igsnMetadata?->operator);
        if ($resource->contributors->isEmpty() && $operator === '') {
            return;
        }

        $contributors = $this->dom->createElement('contributors');
        $hasContributors = false;
        $fallbackOtherType = ContributorType::where('slug', 'Other')->first();

        foreach ($resource->contributors as $contributor) {
            $contributorElement = null;

            // Check if this is an MSL Laboratory
            if ($contributor->contributorable_type === Institution::class) {
                /** @var Institution|null $institution */
                $institution = $contributor->contributorable;
                if ($institution instanceof Institution && $institution->isLaboratory()) {
                    $contributorElement = $this->buildMslLaboratoryContributor($contributor);
                    if ($contributorElement) {
                        $contributors->appendChild($contributorElement);
                        $hasContributors = true;
                    }

                    continue;
                }
            }

            // Regular contributor - emit one element per role (DataCite allows only one contributorType per element)
            $types = $contributor->contributorTypes;
            if ($types->isEmpty()) {
                $types = $fallbackOtherType ? collect([$fallbackOtherType]) : collect();
            }

            // If still empty (no 'Other' type in DB), emit with hardcoded 'Other' fallback
            if ($types->isEmpty()) {
                $contributorElement = null;
                $contributorType = 'Other';
                if ($contributor->contributorable_type === Person::class) {
                    $contributorElement = $this->buildPersonContributor($contributor, $contributorType);
                } elseif ($contributor->contributorable_type === Institution::class) {
                    $contributorElement = $this->buildInstitutionContributor($contributor, $contributorType);
                }
                if ($contributorElement) {
                    $contributors->appendChild($contributorElement);
                    $hasContributors = true;
                }

                continue;
            }

            foreach ($types as $type) {
                $contributorElement = null;
                $contributorType = $type->slug ?? 'Other';

                if ($contributor->contributorable_type === Person::class) {
                    $contributorElement = $this->buildPersonContributor($contributor, $contributorType);
                } elseif ($contributor->contributorable_type === Institution::class) {
                    $contributorElement = $this->buildInstitutionContributor($contributor, $contributorType);
                }

                if ($contributorElement) {
                    $contributors->appendChild($contributorElement);
                    $hasContributors = true;
                }
            }
        }

        if ($operator !== '' && ! collect($contributors->childNodes)->contains(
            fn (DOMNode $contributor): bool => $contributor instanceof DOMElement && $contributor->getAttribute('contributorType') === 'Other'
                && strcasecmp(trim((string) $contributor->getElementsByTagName('contributorName')->item(0)?->textContent), $operator) === 0,
        )) {
            $contributor = $this->dom->createElement('contributor');
            $contributor->setAttribute('contributorType', 'Other');
            $name = $this->dom->createElement('contributorName');
            $name->appendChild($this->dom->createTextNode($operator));
            $contributor->appendChild($name);
            $contributors->appendChild($contributor);
            $hasContributors = true;
        }

        if ($hasContributors) {
            $this->root->appendChild($contributors);
        }
    }

    /**
     * Build MSL Laboratory contributor element
     */
    private function buildMslLaboratoryContributor(ResourceContributor $contributor): ?DOMElement
    {
        /** @var Institution|null $institution */
        $institution = $contributor->contributorable;

        if (! $institution instanceof Institution) {
            return null;
        }

        $contributorElement = $this->dom->createElement('contributor');
        $contributorElement->setAttribute('contributorType', 'HostingInstitution');

        // Contributor name (required)
        $contributorName = $this->dom->createElement(
            'contributorName',
            htmlspecialchars($institution->name ?? 'Unknown Laboratory')
        );
        $contributorName->setAttribute('nameType', 'Organizational');
        $contributorElement->appendChild($contributorName);

        // Laboratory identifier
        if ($institution->name_identifier) {
            $nameIdentifier = $this->dom->createElement('nameIdentifier', htmlspecialchars($institution->name_identifier));
            $nameIdentifier->setAttribute('nameIdentifierScheme', $institution->name_identifier_scheme ?? 'labid');
            $contributorElement->appendChild($nameIdentifier);
        }

        // Affiliations
        foreach ($contributor->affiliations as $affiliation) {
            $affiliationElement = $this->dom->createElement('affiliation', htmlspecialchars($affiliation->name));

            if ($affiliation->identifier) {
                $affiliationElement->setAttribute('affiliationIdentifier', htmlspecialchars($affiliation->identifier));
                $affiliationElement->setAttribute('affiliationIdentifierScheme', $affiliation->identifier_scheme ?? 'ROR');
                if ($affiliation->scheme_uri) {
                    $affiliationElement->setAttribute('schemeURI', htmlspecialchars($affiliation->scheme_uri));
                }
            }

            $contributorElement->appendChild($affiliationElement);
        }

        return $contributorElement;
    }

    /**
     * Build a person contributor element
     */
    private function buildPersonContributor(ResourceContributor $contributor, string $contributorType): ?DOMElement
    {
        /** @var Person|null $person */
        $person = $contributor->contributorable;

        if (! $person instanceof Person) {
            return null;
        }

        $contributorElement = $this->dom->createElement('contributor');
        $contributorElement->setAttribute('contributorType', $contributorType);

        // Contributor name (required) - use shared helper
        $contributorName = $this->dom->createElement('contributorName', htmlspecialchars($this->formatPersonName($person)));
        $contributorName->setAttribute('nameType', 'Personal');
        $contributorElement->appendChild($contributorName);

        // Given name (optional)
        if ($person->given_name) {
            $givenName = $this->dom->createElement('givenName', htmlspecialchars($person->given_name));
            $contributorElement->appendChild($givenName);
        }

        // Family name (optional)
        if ($person->family_name) {
            $familyName = $this->dom->createElement('familyName', htmlspecialchars($person->family_name));
            $contributorElement->appendChild($familyName);
        }

        // Name identifiers (ORCID or other) - use shared helper
        if ($nameIdData = $this->buildPersonNameIdentifier($person)) {
            $nameIdentifier = $this->dom->createElement('nameIdentifier', htmlspecialchars($nameIdData['nameIdentifier']));
            $nameIdentifier->setAttribute('nameIdentifierScheme', $nameIdData['nameIdentifierScheme']);
            $nameIdentifier->setAttribute('schemeURI', $nameIdData['schemeUri']);
            $contributorElement->appendChild($nameIdentifier);
        }

        // Affiliations - use shared helper
        foreach ($this->transformAffiliations($contributor) as $affiliationData) {
            $affiliationElement = $this->dom->createElement('affiliation', htmlspecialchars($affiliationData['name'] ?? ''));

            if (isset($affiliationData['affiliationIdentifier'])) {
                $affiliationElement->setAttribute('affiliationIdentifier', htmlspecialchars($affiliationData['affiliationIdentifier']));
                $affiliationElement->setAttribute('affiliationIdentifierScheme', $affiliationData['affiliationIdentifierScheme'] ?? 'ROR');
                if (isset($affiliationData['schemeUri'])) {
                    $affiliationElement->setAttribute('schemeURI', htmlspecialchars($affiliationData['schemeUri']));
                }
            }

            $contributorElement->appendChild($affiliationElement);
        }

        return $contributorElement;
    }

    /**
     * Build an institution contributor element
     */
    private function buildInstitutionContributor(ResourceContributor $contributor, string $contributorType): ?DOMElement
    {
        /** @var Institution|null $institution */
        $institution = $contributor->contributorable;

        if (! $institution instanceof Institution) {
            return null;
        }

        $contributorElement = $this->dom->createElement('contributor');
        $contributorElement->setAttribute('contributorType', $contributorType);

        // Contributor name (required) - use shared helper
        $contributorName = $this->dom->createElement(
            'contributorName',
            htmlspecialchars($this->formatInstitutionName($institution))
        );
        $contributorName->setAttribute('nameType', 'Organizational');
        $contributorElement->appendChild($contributorName);

        // Name identifiers (ROR or other) - use shared helper
        if ($nameIdData = $this->buildInstitutionNameIdentifier($institution)) {
            $nameIdentifier = $this->dom->createElement('nameIdentifier', htmlspecialchars($nameIdData['nameIdentifier']));
            $nameIdentifier->setAttribute('nameIdentifierScheme', $nameIdData['nameIdentifierScheme']);
            $nameIdentifier->setAttribute('schemeURI', $nameIdData['schemeUri']);
            $contributorElement->appendChild($nameIdentifier);
        }

        // Affiliations - use shared helper
        foreach ($this->transformAffiliations($contributor) as $affiliationData) {
            $affiliationElement = $this->dom->createElement('affiliation', htmlspecialchars($affiliationData['name'] ?? ''));

            if (isset($affiliationData['affiliationIdentifier'])) {
                $affiliationElement->setAttribute('affiliationIdentifier', htmlspecialchars($affiliationData['affiliationIdentifier']));
                $affiliationElement->setAttribute('affiliationIdentifierScheme', $affiliationData['affiliationIdentifierScheme'] ?? 'ROR');
                if (isset($affiliationData['schemeUri'])) {
                    $affiliationElement->setAttribute('schemeURI', htmlspecialchars($affiliationData['schemeUri']));
                }
            }

            $contributorElement->appendChild($affiliationElement);
        }

        return $contributorElement;
    }

    /**
     * Build dates element (optional).
     *
     * Note: This method requires the dateType relation to be eager loaded on ResourceDate
     * objects. The ResourceController's baseQuery() does this, but if using this exporter
     * in other contexts, ensure dates are loaded with: ->with(['dates.dateType']).
     */
    private function buildDates(Resource $resource): void
    {
        if ($resource->dates->isEmpty() && ! $resource->geoLocations->contains(
            static fn ($geoLocation): bool => $geoLocation->hasTemporalCoverage(),
        )) {
            return;
        }

        $dates = $this->dom->createElement('dates');
        $hasDates = false;

        foreach ($resource->dates as $date) {
            // Skip if no date type - this could happen if:
            // 1. The dateType relation isn't eager loaded (N+1 query will occur)
            // 2. The date type was deleted (orphaned data)
            // @phpstan-ignore booleanNot.alwaysFalse
            if (! $date->dateType) {
                Log::warning('DataCite export: Date without dateType relation', [
                    'date_id' => $date->id,
                    'resource_id' => $resource->id,
                ]);

                continue;
            }

            // Format date value using shared helper
            $dateValue = $this->formatDateValue($date);

            // Skip dates where no value could be determined to avoid empty XML elements
            if ($dateValue === null) {
                continue;
            }

            $dateElement = $this->dom->createElement('date', htmlspecialchars($dateValue));
            $dateElement->setAttribute('dateType', $date->dateType->slug);

            $information = $this->dateInformation($resource, $date);
            if ($information !== null && $information !== '') {
                $dateElement->setAttribute('dateInformation', htmlspecialchars($information));
            }

            $dates->appendChild($dateElement);
            $hasDates = true;
        }

        $knownCoverageValues = [];
        foreach ($dates->childNodes as $dateNode) {
            if ($dateNode instanceof DOMElement && $dateNode->getAttribute('dateType') === 'Coverage') {
                $knownCoverageValues[$dateNode->textContent] = true;
            }
        }

        foreach ($resource->geoLocations as $geoLocation) {
            $dateValue = app(TemporalCoverageValueService::class)->toDataCiteValue([
                'startDate' => $geoLocation->start_date,
                'endDate' => $geoLocation->end_date,
                'startTime' => $geoLocation->start_time,
                'endTime' => $geoLocation->end_time,
                'timezone' => $geoLocation->timezone,
                'temporalMode' => $geoLocation->temporal_mode,
            ]);

            if ($dateValue === null || isset($knownCoverageValues[$dateValue])) {
                continue;
            }

            $dateElement = $this->dom->createElement('date', htmlspecialchars($dateValue));
            $dateElement->setAttribute('dateType', 'Coverage');
            $dates->appendChild($dateElement);
            $knownCoverageValues[$dateValue] = true;
            $hasDates = true;
        }

        if ($hasDates) {
            $this->root->appendChild($dates);
        }
    }

    /**
     * Build language element (optional)
     *
     * For IGSN resources without explicit language, defaults to 'en'
     * since IGSN CSV imports don't include language data.
     */
    private function buildLanguage(Resource $resource): void
    {
        $languageCode = null;

        if ($resource->language) {
            $languageCode = $resource->language->code ?? 'en';
        } elseif ($resource->igsnMetadata) {
            // IGSN resources default to English
            $languageCode = 'en';
        }

        if ($languageCode !== null) {
            $language = $this->dom->createElement(
                'language',
                htmlspecialchars($languageCode)
            );
            $this->root->appendChild($language);
        }
    }

    /**
     * Build alternateIdentifiers element (optional)
     *
     * Exports AlternateIdentifier records associated with the resource.
     * For IGSN resources, this includes:
     * - 'name' field with type "Local accession number"
     * - 'sample_other_names' field with type "Local sample name"
     *
     * @see https://github.com/McNamara84/ernie/issues/465
     */
    private function buildAlternateIdentifiers(Resource $resource): void
    {
        if ($resource->alternateIdentifiers->isEmpty()) {
            return;
        }

        $alternateIdentifiers = $this->dom->createElement('alternateIdentifiers');

        foreach ($resource->alternateIdentifiers as $altId) {
            $alternateIdentifier = $this->dom->createElement(
                'alternateIdentifier',
                htmlspecialchars($altId->value)
            );
            $alternateIdentifier->setAttribute('alternateIdentifierType', $altId->type);
            $alternateIdentifiers->appendChild($alternateIdentifier);
        }

        $this->root->appendChild($alternateIdentifiers);
    }

    /**
     * Build relatedIdentifiers element (optional)
     *
     * Includes both explicit relatedIdentifiers and instrument PIDs (IsCollectedBy).
     */
    private function buildRelatedIdentifiers(Resource $resource): void
    {
        $relationships = app(IgsnParentExportService::class)->relationships($resource);
        $parent = $relationships['parent'];
        $hasRelatedIdentifiers = $parent !== null || $relationships['related']->isNotEmpty();
        $hasInstruments = $resource->instruments->isNotEmpty();

        if (! $hasRelatedIdentifiers && ! $hasInstruments) {
            return;
        }

        $relatedIdentifiers = $this->dom->createElement('relatedIdentifiers');
        if ($parent !== null) {
            $relatedElement = $this->dom->createElement('relatedIdentifier');
            $relatedElement->appendChild($this->dom->createTextNode($parent['identifier']));
            $relatedElement->setAttribute('relatedIdentifierType', $parent['type']);
            $relatedElement->setAttribute('relationType', 'IsPartOf');
            $relatedElement->setAttribute('resourceTypeGeneral', 'PhysicalObject');
            $relatedIdentifiers->appendChild($relatedElement);
        }

        foreach ($relationships['related'] as $relatedIdentifier) {
            $relatedElement = $this->dom->createElement(
                'relatedIdentifier',
                htmlspecialchars($relatedIdentifier->identifier)
            );
            $relatedElement->setAttribute('relatedIdentifierType', $relatedIdentifier->identifierType->slug ?? 'DOI');
            $relatedElement->setAttribute('relationType', $relatedIdentifier->relationType->slug ?? 'References');

            // Add relationTypeInformation if available (DataCite 4.7, property 12.g)
            if ($relatedIdentifier->relation_type_information !== null && $relatedIdentifier->relation_type_information !== '') {
                $relatedElement->setAttribute(
                    'relationTypeInformation',
                    $relatedIdentifier->relation_type_information
                );
            }

            // Add resourceTypeGeneral if available
            if ($relatedIdentifier->resource_type_general) {
                $relatedElement->setAttribute(
                    'resourceTypeGeneral',
                    htmlspecialchars($relatedIdentifier->resource_type_general)
                );
            }

            $relatedIdentifiers->appendChild($relatedElement);
        }

        // Append instrument PIDs as relatedIdentifiers with relationType="IsCollectedBy"
        foreach ($resource->instruments as $instrument) {
            $instrumentElement = $this->dom->createElement(
                'relatedIdentifier',
                htmlspecialchars($instrument->instrument_pid)
            );
            $instrumentElement->setAttribute('relatedIdentifierType', $instrument->instrument_pid_type);
            $instrumentElement->setAttribute('relationType', 'IsCollectedBy');
            $instrumentElement->setAttribute('resourceTypeGeneral', 'Instrument');

            $relatedIdentifiers->appendChild($instrumentElement);
        }

        $this->root->appendChild($relatedIdentifiers);
    }

    /**
     * Build relatedItems element (DataCite 4.7, property 22 — optional).
     *
     * A relatedItem carries inline citation metadata (title, creators,
     * publisher, volume, issue, pages, …) and is preferred over a bare
     * relatedIdentifier when the citing resource is known in detail.
     */
    private function buildRelatedItems(Resource $resource): void
    {
        if ($resource->relatedItems->isEmpty()) {
            return;
        }

        $relatedItems = $this->dom->createElement('relatedItems');

        foreach ($resource->relatedItems as $item) {
            $itemEl = $this->dom->createElement('relatedItem');
            $itemEl->setAttribute('relatedItemType', $item->related_item_type);
            $itemEl->setAttribute('relationType', $item->relationType->slug ?? 'References');
            if (is_string($item->relation_type_information) && $item->relation_type_information !== '') {
                $itemEl->setAttribute('relationTypeInformation', $item->relation_type_information);
            }

            // relatedItemIdentifier (optional)
            if (is_string($item->identifier) && $item->identifier !== ''
                && is_string($item->identifier_type) && $item->identifier_type !== ''
            ) {
                $idEl = $this->dom->createElement(
                    'relatedItemIdentifier',
                    htmlspecialchars($item->identifier)
                );
                $idEl->setAttribute('relatedItemIdentifierType', $item->identifier_type);
                // DataCite 4.7 schema attaches the optional metadata-scheme
                // attributes to <relatedItemIdentifier>. Emit them when the
                // RelatedItem stores values so XML exports round-trip.
                if (is_string($item->related_metadata_scheme) && $item->related_metadata_scheme !== '') {
                    $idEl->setAttribute('relatedMetadataScheme', htmlspecialchars($item->related_metadata_scheme));
                }
                if (is_string($item->scheme_uri) && $item->scheme_uri !== '') {
                    $idEl->setAttribute('schemeURI', htmlspecialchars($item->scheme_uri));
                }
                if (is_string($item->scheme_type) && $item->scheme_type !== '') {
                    $idEl->setAttribute('schemeType', htmlspecialchars($item->scheme_type));
                }
                $itemEl->appendChild($idEl);
            }

            // creators (optional but recommended)
            if ($item->creators->isNotEmpty()) {
                $creatorsEl = $this->dom->createElement('creators');
                foreach ($item->creators as $creator) {
                    $creatorEl = $this->dom->createElement('creator');
                    $nameEl = $this->dom->createElement(
                        'creatorName',
                        htmlspecialchars($creator->name)
                    );
                    $nameEl->setAttribute('nameType', $creator->name_type);
                    $creatorEl->appendChild($nameEl);

                    if (is_string($creator->given_name) && $creator->given_name !== '') {
                        $creatorEl->appendChild(
                            $this->dom->createElement('givenName', htmlspecialchars($creator->given_name))
                        );
                    }
                    if (is_string($creator->family_name) && $creator->family_name !== '') {
                        $creatorEl->appendChild(
                            $this->dom->createElement('familyName', htmlspecialchars($creator->family_name))
                        );
                    }
                    if (is_string($creator->name_identifier) && $creator->name_identifier !== ''
                        && is_string($creator->name_identifier_scheme) && $creator->name_identifier_scheme !== ''
                    ) {
                        $niEl = $this->dom->createElement(
                            'nameIdentifier',
                            htmlspecialchars($creator->name_identifier)
                        );
                        $niEl->setAttribute('nameIdentifierScheme', $creator->name_identifier_scheme);
                        if (is_string($creator->scheme_uri) && $creator->scheme_uri !== '') {
                            $niEl->setAttribute('schemeURI', $creator->scheme_uri);
                        }
                        $creatorEl->appendChild($niEl);
                    }
                    foreach ($creator->affiliations as $aff) {
                        $affEl = $this->dom->createElement(
                            'affiliation',
                            htmlspecialchars($aff->name)
                        );
                        if (is_string($aff->affiliation_identifier) && $aff->affiliation_identifier !== '') {
                            $affEl->setAttribute('affiliationIdentifier', $aff->affiliation_identifier);
                        }
                        if (is_string($aff->scheme) && $aff->scheme !== '') {
                            $affEl->setAttribute('affiliationIdentifierScheme', $aff->scheme);
                        }
                        $creatorEl->appendChild($affEl);
                    }
                    $creatorsEl->appendChild($creatorEl);
                }
                $itemEl->appendChild($creatorsEl);
            }

            // titles (required per DataCite 4.7 — must include MainTitle)
            $titlesEl = $this->dom->createElement('titles');
            foreach ($item->titles as $title) {
                $titleEl = $this->dom->createElement(
                    'title',
                    htmlspecialchars($title->title)
                );
                if ($title->title_type !== 'MainTitle') {
                    $titleEl->setAttribute('titleType', $title->title_type);
                }
                $titlesEl->appendChild($titleEl);
            }
            $itemEl->appendChild($titlesEl);

            // publicationYear (optional in relatedItem)
            if ($item->publication_year !== null) {
                $itemEl->appendChild(
                    $this->dom->createElement('publicationYear', (string) $item->publication_year)
                );
            }

            // volume, issue, number, firstPage, lastPage, publisher, edition
            if (is_string($item->volume) && $item->volume !== '') {
                $itemEl->appendChild($this->dom->createElement('volume', htmlspecialchars($item->volume)));
            }
            if (is_string($item->issue) && $item->issue !== '') {
                $itemEl->appendChild($this->dom->createElement('issue', htmlspecialchars($item->issue)));
            }
            if (is_string($item->number) && $item->number !== '') {
                $numberEl = $this->dom->createElement('number', htmlspecialchars($item->number));
                if (is_string($item->number_type) && $item->number_type !== '') {
                    $numberEl->setAttribute('numberType', $item->number_type);
                }
                $itemEl->appendChild($numberEl);
            }
            if (is_string($item->first_page) && $item->first_page !== '') {
                $itemEl->appendChild($this->dom->createElement('firstPage', htmlspecialchars($item->first_page)));
            }
            if (is_string($item->last_page) && $item->last_page !== '') {
                $itemEl->appendChild($this->dom->createElement('lastPage', htmlspecialchars($item->last_page)));
            }
            if (is_string($item->publisher) && $item->publisher !== '') {
                $itemEl->appendChild($this->dom->createElement('publisher', htmlspecialchars($item->publisher)));
            }
            if (is_string($item->edition) && $item->edition !== '') {
                $itemEl->appendChild($this->dom->createElement('edition', htmlspecialchars($item->edition)));
            }

            // contributors (optional)
            if ($item->contributors->isNotEmpty()) {
                $contribsEl = $this->dom->createElement('contributors');
                foreach ($item->contributors as $contributor) {
                    $contribEl = $this->dom->createElement('contributor');
                    $contribEl->setAttribute('contributorType', $contributor->contributor_type);

                    $nameEl = $this->dom->createElement(
                        'contributorName',
                        htmlspecialchars($contributor->name)
                    );
                    $nameEl->setAttribute('nameType', $contributor->name_type);
                    $contribEl->appendChild($nameEl);

                    if (is_string($contributor->given_name) && $contributor->given_name !== '') {
                        $contribEl->appendChild(
                            $this->dom->createElement('givenName', htmlspecialchars($contributor->given_name))
                        );
                    }
                    if (is_string($contributor->family_name) && $contributor->family_name !== '') {
                        $contribEl->appendChild(
                            $this->dom->createElement('familyName', htmlspecialchars($contributor->family_name))
                        );
                    }
                    foreach ($contributor->affiliations as $aff) {
                        $affEl = $this->dom->createElement(
                            'affiliation',
                            htmlspecialchars($aff->name)
                        );
                        if (is_string($aff->affiliation_identifier) && $aff->affiliation_identifier !== '') {
                            $affEl->setAttribute('affiliationIdentifier', $aff->affiliation_identifier);
                        }
                        if (is_string($aff->scheme) && $aff->scheme !== '') {
                            $affEl->setAttribute('affiliationIdentifierScheme', $aff->scheme);
                        }
                        $contribEl->appendChild($affEl);
                    }

                    $contribsEl->appendChild($contribEl);
                }
                $itemEl->appendChild($contribsEl);
            }

            $relatedItems->appendChild($itemEl);
        }

        $this->root->appendChild($relatedItems);
    }

    /**
     * Build sizes element (optional)
     */
    private function buildSizes(Resource $resource): void
    {
        if ($resource->sizes->isEmpty()) {
            return;
        }

        $sizes = $this->dom->createElement('sizes');

        foreach ($resource->sizes as $size) {
            $exportString = $size->export_string;
            if ($exportString !== '') {
                $sizeElement = $this->dom->createElement('size', htmlspecialchars($exportString));
                $sizes->appendChild($sizeElement);
            }
        }

        if ($sizes->hasChildNodes()) {
            $this->root->appendChild($sizes);
        }
    }

    /**
     * Build formats element (optional)
     */
    private function buildFormats(Resource $resource): void
    {
        if ($resource->formats->isEmpty()) {
            return;
        }

        $formats = $this->dom->createElement('formats');
        $formatValues = [];

        foreach ($resource->formats as $format) {
            $value = SizeFormatFormatNormalizerService::normalize($format->value);

            if ($value !== '') {
                $formatValues[] = $value;
            }
        }

        foreach (array_unique($formatValues) as $formatValue) {
            $formatElement = $this->dom->createElement('format', htmlspecialchars($formatValue));
            $formats->appendChild($formatElement);
        }

        if ($formats->hasChildNodes()) {
            $this->root->appendChild($formats);
        }
    }

    /**
     * Build version element (optional)
     */
    private function buildVersion(Resource $resource): void
    {
        if ($resource->version !== null && $resource->version !== '') {
            $version = $this->dom->createElement('version', htmlspecialchars($resource->version));
            $this->root->appendChild($version);
        }
    }

    /**
     * Build rightsList element (optional).
     *
     * DataCite XML should remain complete even before a curator accepts an SPDX
     * suggestion. Therefore unresolved rows use raw imported fields, while
     * accepted/linked rows use the shared catalog values.
     */
    private function buildRightsList(Resource $resource): void
    {
        $resourceRights = $resource->resourceRights
            ->sortBy('id')
            ->values();

        $accessLevel = app(ResourceAccessLevelResolverService::class)->resolve($resource);
        if ($resourceRights->isEmpty() && $accessLevel === null) {
            return;
        }

        $rightsList = $this->dom->createElement('rightsList');

        foreach ($resourceRights as $resourceRight) {
            $right = $resourceRight->right;

            if ($right instanceof Right) {
                $rightsText = $right->name;
                $rightsUri = $right->uri ?? $resourceRight->rights_uri;
                $isSpdxRight = CustomRightCatalogService::isSpdxRight($right);
                $rightsIdentifier = $isSpdxRight ? $right->identifier : null;
                $identifierScheme = $isSpdxRight ? SpdxLicenseLookup::RIGHTS_IDENTIFIER_SCHEME : null;
                $schemeUri = $isSpdxRight ? ($right->scheme_uri ?? $resourceRight->scheme_uri) : null;
            } else {
                $rightsText = $resourceRight->rights_text;
                $rightsUri = $resourceRight->rights_uri;
                $rightsIdentifier = $resourceRight->rights_identifier;
                $identifierScheme = $resourceRight->rights_identifier_scheme;
                $schemeUri = $resourceRight->scheme_uri;
            }

            $exportedRightsText = $rightsText;
            if ($exportedRightsText === null || trim($exportedRightsText) === '') {
                $exportedRightsText = $rightsIdentifier;
            }

            if ($exportedRightsText === null || trim($exportedRightsText) === '') {
                continue;
            }

            $rightsElement = $this->dom->createElement('rights', htmlspecialchars($exportedRightsText));

            if ($rightsUri !== null && trim($rightsUri) !== '') {
                $rightsElement->setAttribute('rightsURI', htmlspecialchars($rightsUri));
            }

            if ($rightsIdentifier !== null && trim($rightsIdentifier) !== '') {
                $rightsElement->setAttribute('rightsIdentifier', htmlspecialchars($rightsIdentifier));

                if ($identifierScheme !== null && trim($identifierScheme) !== '') {
                    $rightsElement->setAttribute('rightsIdentifierScheme', htmlspecialchars($identifierScheme));
                }

                if ($schemeUri !== null && trim($schemeUri) !== '') {
                    $rightsElement->setAttribute('schemeURI', htmlspecialchars($schemeUri));
                }
            }

            $language = $resourceRight->language ?? $resource->language?->code;
            if ($language !== null && trim($language) !== '') {
                $rightsElement->setAttributeNS(
                    self::XML_NAMESPACE,
                    'xml:lang',
                    $language
                );
            }

            $rightsList->appendChild($rightsElement);
        }

        if ($accessLevel !== null) {
            $accessUri = $accessLevel->coarUri();
            $alreadyPresent = $resourceRights->contains(function ($resourceRight) use ($accessUri): bool {
                $uri = $resourceRight->right->uri ?? $resourceRight->rights_uri;

                return is_string($uri)
                    && strcasecmp(preg_replace('#^https://#i', 'http://', $uri) ?? '', $accessUri) === 0;
            });

            if (! $alreadyPresent) {
                $accessElement = $this->dom->createElement(
                    'rights',
                    htmlspecialchars($accessLevel->label()),
                );
                $accessElement->setAttribute('rightsURI', $accessUri);
                $accessElement->setAttribute('rightsIdentifier', $accessLevel->coarIdentifier());
                $accessElement->setAttribute('rightsIdentifierScheme', AccessLevel::coarScheme());
                $accessElement->setAttribute('schemeURI', AccessLevel::coarSchemeUri());
                $rightsList->appendChild($accessElement);
            }
        }

        if ($rightsList->hasChildNodes()) {
            $this->root->appendChild($rightsList);
        }
    }

    /**
     * Build descriptions element (optional)
     */
    private function buildDescriptions(Resource $resource): void
    {
        $locationDescriptions = $this->igsnLocationDescriptions($resource);
        if ($resource->descriptions->isEmpty() && $locationDescriptions === []) {
            return;
        }

        $descriptions = $this->dom->createElement('descriptions');

        foreach ($resource->descriptions as $description) {
            $descriptionElement = $this->dom->createElement('description');
            $descriptionElement->setAttribute('descriptionType', $description->descriptionType->slug ?? 'Abstract');

            $descriptionLanguage = LanguageTag::validOrNull($description->language);

            if ($descriptionLanguage !== null) {
                $descriptionElement->setAttributeNS(
                    self::XML_NAMESPACE,
                    'xml:lang',
                    $descriptionLanguage
                );
            }

            foreach ($this->dataCiteDescriptionMapper()->segments($description->value) as $index => $segment) {
                if ($index > 0) {
                    $descriptionElement->appendChild($this->dom->createElement('br'));
                }

                if ($segment !== '') {
                    $descriptionElement->appendChild($this->dom->createTextNode($segment));
                }
            }

            $descriptions->appendChild($descriptionElement);
        }

        foreach ($locationDescriptions as $text) {
            if ($resource->descriptions->contains(fn ($description): bool => $description->descriptionType->slug === 'Other' && $description->value === $text)) {
                continue;
            }
            $descriptionElement = $this->dom->createElement('description');
            $descriptionElement->setAttribute('descriptionType', 'Other');
            $descriptionElement->appendChild($this->dom->createTextNode($text));
            $descriptions->appendChild($descriptionElement);
        }

        $this->root->appendChild($descriptions);
    }

    /**
     * Build geoLocations element (optional)
     */
    private function buildGeoLocations(Resource $resource): void
    {
        if ($resource->geoLocations->isEmpty()) {
            return;
        }

        $geoLocations = $this->dom->createElement('geoLocations');
        $hasGeoLocations = false;

        foreach ($resource->geoLocations as $geoLocation) {
            $geoLocationElement = $this->dom->createElement('geoLocation');
            $hasContent = false;

            // Add description/place
            if ($geoLocation->place) {
                $geoLocationPlace = $this->dom->createElement(
                    'geoLocationPlace',
                    htmlspecialchars($geoLocation->place)
                );
                $geoLocationElement->appendChild($geoLocationPlace);
                $hasContent = true;
            }

            // Add point if coordinates exist
            if ($geoLocation->hasPoint()) {
                $geoLocationPoint = $this->dom->createElement('geoLocationPoint');

                $pointLongitude = $this->dom->createElement(
                    'pointLongitude',
                    htmlspecialchars((string) $geoLocation->point_longitude)
                );
                $geoLocationPoint->appendChild($pointLongitude);

                $pointLatitude = $this->dom->createElement(
                    'pointLatitude',
                    htmlspecialchars((string) $geoLocation->point_latitude)
                );
                $geoLocationPoint->appendChild($pointLatitude);

                $geoLocationElement->appendChild($geoLocationPoint);
                $hasContent = true;
            }

            // Add bounding box if coordinates exist
            if ($geoLocation->hasBox()) {
                $geoLocationBox = $this->dom->createElement('geoLocationBox');

                $westBoundLongitude = $this->dom->createElement(
                    'westBoundLongitude',
                    htmlspecialchars((string) $geoLocation->west_bound_longitude)
                );
                $geoLocationBox->appendChild($westBoundLongitude);

                $eastBoundLongitude = $this->dom->createElement(
                    'eastBoundLongitude',
                    htmlspecialchars((string) $geoLocation->east_bound_longitude)
                );
                $geoLocationBox->appendChild($eastBoundLongitude);

                $southBoundLatitude = $this->dom->createElement(
                    'southBoundLatitude',
                    htmlspecialchars((string) $geoLocation->south_bound_latitude)
                );
                $geoLocationBox->appendChild($southBoundLatitude);

                $northBoundLatitude = $this->dom->createElement(
                    'northBoundLatitude',
                    htmlspecialchars((string) $geoLocation->north_bound_latitude)
                );
                $geoLocationBox->appendChild($northBoundLatitude);

                $geoLocationElement->appendChild($geoLocationBox);
                $hasContent = true;
            }

            // Add polygons if they exist (from polygon_points JSON column)
            if ($geoLocation->hasPolygon() && ! empty($geoLocation->polygon_points) && count($geoLocation->polygon_points) >= 3) {
                $geoLocationPolygon = $this->dom->createElement('geoLocationPolygon');

                // Add regular polygon points
                foreach ($geoLocation->polygon_points as $point) {
                    $polygonPointElement = $this->dom->createElement('polygonPoint');

                    $pointLongitude = $this->dom->createElement(
                        'pointLongitude',
                        htmlspecialchars((string) $point['longitude'])
                    );
                    $polygonPointElement->appendChild($pointLongitude);

                    $pointLatitude = $this->dom->createElement(
                        'pointLatitude',
                        htmlspecialchars((string) $point['latitude'])
                    );
                    $polygonPointElement->appendChild($pointLatitude);

                    $geoLocationPolygon->appendChild($polygonPointElement);
                }

                // Add inPolygonPoint if defined (from geo_locations columns)
                if ($geoLocation->in_polygon_point_longitude !== null && $geoLocation->in_polygon_point_latitude !== null) {
                    $inPolygonPoint = $this->dom->createElement('inPolygonPoint');

                    $pointLongitude = $this->dom->createElement(
                        'pointLongitude',
                        htmlspecialchars((string) $geoLocation->in_polygon_point_longitude)
                    );
                    $inPolygonPoint->appendChild($pointLongitude);

                    $pointLatitude = $this->dom->createElement(
                        'pointLatitude',
                        htmlspecialchars((string) $geoLocation->in_polygon_point_latitude)
                    );
                    $inPolygonPoint->appendChild($pointLatitude);

                    $geoLocationPolygon->appendChild($inPolygonPoint);
                }

                $geoLocationElement->appendChild($geoLocationPolygon);
                $hasContent = true;
            }

            // Add lines as polygons (DataCite has no native line element)
            if ($geoLocation->hasLine() && ! empty($geoLocation->polygon_points) && count($geoLocation->polygon_points) >= 2) {
                $convertedPoints = $this->convertLineToPolygonPoints($geoLocation->polygon_points);
                $geoLocationPolygon = $this->dom->createElement('geoLocationPolygon');

                foreach ($convertedPoints as $point) {
                    $polygonPointElement = $this->dom->createElement('polygonPoint');

                    $pointLongitude = $this->dom->createElement(
                        'pointLongitude',
                        htmlspecialchars((string) $point['longitude'])
                    );
                    $polygonPointElement->appendChild($pointLongitude);

                    $pointLatitude = $this->dom->createElement(
                        'pointLatitude',
                        htmlspecialchars((string) $point['latitude'])
                    );
                    $polygonPointElement->appendChild($pointLatitude);

                    $geoLocationPolygon->appendChild($polygonPointElement);
                }

                $geoLocationElement->appendChild($geoLocationPolygon);
                $hasContent = true;
            }

            if ($hasContent) {
                $geoLocations->appendChild($geoLocationElement);
                $hasGeoLocations = true;
            }
        }

        if ($hasGeoLocations) {
            $this->root->appendChild($geoLocations);
        }
    }

    /**
     * Build fundingReferences element (optional)
     */
    private function buildFundingReferences(Resource $resource): void
    {
        if ($resource->fundingReferences->isEmpty()) {
            return;
        }

        $fundingReferences = $this->dom->createElement('fundingReferences');

        foreach ($resource->fundingReferences as $funding) {
            $fundingData = $this->transformFundingReference($funding);
            $fundingReference = $this->dom->createElement('fundingReference');

            $funderName = $this->dom->createElement('funderName', htmlspecialchars((string) $fundingData['funderName']));
            $fundingReference->appendChild($funderName);

            if (isset($fundingData['funderIdentifier'])) {
                $funderIdentifier = $this->dom->createElement(
                    'funderIdentifier',
                    htmlspecialchars((string) $fundingData['funderIdentifier'])
                );
                $funderIdentifier->setAttribute(
                    'funderIdentifierType',
                    (string) ($fundingData['funderIdentifierType'] ?? 'Other')
                );
                if (isset($fundingData['schemeUri'])) {
                    $funderIdentifier->setAttribute(
                        'schemeURI',
                        htmlspecialchars((string) $fundingData['schemeUri'])
                    );
                }
                $fundingReference->appendChild($funderIdentifier);
            }

            if (isset($fundingData['awardNumber'])) {
                $awardNumber = $this->dom->createElement('awardNumber', htmlspecialchars((string) $fundingData['awardNumber']));
                if (isset($fundingData['awardUri'])) {
                    $awardNumber->setAttribute('awardURI', htmlspecialchars((string) $fundingData['awardUri']));
                }
                $fundingReference->appendChild($awardNumber);
            }

            if (isset($fundingData['awardTitle'])) {
                $awardTitle = $this->dom->createElement('awardTitle', htmlspecialchars((string) $fundingData['awardTitle']));
                $fundingReference->appendChild($awardTitle);
            }

            $fundingReferences->appendChild($fundingReference);
        }

        $this->root->appendChild($fundingReferences);
    }
}
