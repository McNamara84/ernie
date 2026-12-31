<?php

declare(strict_types=1);

use App\Console\Commands\GetChronostratTimescale;
use App\Services\SubjectHierarchy\SubjectHierarchyCacheService;
use App\Services\SubjectHierarchy\SubjectHierarchyVocabularyService;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;

covers(GetChronostratTimescale::class);

// =========================================================================
// handle() – success & failure paths
// =========================================================================

describe('handle', function (): void {
    it('fetches, parses, and stores chronostrat data on success', function (): void {
        Storage::fake('local');

        $page0Items = [
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/Phanerozoic',
                'prefLabel' => ['_value' => 'Phanerozoic', '_lang' => 'en'],
                'broader' => [],
                'notation' => 'a1.1',
            ],
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/Mesozoic',
                'prefLabel' => ['_value' => 'Mesozoic', '_lang' => 'en'],
                'broader' => 'http://resource.geosciml.org/classifier/ics/ischart/Phanerozoic',
                'notation' => 'a1.1.2',
            ],
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/Jurassic',
                'prefLabel' => ['_value' => 'Jurassic', '_lang' => 'en'],
                'broader' => 'http://resource.geosciml.org/classifier/ics/ischart/Mesozoic',
                'notation' => 'a1.1.2.2',
            ],
            // Boundary concept – should be filtered out
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/BaseJurassic',
                'prefLabel' => ['_value' => 'Base of Jurassic', '_lang' => 'en'],
                'broader' => 'http://resource.geosciml.org/classifier/ics/ischart/Jurassic',
            ],
            // GSSP concept – should be filtered out
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/GSSPJurassic',
                'prefLabel' => ['_value' => 'GSSP for Base of Jurassic', '_lang' => 'en'],
                'broader' => 'http://resource.geosciml.org/classifier/ics/ischart/Jurassic',
            ],
            // Stratotype Point concept – should be filtered out
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/StratotypePointBaseJurassic',
                'prefLabel' => ['_value' => 'Stratotype Point Base of Jurassic', '_lang' => 'en'],
                'broader' => 'http://resource.geosciml.org/classifier/ics/ischart/Jurassic',
            ],
            // Not a time unit – should not appear next to the eons
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/Present',
                'prefLabel' => ['_value' => 'The Present', '_lang' => 'en'],
            ],
        ];

        Http::fake([
            'vocabs.ardc.edu.au/*_page=0*' => Http::response([
                'result' => [
                    'items' => $page0Items,
                    // No 'next' key → single page
                ],
            ], 200),
        ]);

        $this->artisan('get-chronostrat-timescale')
            ->assertExitCode(0);

        Storage::assertExists('chronostrat-timescale.json');

        $json = json_decode(Storage::get('chronostrat-timescale.json'), true);

        expect($json)->toHaveKeys(['lastUpdated', 'data'])
            // Root should be Phanerozoic only (3 interval concepts, boundaries filtered)
            ->and($json['data'])->toHaveCount(1)
            ->and($json['data'][0]['text'])->toBe('Phanerozoic')
            ->and($json['data'][0]['scheme'])->toBe('International Chronostratigraphic Chart')
            ->and($json['data'][0]['children'])->toHaveCount(1)
            ->and($json['data'][0]['children'][0]['text'])->toBe('Mesozoic')
            ->and($json['data'][0]['children'][0]['children'])->toHaveCount(1)
            ->and($json['data'][0]['children'][0]['children'][0]['text'])->toBe('Jurassic')
            // Boundary concepts should NOT appear as children of Jurassic
            ->and($json['data'][0]['children'][0]['children'][0]['children'])->toBeEmpty();
    });

    it('handles multi-page responses', function (): void {
        Storage::fake('local');

        // Page 0: 200 items (triggers next page fetch)
        $page0Items = array_map(fn (int $i) => [
            '_about' => "http://resource.geosciml.org/classifier/ics/ischart/Concept{$i}",
            'prefLabel' => ['_value' => "Concept {$i}", '_lang' => 'en'],
            'broader' => [],
            'notation' => "a{$i}",
        ], range(1, 200));

        // Page 1: final page with 1 item
        $page1Items = [
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/Concept201',
                'prefLabel' => ['_value' => 'Concept 201', '_lang' => 'en'],
                'broader' => [],
                'notation' => 'a201',
            ],
        ];

        Http::fake([
            'vocabs.ardc.edu.au/*_page=0*' => Http::response([
                'result' => [
                    'items' => $page0Items,
                    'next' => 'http://vocabs.ardc.edu.au/...?_page=1',
                ],
            ], 200),
            'vocabs.ardc.edu.au/*_page=1*' => Http::response([
                'result' => [
                    'items' => $page1Items,
                ],
            ], 200),
        ]);

        $this->artisan('get-chronostrat-timescale')
            ->assertExitCode(0);

        Storage::assertExists('chronostrat-timescale.json');

        $json = json_decode(Storage::get('chronostrat-timescale.json'), true);

        // All 201 concepts should be present as root nodes (no parent relationships)
        expect($json['data'])->toHaveCount(201);
    });

    it('returns failure exit code on API error', function (): void {
        Http::fake([
            'vocabs.ardc.edu.au/*' => Http::response('Server Error', 500),
        ]);

        $this->artisan('get-chronostrat-timescale')
            ->assertExitCode(1);
    });

    it('returns failure on invalid API response format', function (): void {
        Http::fake([
            'vocabs.ardc.edu.au/*' => Http::response('<html>Gateway Timeout</html>', 200, [
                'Content-Type' => 'text/html',
            ]),
        ]);

        $this->artisan('get-chronostrat-timescale')
            ->assertExitCode(1);
    });

    it('filters out concepts without English labels', function (): void {
        Storage::fake('local');

        $items = [
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/Cambrian',
                'prefLabel' => ['_value' => 'Cambrian', '_lang' => 'en'],
                'broader' => [],
                'notation' => 'a1.1.3.6',
            ],
            // French-only label – should be filtered out
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/Ordovicien',
                'prefLabel' => ['_value' => 'Ordovicien', '_lang' => 'fr'],
                'broader' => [],
                'notation' => 'a1.1.3.5',
            ],
        ];

        Http::fake([
            'vocabs.ardc.edu.au/*' => Http::response([
                'result' => ['items' => $items],
            ], 200),
        ]);

        $this->artisan('get-chronostrat-timescale')
            ->assertExitCode(0);

        $json = json_decode(Storage::get('chronostrat-timescale.json'), true);

        expect($json['data'])->toHaveCount(1)
            ->and($json['data'][0]['text'])->toBe('Cambrian');
    });

    it('returns failure and keeps the previous readable snapshot when replacing the editor cache fails', function (bool $throws): void {
        Storage::fake('local');
        $concept = static fn (string $label): array => [
            '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/'.$label,
            'prefLabel' => ['_value' => $label, '_lang' => 'en'], 'broader' => [], 'notation' => 'a1',
        ];
        Http::fake([
            'vocabs.ardc.edu.au/*' => Http::sequence()
                ->push(['result' => ['items' => [$concept('Cambrian')]]])
                ->push(['result' => ['items' => [$concept('Triassic')]]]),
        ]);
        $this->artisan('get-chronostrat-timescale')->assertExitCode(0);
        $file = 'chronostrat-timescale.json';
        $cache = new SubjectHierarchyCacheService;
        $before = $cache->readSnapshot($file);
        $disk = Storage::disk('local');
        $manager = Storage::getFacadeRoot();
        $proxy = Mockery::mock($manager);
        $proxy->shouldReceive('move')->andReturnUsing(function (string $source, string $target) use ($disk, $file, $throws): bool {
            if ($target === $file && str_ends_with($source, '.tmp')) {
                if ($throws) {
                    throw new RuntimeException('Editor cache move failed.');
                }

                return false;
            }

            return $disk->move($source, $target);
        });
        Storage::swap($proxy);
        try {
            $this->artisan('get-chronostrat-timescale')->assertExitCode(1);
        } finally {
            Storage::swap($manager);
        }
        expect($cache->readSnapshot($file))->toBe($before)
            ->and(app(SubjectHierarchyVocabularyService::class)->graph('International Chronostratigraphic Chart')
                ->concept('http://resource.geosciml.org/classifier/ics/ischart/Cambrian')['label'])->toBe('Cambrian');
    })->with([true, false]);

    it('rejects an incomplete hierarchy and preserves the previous cache', function (): void {
        Storage::fake('local');
        Storage::put('chronostrat-timescale.json', '{"data":[],"lastUpdated":"previous"}');

        $items = [
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/Triassic',
                'prefLabel' => ['_value' => 'Triassic', '_lang' => 'en'],
                // A missing source parent cannot establish a complete hierarchy.
                'broader' => 'http://resource.geosciml.org/classifier/ics/ischart/NotInDataset',
                'notation' => 'a1.1.2.3',
            ],
            [
                '_about' => 'http://resource.geosciml.org/classifier/ics/ischart/Cretaceous',
                'prefLabel' => ['_value' => 'Cretaceous', '_lang' => 'en'],
                'broader' => [],
                'notation' => 'a1.1.2.1',
            ],
        ];

        Http::fake([
            'vocabs.ardc.edu.au/*' => Http::response([
                'result' => ['items' => $items],
            ], 200),
        ]);

        $this->artisan('get-chronostrat-timescale')->assertExitCode(1);
        expect(Storage::get('chronostrat-timescale.json'))->toBe('{"data":[],"lastUpdated":"previous"}')
            ->and(Storage::exists('subject-hierarchies/chronostrat-timescale.json'))->toBeFalse();
    });
});
