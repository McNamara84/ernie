<?php

declare(strict_types=1);

use App\Support\DataCite\Profile\DataCiteProfile;
use App\Support\DataCite\Profile\ProfileMigration;

// The published archive includes the exact same sources and locked Opis libraries.
if (is_file(__DIR__.'/xsd/metadata.xsd')) {
    spl_autoload_register(static function (string $class): void {
        $libraries = [
            'App\\Support\\DataCite\\Profile\\' => 'src',
            'App\\Services\\' => 'legacy/Services',
            'App\\Exceptions\\' => 'legacy/Exceptions',
            'Opis\\JsonSchema\\' => 'vendor/opis/json-schema/src',
            'Opis\\Uri\\' => 'vendor/opis/uri/src',
            'Opis\\String\\' => 'vendor/opis/string/src',
        ];
        foreach ($libraries as $prefix => $dir) {
            if (str_starts_with($class, $prefix)) {
                $file = __DIR__.'/'.$dir.'/'.str_replace('\\', '/', substr($class, strlen($prefix))).'.php';
                if (is_file($file)) {
                    require $file;
                }

                return;
            }
        }
    });
    $schemas = __DIR__;
    $xsd = __DIR__.'/xsd';
} else {
    $root = dirname(__DIR__, 2);
    require $root.'/vendor/autoload.php';
    $schemas = $root.'/resources/data/scheme/datacite/4.7/v2';
    $xsd = $root.'/resources/data/scheme/datacite-4.7';
}

try {
    $command = $argv[1] ?? '';
    $from = $argv[2] ?? '';
    $to = $command === 'convert' ? ($argv[3] ?? '') : $from;
    $path = $argv[$command === 'convert' ? 4 : 3] ?? '-';
    if (! in_array($command, ['validate', 'convert', 'expand'], true)) {
        throw new RuntimeException("Usage: php validate.php validate FORMAT FILE\n       php validate.php convert FROM TO FILE\n       php validate.php expand jsonld FILE\nFormats: xml, json, jsonld. Conversion also accepts rest and v1 input, and rest output. Use - for stdin.");
    }
    $input = file_get_contents($path === '-' ? 'php://stdin' : $path);
    if ($input === false) {
        throw new RuntimeException('Could not read the input file.');
    }
    $catalog = [];
    if (($catalogFile = getenv('DATACITE_ENTITY_CATALOG')) !== false && $catalogFile !== '') {
        $catalog = (array) DataCiteProfile::parse((string) file_get_contents($catalogFile));
        foreach ($catalog as $local) {
            if (! is_string($local) || str_contains($local, '://') || ! is_file($local)) {
                throw new RuntimeException('Each catalog value must name a local file');
            }
        }
    }
    $profile = new DataCiteProfile($schemas, $xsd, $catalog);
    if ($command === 'expand') {
        if ($from !== 'jsonld') {
            throw new InvalidArgumentException('Expansion requires compact jsonld');
        }
        echo $profile->expanded($input);
        exit(0);
    }
    if ($command === 'convert' && in_array($from, ['rest', 'v1'], true)) {
        $omitted = [];
        $input = ProfileMigration::import($input, $from === 'v1', $omitted);
        if ($omitted !== []) {
            fwrite(STDERR, 'API-only fields: '.implode(', ', $omitted)."\n");
        }
        $from = 'json';
    }
    $result = $profile->convert($input, $from, $to === 'rest' ? 'json' : $to);
    if ($to === 'rest') {
        $omitted = [];
        $result = ProfileMigration::export($result, $omitted);
        if ($omitted !== []) {
            fwrite(STDERR, implode(', ', $omitted)."\n");
        }
    }
    echo $command === 'convert' ? $result : "Valid DataCite 4.7 (XSD profile, v2)\n";
} catch (InvalidArgumentException $exception) {
    fwrite(STDERR, $exception->getMessage()."\n");
    exit(1);
} catch (Throwable $exception) {
    fwrite(STDERR, 'Could not complete validation: '.$exception->getMessage()."\n");
    exit(2);
}
