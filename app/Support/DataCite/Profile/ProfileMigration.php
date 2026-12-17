<?php

declare(strict_types=1);

namespace App\Support\DataCite\Profile;

use App\Exceptions\JsonLdConversionException;
use App\Services\DataCiteJsonLdContextService;
use App\Services\DataCiteJsonLdToJsonConverterService;
use App\Services\DoiSuggestionService;
use InvalidArgumentException;
use stdClass;

/** Boundary between DataCite API responses, historical attributes and the XSD profile. */
final class ProfileMigration
{
    /** @param list<string> $omitted Paths belonging to the REST representation. */
    public static function import(string $source, bool $legacy, array &$omitted): string
    {
        $document = DataCiteProfile::parse($source);
        if ($legacy && isset($document->{'@context'})) {
            $context = new DataCiteJsonLdContextService('https://dataservices.gfz.de', new DoiSuggestionService);
            $old = DataCiteProfile::decode($source, associative: true);
            try {
                $context->assertSupportedDocument($old);
                $attributes = (new DataCiteJsonLdToJsonConverterService)->convert($old, $context);
            } catch (JsonLdConversionException $error) {
                throw new InvalidArgumentException($error->getMessage(), previous: $error);
            }
            // v1's converter also emits the @id as a synthetic identifiers entry.
            if (isset($attributes['doi'], $attributes['identifiers'])) {
                $attributes['identifiers'] = array_values(array_filter($attributes['identifiers'], fn (array $id): bool => $id['identifierType'] !== 'DOI' || $id['identifier'] !== $attributes['doi']));
                if ($attributes['identifiers'] === []) {
                    unset($attributes['identifiers']);
                }
            }
            $document = DataCiteProfile::parse(DataCiteProfile::json($attributes));
        }
        $a = $document->data->attributes ?? $document;
        if (! $a instanceof stdClass) {
            throw new InvalidArgumentException('/data/attributes must be an object');
        }
        foreach (explode(' ', 'prefix suffix url contentUrl metadataVersion schemaVersion source isActive state reason registered published created updated providerId clientId agency event xml viewCount viewsOverTime downloadCount downloadsOverTime referenceCount citationCount citationsOverTime partCount partOfCount versionCount versionOfCount references citations parts partOf versions versionOf provider client container') as $key) {
            if (property_exists($a, $key)) {
                $omitted[] = '/'.$key;
                unset($a->$key);
            }
        }
        self::identifiers($a, $legacy);
        if (! isset($a->doi)) {
            throw new InvalidArgumentException('/doi is required for migration of a DataCite record');
        }
        if (isset($a->types) && $a->types instanceof stdClass) {
            foreach (['ris', 'bibtex', 'citeproc', 'schemaOrg'] as $type) {
                if (property_exists($a->types, $type)) {
                    $omitted[] = '/types/'.$type;
                    unset($a->types->$type);
                }
            }
            $a->types->resourceType ??= '';
        }
        if (is_string($a->publisher ?? null)) {
            $a->publisher = (object) ['name' => $a->publisher];
        }
        if (is_string($a->publicationYear ?? null) && preg_match('/^[0-9]{4}$/D', $a->publicationYear)) {
            $a->publicationYear = (int) $a->publicationYear;
        }
        foreach ($a->relatedItems ?? [] as $related) {
            if ($related instanceof stdClass) {
                if (is_int($related->publicationYear ?? null)) {
                    $related->publicationYear = (string) $related->publicationYear;
                }
                $identifier = $related->relatedItemIdentifier ?? null;
                if ($identifier instanceof stdClass && isset($identifier->schemeUri)) {
                    if (isset($identifier->schemeURI) && $identifier->schemeURI !== $identifier->schemeUri) {
                        throw new InvalidArgumentException('/relatedItems/relatedItemIdentifier/schemeURI conflicts with schemeUri');
                    }
                    $identifier->schemeURI = $identifier->schemeUri;
                    unset($identifier->schemeUri);
                }
            }
        }
        foreach (['creators', 'contributors'] as $group) {
            foreach ($a->$group ?? [] as $index => $person) {
                if ($person instanceof stdClass && is_array($person->affiliation ?? null)) {
                    $person->affiliation = array_map(fn ($entry) => is_string($entry) ? (object) ['name' => $entry] : $entry, $person->affiliation);
                }
                foreach (['affiliation', 'nameIdentifiers'] as $list) {
                    if (($person->$list ?? null) === []) {
                        unset($person->$list);
                        $omitted[] = "/$group/$index/$list (empty API collection)";
                    }
                }
            }
        }
        // API serializes absent optional wrappers as empty arrays, even when the XSD
        // requires a child in a present wrapper. Record every such projection.
        foreach (['subjects', 'contributors', 'dates', 'alternateIdentifiers', 'relatedIdentifiers', 'sizes', 'formats', 'rightsList', 'descriptions', 'geoLocations', 'fundingReferences', 'relatedItems'] as $group) {
            if (($a->$group ?? null) === []) {
                unset($a->$group);
                $omitted[] = '/'.$group.' (empty API collection)';
            }
        }
        if (isset($a->{'$schema'}) || isset($a->gfzXml)) {
            throw new InvalidArgumentException('Use the native v2 validator for profile documents');
        }
        $a->{'$schema'} = ProfileCodec::BASE.'schema.json';

        return DataCiteProfile::json($a);
    }

    public static function identifiers(stdClass $a, bool $legacy): void
    {
        if (isset($a->identifiers)) {
            if (! is_array($a->identifiers)) {
                throw new InvalidArgumentException('/identifiers must be an array');
            }
            $alternatives = [];
            $primary = [];
            foreach ($a->identifiers as $index => $id) {
                if (! $id instanceof stdClass || ! isset($id->identifier, $id->identifierType) || count((array) $id) !== 2) {
                    throw new InvalidArgumentException("/identifiers/$index requires identifier and identifierType");
                }
                if ($legacy && ! isset($a->doi) && $id->identifierType === 'DOI') {
                    $primary[] = $id->identifier;
                } else {
                    $alternatives[] = (object) ['alternateIdentifier' => $id->identifier, 'alternateIdentifierType' => $id->identifierType];
                }
            }
            if (count($primary) > 1) {
                throw new InvalidArgumentException('/identifiers contains ambiguous historical primary DOIs');
            }
            if ($primary !== []) {
                $a->doi = $primary[0];
            }
            if (isset($a->alternateIdentifiers) && DataCiteProfile::canonical($alternatives) !== DataCiteProfile::canonical($a->alternateIdentifiers)) {
                throw new InvalidArgumentException('/identifiers and /alternateIdentifiers disagree');
            }
            $a->alternateIdentifiers = $alternatives;
            unset($a->identifiers);
        }
    }

    /** @param list<string> $omitted */
    public static function export(string $validatedJson, array &$omitted = []): string
    {
        $document = DataCiteProfile::parse($validatedJson);
        $head = $document->gfzXml ?? null;
        if ($head instanceof stdClass && array_diff(array_keys((array) $head), ['namespaces', 'attributes']) === []
            && (array) ($head->namespaces ?? []) === ['xsi' => 'http://www.w3.org/2001/XMLSchema-instance']
            && array_diff(array_keys((array) ($head->attributes ?? [])), ['xsi:schemaLocation']) === []) {
            $omitted[] = '/gfzXml (XML schema location and namespace declaration)';
            unset($document->gfzXml);
        }
        self::checkProjection($document, '');
        // JSON Schema integers include equivalent number spellings such as 7.0.
        $year = $document->publicationYear ?? null;
        if ((! is_int($year) && ! is_float($year)) || $year < 0 || $year > 9999 || (int) $year != $year) {
            throw new InvalidArgumentException('/publicationYear must be an integer from 0 to 9999');
        }
        $document->publicationYear = sprintf('%04d', $year);
        foreach ($document->relatedItems ?? [] as $i => $item) {
            $identifier = $item->relatedItemIdentifier ?? null;
            if ($identifier instanceof stdClass && isset($identifier->schemeURI)) {
                $identifier->schemeUri = $identifier->schemeURI;
                unset($identifier->schemeURI);
            }
            foreach (['creators', 'contributors'] as $group) {
                foreach ($item->$group ?? [] as $j => $person) {
                    if (isset($person->lang)) {
                        throw new InvalidArgumentException("/relatedItems/$i/$group/$j/lang has no defined REST mapping");
                    }
                }
            }
        }
        unset($document->{'$schema'});

        $envelope = DataCiteProfile::json((object) ['data' => (object) ['type' => 'dois', 'attributes' => $document]]);
        $projected = [];
        self::import($envelope, false, $projected);
        if ($projected !== []) {
            throw new InvalidArgumentException('Ambiguous REST projection at '.implode(', ', $projected));
        }

        return $envelope;
    }

    private static function checkProjection(mixed $value, string $path): void
    {
        foreach ((array) $value as $key => $child) {
            if ($key === 'gfzXml') {
                throw new InvalidArgumentException($path.'/gfzXml has no lossless DataCite REST representation');
            }
            if (is_array($child) || is_object($child)) {
                self::checkProjection($child, $path.'/'.$key);
            }
        }
    }
}
