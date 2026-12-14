<?php

declare(strict_types=1);

use App\Jobs\ProcessIgsnCsvImport;
use Symfony\Component\Yaml\Yaml;

it('gives IGSN imports one bounded database consumer sharing the private upload volume', function (string $file): void {
    $services = Yaml::parseFile(base_path($file))['services'];
    $worker = $services['igsn-import-queue'];
    $name = '${IGSN_IMPORT_QUEUE:-'.ProcessIgsnCsvImport::QUEUE.'}';
    expect($worker['command'])->toContain('queue:work database --queue='.$name, '--tries=3', '--timeout='.ProcessIgsnCsvImport::MAX_TIMEOUT)
        ->and($worker['cpus'])->toBe('${IGSN_IMPORT_WORKER_CPUS:-0.5}')
        ->and($worker['environment'])->toContain('IGSN_IMPORT_SQL_BUDGET_MS=${IGSN_IMPORT_SQL_BUDGET_MS:-1500}')
        ->and($worker['stop_grace_period'])->toBe('75s')
        ->and($worker)->not->toHaveKey('profiles')
        ->and($worker['volumes'])->toBe($services['queue']['volumes'])
        ->and($worker['environment'])->toBe($services['queue']['environment'])
        ->and($services['queue']['command'])->not->toContain('IGSN_IMPORT_QUEUE', 'igsn-imports');
    foreach (['app', 'igsn-import-queue', 'scheduler'] as $service) {
        expect($services[$service]['environment'])->toContain('IGSN_IMPORT_QUEUE='.$name);
    }
})->with(['docker-compose.dev.yml', 'docker-compose.stage.yml', 'docker-compose.prod.yml']);
