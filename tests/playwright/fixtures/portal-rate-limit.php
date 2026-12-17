<?php

declare(strict_types=1);

use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Title;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

if (DB::connection()->getDatabaseName() !== 'portal_rate_limit_test' || Resource::exists()) {
    throw new RuntimeException('This fixture requires an empty, isolated portal_rate_limit_test database.');
}

Model::withoutEvents(fn () => DB::transaction(function () {
    foreach (['doi' => ['dataset', 'Dataset'], 'igsn' => ['physical-object', 'PhysicalObject']] as $scope => [$slug, $name]) {
        $type = ResourceType::firstOrCreate(['slug' => $slug], ['name' => $name, 'is_active' => true]);
        for ($i = 1; $i <= 240; $i++) {
            $doi = sprintf('10.9999/portal.fixture.%s.%03d', $scope, $i);
            $resource = Resource::factory()->withDoi($doi)->withPublicationYear(2026)->create(['resource_type_id' => $type->id]);
            $title = sprintf('%s %s %03d', $i % 2 === 0 ? 'Basalt' : 'Granite', strtoupper($scope), $i);
            Title::factory()->for($resource)->create(['value' => $title]);
            LandingPage::factory()->for($resource)->published()->withDoi($doi)->create([
                'slug' => $scope.'-'.$i,
                'published_at' => now()->startOfYear()->addMinutes($i),
            ]);
        }
    }
}));
