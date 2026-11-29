<?php

declare(strict_types=1);

use App\Enums\AssessmentFailureType;
use App\Exceptions\FujiAssessmentException;
use App\Services\Assessment\FujiAssessmentService;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use PHPUnit\Framework\Assert;

covers(FujiAssessmentService::class);

function makeFujiAssessmentService(): FujiAssessmentService
{
    return new FujiAssessmentService;
}

beforeEach(function (): void {
    Config::set('fuji.enabled', true);
    Config::set('fuji.base_url', 'https://fuji.test');
    Config::set('fuji.username', 'admin');
    Config::set('fuji.password', 'secret');
    Config::set('fuji.timeout', 30);
    Config::set('fuji.connect_timeout', 5);
    Config::set('fuji.use_datacite', true);
    Config::set('fuji.use_github', false);
    Config::set('fuji.test_debug', false);
    Config::set('fuji.metric_version', null);
});

describe('isConfigured', function (): void {
    it('returns false when a required config value is missing', function (): void {
        Config::set('fuji.password', null);

        expect(makeFujiAssessmentService()->isConfigured())->toBeFalse();
    });
});

describe('healthStatus', function (): void {
    it('returns healthy when the F-UJI ui endpoint responds successfully', function (): void {
        Http::fake([
            'https://fuji.test/fuji/api/v1/ui/' => Http::response('OK', 200),
        ]);

        expect(makeFujiAssessmentService()->healthStatus())->toBe([
            'healthy' => true,
            'message' => null,
            'statusCode' => 200,
        ]);
    });

    it('returns the configuration error when F-UJI is not configured', function (): void {
        Config::set('fuji.enabled', false);

        expect(makeFujiAssessmentService()->healthStatus())->toBe([
            'healthy' => false,
            'message' => 'F-UJI is not configured.',
            'statusCode' => null,
        ]);
    });

    it('returns a generic availability message when the health endpoint is unsuccessful and logs the response details', function (): void {
        Log::spy();

        Http::fake([
            'https://fuji.test/fuji/api/v1/ui/' => Http::response('Internal Server Error', 500),
        ]);

        $status = makeFujiAssessmentService()->healthStatus();

        expect($status['healthy'])->toBeFalse()
            ->and($status['message'])->toBe('F-UJI is currently unavailable. Please try again shortly.');

        Log::shouldHaveReceived('warning')
            ->once()
            ->withArgs(fn (string $message, array $context): bool => $message === 'F-UJI returned unsuccessful response'
                && $context['operation'] === 'health check'
                && $context['base_url'] === 'https://fuji.test'
                && $context['status'] === 500
                && $context['body'] === 'Internal Server Error'
            );
    });

    it('returns a generic availability message when the health request cannot connect', function (): void {
        Http::fake([
            'https://fuji.test/fuji/api/v1/ui/' => Http::failedConnection(),
        ]);

        $status = makeFujiAssessmentService()->healthStatus();

        expect($status['healthy'])->toBeFalse()
            ->and($status['message'])->toBe('F-UJI is currently unavailable. Please try again shortly.');
    });
});

describe('assessIdentifier', function (): void {
    it('throws immediately when F-UJI is not configured', function (): void {
        Config::set('fuji.enabled', false);

        expect(fn () => makeFujiAssessmentService()->assessIdentifier('10.5880/test.001'))
            ->toThrow(RuntimeException::class, 'F-UJI is not configured.');
    });

    it('posts the identifier and configured headless mode to F-UJI and returns the complete assessment payload', function (bool $useHeadless): void {
        Config::set('fuji.use_headless', $useHeadless);

        $payload = [
            'metric_version' => '0.8',
            'summary' => [
                'score_percent' => [
                    'FAIR' => 73.08,
                ],
                'score_earned' => [
                    'F' => 5,
                    'A' => 5,
                    'I' => 4,
                    'R' => 5,
                    'FAIR' => 19,
                ],
                'score_total' => [
                    'F' => 7,
                    'A' => 7,
                    'I' => 6,
                    'R' => 6,
                    'FAIR' => 26,
                ],
            ],
            'results' => [[
                'metric_identifier' => 'FsF-F1-01MD',
                'test_status' => 'pass',
                'score' => [
                    'earned' => 1,
                    'total' => 1,
                ],
                'metric_tests' => [
                    'FsF-F1-01MD-1' => [
                        'metric_test_score' => [
                            'earned' => 1,
                            'total' => 1,
                        ],
                        'metric_test_status' => 'pass',
                    ],
                ],
            ]],
            'resolved_url' => 'https://ernie.example.test/10.5880/test.001/example-dataset',
            'request' => [
                'normalized_object_identifier' => '10.5880/test.001',
            ],
        ];

        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::response($payload),
        ]);

        $result = makeFujiAssessmentService()->assessIdentifier('10.5880/test.001');

        expect($result['score'])->toBe(73.08)
            ->and($result['payload'])->toEqual($payload)
            ->and($result['resolvedUrl'])->toBe('https://ernie.example.test/10.5880/test.001/example-dataset')
            ->and($result['normalizedIdentifier'])->toBe('10.5880/test.001');

        Http::assertSent(function ($request) use ($useHeadless): bool {
            return $request->url() === 'https://fuji.test/fuji/api/v1/evaluate'
                && $request['object_identifier'] === '10.5880/test.001'
                && $request['use_datacite'] === true
                && $request['use_github'] === false
                && $request['use_headless'] === $useHeadless
                && $request->hasHeader('Authorization', ['Basic '.base64_encode('admin:secret')]);
        });
    })->with([true, false]);

    it('throws a generic availability message when the FAIR score is missing and logs the invalid payload details once', function (): void {
        Log::spy();

        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::response([
                'summary' => [],
            ]),
        ]);

        expect(fn () => makeFujiAssessmentService()->assessIdentifier('10.5880/test.001'))
            ->toThrow(RuntimeException::class, 'F-UJI is currently unavailable. Please try again shortly.');

        Log::shouldHaveReceived('warning')
            ->once()
            ->withArgs(fn (string $message, array $context): bool => $message === 'F-UJI returned invalid assessment payload'
                && $context['operation'] === 'assessment'
                && $context['identifier'] === '10.5880/test.001'
                && $context['base_url'] === 'https://fuji.test'
                && $context['status'] === 200
                && $context['error'] === 'F-UJI response does not contain summary.score_percent.FAIR.'
            );
    });

    it('throws a generic availability message when the F-UJI response body is not a JSON object and logs the invalid payload once', function (): void {
        Log::spy();

        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::response('not-json', 200, ['Content-Type' => 'text/plain']),
        ]);

        expect(fn () => makeFujiAssessmentService()->assessIdentifier('10.5880/test.001'))
            ->toThrow(RuntimeException::class, 'F-UJI is currently unavailable. Please try again shortly.');

        Log::shouldHaveReceived('warning')
            ->once()
            ->withArgs(fn (string $message, array $context): bool => $message === 'F-UJI returned invalid assessment payload'
                && $context['operation'] === 'assessment'
                && $context['identifier'] === '10.5880/test.001'
                && $context['status'] === 200
                && $context['body'] === 'not-json'
                && $context['error'] === 'F-UJI response is not a JSON object.'
            );
    });

    it('throws a generic availability message when the F-UJI response is unsuccessful and logs the response details once', function (): void {
        Log::spy();

        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::response(['error' => 'Unavailable'], 500),
        ]);

        expect(fn () => makeFujiAssessmentService()->assessIdentifier('10.5880/test.001'))
            ->toThrow(RuntimeException::class, 'F-UJI is currently unavailable. Please try again shortly.');

        Log::shouldHaveReceived('warning')
            ->once()
            ->withArgs(fn (string $message, array $context): bool => $message === 'F-UJI returned unsuccessful response'
                && $context['operation'] === 'assessment'
                && $context['identifier'] === '10.5880/test.001'
                && $context['base_url'] === 'https://fuji.test'
                && $context['status'] === 500
                && is_string($context['body'])
                && str_contains($context['body'], 'Unavailable')
            );
    });

    it('classifies HTTP failures for persistent queue retry decisions', function (
        int $status,
        bool $retryable,
        ?int $retryAfter,
        AssessmentFailureType $failureType,
    ): void {
        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::response(
                ['error' => 'Unavailable'],
                $status,
                $retryAfter === null ? [] : ['Retry-After' => (string) $retryAfter],
            ),
        ]);

        try {
            makeFujiAssessmentService()->assessIdentifier('10.5880/test.001');
        } catch (FujiAssessmentException $exception) {
            expect($exception->retryable)->toBe($retryable)
                ->and($exception->httpStatus)->toBe($status)
                ->and($exception->retryAfterSeconds)->toBe($retryAfter)
                ->and($exception->failureType)->toBe($failureType)
                ->and($exception->errorCode)->toBe("http_{$status}")
                ->and($exception->durationMs)->toBeInt();

            return;
        }

        Assert::fail('Expected a typed F-UJI assessment exception.');
    })->with([
        'rate limit with Retry-After' => [429, true, 30, AssessmentFailureType::SERVICE],
        'server error' => [503, true, null, AssessmentFailureType::SERVICE],
        'permanent client error' => [400, false, null, AssessmentFailureType::RESOURCE],
    ]);

    it('throws a generic availability message when the F-UJI request cannot connect and logs the transport details once', function (): void {
        Log::spy();

        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::failedConnection(),
        ]);

        expect(fn () => makeFujiAssessmentService()->assessIdentifier('10.5880/test.001'))
            ->toThrow(RuntimeException::class, 'F-UJI is currently unavailable. Please try again shortly.');

        Log::shouldHaveReceived('warning')
            ->once()
            ->withArgs(fn (string $message, array $context): bool => $message === 'F-UJI request failed'
                && $context['operation'] === 'assessment'
                && $context['identifier'] === '10.5880/test.001'
                && $context['base_url'] === 'https://fuji.test'
                && $context['exception_class'] === ConnectionException::class
                && is_string($context['error'])
            );
    });

    it('retries a short DNS failure and preserves its diagnostic details', function (): void {
        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::failedConnection(
                'cURL error 6: Could not resolve host: fuji.test',
            ),
        ]);

        try {
            makeFujiAssessmentService()->assessIdentifier('10.5880/test.001');
        } catch (FujiAssessmentException $exception) {
            expect($exception->retryable)->toBeTrue()
                ->and($exception->failureType)->toBe(AssessmentFailureType::SERVICE)
                ->and($exception->errorCode)->toBe('curl_6')
                ->and($exception->errorDetail)->toContain('Could not resolve host')
                ->and($exception->durationMs)->toBeInt();

            return;
        }

        Assert::fail('Expected a typed F-UJI assessment exception.');
    });

    it('does not repeat a full response timeout', function (): void {
        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::failedConnection(
                'cURL error 28: Operation timed out after 300001 milliseconds with 0 bytes received',
            ),
        ]);

        try {
            makeFujiAssessmentService()->assessIdentifier('10.5880/test.001');
        } catch (FujiAssessmentException $exception) {
            expect($exception->retryable)->toBeFalse()
                ->and($exception->failureType)->toBe(AssessmentFailureType::SERVICE)
                ->and($exception->errorCode)->toBe('curl_28')
                ->and($exception->durationMs)->toBe(300001);

            return;
        }

        Assert::fail('Expected a typed F-UJI assessment exception.');
    });

    it('deduplicates identical transport failures within the same service instance', function (): void {
        Log::spy();

        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::failedConnection(),
        ]);

        $service = makeFujiAssessmentService();

        foreach (['10.5880/test.001', '10.5880/test.002'] as $identifier) {
            try {
                $service->assessIdentifier($identifier);
            } catch (RuntimeException) {
                // Expected for repeated availability failures.
            }
        }

        Log::shouldHaveReceived('warning')
            ->once()
            ->withArgs(fn (string $message, array $context): bool => $message === 'F-UJI request failed'
                && $context['operation'] === 'assessment'
                && $context['identifier'] === '10.5880/test.001'
            );
    });

    it('deduplicates identical invalid payload failures within the same service instance', function (): void {
        Log::spy();

        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::response(['summary' => []], 200),
        ]);

        $service = makeFujiAssessmentService();

        foreach (['10.5880/test.001', '10.5880/test.002'] as $identifier) {
            try {
                $service->assessIdentifier($identifier);
            } catch (RuntimeException) {
                // Expected for repeated invalid payload failures.
            }
        }

        Log::shouldHaveReceived('warning')
            ->once()
            ->withArgs(fn (string $message, array $context): bool => $message === 'F-UJI returned invalid assessment payload'
                && $context['operation'] === 'assessment'
                && $context['identifier'] === '10.5880/test.001'
            );
    });

    it('does not deduplicate distinct unsuccessful responses that share the same excerpt prefix', function (): void {
        Log::spy();

        $sharedPrefix = str_repeat('same-prefix-', 19);
        $firstBody = $sharedPrefix.'first-distinct-suffix';
        $secondBody = $sharedPrefix.'second-distinct-suffix';

        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::sequence()
                ->push($firstBody, 500)
                ->push($secondBody, 500),
        ]);

        $service = makeFujiAssessmentService();

        foreach (['10.5880/test.001', '10.5880/test.002'] as $identifier) {
            try {
                $service->assessIdentifier($identifier);
            } catch (RuntimeException) {
                // Expected for repeated availability failures.
            }
        }

        Log::shouldHaveReceived('warning')
            ->twice()
            ->withArgs(fn (string $message, array $context): bool => $message === 'F-UJI returned unsuccessful response'
                && $context['operation'] === 'assessment'
                && in_array($context['identifier'], ['10.5880/test.001', '10.5880/test.002'], true)
            );
    });

    it('includes the configured metric version in the request payload', function (): void {
        Config::set('fuji.metric_version', 'metrics_v0.8');

        Http::fake([
            'https://fuji.test/fuji/api/v1/evaluate' => Http::response([
                'summary' => [
                    'score_percent' => [
                        'FAIR' => 55.5,
                    ],
                ],
            ]),
        ]);

        makeFujiAssessmentService()->assessIdentifier('10.5880/test.001');

        Http::assertSent(fn ($request): bool => $request['metric_version'] === 'metrics_v0.8');
    });
});
