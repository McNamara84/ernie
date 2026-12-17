<?php

declare(strict_types=1);

use App\Support\DataCite\Profile\DataCiteProfile;

require dirname(__DIR__).'/vendor/autoload.php';

$root = dirname(__DIR__);
$profile = DataCiteProfile::installed();
$fixtures = $root.'/tests/pest/Fixtures/DataCiteProfile';
$destination = $root.'/resources/data/scheme/datacite/4.7/v2/examples';
if (! is_dir($destination)) {
    mkdir($destination, 0755, true);
}
foreach (['minimal' => 'minimal', 'full' => 'release-full', 'extended' => 'extended'] as $name => $fixture) {
    $xml = file_get_contents($fixtures.'/'.$fixture.'.xml');
    file_put_contents($destination.'/'.$name.'.xml', $xml);
    foreach (['json', 'jsonld'] as $format) {
        $encoded = $profile->convert($xml, 'xml', $format);
        $decoded = $profile->convert($encoded, $format, 'xml');
        $roundtrip = $profile->convert($decoded, 'xml', $format);
        if (DataCiteProfile::canonical(DataCiteProfile::parse($roundtrip)) !== DataCiteProfile::canonical(DataCiteProfile::parse($encoded))) {
            throw new RuntimeException('Failed round trip for '.$fixture.' in '.$format);
        }
        file_put_contents($destination.'/'.$name.'.'.$format, $encoded);
    }
}
$invalid = DataCiteProfile::parse((string) file_get_contents($destination.'/minimal.json'));
$invalid->publisher->name = '';
file_put_contents($destination.'/invalid-publisher.json', DataCiteProfile::json($invalid));
file_put_contents($destination.'/extended.expanded.jsonld', $profile->expanded((string) file_get_contents($destination.'/extended.jsonld')));
