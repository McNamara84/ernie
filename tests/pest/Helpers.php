<?php

use App\Http\Controllers\EditorController;
use App\Jobs\ProcessIgsnCsvImport;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;
use Inertia\Testing\AssertableInertia;
use PHPUnit\Framework\Assert;
use Tests\TestCase;

require_once __DIR__.'/Helpers/ZipFixture.php';
require_once __DIR__.'/Helpers/NativeSleep.php';
require_once __DIR__.'/Helpers/NativeServiceDelays.php';

/** @param array<string, mixed> $data */
function uploadIgsnCsvAndReadResult(TestCase $test, array $data): TestResponse
{
    $receipt = $test->postJson('/dashboard/upload-igsn-csv', $data)->assertAccepted();
    while ($job = Queue::connection('database')->pop(ProcessIgsnCsvImport::QUEUE)) {
        $job->fire();
    }

    return $test->getJson($receipt->json('status_url'))->assertOk();
}

/**
 * Exercise native file metadata or fsync while Pest TIA instruments file:// reads.
 *
 * @template T
 *
 * @param  Closure(): T  $operation
 * @return T
 */
function withNativeFileStreams(Closure $operation): mixed
{
    $probe = fopen(__FILE__, 'rb');
    $wrapper = stream_get_meta_data($probe)['wrapper_data'] ?? null;
    fclose($probe);
    if (! is_object($wrapper)) {
        return $operation();
    }

    stream_wrapper_restore('file');
    try {
        return $operation();
    } finally {
        stream_wrapper_unregister('file');
        stream_wrapper_register('file', $wrapper::class);
    }
}

/**
 * Complete the two-step Inertia handshake used for an existing resource.
 */
function loadExistingResourceInEditor(TestCase $testCase, int $resourceId): TestResponse
{
    $loaderResponse = $testCase
        ->get(route('editor', ['resourceId' => $resourceId]))
        ->assertOk();

    $loaderResponse->assertInertia(fn (AssertableInertia $page) => $page
        ->component('editor-loading')
        ->where('editorLoad.resourceId', $resourceId)
        ->where('editorLoad.serverProgress', 0)
        ->where('editorLoad.slowThresholdMs', 12_000)
        ->where('loadError', null));

    $token = $loaderResponse->inertiaProps('editorLoad.token');
    if (! is_string($token) || $token === '') {
        throw new RuntimeException('The editor loader did not return a progress token.');
    }

    $response = $testCase
        ->withHeader(EditorController::RESOURCE_LOAD_TOKEN_HEADER, $token)
        ->get(route('editor', ['resourceId' => $resourceId]));

    $testCase->withoutHeader(EditorController::RESOURCE_LOAD_TOKEN_HEADER);

    return $response;
}

/**
 * Helper function to extract XML upload data from session-based response.
 *
 * The UploadXmlController stores data in session to avoid 414 URI Too Long errors.
 * This helper retrieves the session data using the sessionKey from the response.
 *
 * @param  TestResponse  $response  The response from /dashboard/upload-xml endpoint
 * @return array<string, mixed> The uploaded XML data stored in session
 */
function getXmlUploadData(TestResponse $response): array
{
    $response->assertOk();
    $response->assertJsonStructure(['sessionKey']);

    $sessionKey = $response->json('sessionKey');

    if (! is_string($sessionKey)) {
        throw new RuntimeException('Session key must be a string');
    }

    $sessionData = session($sessionKey);

    if (! is_array($sessionData)) {
        throw new RuntimeException("No session data found for key: {$sessionKey}");
    }

    return $sessionData;
}

/**
 * Custom TestResponse macro for asserting XML upload session data.
 * Extends TestResponse to support assertSessionDataPath() for XML uploads.
 */
TestResponse::macro('assertSessionDataPath', function (string $path, mixed $expected) {
    /** @var TestResponse $this */
    $data = getXmlUploadData($this);

    // Convert dot notation path to array access
    $keys = explode('.', $path);
    $value = $data;

    foreach ($keys as $key) {
        if (! is_array($value) || ! array_key_exists($key, $value)) {
            Assert::fail("Path '{$path}' not found in session data");
        }
        $value = $value[$key];
    }

    Assert::assertSame($expected, $value, "Session data at '{$path}' does not match expected value");

    return $this;
});

/**
 * Get value from session data by path (dot notation).
 */
TestResponse::macro('sessionData', function (?string $path = null) {
    /** @var TestResponse $this */
    $data = getXmlUploadData($this);

    if ($path === null) {
        return $data;
    }

    $keys = explode('.', $path);
    $value = $data;

    foreach ($keys as $key) {
        if (! is_array($value) || ! array_key_exists($key, $value)) {
            return null;
        }
        $value = $value[$key];
    }

    return $value;
});

/**
 * Assert count of items in session data array.
 */
TestResponse::macro('assertSessionDataCount', function (int $expected, string $path) {
    /** @var TestResponse $this */
    $value = $this->sessionData($path);

    if (! is_array($value) && ! ($value instanceof Countable)) {
        Assert::fail("Value at '{$path}' is not countable");
    }

    Assert::assertCount($expected, $value, "Session data at '{$path}' does not have expected count");

    return $this;
});

/**
 * Assert that session data contains expected subset (like assertJson).
 */
TestResponse::macro('assertSessionData', function (array $expected) {
    /** @var TestResponse $this */
    $data = getXmlUploadData($this);

    // Use PHPUnit's assertArraySubset equivalent
    foreach ($expected as $key => $value) {
        if (! array_key_exists($key, $data)) {
            Assert::fail("Key '{$key}' not found in session data");
        }

        if (is_array($value)) {
            assertArraySubset($value, $data[$key]);
        } else {
            Assert::assertSame($value, $data[$key], "Value at key '{$key}' does not match");
        }
    }

    return $this;
});

/**
 * Recursive array subset assertion helper.
 */
function assertArraySubset(array $expected, mixed $actual, string $path = ''): void
{
    if (! is_array($actual)) {
        Assert::fail("Expected array at '{$path}' but got ".gettype($actual));
    }

    foreach ($expected as $key => $value) {
        $currentPath = $path === '' ? (string) $key : "{$path}.{$key}";

        if (! array_key_exists($key, $actual)) {
            Assert::fail("Key '{$currentPath}' not found");
        }

        if (is_array($value)) {
            assertArraySubset($value, $actual[$key], $currentPath);
        } else {
            Assert::assertSame($value, $actual[$key], "Value at '{$currentPath}' does not match");
        }
    }
}

/**
 * Helper function to extract JSON upload data from session-based response.
 *
 * Identical to getXmlUploadData – the UploadJsonController also stores
 * parsed metadata in the session and returns a sessionKey.
 *
 * @param  TestResponse  $response  The response from /dashboard/upload-json endpoint
 * @return array<string, mixed> The uploaded JSON data stored in session
 */
function getJsonUploadData(TestResponse $response): array
{
    return getXmlUploadData($response);
}

/**
 * Build a minimal valid DataCite JSON attributes array.
 *
 * The DataCite 4.7 schema requires: creators, titles, publisher, publicationYear, types.
 * This helper provides required-field defaults that tests can override.
 *
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function minimalAttributes(array $overrides = []): array
{
    return array_merge([
        'titles' => [['title' => 'Test Dataset']],
        'creators' => [['name' => 'Smith, John', 'nameType' => 'Personal']],
        'publisher' => ['name' => 'GFZ Data Services'],
        'publicationYear' => '2025',
        'types' => ['resourceTypeGeneral' => 'Dataset', 'resourceType' => 'Dataset'],
    ], $overrides);
}

/**
 * Wrap attributes in the DataCite JSON API envelope.
 *
 * @param  array<string, mixed>  $attributes
 */
function dataCiteJson(array $attributes): string
{
    return json_encode(['data' => ['attributes' => $attributes]], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
}
