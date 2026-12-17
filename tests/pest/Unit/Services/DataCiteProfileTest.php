<?php

declare(strict_types=1);

use App\Support\DataCite\Profile\DataCiteProfile;
use App\Support\DataCite\Profile\ProfileCodec;
use App\Support\DataCite\Profile\ProfileMigration;
use App\Support\DataCite\Profile\ProfileXml;
use Illuminate\Filesystem\Filesystem;
use Symfony\Component\Process\Process;

covers(DataCiteProfile::class, ProfileCodec::class, ProfileXml::class, ProfileMigration::class);

function dataCiteFixture(string $name): string
{
    return (string) file_get_contents(__DIR__.'/../../Fixtures/DataCiteProfile/'.$name);
}

/** Independent XML tree comparison. Only xs:all groups permit reordering. */
function dataCiteTestTree(string $xml): array
{
    $document = new DOMDocument;
    expect($document->loadXML($xml, LIBXML_NONET))->toBeTrue();
    $visit = function (DOMElement $node, bool $open = false) use (&$visit): array {
        $attributes = [];
        foreach ($node->attributes as $attr) {
            $attributes[$attr->namespaceURI.'|'.$attr->localName] = $attr->value;
        }
        ksort($attributes);
        $children = [];
        $open = $open || in_array($node->localName, ['description', 'nameIdentifier', 'affiliation', 'geoLocationPlace', 'givenName', 'familyName', 'size', 'format', 'version'], true);
        foreach ($node->childNodes as $child) {
            if ($child instanceof DOMElement) {
                $children[] = $visit($child, $open);
            } elseif ($child instanceof DOMText && ($open || ! $node->childElementCount || trim($child->data) !== '')) {
                $children[] = $child->data;
            }
        }
        if (in_array($node->localName, ['resource', 'geoLocationPoint', 'geoLocationBox', 'polygonPoint', 'inPolygonPoint'], true)) {
            sort($children);
        }

        return [$node->namespaceURI, $node->localName, $attributes, $children];
    };

    return $visit($document->documentElement);
}

dataset('profile XML examples', function () {
    foreach (glob(__DIR__.'/../../Fixtures/DataCiteProfile/demonstrations/*.xml') as $path) {
        yield basename($path) => ['demonstrations/'.basename($path)];
    }
    foreach (['minimal.xml', 'extended.xml', 'release-full.xml', 'api-full.json'] as $name) {
        yield $name => [$name];
    }
});

it('preserves the independent XML tree across all three serializations', function (string $fixture) {
    $original = dataCiteFixture($fixture);
    if ($fixture === 'api-full.json') {
        $api = json_decode($original, flags: JSON_THROW_ON_ERROR);
        $original = base64_decode($api->data->attributes->xml, true);
        expect($api->data->attributes->metadataVersion)->toBe(42)
            ->and(hash('sha256', $original))->toBe('5189446195ca9dddfa551f82636b1632a4474b1cb08b472350a8902c3f94a175');
    }
    $profile = DataCiteProfile::installed();
    $json = $profile->convert($original, 'xml', 'json');
    $ld = $profile->convert($original, 'xml', 'jsonld');
    expect(dataCiteTestTree($profile->convert($json, 'json', 'xml')))->toBe(dataCiteTestTree($original))
        ->and(dataCiteTestTree($profile->convert($ld, 'jsonld', 'xml')))->toBe(dataCiteTestTree($original))
        ->and(DataCiteProfile::canonical(DataCiteProfile::parse($profile->convert($json, 'json', 'jsonld'))))->toBe(DataCiteProfile::canonical(DataCiteProfile::parse($ld)))
        ->and(DataCiteProfile::canonical(DataCiteProfile::parse($profile->convert($ld, 'jsonld', 'json'))))->toBe(DataCiteProfile::canonical(DataCiteProfile::parse($json)));
    if (in_array($fixture, ['api-full.json', 'release-full.xml'], true)) {
        $a = DataCiteProfile::parse($json);
        expect($a->titles)->toHaveCount(4)->and($a->creators)->toHaveCount(2)->and($a->contributors)->toHaveCount(22)
            ->and($a->relatedIdentifiers)->toHaveCount(41)->and($a->subjects)->toHaveCount($fixture === 'api-full.json' ? 4 : 3)
            ->and($a->relatedItems[0]->publicationYear)->toBe('1990')->and($a->publicationYear)->toBe(2024);
    }
})->with('profile XML examples');

it('uses the REST fields independently of the embedded XML', function (string $fixture, bool $detailed) {
    $api = DataCiteProfile::parse(dataCiteFixture($fixture));
    unset($api->data->attributes->xml);
    $omitted = [];
    $json = ProfileMigration::import(DataCiteProfile::json($api), false, $omitted);
    $profile = DataCiteProfile::installed();
    $out = DataCiteProfile::parse($profile->convert($json, 'json', 'json'));
    expect($out->doi)->toBe('10.82433/b09z-4k37')->and($out->subjects)->toHaveCount(4)
        ->and($out->alternateIdentifiers[0]->alternateIdentifier)->toBe('12345')->and($out->publicationYear)->toBe(2024)
        ->and(isset($out->publisher->publisherIdentifier))->toBe($detailed)
        ->and(isset($out->creators[0]->affiliation[0]->affiliationIdentifier))->toBe($detailed)
        ->and($omitted)->toContain('/container', '/types/bibtex', '/metadataVersion');
})->with([['api-full.json', false], ['api-full-detailed.json', true]]);

it('requires each original XML mandatory element before conversion', function (string $name) {
    $dom = new DOMDocument;
    $dom->loadXML(dataCiteFixture('minimal.xml'));
    $node = $dom->getElementsByTagName($name)->item(0);
    $node->parentNode->removeChild($node);
    expect(fn () => DataCiteProfile::installed()->convert($dom->saveXML(), 'xml', 'jsonld'))->toThrow(InvalidArgumentException::class, $name);
})->with(['identifier', 'creators', 'titles', 'publisher', 'publicationYear', 'resourceType']);

it('rejects invalid publication years in the emitted JSON-LD structure', function (?string $value) {
    $profile = DataCiteProfile::installed();
    $document = DataCiteProfile::parse($profile->convert(dataCiteFixture('minimal.xml'), 'xml', 'jsonld'));
    if ($value === null) {
        unset($document->publicationYear);
    } else {
        $document->publicationYear->value = $value;
    }

    expect(fn () => $profile->convert(DataCiteProfile::json($document), 'jsonld', 'xml'))
        ->toThrow(InvalidArgumentException::class, 'publicationYear');
})->with(['missing' => [null], 'invalid' => ['abcd']]);

it('accepts independent JSON and JSON-LD input and enforces language, duplicates and group presence', function () {
    $source = '{"doi":"X","creators":[{"name":""}],"titles":[{"title":"t"},{"title":"t"}],"publisher":{"name":" "},"publicationYear":7,"types":{"resourceType":"","resourceTypeGeneral":"Poster"},"subjects":[],"dates":[{"date":"circa 1900","dateType":"Other"}]}';
    $json = DataCiteProfile::parse($source);
    $json->{'$schema'} = ProfileCodec::BASE.'schema.json';
    $profile = DataCiteProfile::installed();
    $xml = $profile->convert(DataCiteProfile::json($json), 'json', 'xml');
    expect($xml)->toContain('<publicationYear>0007</publicationYear>', '<subjects/>', '<title>t</title><title>t</title>');
    $ld = '{"@type":"Resource","identifier":{"attrs":{"identifierType":"local"},"value":"X"},"creators":{"creator":[{"creatorName":{"value":""}}]},"titles":{"title":[{"attrs":{"lang":"de"},"value":{"@value":"Titel","@language":"de"}}]},"publisher":{"value":" "},"publicationYear":{"value":"0007"},"resourceType":{"attrs":{"resourceTypeGeneral":"Poster"},"value":""}}';
    $input = DataCiteProfile::parse($ld);
    $input->{'@context'} = ProfileCodec::BASE.'context.jsonld';
    $encoded = $profile->convert(DataCiteProfile::json($input), 'jsonld', 'json');
    expect(DataCiteProfile::parse($encoded)->gfzXml->identifier->identifierType)->toBe('local')
        ->and(DataCiteProfile::canonical(DataCiteProfile::parse($profile->convert($encoded, 'json', 'jsonld'))))->toBe(DataCiteProfile::canonical($input));
});

it('rejects invalid input in the specified interchange format', function (string $case) {
    $profile = DataCiteProfile::installed();
    $ld = str_starts_with($case, 'ld-');
    $format = $ld ? 'jsonld' : 'json';
    $input = DataCiteProfile::parse($profile->convert(dataCiteFixture('minimal.xml'), 'xml', $format));
    match ($case) {
        'publisher' => $input->publisher->name = '',
        'unknown' => $input->container = (object) [],
        'language' => $input->language = 'a_b',
        'orphan-award' => $input->fundingReferences = [(object) ['funderName' => 'A', 'awardUri' => 'rel']],
        'orphan-funder' => $input->fundingReferences = [(object) ['funderName' => 'A', 'funderIdentifier' => 'abc']],
        'double-id' => $input->gfzXml = (object) ['identifier' => (object) ['value' => 'x', 'identifierType' => 'local']],
        'lexical-year' => $input->gfzXml = (object) ['publicationYearLexical' => '0008'],
        'bad-character' => $input->titles[0]->title = "illegal\0",
        'ld-lang' => $input->titles->title[0]->value->{'@language'} = 'fr',
        'ld-context' => $input->{'@context'} = 'https://example.org/foreign',
        'ld-extra' => $input->{'@graph'} = [],
        'ld-raw-attribute' => $input->publisher->gfzXml = (object) ['attributes' => (object) ['invalid' => '1']],
    };
    expect(fn () => $profile->convert(DataCiteProfile::json($input), $format, 'xml'))->toThrow(InvalidArgumentException::class);
})->with(['publisher', 'unknown', 'language', 'orphan-award', 'orphan-funder', 'double-id', 'lexical-year', 'bad-character', 'ld-lang', 'ld-context', 'ld-extra', 'ld-raw-attribute']);

it('rejects ambiguous members and conflicting alternative identifier lists', function () {
    expect(fn () => DataCiteProfile::parse('{"doi":"a","\u0064oi":"b"}'))->toThrow(InvalidArgumentException::class, 'Duplicate');
    $omitted = [];
    $ids = '{"doi":"X","alternateIdentifiers":[],"identifiers":[{"identifierType":"DOI","identifier":"Y"}]}';
    expect(fn () => ProfileMigration::import($ids, false, $omitted))->toThrow(InvalidArgumentException::class, 'disagree')
        ->and(fn () => ProfileMigration::import('{"identifiers":[{"identifierType":"DOI","identifier":"Y"}]}', false, $omitted))->toThrow(InvalidArgumentException::class, '/doi')
        ->and(fn () => ProfileMigration::export('{"titles":[{"gfzXml":{}}]}'))->toThrow(InvalidArgumentException::class, '/titles/0/gfzXml');
});

it('formats root publication years for REST and restores the v2 integer on import', function (string $number, string $expected) {
    $minimal = file_get_contents(dirname(__DIR__, 4).'/resources/data/scheme/datacite/4.7/v2/examples/minimal.json');
    $input = str_replace('"publicationYear": 2026', '"publicationYear": '.$number, $minimal);
    $envelope = ProfileMigration::export($input);
    $omitted = [];
    expect(DataCiteProfile::parse($envelope)->data->attributes->publicationYear)->toBe($expected)
        ->and(DataCiteProfile::parse(ProfileMigration::import($envelope, false, $omitted))->publicationYear)->toBe((int) $expected);
})->with([['0', '0000'], ['7.0', '0007'], ['2.024e3', '2024'], ['9999', '9999']]);

it('rejects a fractional publication year before REST formatting could truncate it', function () {
    expect(fn () => ProfileMigration::export('{"doi":"10.9999/year","publicationYear":7.5}'))
        ->toThrow(InvalidArgumentException::class, '/publicationYear');
});

it('preserves QName bindings, carriage returns and entity declarations', function () {
    $xml = dataCiteFixture('typed-entity.xml');
    $p = DataCiteProfile::installed();
    foreach (['json', 'jsonld'] as $format) {
        $restored = $p->convert($p->convert($xml, 'xml', $format), $format, 'xml');
        expect($restored)->toContain('q:value', 'urn:zz', 'NDATA png', 'A&#13;B');
    }
    expect(fn () => $p->convert(str_replace('>graphic<', '>undeclared<', $xml), 'xml', 'json'))->toThrow(InvalidArgumentException::class);
    $rebound = str_replace(['xmlns:xsi=', ' xsi:type='], ['xmlns:xsi="urn:unrelated" xmlns:typeHint=', ' typeHint:type='], $xml);
    expect($p->convert($rebound, 'xml', 'xml'))->toContain('typeHint:type="xs:ENTITY"');
});

it('distinguishes unavailable local validation dependencies from bad metadata', function () {
    expect(fn () => new DataCiteProfile(dirname(__DIR__, 4).'/resources/data/scheme/datacite/4.7/v2', __DIR__.'/missing-xsd'))->toThrow(RuntimeException::class, 'unavailable');
    $xml = '<!DOCTYPE resource SYSTEM "urn:missing">'.dataCiteFixture('minimal.xml');
    expect(fn () => DataCiteProfile::installed()->convert($xml, 'xml', 'json'))->toThrow(RuntimeException::class, 'catalog');
});

it('resolves typed and xml:id targets across open XML in every format', function (string $format) {
    $profile = DataCiteProfile::installed();
    $source = str_replace(['xmlns:xsi=', ' xsi:type='], ['xmlns:xsi="urn:unrelated" xmlns:typeHint=', ' typeHint:type='], dataCiteFixture('identity.xml'));
    $input = $profile->convert($source, 'xml', $format);
    expect(dataCiteTestTree($profile->convert($input, $format, 'xml')))->toBe(dataCiteTestTree($source));
    $duplicate = str_replace($format === 'xml' ? 'xml:id="two"' : '"xml:id": "two"', $format === 'xml' ? 'xml:id="one"' : '"xml:id": "one"', $input);
    expect($duplicate)->not->toBe($input);
    expect(fn () => $profile->convert($duplicate, $format, 'xml'))->toThrow(InvalidArgumentException::class, 'ID');
    expect(fn () => $profile->convert(str_replace('one two', 'one missing', $input), $format, 'xml'))->toThrow(InvalidArgumentException::class, 'IDREF');
})->with(['xml', 'json', 'jsonld']);

it('round trips deeply nested open content and distinguishes an exhausted processor limit', function () {
    $tree = str_repeat('<group>', 275).'leaf'.str_repeat('</group>', 275);
    $xml = str_replace('</creatorName>', '</creatorName><affiliation>'.$tree.'</affiliation>', dataCiteFixture('minimal.xml'));
    $profile = DataCiteProfile::installed();
    $json = $profile->convert($xml, 'xml', 'json');
    $ld = $profile->convert($json, 'json', 'jsonld');
    expect($profile->convert($ld, 'jsonld', 'xml'))->toContain($tree);
    expect(fn () => $profile->convert('<!DOCTYPE resource []>'.$xml, 'xml', 'json'))->toThrow(RuntimeException::class, 'XML processor limit');
});

it('uses the same finite nesting boundary for reading and writing profile JSON', function () {
    $depth = DataCiteProfile::MAX_JSON_DEPTH;
    $input = str_repeat('{"value":', $depth).'0'.str_repeat('}', $depth);
    $atLimit = DataCiteProfile::parse($input);
    expect(DataCiteProfile::parse(DataCiteProfile::json($atLimit)))->toBeInstanceOf(stdClass::class);
    expect(fn () => DataCiteProfile::parse('{"value":'.$input.'}'))->toThrow(InvalidArgumentException::class, 'depth')
        ->and(fn () => DataCiteProfile::json((object) ['value' => $atLimit]))->toThrow(RuntimeException::class, 'depth');
});

it('round trips compact open content at the JSON nesting limit and reports oversized output', function () {
    // A compact creator affiliation uses eight containers above its XML nodes.
    $levels = intdiv(DataCiteProfile::MAX_JSON_DEPTH - 8, 2);
    $tree = str_repeat('<group>', $levels).'leaf'.str_repeat('</group>', $levels);
    $xml = str_replace('</creatorName>', '</creatorName><affiliation>'.$tree.'</affiliation>', dataCiteFixture('minimal.xml'));
    $profile = DataCiteProfile::installed();
    $compact = $profile->convert($xml, 'xml', 'jsonld');
    expect($profile->convert($compact, 'jsonld', 'xml'))->toContain($tree);
    expect(fn () => $profile->expanded($compact))->toThrow(RuntimeException::class, 'depth');
    $deeper = str_replace('leaf', '<group>leaf</group>', $xml);
    expect(fn () => $profile->convert($deeper, 'xml', 'jsonld'))->toThrow(RuntimeException::class, 'depth');
});

it('retains the lexical form of float boundaries, open XML and ordered polygons', function () {
    $profile = DataCiteProfile::installed();
    $base = dataCiteFixture('minimal.xml');
    foreach (['-0', '-0.0000', '+5e-45', ' 180.000001 ', '-179.99999'] as $longitude) {
        $point = '<polygonPoint><pointLongitude>'.$longitude.'</pointLongitude><pointLatitude>90</pointLatitude></polygonPoint>';
        $polygon = '<geoLocationPolygon>'.str_repeat($point, 4).'</geoLocationPolygon>';
        $extra = '<geoLocations><geoLocation>'.$polygon.'<geoLocationPlace/>'.$polygon.'</geoLocation></geoLocations>';
        $xml = str_replace('</resource>', $extra.'</resource>', $base);
        $json = $profile->convert($xml, 'xml', 'json');
        expect(DataCiteProfile::parse($json)->geoLocations[0]->gfzXml->geoChildren)->toHaveCount(3);
        $output = $profile->convert($profile->convert($json, 'json', 'jsonld'), 'jsonld', 'xml');
        expect(dataCiteTestTree($output))->toBe(dataCiteTestTree($xml));
    }
    $invalid = str_replace('polygonPoint>', 'inPolygonPoint>', $polygon);
    expect(fn () => $profile->convert(str_replace($polygon, $invalid, $xml), 'xml', 'json'))->toThrow(InvalidArgumentException::class);
});

it('executes the published validator without the application or network', function () {
    $zip = new ZipArchive;
    $dir = sys_get_temp_dir().'/datacite-profile-'.bin2hex(random_bytes(5));
    $archive = dirname(__DIR__, 4).'/resources/data/scheme/datacite/4.7/v2/datacite-4.7-v2.zip';
    expect($zip->open($archive))->toBeTrue();
    try {
        $zip->extractTo($dir);
        $zip->close();
        $root = dirname(__DIR__, 4);
        foreach (glob($root.'/app/Support/DataCite/Profile/*.php') as $source) {
            expect(hash_file('sha256', $dir.'/src/'.basename($source)))->toBe(hash_file('sha256', $source));
        }
        expect(hash_file('sha256', $dir.'/validate.php'))->toBe(hash_file('sha256', $root.'/packages/datacite-profile/validate.php'));
        $depth = DataCiteProfile::MAX_JSON_DEPTH;
        $overLimit = '{"value":'.str_repeat('[', $depth).'0'.str_repeat(']', $depth).'}';
        foreach (['json', 'jsonld'] as $format) {
            $run = new Process([PHP_BINARY, '-d', 'memory_limit=2G', 'validate.php', 'validate', $format, '-'], $dir);
            $run->setInput($overLimit);
            expect($run->run())->toBe(1)->and($run->getErrorOutput())->toContain('depth');
        }
        foreach ([['xml', 'full.xml', 0], ['json', 'full.json', 0], ['jsonld', 'full.jsonld', 0], ['json', 'invalid-publisher.json', 1]] as [$format, $file, $status]) {
            $run = new Process([PHP_BINARY, '-d', 'memory_limit=2G', 'validate.php', 'validate', $format, 'examples/'.$file], $dir);
            expect($run->run())->toBe($status, $run->getErrorOutput());
        }
        foreach (['v1' => 'legacy-compact.jsonld', 'rest' => 'api-full-detailed.json'] as $input => $file) {
            $run = new Process([PHP_BINARY, '-d', 'memory_limit=2G', 'validate.php', 'convert', $input, 'json', '-'], $dir);
            $run->setInput(dataCiteFixture($file));
            expect($run->run())->toBe(0, $run->getErrorOutput());
            expect(DataCiteProfile::parse($run->getOutput())->doi)->toBe($input === 'v1' ? '10.9999/prior' : '10.82433/b09z-4k37');
        }
        $profile = DataCiteProfile::parse(file_get_contents($dir.'/examples/minimal.json'));
        $profile->publicationYear = 7;
        $profile->relatedItems = [(object) [
            'relatedItemType' => 'Dataset', 'relationType' => 'HasMetadata',
            'relatedItemIdentifier' => (object) [
                'relatedItemIdentifier' => 'https://example.org/item', 'relatedItemIdentifierType' => 'URL',
                'schemeURI' => 'https://example.org/scheme',
            ],
        ]];
        $toRest = new Process([PHP_BINARY, '-d', 'memory_limit=2G', 'validate.php', 'convert', 'json', 'rest', '-'], $dir);
        $toRest->setInput(DataCiteProfile::json($profile));
        expect($toRest->run())->toBe(0, $toRest->getErrorOutput());
        $attributes = DataCiteProfile::parse($toRest->getOutput())->data->attributes;
        $identifier = $attributes->relatedItems[0]->relatedItemIdentifier;
        expect($attributes->publicationYear)->toBe('0007')
            ->and($identifier->schemeUri)->toBe('https://example.org/scheme')->and(property_exists($identifier, 'schemeURI'))->toBeFalse();
        $fromRest = new Process([PHP_BINARY, '-d', 'memory_limit=2G', 'validate.php', 'convert', 'rest', 'json', '-'], $dir);
        $fromRest->setInput($toRest->getOutput());
        expect($fromRest->run())->toBe(0, $fromRest->getErrorOutput())
            ->and(DataCiteProfile::canonical(DataCiteProfile::parse($fromRest->getOutput())))->toBe(DataCiteProfile::canonical($profile));

        unlink($dir.'/xsd/include/xml.xsd');
        $run = new Process([PHP_BINARY, '-d', 'memory_limit=2G', 'validate.php', 'validate', 'xml', 'examples/minimal.xml'], $dir);
        expect($run->run())->toBe(2);
        file_put_contents($dir.'/manifest.json', '{');
        expect($run->run())->toBe(2);
        expect($run->getErrorOutput())->toContain('validation manifest');
    } finally {
        (new Filesystem)->deleteDirectory($dir);
    }
});

it('migrates a fixed v1 compact document and keeps a modern alternative DOI distinct', function () {
    $omitted = [];
    $migrated = ProfileMigration::import(dataCiteFixture('legacy-compact.jsonld'), true, $omitted);
    $p = DataCiteProfile::installed();
    $a = DataCiteProfile::parse($p->convert($migrated, 'json', 'json'));
    expect($a->doi)->toBe('10.9999/prior')->and(isset($a->alternateIdentifiers))->toBeFalse();
    unset($a->{'$schema'});
    $a->identifiers = [(object) ['identifier' => '10.9999/alternate', 'identifierType' => 'DOI']];
    $a = DataCiteProfile::parse($p->convert(ProfileMigration::import(DataCiteProfile::json($a), false, $omitted), 'json', 'json'));
    expect($a->doi)->toBe('10.9999/prior')->and($a->alternateIdentifiers[0]->alternateIdentifier)->toBe('10.9999/alternate');
});
