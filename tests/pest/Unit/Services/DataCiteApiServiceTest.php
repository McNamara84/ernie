<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use App\Services\DataCiteApiService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

covers(DataCiteApiService::class);

beforeEach(function (): void {
    // Use array driver so each test starts with a clean, isolated cache
    // and avoids interfering with other parallel test workers.
    $this->previousCacheDriver = Config::get('cache.default');
    Config::set('cache.default', 'array');
    $this->service = new DataCiteApiService;
});

afterEach(function (): void {
    Config::set('cache.default', $this->previousCacheDriver);
});

// =========================================================================
// normalizeDoi
// =========================================================================

describe('normalizeDoi', function (): void {
    it('returns lowercase DOI without prefix', function (): void {
        expect($this->service->normalizeDoi('10.5880/TEST.2024.001'))
            ->toBe('10.5880/test.2024.001');
    });

    it('strips https://doi.org/ prefix', function (): void {
        expect($this->service->normalizeDoi('https://doi.org/10.5880/test'))
            ->toBe('10.5880/test');
    });

    it('strips http://doi.org/ prefix', function (): void {
        expect($this->service->normalizeDoi('http://doi.org/10.5880/test'))
            ->toBe('10.5880/test');
    });

    it('strips https://dx.doi.org/ prefix', function (): void {
        expect($this->service->normalizeDoi('https://dx.doi.org/10.5880/test'))
            ->toBe('10.5880/test');
    });

    it('strips prefix case-insensitively', function (): void {
        expect($this->service->normalizeDoi('HTTPS://DOI.ORG/10.5880/Test'))
            ->toBe('10.5880/test');
    });

    it('trims whitespace', function (): void {
        expect($this->service->normalizeDoi('  10.5880/test  '))
            ->toBe('10.5880/test');
    });

    it('returns null for empty string', function (): void {
        expect($this->service->normalizeDoi(''))->toBeNull();
        expect($this->service->normalizeDoi('   '))->toBeNull();
    });

    it('returns null for resolver URL only', function (): void {
        expect($this->service->normalizeDoi('https://doi.org/'))->toBeNull();
        expect($this->service->normalizeDoi('https://doi.org'))->toBeNull();
    });
});

// =========================================================================
// getMetadata
// =========================================================================

describe('getMetadata', function (): void {
    it('returns metadata for a valid DOI', function (): void {
        Http::fake([
            'doi.org/*' => Http::response([
                'DOI' => '10.5880/test.2024.001',
                'title' => 'Test Dataset',
                'publisher' => 'GFZ',
            ]),
        ]);

        $result = $this->service->getMetadata('10.5880/test.2024.001');

        expect($result)->toBeArray()
            ->and($result['DOI'])->toBe('10.5880/test.2024.001')
            ->and($result['title'])->toBe('Test Dataset');
    });

    it('strips https://doi.org/ prefix before resolving', function (): void {
        Http::fake([
            'doi.org/10.5880/test*' => Http::response(['DOI' => '10.5880/test.2024.001']),
        ]);

        $result = $this->service->getMetadata('https://doi.org/10.5880/test.2024.001');

        expect($result)->toBeArray();
        Http::assertSent(fn ($request) => str_contains($request->url(), 'doi.org/10.5880/test'));
    });

    it('strips http://doi.org/ prefix before resolving', function (): void {
        Http::fake([
            'doi.org/10.5880/test*' => Http::response(['DOI' => '10.5880/test.2024.001']),
        ]);

        $result = $this->service->getMetadata('http://doi.org/10.5880/test.2024.001');

        expect($result)->toBeArray();
    });

    it('strips https://dx.doi.org/ prefix before resolving', function (): void {
        Http::fake([
            'doi.org/10.5880/test*' => Http::response(['DOI' => '10.5880/test.2024.001']),
        ]);

        $result = $this->service->getMetadata('https://dx.doi.org/10.5880/test.2024.001');

        expect($result)->toBeArray();
        Http::assertSent(fn ($request) => str_contains($request->url(), 'doi.org/10.5880/test'));
    });

    it('strips http://dx.doi.org/ prefix before resolving', function (): void {
        Http::fake([
            'doi.org/10.5880/test*' => Http::response(['DOI' => '10.5880/test.2024.001']),
        ]);

        $result = $this->service->getMetadata('http://dx.doi.org/10.5880/test.2024.001');

        expect($result)->toBeArray();
        Http::assertSent(fn ($request) => str_contains($request->url(), 'doi.org/10.5880/test'));
    });

    it('trims whitespace from DOI before resolving', function (): void {
        Http::fake([
            'doi.org/10.5880/test*' => Http::response(['DOI' => '10.5880/test.2024.001']),
        ]);

        $result = $this->service->getMetadata('  10.5880/test.2024.001  ');

        expect($result)->toBeArray();
        Http::assertSent(fn ($request) => str_contains($request->url(), 'doi.org/10.5880/test'));
    });

    it('returns null for empty DOI without calling API', function (): void {
        Http::fake();

        expect($this->service->getMetadata(''))->toBeNull();
        expect($this->service->getMetadata('   '))->toBeNull();
        expect($this->service->getMetadata('https://doi.org/'))->toBeNull();
        expect($this->service->getMetadata('https://doi.org'))->toBeNull();

        Http::assertNothingSent();
    });

    it('strips resolver prefix case-insensitively', function (): void {
        Http::fake([
            'doi.org/10.5880/test*' => Http::response(['DOI' => '10.5880/test.2024.001']),
        ]);

        $result = $this->service->getMetadata('HTTPS://DOI.ORG/10.5880/test.2024.001');

        expect($result)->toBeArray();
        Http::assertSent(fn ($request) => str_contains($request->url(), 'doi.org/10.5880/test'));
    });

    it('normalizes DOI casing for consistent cache keys', function (): void {
        Http::fake([
            'doi.org/10.5880/test*' => Http::response(['DOI' => '10.5880/TEST.2024.CASE']),
        ]);

        $result = $this->service->getMetadata('10.5880/TEST.2024.CASE');

        expect($result)->toBeArray();
        // Requesting the same DOI in different casing should use cache, not trigger a second request
        $this->service->getMetadata('10.5880/test.2024.case');
        Http::assertSentCount(1);
    });

    it('returns null for 404 response', function (): void {
        Http::fake([
            'doi.org/*' => Http::response('Not Found', 404),
        ]);

        $result = $this->service->getMetadata('10.5880/nonexistent');

        expect($result)->toBeNull();
    });

    it('returns null for server error responses', function (): void {
        Http::fake([
            'doi.org/*' => Http::response('Server Error', 500),
        ]);

        $result = $this->service->getMetadata('10.5880/test.2024.001');

        expect($result)->toBeNull();
    });

    it('returns null on HTTP exception', function (): void {
        Http::fake([
            'doi.org/*' => fn () => throw new Exception('Connection timeout'),
        ]);

        $result = $this->service->getMetadata('10.5880/test.2024.001');

        expect($result)->toBeNull();
    });

    it('returns null when doi.org responds successfully without JSON metadata', function (): void {
        Http::fake([
            'doi.org/*' => Http::response('', 200, ['Content-Type' => 'text/html']),
        ]);

        $result = $this->service->getMetadata('10.5880/non-json-response');

        expect($result)->toBeNull();
    });

    it('logs an excerpt and content type for non-JSON DOI responses', function (): void {
        Log::spy();

        $body = str_repeat('x', 1100);

        Http::fake([
            'doi.org/*' => Http::response($body, 200, ['Content-Type' => 'text/html; charset=UTF-8']),
        ]);

        $result = $this->service->getMetadata('10.5880/non-json-response-with-large-body');

        expect($result)->toBeNull();

        Log::shouldHaveReceived('warning')
            ->withArgs(fn (string $message, array $context): bool => str_contains($message, 'non-JSON metadata')
                && $context['status'] === 200
                && $context['content_type'] === 'text/html; charset=UTF-8'
                && $context['body_excerpt'] === substr($body, 0, 1000)
                && $context['body_truncated'] === true
                && ! array_key_exists('body', $context))
            ->once();
    });
});

// =========================================================================
// getMetadataBatch
// =========================================================================

describe('getMetadataBatch', function (): void {
    it('normalizes and deduplicates DOIs before fetching them in bounded chunks', function (): void {
        Http::fake(fn ($request) => Http::response([
            'DOI' => str_replace('https://doi.org/', '', $request->url()),
            'title' => 'Batch fixture',
        ]));

        $results = $this->service->getMetadataBatch([
            '10.5880/BATCH.ONE',
            'https://doi.org/10.5880/batch.one',
            ' 10.5880/batch.two ',
            '',
        ], concurrency: 1, timeoutSeconds: 1, attempts: 1, retryDelayMs: 0);

        expect(array_keys($results))->toBe([
            '10.5880/batch.one',
            '10.5880/batch.two',
        ])
            ->and($results['10.5880/batch.one']['status'])->toBe('resolved')
            ->and($results['10.5880/batch.two']['status'])->toBe('resolved');

        Http::assertSentCount(2);
        Http::assertSent(fn ($request): bool => $request->header('Accept')[0] === 'application/vnd.citationstyles.csl+json');
    });

    it('returns cached successes and confirmed missing DOIs without additional outbound requests', function (): void {
        Http::fake(function ($request) {
            if (str_contains($request->url(), 'cached.missing')) {
                return Http::response('Not Found', 404);
            }

            return Http::response(['DOI' => '10.5880/cached.success']);
        });

        $this->service->getMetadata('10.5880/cached.success');
        $this->service->getMetadata('10.5880/cached.missing');

        $results = $this->service->getMetadataBatch([
            '10.5880/cached.success',
            '10.5880/cached.missing',
        ], attempts: 1, retryDelayMs: 0);

        expect($results['10.5880/cached.success'])->toMatchArray([
            'status' => 'resolved',
            'metadata' => ['DOI' => '10.5880/cached.success'],
        ])->and($results['10.5880/cached.missing']['status'])->toBe('not_found');

        Http::assertSentCount(2);
    });

    it('retries transient HTTP failures but not permanent responses', function (): void {
        $calls = [];

        Http::fake(function ($request) use (&$calls) {
            $doi = str_replace('https://doi.org/', '', $request->url());
            $calls[$doi] = ($calls[$doi] ?? 0) + 1;

            return match ($doi) {
                '10.5880/retry.429' => $calls[$doi] === 1
                    ? Http::response('Rate limited', 429)
                    : Http::response(['DOI' => $doi]),
                '10.5880/retry.500' => $calls[$doi] === 1
                    ? Http::response('Unavailable', 503)
                    : Http::response(['DOI' => $doi]),
                '10.5880/permanent.404' => Http::response('Not Found', 404),
                default => Http::response('Bad request', 400),
            };
        });

        $results = $this->service->getMetadataBatch([
            '10.5880/retry.429',
            '10.5880/retry.500',
            '10.5880/permanent.404',
            '10.5880/permanent.400',
        ], concurrency: 4, timeoutSeconds: 1, attempts: 2, retryDelayMs: 1);

        expect($results['10.5880/retry.429']['status'])->toBe('resolved')
            ->and($results['10.5880/retry.500']['status'])->toBe('resolved')
            ->and($results['10.5880/permanent.404']['status'])->toBe('not_found')
            ->and($results['10.5880/permanent.400'])->toMatchArray([
                'status' => 'failed',
                'reason' => 'The DOI metadata service returned permanent HTTP 400.',
            ])
            ->and($calls)->toBe([
                '10.5880/retry.429' => 2,
                '10.5880/retry.500' => 2,
                '10.5880/permanent.404' => 1,
                '10.5880/permanent.400' => 1,
            ]);
    });

    it('retries connection exceptions and successful non-JSON responses', function (): void {
        $connectionAttempts = 0;
        $nonJsonAttempts = 0;

        Http::fake(function ($request) use (&$connectionAttempts, &$nonJsonAttempts) {
            if (str_contains($request->url(), 'connection')) {
                $connectionAttempts++;

                if ($connectionAttempts === 1) {
                    throw new Exception('Connection timeout');
                }

                return Http::response(['DOI' => '10.5880/connection']);
            }

            $nonJsonAttempts++;

            return $nonJsonAttempts === 1
                ? Http::response('', 200, ['Content-Type' => 'text/html'])
                : Http::response(['DOI' => '10.5880/non-json']);
        });

        $results = $this->service->getMetadataBatch([
            '10.5880/connection',
            '10.5880/non-json',
        ], concurrency: 1, timeoutSeconds: 1, attempts: 2, retryDelayMs: 0);

        expect($results['10.5880/connection']['status'])->toBe('resolved')
            ->and($results['10.5880/non-json']['status'])->toBe('resolved')
            ->and($connectionAttempts)->toBe(2)
            ->and($nonJsonAttempts)->toBe(2);
    });

    it('ignores a transient best-effort cache sentinel and caches a later batch success', function (): void {
        Http::fake([
            'doi.org/*' => Http::sequence()
                ->push('Unavailable', 503)
                ->push(['DOI' => '10.5880/transient']),
        ]);
        expect($this->service->getMetadata('10.5880/transient'))->toBeNull();

        $firstBatch = $this->service->getMetadataBatch(
            ['10.5880/transient'],
            attempts: 1,
            retryDelayMs: 0,
        );
        $secondBatch = $this->service->getMetadataBatch(
            ['10.5880/transient'],
            attempts: 1,
            retryDelayMs: 0,
        );

        expect($firstBatch['10.5880/transient']['status'])->toBe('resolved')
            ->and($secondBatch)->toBe($firstBatch);

        Http::assertSentCount(2);
    });

    it('returns structured failures and emits one aggregate warning after retries are exhausted', function (): void {
        Log::spy();
        Http::fake(['doi.org/*' => Http::response('Unavailable', 503)]);

        $results = $this->service->getMetadataBatch([
            '10.5880/exhausted.one',
            '10.5880/exhausted.two',
        ], concurrency: 1, timeoutSeconds: 1, attempts: 2, retryDelayMs: 0);

        expect($results['10.5880/exhausted.one'])->toMatchArray([
            'status' => 'failed',
            'reason' => 'The DOI metadata service returned HTTP 503.',
        ])->and($results['10.5880/exhausted.two']['status'])->toBe('failed');

        Http::assertSentCount(4);
        Log::shouldHaveReceived('warning')
            ->withArgs(fn (string $message, array $context): bool => str_contains($message, 'batch remained incomplete')
                && count($context['failures']) === 2)
            ->once();
    });

    it('returns no outcomes or requests when no DOI can be normalized', function (): void {
        Http::fake();

        expect($this->service->getMetadataBatch(['', 'https://doi.org/']))->toBe([]);
        Http::assertNothingSent();
    });
});

// =========================================================================
// buildCitationFromMetadata
// =========================================================================

describe('buildCitationFromMetadata', function (): void {
    it('builds citation with family and given name authors', function (): void {
        $metadata = [
            'author' => [
                ['family' => 'Doe', 'given' => 'John'],
                ['family' => 'Smith', 'given' => 'Jane'],
            ],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test Dataset',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toBe('Doe, J.; Smith, J. (2024): Test Dataset. GFZ. https://doi.org/10.5880/test.2024.001');
    });

    it('handles literal author names', function (): void {
        $metadata = [
            'author' => [['literal' => 'GFZ German Research Centre for Geosciences']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toContain('GFZ German Research Centre for Geosciences');
    });

    it('ignores malformed authors and handles an empty given name', function (): void {
        $result = $this->service->buildCitationFromMetadata([
            'author' => [
                'not-an-array',
                ['family' => 'Doe', 'given' => ''],
            ],
            'title' => 'Minimal metadata',
        ]);

        expect($result)->toBe('Doe (n.d.): Minimal metadata. Unknown Publisher');
    });

    it('handles family-only author names', function (): void {
        $metadata = [
            'author' => [['family' => 'Organization']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toContain('Organization (2024)');
    });

    it('uses Unknown Author when no authors present', function (): void {
        $metadata = [
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toStartWith('Unknown Author');
    });

    it('falls back to published date-parts when issued is missing', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'John']],
            'published' => ['date-parts' => [[2023]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toContain('(2023)');
    });

    it('falls back when an earlier CSL date field is malformed', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'John']],
            'issued' => '2024',
            'published' => ['date-parts' => [[2023]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toContain('(2023)');
    });

    it('falls back to created date-parts when issued and published are missing', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'John']],
            'created' => ['date-parts' => [[2022]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toContain('(2022)');
    });

    it('shows n.d. when no date is available', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'John']],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toContain('(n.d.)');
    });

    it('shows Untitled when title is missing', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'John']],
            'issued' => ['date-parts' => [[2024]]],
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toContain('Untitled');
    });

    it('shows Unknown Publisher when publisher is missing', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'John']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'DOI' => '10.5880/test.2024.001',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toContain('Unknown Publisher');
    });

    it('omits DOI segment when DOI is missing', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'John']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toBe('Doe, J. (2024): Test. GFZ');
    });

    it('omits DOI segment when DOI normalization fails', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'John']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => 'https://doi.org/',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toBe('Doe, J. (2024): Test. GFZ');
    });

    it('abbreviates multiple space-separated given names', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'Alice Marie']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toStartWith('Doe, A. M. (2024)');
    });

    it('abbreviates hyphenated given names preserving hyphen', function (): void {
        $metadata = [
            'author' => [['family' => 'Dupont', 'given' => 'Jean-Pierre']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toStartWith('Dupont, J.-P. (2024)');
    });

    it('abbreviates combined hyphenated and space-separated given names', function (): void {
        $metadata = [
            'author' => [['family' => 'Mueller', 'given' => 'Hans-Jürgen Peter']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toStartWith('Mueller, H.-J. P. (2024)');
    });

    it('passes through already abbreviated given name with dot', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'A.']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toStartWith('Doe, A. (2024)');
    });

    it('appends dot to single letter given name without dot', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'A']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toStartWith('Doe, A. (2024)');
    });

    it('passes through already abbreviated multi-part given name', function (): void {
        $metadata = [
            'author' => [['family' => 'Doe', 'given' => 'A. M.']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toStartWith('Doe, A. M. (2024)');
    });

    it('handles already abbreviated hyphenated given name', function (): void {
        $metadata = [
            'author' => [['family' => 'Dupont', 'given' => 'J.-P.']],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toStartWith('Dupont, J.-P. (2024)');
    });

    it('keeps given names complete in scripts without initials', function (string $given, string $expected): void {
        $metadata = [
            'author' => [['family' => 'Li', 'given' => $given]],
            'issued' => ['date-parts' => [[2024]]],
            'title' => 'Test',
            'publisher' => 'GFZ',
            'DOI' => '10.5880/test',
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toStartWith("Li, {$expected} (2024)");
    })->with([
        'Chinese' => ['小龙', '小龙'],
        'single Chinese character' => ['龙', '龙'],
        'Japanese' => ['タロウ', 'タロウ'],
        'hyphenated Korean' => ['길-동', '길-동'],
        'Arabic' => ['محمد', 'محمد'],
        'Latin with Chinese' => ['Xiaolong (小龙)', 'X. (小龙)'],
        'Cyrillic has initials' => ['Ольга', 'О.'],
    ]);

    it('normalizes array-valued CSL fields before building citations', function (): void {
        $metadata = [
            'author' => [
                ['literal' => ['INTERMAGNET']],
                ['family' => ['Doe'], 'given' => ['Jane Marie']],
            ],
            'issued' => ['date-parts' => [[[2024]]]],
            'title' => ['Geomagnetic Dataset', 'Alternative Title'],
            'publisher' => ['GFZ'],
            'DOI' => ['10.5880/array.2024.001'],
        ];

        $result = $this->service->buildCitationFromMetadata($metadata);

        expect($result)->toBe('INTERMAGNET; Doe, J. M. (2024): Geomagnetic Dataset. GFZ. https://doi.org/10.5880/array.2024.001');
    });
});

// =========================================================================
// Caching
// =========================================================================

describe('caching', function (): void {
    it('caches metadata response for subsequent calls', function (): void {
        Http::fake([
            'doi.org/*' => Http::response([
                'DOI' => '10.5880/cached.2024.001',
                'title' => 'Cached Dataset',
            ]),
        ]);

        // First call - should trigger HTTP request
        $first = $this->service->getMetadata('10.5880/cached.2024.001');

        // Second call - should use cache
        $second = $this->service->getMetadata('10.5880/cached.2024.001');

        expect($first)->toBe($second);
        Http::assertSentCount(1);
    });

    it('uses 24-hour TTL for DOI citation cache', function (): void {
        expect(CacheKey::DOI_CITATION->ttl())->toBe(86400);
    });

    it('stores cache under correct key pattern', function (): void {
        Http::fake([
            'doi.org/*' => Http::response([
                'DOI' => '10.5880/key-test',
                'title' => 'Key Test',
            ]),
        ]);

        $this->service->getMetadata('10.5880/key-test');

        // Second call should not trigger another HTTP request (proves caching works)
        $this->service->getMetadata('10.5880/key-test');

        Http::assertSentCount(1);
        expect(CacheKey::DOI_CITATION->key('10.5880/key-test'))->toBe('doi:citation:10.5880/key-test');
    });

    it('caches 404 responses using sentinel value for full TTL', function (): void {
        Http::fake([
            'doi.org/*' => Http::response('Not Found', 404),
        ]);

        // First call - should trigger HTTP request
        $first = $this->service->getMetadata('10.5880/not-found');
        expect($first)->toBeNull();

        // Second call - should use cached sentinel, not trigger another HTTP request
        $second = $this->service->getMetadata('10.5880/not-found');
        expect($second)->toBeNull();

        Http::assertSentCount(1);
    });

    it('caches transient failures with short TTL so they can recover', function (): void {
        Http::fake([
            'doi.org/*' => Http::response('Server Error', 500),
        ]);

        // First call - should trigger HTTP request
        $first = $this->service->getMetadata('10.5880/server-error');
        expect($first)->toBeNull();

        // Second call within 5-minute window - should use cached transient sentinel
        $second = $this->service->getMetadata('10.5880/server-error');
        expect($second)->toBeNull();

        Http::assertSentCount(1);
    });
});

// =========================================================================
// getDataCiteMetadata
// =========================================================================

describe('getDataCiteMetadata', function (): void {
    it('returns attributes for a valid DataCite DOI', function (): void {
        Http::fake([
            'api.datacite.org/*' => Http::response([
                'data' => [
                    'attributes' => [
                        'creators' => [
                            ['nameType' => 'Personal', 'givenName' => 'John', 'familyName' => 'Doe'],
                        ],
                        'titles' => [['title' => 'Test Dataset']],
                    ],
                ],
            ]),
        ]);

        $result = $this->service->getDataCiteMetadata('10.5880/test.2024.001');

        expect($result)->toBeArray()
            ->and($result['creators'])->toBeArray()
            ->and($result['creators'][0]['familyName'])->toBe('Doe');
    });

    it('normalizes DOI before calling DataCite API', function (): void {
        Http::fake([
            'api.datacite.org/*' => Http::response([
                'data' => ['attributes' => ['creators' => []]],
            ]),
        ]);

        $this->service->getDataCiteMetadata('https://doi.org/10.5880/TEST.2024');

        Http::assertSent(fn ($request) => str_contains($request->url(), '10.5880/test.2024'));
    });

    it('returns null for empty DOI without calling API', function (): void {
        Http::fake();

        expect($this->service->getDataCiteMetadata(''))->toBeNull();

        Http::assertNothingSent();
    });

    it('returns null for 404 response', function (): void {
        Http::fake([
            'api.datacite.org/*' => Http::response('Not Found', 404),
        ]);

        $result = $this->service->getDataCiteMetadata('10.1234/crossref-doi');

        expect($result)->toBeNull();
    });

    it('returns null for server error responses', function (): void {
        Http::fake([
            'api.datacite.org/*' => Http::response('Server Error', 500),
        ]);

        $result = $this->service->getDataCiteMetadata('10.5880/test.2024.001');

        expect($result)->toBeNull();
    });

    it('returns null on HTTP exception', function (): void {
        Http::fake([
            'api.datacite.org/*' => fn () => throw new Exception('Connection timeout'),
        ]);

        $result = $this->service->getDataCiteMetadata('10.5880/test.2024.001');

        expect($result)->toBeNull();
    });

    it('sends correct Accept header for DataCite API', function (): void {
        Http::fake([
            'api.datacite.org/*' => Http::response([
                'data' => ['attributes' => ['creators' => []]],
            ]),
        ]);

        $this->service->getDataCiteMetadata('10.5880/test.2024.001');

        Http::assertSent(fn ($request) => $request->header('Accept')[0] === 'application/vnd.api+json');
    });

    it('caches DataCite metadata for subsequent calls', function (): void {
        Http::fake([
            'api.datacite.org/*' => Http::response([
                'data' => ['attributes' => ['creators' => []]],
            ]),
        ]);

        $this->service->getDataCiteMetadata('10.5880/cached.2024.001');
        $this->service->getDataCiteMetadata('10.5880/cached.2024.001');

        Http::assertSentCount(1);
    });

    it('caches 404 responses using sentinel value', function (): void {
        Http::fake([
            'api.datacite.org/*' => Http::response('Not Found', 404),
        ]);

        $this->service->getDataCiteMetadata('10.5880/not-found');
        $this->service->getDataCiteMetadata('10.5880/not-found');

        Http::assertSentCount(1);
    });

    it('uses 24-hour TTL for DataCite metadata cache', function (): void {
        expect(CacheKey::DOI_DATACITE_METADATA->ttl())->toBe(86400);
    });

    it('returns null when response has no data.attributes', function (): void {
        Http::fake([
            'api.datacite.org/*' => Http::response([
                'data' => ['id' => '10.5880/test', 'type' => 'dois'],
            ]),
        ]);

        $result = $this->service->getDataCiteMetadata('10.5880/test');

        expect($result)->toBeNull();
    });
});
