<?php

declare(strict_types=1);

use Symfony\Component\Yaml\Yaml;

it('passes the public list and auxiliary limits to the web application', function (string $file) {
    $app = Yaml::parseFile(base_path($file))['services']['app'];

    expect($app['environment'])
        ->toContain('BOT_PROTECTION_PUBLIC_PORTAL_PER_MINUTE=${BOT_PROTECTION_PUBLIC_PORTAL_PER_MINUTE:-90}')
        ->toContain('BOT_PROTECTION_PUBLIC_PORTAL_AUX_PER_MINUTE=${BOT_PROTECTION_PUBLIC_PORTAL_AUX_PER_MINUTE:-20}');
})->with(['docker-compose.dev.yml', 'docker-compose.stage.yml', 'docker-compose.prod.yml']);
