<?php

declare(strict_types=1);

use App\Console\Commands\GenerateWayfinderDefinitions;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\Str;

covers(GenerateWayfinderDefinitions::class);

it('generates browser paths without using the forced runtime origin', function (): void {
    $output = sys_get_temp_dir().'/ernie-wayfinder-'.Str::uuid();
    URL::useOrigin('https://stage.example.test');
    URL::forceScheme('https');
    Route::domain('explicit.example.test')->get('/wayfinder-probe', static fn () => 'ok')->name('wayfinderProbe');

    try {
        $this->artisan('ernie:wayfinder-generate', ['--path' => $output])->assertSuccessful();

        $actions = File::get($output.'/actions/App/Http/Controllers/Auth/AuthenticatedSessionController.ts');
        $routes = File::get($output.'/routes/index.ts');

        expect($actions)->toContain("url: '/login'")->not->toContain('stage.example.test');
        expect($routes)->toContain('https://explicit.example.test/wayfinder-probe');
        expect(route('login'))->toBe('https://stage.example.test/login');
    } finally {
        URL::useOrigin(null);
        URL::forceScheme(null);
        File::deleteDirectory($output);
    }
});
