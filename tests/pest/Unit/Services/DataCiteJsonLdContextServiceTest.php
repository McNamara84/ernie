<?php

declare(strict_types=1);

use App\Exceptions\JsonLdConversionException;
use App\Services\DataCiteJsonLdContextService;

covers(DataCiteJsonLdContextService::class);

it('rejects missing or non-scalar values throughout the compact profile', function (array $fields, string $term) {
    $context = app(DataCiteJsonLdContextService::class);
    $document = ['@context' => $context->url(), ...$fields];

    expect(fn () => $context->assertSupportedDocument($document))
        ->toThrow(JsonLdConversionException::class, $term.': expected a scalar value.');
})->with([
    'identifier without value' => [['identifier' => ['attrs' => ['identifierType' => 'DOI']]], 'identifier'],
    'identifier with null value' => [['identifier' => ['value' => null]], 'identifier'],
    'identifier with array value' => [['identifier' => ['value' => []]], 'identifier'],
    'null version' => [['version' => null], 'version'],
    'version without value' => [['version' => ['attrs' => []]], 'version'],
    'version with null value' => [['version' => ['value' => null]], 'version'],
    'null language' => [['language' => null], 'language'],
    'null publication year' => [['publicationYear' => null], 'publicationYear'],
    'publisher without value' => [['publisher' => ['attrs' => ['lang' => 'en']]], 'publisher'],
    'title without value' => [['titles' => ['title' => ['attrs' => ['lang' => 'en']]]], 'title'],
    'null title in a list' => [['titles' => ['title' => [['value' => 'Research'], null]]], 'title'],
    'creator name without value' => [['creators' => ['creator' => ['creatorName' => ['attrs' => ['nameType' => 'Personal']]]]], 'creatorName'],
    'null given name' => [['creators' => ['creator' => ['creatorName' => ['value' => 'Example'], 'givenName' => null]]], 'givenName'],
    'null name identifier' => [['creators' => ['creator' => ['creatorName' => ['value' => 'Example'], 'nameIdentifier' => null]]], 'nameIdentifier'],
    'affiliation without value' => [['creators' => ['creator' => ['creatorName' => ['value' => 'Example'], 'affiliation' => ['attrs' => ['affiliationIdentifierScheme' => 'ROR']]]]], 'affiliation'],
    'related item identifier without value' => [['relatedItems' => ['relatedItem' => ['value' => ['relatedItemIdentifier' => ['attrs' => ['relatedItemIdentifierType' => 'DOI']]]]]], 'relatedItemIdentifier'],
    'null nested related item volume' => [['relatedItems' => ['relatedItem' => ['value' => ['volume' => null]]]], 'volume'],
    'null funding award number' => [['fundingReferences' => ['fundingReference' => ['funderName' => ['value' => 'Example'], 'awardNumber' => null]]], 'awardNumber'],
    'null point coordinate' => [['geoLocations' => ['geoLocation' => ['geoLocationPoint' => ['pointLongitude' => null, 'pointLatitude' => ['value' => 0]]]]], 'pointLongitude'],
]);

it('rejects null metadata attributes instead of treating them as absent', function (array $fields) {
    $context = app(DataCiteJsonLdContextService::class);

    expect(fn () => $context->assertSupportedDocument(['@context' => $context->url(), ...$fields]))
        ->toThrow(JsonLdConversionException::class, 'expected scalar attributes.');
})->with([
    'literal attribute' => [['publisher' => ['value' => 'Example', 'attrs' => ['publisherIdentifier' => null]]]],
    'structural attribute' => [['relatedItems' => ['relatedItem' => ['attrs' => ['relatedItemType' => 'Other', 'relationTypeInformation' => null]]]]],
]);

it('rejects an explicitly null resource type keyword', function () {
    $context = app(DataCiteJsonLdContextService::class);

    expect(fn () => $context->assertSupportedDocument(['@context' => $context->url(), '@type' => null]))
        ->toThrow(JsonLdConversionException::class, 'Unsupported DataCite JSON-LD resource type.');
});

it('accepts present scalar values without a truthiness requirement', function (mixed $value) {
    $context = app(DataCiteJsonLdContextService::class);
    $document = ['@context' => $context->url(), 'version' => ['value' => $value]];
    $context->assertSupportedDocument($document);
    $context->assertSupportedDocument(['@context' => $context->url(), 'version' => $value]);

    expect($document['version']['value'])->toBe($value);
})->with(['zero string' => ['0'], 'zero integer' => [0], 'zero float' => [0.0], 'empty string' => [''], 'false' => [false], 'true' => [true]]);

it('keeps optional fields absent and preserves structural objects without literal values', function () {
    $context = app(DataCiteJsonLdContextService::class);
    $document = [
        '@context' => $context->url(),
        'resourceType' => ['value' => '', 'attrs' => ['resourceTypeGeneral' => 'Dataset']],
        'relatedItems' => ['relatedItem' => ['attrs' => ['relatedItemType' => 'Other', 'relationType' => 'Other']]],
        'geoLocations' => ['geoLocation' => ['geoLocationPoint' => ['pointLongitude' => ['value' => 0], 'pointLatitude' => ['value' => 0]]]],
    ];
    $context->assertSupportedDocument($document);

    expect($document)->not->toHaveKey('version')
        ->and($document['resourceType']['value'])->toBe('')
        ->and($document['relatedItems']['relatedItem'])->not->toHaveKey('value');
});

/**
 * @return array<string, mixed>
 */
function elmoJsonLdFixture(): array
{
    return json_decode((string) file_get_contents(base_path('tests/pest/Fixtures/JsonLd/elmo-new-dataset.jsonld')), true, flags: JSON_THROW_ON_ERROR);
}

it('removes empty XML elements from legacy JSON-LD documents', function (string $legacy, array $fields, array $expected) {
    $context = app(DataCiteJsonLdContextService::class);
    $document = ['@context' => $legacy, '@id' => 'https://doi.org/10.5880/elmo.2026.001', ...$fields];

    expect($context->withoutEmptyLegacyElements($document))
        ->toBe(['@context' => $legacy, '@id' => 'https://doi.org/10.5880/elmo.2026.001', ...$expected]);
})->with(DataCiteJsonLdContextService::LEGACY_CONTEXTS)->with([
    'identifier with only its type' => [['identifier' => ['attrs' => ['identifierType' => 'DOI']]], []],
    'empty publication year' => [['publicationYear' => []], []],
    'empty language' => [['language' => []], []],
    'version with empty attrs' => [['version' => ['attrs' => []]], []],
    'empty collection' => [['relatedIdentifiers' => []], []],
    'empty wrapped collection' => [['contributors' => ['contributor' => []]], []],
    'collection of empty literals' => [['titles' => ['title' => [['attrs' => ['lang' => 'en']], []]]], []],
    'empty entry next to a value' => [
        ['titles' => ['title' => [['attrs' => ['lang' => 'en']], ['value' => 'Kept']]]],
        ['titles' => ['title' => [['value' => 'Kept']]]],
    ],
    'unwrapped collection' => [
        ['subjects' => [['value' => 'seismology'], []]],
        ['subjects' => [['value' => 'seismology']]],
    ],
    'empty creator names and laboratory identifier' => [
        ['creators' => ['creator' => ['creatorName' => ['value' => 'Doe, Jane'], 'givenName' => [], 'familyName' => [], 'nameIdentifier' => ['attrs' => ['nameIdentifierScheme' => 'labid']]]]],
        ['creators' => ['creator' => ['creatorName' => ['value' => 'Doe, Jane']]]],
    ],
    'empty related identifier without its identifier' => [
        ['relatedIdentifiers' => ['relatedIdentifier' => ['attrs' => ['relatedIdentifierType' => 'DOI', 'relationType' => 'IsCitedBy']]]],
        [],
    ],
    'empty coordinates remove the location' => [
        ['geoLocations' => ['geoLocation' => ['geoLocationPoint' => ['pointLongitude' => [], 'pointLatitude' => []]]]],
        [],
    ],
    'empty funding award number' => [
        ['fundingReferences' => ['fundingReference' => ['funderName' => ['value' => 'DFG'], 'awardNumber' => ['attrs' => []], 'awardTitle' => []]]],
        ['fundingReferences' => ['fundingReference' => ['funderName' => ['value' => 'DFG']]]],
    ],
    'empty nested related item children' => [
        ['relatedItems' => ['relatedItem' => ['attrs' => ['relatedItemType' => 'Other', 'relationType' => 'Other'], 'value' => ['relatedItemIdentifier' => ['attrs' => ['relatedItemIdentifierType' => 'DOI']], 'volume' => [], 'titles' => ['title' => ['value' => 'Nested']]]]]],
        ['relatedItems' => ['relatedItem' => ['attrs' => ['relatedItemType' => 'Other', 'relationType' => 'Other'], 'value' => ['titles' => ['title' => ['value' => 'Nested']]]]]],
    ],
    'related item whose value is empty' => [
        ['relatedItems' => ['relatedItem' => ['attrs' => ['relatedItemType' => 'Other', 'relationType' => 'Other'], 'value' => ['volume' => []]]]],
        ['relatedItems' => ['relatedItem' => ['attrs' => ['relatedItemType' => 'Other', 'relationType' => 'Other']]]],
    ],
]);

it('keeps legacy elements that are not empty', function (array $fields) {
    $context = app(DataCiteJsonLdContextService::class);
    $document = ['@context' => DataCiteJsonLdContextService::LEGACY_CONTEXTS[0], ...$fields];

    expect($context->withoutEmptyLegacyElements($document))->toBe($document);
})->with([
    'identifier with value' => [['identifier' => ['attrs' => ['identifierType' => 'DOI'], 'value' => '10.5880/elmo.2026.001']]],
    'empty string value' => [['version' => ['value' => '']]],
    'plain literals' => [['publicationYear' => '2026', 'language' => 'en']],
    'resource type without value' => [['resourceType' => ['attrs' => ['resourceTypeGeneral' => 'Dataset']]]],
    'structural related item without value' => [['relatedItems' => ['relatedItem' => ['attrs' => ['relatedItemType' => 'Other', 'relationType' => 'Other']]]]],
    'creator without a name' => [['creators' => ['creator' => ['attrs' => []]]]],
]);

it('keeps legacy literals with identifying or invalid attributes for the strict check', function (array $fields, string $message) {
    $context = app(DataCiteJsonLdContextService::class);
    $document = ['@context' => DataCiteJsonLdContextService::LEGACY_CONTEXTS[1], ...$fields];
    $normalized = $context->withoutEmptyLegacyElements($document);

    expect($normalized)->toBe($document)
        ->and(fn () => $context->assertSupportedDocument($normalized))->toThrow(JsonLdConversionException::class, $message);
})->with([
    'affiliation identifier without name' => [['creators' => ['creator' => ['creatorName' => ['value' => 'Doe, Jane'], 'affiliation' => ['attrs' => ['affiliationIdentifier' => 'https://ror.org/04z8jg394', 'affiliationIdentifierScheme' => 'ROR']]]]], 'affiliation: expected a scalar value.'],
    'subject value URI without keyword' => [['subjects' => ['subject' => ['attrs' => ['valueUri' => 'https://example.org/keyword']]]], 'subject: expected a scalar value.'],
    'rights URI without label' => [['rightsList' => ['rights' => ['attrs' => ['rightsUri' => 'https://creativecommons.org/licenses/by/4.0/']]]], 'rights: expected a scalar value.'],
    'date information without date' => [['dates' => ['date' => ['attrs' => ['dateType' => 'Other', 'dateInformation' => 'Field season']]]], 'date: expected a scalar value.'],
    'null attribute' => [['identifier' => ['attrs' => ['identifierType' => null]]], 'identifier: expected a scalar value.'],
    'non-object attributes' => [['version' => ['attrs' => 'en']], 'version: expected a scalar value.'],
    'null literal' => [['language' => null], 'language: expected a scalar value.'],
    'null entry in a list' => [['titles' => ['title' => [['value' => 'Research'], null]]], 'title: expected a scalar value.'],
    'unknown key next to the wrapper' => [['titles' => ['title' => [], 'note' => ['value' => 'x']]], 'Unsupported DataCite JSON-LD field: note.'],
    'unknown child element' => [['descriptions' => ['description' => ['attrs' => ['descriptionType' => 'Abstract'], 'br' => [], 'value' => 'Line']]], 'Unsupported DataCite JSON-LD field: br.'],
    'attribute of another term on a root literal' => [['language' => ['attrs' => ['dateType' => 'Created']]], 'language: expected a scalar value.'],
    'attribute on a literal without attributes' => [['version' => ['attrs' => ['lang' => 'en']]], 'version: expected a scalar value.'],
    'attribute of another term on a nested literal' => [['creators' => ['creator' => ['creatorName' => ['value' => 'Doe, Jane'], 'nameIdentifier' => ['attrs' => ['identifierType' => 'DOI']]]]], 'nameIdentifier: expected a scalar value.'],
    'attribute of another term in a collection' => [['titles' => ['title' => ['attrs' => ['descriptionType' => 'Abstract']]]], 'title: expected a scalar value.'],
]);

it('keeps unknown and numeric root keys for the strict check', function (string $json, string $field) {
    $context = app(DataCiteJsonLdContextService::class);
    $document = json_decode('{"@context": "'.DataCiteJsonLdContextService::LEGACY_CONTEXTS[0].'", '.$json.'}', true, flags: JSON_THROW_ON_ERROR);
    $normalized = $context->withoutEmptyLegacyElements($document);

    expect($normalized)->toBe($document)
        ->and(fn () => $context->assertSupportedDocument($normalized))
        ->toThrow(JsonLdConversionException::class, 'Unsupported DataCite JSON-LD field: '.$field.'.');
})->with([
    'empty unknown field' => ['"unexpected": []', 'unexpected'],
    'unknown field with descriptive attributes' => ['"unexpected": {"attrs": {"lang": "en"}}', 'unexpected'],
    'empty numeric key' => ['"0": []', '0'],
    'scalar numeric key' => ['"0": "x"', '0'],
]);

it('leaves documents outside the legacy contexts unchanged', function (mixed $contextUrl) {
    $context = app(DataCiteJsonLdContextService::class);
    $document = ['identifier' => ['attrs' => ['identifierType' => 'DOI']], 'version' => [], 'titles' => ['title' => ['attrs' => ['lang' => 'en']]]];
    if ($contextUrl !== false) {
        $document['@context'] = is_string($contextUrl) ? str_replace('{app}', rtrim((string) config('app.url'), '/'), $contextUrl) : $contextUrl;
    }

    expect($context->withoutEmptyLegacyElements($document))->toBe($document);
})->with([
    'ERNIE profile' => ['{app}'.DataCiteJsonLdContextService::PATH],
    'ERNIE alias' => ['{app}'.DataCiteJsonLdContextService::ALIAS_PATH],
    'previous ERNIE URL' => ['{app}'.DataCiteJsonLdContextService::LEGACY_PATH],
    'unknown context' => ['https://example.org/context.jsonld'],
    'context list' => [[DataCiteJsonLdContextService::LEGACY_CONTEXTS[0]]],
    'null context' => [null],
    'missing context' => [false],
]);

it('accepts JSON-LD saved in ELMO only after removing its empty elements', function () {
    $context = app(DataCiteJsonLdContextService::class);
    $document = elmoJsonLdFixture();

    expect(fn () => $context->assertSupportedDocument($document))
        ->toThrow(JsonLdConversionException::class, 'identifier: expected a scalar value.');

    $normalized = $context->withoutEmptyLegacyElements($document);
    $context->assertSupportedDocument($normalized);

    expect($normalized)->not->toHaveKeys(['identifier', 'relatedIdentifiers'])
        ->and($normalized['contributors']['contributor'][1])->not->toHaveKey('nameIdentifier')
        ->and($normalized['contributors']['contributor'][1]['contributorName'])->toBe(['value' => 'ELMO Test Laboratory'])
        ->and($normalized['creators'])->toBe($document['creators'])
        ->and($normalized['fundingReferences'])->toBe($document['fundingReferences']);
});
