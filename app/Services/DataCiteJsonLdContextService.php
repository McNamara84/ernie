<?php

declare(strict_types=1);

namespace App\Services;

use App\Exceptions\JsonLdConversionException;

/**
 * The versioned ERNIE DataCite 4.7 profile, independent of remote context loading.
 */
final class DataCiteJsonLdContextService
{
    public const PATH = '/schemas/datacite/4.7/v1/context.jsonld';

    public const ALIAS_PATH = '/schemas/datacite/4.7/context.jsonld';

    public const LEGACY_PATH = '/metadata/contexts/datacite-4.7-v1.jsonld';

    public const FILE = 'resources/data/contexts/datacite-4.7-v1.jsonld';

    public const LEGACY_CONTEXTS = [
        'https://schema.stage.datacite.org/linked-data/context/fullcontext.jsonld',
        'https://schema.datacite.org/meta/kernel-4.7/doc/jsonldcontext.jsonld',
    ];

    private const COLLECTIONS = [
        'creators' => 'creator', 'titles' => 'title', 'subjects' => 'subject',
        'contributors' => 'contributor', 'dates' => 'date',
        'alternateIdentifiers' => 'alternateIdentifier', 'relatedIdentifiers' => 'relatedIdentifier',
        'relatedItems' => 'relatedItem', 'sizes' => 'size', 'formats' => 'format',
        'rightsList' => 'rights', 'descriptions' => 'description',
        'geoLocations' => 'geoLocation', 'fundingReferences' => 'fundingReference',
    ];

    /** Attributes are specific to a node: a known term in the wrong place must not be discarded. */
    private const ATTRIBUTES = [
        'identifier' => ['identifierType'],
        'creatorName' => ['nameType'], 'contributorName' => ['nameType'],
        'contributor' => ['contributorType'],
        'nameIdentifier' => ['nameIdentifierScheme', 'schemeUri', 'schemeURI'],
        'affiliation' => ['affiliationIdentifier', 'affiliationIdentifierScheme', 'schemeUri', 'schemeURI'],
        'title' => ['titleType', 'lang'],
        'publisher' => ['publisherIdentifier', 'publisherIdentifierScheme', 'schemeUri', 'schemeURI', 'lang'],
        'resourceType' => ['resourceTypeGeneral'],
        'subject' => ['subjectScheme', 'schemeUri', 'schemeURI', 'valueUri', 'valueURI', 'classificationCode', 'lang'],
        'date' => ['dateType', 'dateInformation'],
        'alternateIdentifier' => ['alternateIdentifierType'],
        'relatedIdentifier' => ['relatedIdentifierType', 'relationType', 'resourceTypeGeneral', 'relatedMetadataScheme', 'schemeUri', 'schemeURI', 'schemeType', 'relationTypeInformation'],
        'relatedItem' => ['relatedItemType', 'relationType', 'relationTypeInformation'],
        'relatedItemIdentifier' => ['relatedItemIdentifierType', 'relatedMetadataScheme', 'schemeUri', 'schemeURI', 'schemeType'],
        'number' => ['numberType'],
        'rights' => ['rightsIdentifier', 'rightsIdentifierScheme', 'rightsUri', 'rightsURI', 'schemeUri', 'schemeURI', 'lang'],
        'description' => ['descriptionType', 'lang'],
        'funderIdentifier' => ['funderIdentifierType', 'schemeUri', 'schemeURI'],
        'awardNumber' => ['awardUri', 'awardURI'],
    ];

    private const CHILDREN = [
        'creator' => ['creatorName', 'givenName', 'familyName', 'nameIdentifier', 'affiliation'],
        'contributor' => ['contributorName', 'givenName', 'familyName', 'nameIdentifier', 'affiliation'],
        'relatedItem' => ['relatedItemType', 'relationType', 'relationTypeInformation', 'titles', 'creators', 'contributors', 'relatedItemIdentifier', 'publicationYear', 'volume', 'issue', 'number', 'numberType', 'firstPage', 'lastPage', 'publisher', 'edition'],
        'geoLocation' => ['geoLocationPlace', 'geoLocationPoint', 'geoLocationBox', 'geoLocationPolygon'],
        'geoLocationPoint' => ['pointLongitude', 'pointLatitude'],
        'geoLocationBox' => ['westBoundLongitude', 'eastBoundLongitude', 'southBoundLatitude', 'northBoundLatitude'],
        'geoLocationPolygon' => ['polygonPoint', 'inPolygonPoint'],
        'polygonPoint' => ['pointLongitude', 'pointLatitude'],
        'inPolygonPoint' => ['pointLongitude', 'pointLatitude'],
        'fundingReference' => ['funderName', 'funderIdentifier', 'awardNumber', 'awardTitle'],
    ];

    /**
     * Attributes that only describe a literal. A literal without value that carries nothing else
     * is an empty XML element; identifying attributes such as affiliationIdentifier are kept.
     */
    private const DESCRIPTOR_ATTRIBUTES = [
        'identifierType', 'nameType', 'nameIdentifierScheme', 'affiliationIdentifierScheme',
        'publisherIdentifierScheme', 'schemeUri', 'schemeURI', 'schemeType', 'lang', 'titleType',
        'subjectScheme', 'dateType', 'alternateIdentifierType', 'relatedIdentifierType', 'relationType',
        'resourceTypeGeneral', 'relatedMetadataScheme', 'relatedItemIdentifierType', 'numberType',
        'rightsIdentifierScheme', 'descriptionType', 'funderIdentifierType',
    ];

    public function __construct(private readonly ?string $origin = null, private readonly ?DoiSuggestionService $doiValidator = null) {}

    /**
     * JSON-LD in a legacy context is derived from DataCite XML, for example by ELMO, where an empty
     * element means "not set". Remove such empty elements, as the XML import ignores them, before
     * the strict profile check. ERNIE's own versioned profile is returned unchanged.
     *
     * @param  array<string, mixed>  $document
     * @return array<string, mixed>
     */
    public function withoutEmptyLegacyElements(array $document): array
    {
        if (! in_array($document['@context'] ?? null, self::LEGACY_CONTEXTS, true)) {
            return $document;
        }

        foreach ($document as $term => $node) {
            // Keywords, unknown fields and numeric keys stay for the strict check to reject.
            if (! in_array($term, $this->rootTerms(), true)) {
                continue;
            }
            $kept = $this->keptElement($node, (string) $term);
            if ($kept === []) {
                unset($document[$term]);
            } else {
                $document[$term] = $kept[0];
            }
        }

        return $document;
    }

    /**
     * Metadata terms the compact profile supports at the document root.
     *
     * @return list<string>
     */
    private function rootTerms(): array
    {
        return ['identifier', 'publisher', 'publicationYear', 'resourceType', 'language', 'version', ...array_keys(self::COLLECTIONS)];
    }

    /**
     * @return array{}|array{0: mixed} No entry when the element is empty, otherwise the pruned element
     */
    private function keptElement(mixed $node, string $term): array
    {
        if (! is_array($node)) {
            return [$node];
        }
        if ($node === []) {
            return [];
        }

        if (isset(self::COLLECTIONS[$term])) {
            $singular = self::COLLECTIONS[$term];
            if (! array_key_exists($singular, $node)) {
                return $this->keptElement($node, $singular);
            }
            if (count($node) !== 1) {
                // Unknown keys next to the wrapper are left to the strict check.
                return [$node];
            }
            $kept = $this->keptElement($node[$singular], $singular);

            return $kept === [] ? [] : [[$singular => $kept[0]]];
        }

        if (array_is_list($node)) {
            $entries = [];
            foreach ($node as $entry) {
                $kept = $this->keptElement($entry, $term);
                if ($kept !== []) {
                    $entries[] = $kept[0];
                }
            }

            return $entries === [] ? [] : [$entries];
        }

        $children = self::CHILDREN[$term] ?? null;
        if ($children !== null) {
            foreach ([...$children, ...($term === 'relatedItem' ? ['value'] : [])] as $child) {
                if (! array_key_exists($child, $node)) {
                    continue;
                }
                $kept = $this->keptElement($node[$child], $child === 'value' ? $term : $child);
                if ($kept === []) {
                    unset($node[$child]);
                } else {
                    $node[$child] = $kept[0];
                }
            }

            return $node === [] ? [] : [$node];
        }

        return $this->isEmptyLiteral($node, $term) ? [] : [$node];
    }

    /**
     * @param  array<array-key, mixed>  $node
     */
    private function isEmptyLiteral(array $node, string $term): bool
    {
        // A resource type without value keeps its resourceTypeGeneral (see the strict profile).
        if ($term === 'resourceType' || array_keys($node) !== ['attrs'] || ! is_array($node['attrs'])) {
            return false;
        }

        // Only attributes valid for this term may be dropped; others stay for the strict check to reject.
        $allowed = array_intersect(self::ATTRIBUTES[$term] ?? [], self::DESCRIPTOR_ATTRIBUTES);
        foreach ($node['attrs'] as $name => $value) {
            if (! in_array($name, $allowed, true) || ! is_scalar($value)) {
                return false;
            }
        }

        return true;
    }

    public function url(): string
    {
        $override = $this->origin === null ? trim((string) config('datacite.linked_data.context_url')) : '';

        return $override !== '' ? $override : $this->localUrl();
    }

    public function localUrl(): string
    {
        return $this->base().self::PATH;
    }

    private function base(): string
    {
        return rtrim($this->origin ?? (string) config('app.url'), '/');
    }

    /** Resolve the root identifier to a valid bare DOI, preserving suffix casing. */
    public function doiFromId(mixed $id): string
    {
        if (! is_string($id)) {
            throw new JsonLdConversionException('Invalid DataCite JSON-LD @id: expected a string.');
        }

        $doi = preg_replace('~^https?://(?:dx\.)?doi\.org/~i', '', trim($id));
        if ($doi === null || ! ($this->doiValidator ?? app(DoiSuggestionService::class))->isValidDoiFormat($id)) {
            throw new JsonLdConversionException('Invalid DataCite JSON-LD @id: expected a valid DOI or DOI resolver URL.');
        }

        return $doi;
    }

    /** Compare DOI identifiers without treating resolver URLs or casing as different DOIs. */
    public function assertDoiMatches(string $doi, mixed $identifier): void
    {
        $validator = $this->doiValidator ?? app(DoiSuggestionService::class);
        if (! is_string($identifier) || ! $validator->isValidDoiFormat($identifier)
            || $validator->normalizeDoi($doi) !== $validator->normalizeDoi($identifier)) {
            throw new JsonLdConversionException('DataCite JSON-LD DOI identifier must match @id.');
        }
    }

    /**
     * Validate the supported compact profile before an upload can create a draft.
     * Context URLs identify a contract; they are never fetched during import.
     *
     * @param  array<string, mixed>  $document
     */
    public function assertSupportedDocument(array $document): void
    {
        if (! is_string($document['@context'] ?? null)
            || ! in_array($document['@context'], [
                $this->localUrl(),
                $this->url(),
                $this->base().self::ALIAS_PATH,
                $this->base().self::LEGACY_PATH,
                ...self::LEGACY_CONTEXTS,
            ], true)) {
            throw new JsonLdConversionException('Unsupported JSON-LD context. Upload an ERNIE DataCite JSON-LD export or DataCite JSON/XML.');
        }

        $rootKeys = ['@context', '@id', '@type', ...$this->rootTerms()];
        foreach (array_keys($document) as $key) {
            if (! in_array($key, $rootKeys, true)) {
                throw new JsonLdConversionException('Unsupported DataCite JSON-LD field: '.$key.'.');
            }
        }

        if (array_key_exists('@type', $document) && ! in_array($document['@type'], ['Resource', 'https://w3id.org/tib/datacite/class/Resource'], true)) {
            throw new JsonLdConversionException('Unsupported DataCite JSON-LD resource type.');
        }
        $doi = array_key_exists('@id', $document) ? $this->doiFromId($document['@id']) : null;

        foreach ($document as $key => $value) {
            if (! str_starts_with($key, '@')) {
                $this->assertNode($value, $key);
            }
        }

        $identifier = $document['identifier'] ?? null;
        if ($doi !== null && is_array($identifier)
            && strcasecmp((string) ($identifier['attrs']['identifierType'] ?? 'DOI'), 'DOI') === 0) {
            $this->assertDoiMatches($doi, $identifier['value'] ?? null);
        }
    }

    private function assertNode(mixed $node, string $term): void
    {
        if ($term === 'identifier' && ! is_array($node)) {
            throw new JsonLdConversionException('Invalid DataCite JSON-LD identifier: expected a value object.');
        }
        if (isset(self::COLLECTIONS[$term])) {
            if (! is_array($node)) {
                throw new JsonLdConversionException('Invalid DataCite JSON-LD '.$term.': expected an object or list.');
            }
            $singular = self::COLLECTIONS[$term];
            if (array_key_exists($singular, $node)) {
                $this->assertKeys($node, [$singular]);
                $node = $node[$singular];
            }
            $this->assertNode($node, $singular);

            return;
        }
        if (is_array($node) && array_is_list($node)) {
            if (! in_array($term, [...array_values(self::COLLECTIONS), 'nameIdentifier', 'affiliation', 'polygonPoint'], true)) {
                throw new JsonLdConversionException('Invalid DataCite JSON-LD '.$term.': expected a single value or object.');
            }
            foreach ($node as $entry) {
                $this->assertNode($entry, $term);
            }

            return;
        }

        $children = self::CHILDREN[$term] ?? null;
        if ($children === null) {
            // Historical ERNIE profiles also used plain literals in some positions.
            if (! is_array($node)) {
                if (! is_scalar($node)) {
                    throw new JsonLdConversionException('Invalid DataCite JSON-LD '.$term.': expected a scalar value.');
                }

                return;
            }
            $this->assertKeys($node, ['value', 'attrs']);
            if (! array_key_exists('value', $node) || ! is_scalar($node['value'])) {
                throw new JsonLdConversionException('Invalid DataCite JSON-LD '.$term.': expected a scalar value.');
            }
        } else {
            if (! is_array($node)) {
                throw new JsonLdConversionException('Invalid DataCite JSON-LD '.$term.': expected an object.');
            }
            if (in_array($term, ['creator', 'contributor'], true) && ! array_key_exists($term.'Name', $node)) {
                throw new JsonLdConversionException('Invalid DataCite JSON-LD '.$term.': missing '.$term.'Name.');
            }
            $this->assertKeys($node, [...$children, 'attrs', ...($term === 'relatedItem' ? ['value'] : [])]);
            foreach ($children as $child) {
                if (array_key_exists($child, $node)) {
                    $this->assertNode($node[$child], $child);
                }
            }
            if ($term === 'relatedItem' && array_key_exists('value', $node)) {
                if (! is_array($node['value']) || array_is_list($node['value'])) {
                    throw new JsonLdConversionException('Invalid DataCite JSON-LD relatedItem: expected an object.');
                }
                $this->assertNode($node['value'], 'relatedItem');
            }
        }
        if (array_key_exists('attrs', $node)) {
            if (! is_array($node['attrs'])) {
                throw new JsonLdConversionException('Invalid DataCite JSON-LD '.$term.': expected an attrs object.');
            }
            $this->assertKeys($node['attrs'], self::ATTRIBUTES[$term] ?? []);
            foreach ($node['attrs'] as $value) {
                if (! is_scalar($value)) {
                    throw new JsonLdConversionException('Invalid DataCite JSON-LD '.$term.': expected scalar attributes.');
                }
            }
        }
    }

    /**
     * @param  array<array-key, mixed>  $node
     * @param  list<string>  $allowed
     */
    private function assertKeys(array $node, array $allowed): void
    {
        foreach ($node as $key => $value) {
            if (! in_array($key, $allowed, true)) {
                throw new JsonLdConversionException('Unsupported DataCite JSON-LD field: '.$key.'.');
            }
        }
    }
}
