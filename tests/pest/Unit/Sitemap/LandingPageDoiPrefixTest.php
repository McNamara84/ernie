<?php

declare(strict_types=1);

use App\Support\LandingPageDoiPrefix;

it('accepts the DOI addresses that the landing page controller serves', function (string $doi): void {
    expect(LandingPageDoiPrefix::isValid($doi))->toBeTrue();
})->with([
    '10.5880/GFZ.1.2.2024.001',
    '10.5880/test.data/subset',
    '10.60510/ICDP5054EHW1001',
    '10.5880/igets.bu.l1_001-a',
]);

it('rejects the DOI addresses that the landing page controller answers with 404', function (string $doi): void {
    expect(LandingPageDoiPrefix::isValid($doi))->toBeFalse();
})->with([
    'consecutive slashes' => '10.5880//test',
    'dot segment' => '10.5880/./test',
    'segment starting with a dot' => '10.5880/.test',
    'dot before a slash' => '10.5880/test./more',
    'trailing slash' => '10.5880/test/',
    'missing suffix' => '10.5880',
    'other prefix' => '11.5880/test',
    'space' => '10.5880/with space',
    'empty' => '',
]);

it('reports only slash and dot boundaries as malformed', function (): void {
    expect(LandingPageDoiPrefix::hasMalformedBoundary('10.5880//test'))->toBeTrue()
        ->and(LandingPageDoiPrefix::hasMalformedBoundary('10.5880/test./x'))->toBeTrue()
        ->and(LandingPageDoiPrefix::hasMalformedBoundary('10.5880/test/'))->toBeFalse();
});
