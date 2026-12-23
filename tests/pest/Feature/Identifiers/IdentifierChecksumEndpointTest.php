<?php

declare(strict_types=1);

use App\Http\Controllers\IdentifierChecksumController;
use App\Http\Requests\IdentifierChecksumRequest;
use App\Models\User;
use Illuminate\Support\Facades\RateLimiter;

covers(IdentifierChecksumController::class, IdentifierChecksumRequest::class);

beforeEach(function (): void {
    $this->user = User::factory()->create();
});

it('checks a batch and keeps the request order', function (): void {
    $this->actingAs($this->user)->postJson('/api/identifiers/check', ['items' => [
        ['type' => 'ISBN', 'value' => '978-0-306-40615-8'],
        ['type' => 'ROR', 'value' => 'https://ror.org/04z8jg394'],
        ['type' => 'ISBN', 'value' => '9780306406157 (pbk.)'],
        ['type' => 'ORCID', 'value' => 'https://orcid.org/0000-0002-1825-0097'],
    ]])
        ->assertOk()
        ->assertHeader('Cache-Control', 'no-store, private')
        ->assertExactJson(['results' => [
            ['type' => 'ISBN', 'status' => 'invalid', 'core' => '9780306406158', 'message' => 'The ISBN check digit is wrong. Please verify the ISBN.'],
            ['type' => 'ROR', 'status' => 'valid', 'core' => '04z8jg394', 'message' => null],
            ['type' => 'ISBN', 'status' => 'unchecked', 'core' => null, 'message' => null],
            ['type' => 'ORCID', 'status' => 'valid', 'core' => '0000000218250097', 'message' => null],
        ]]);
});

it('accepts the largest batch of one CSV import', function (): void {
    $items = array_fill(0, IdentifierChecksumRequest::MAX_ITEMS, ['type' => 'ISSN', 'value' => '0378-5955']);

    $this->actingAs($this->user)->postJson('/api/identifiers/check', ['items' => $items])
        ->assertOk()
        ->assertJsonCount(IdentifierChecksumRequest::MAX_ITEMS, 'results');
});

it('rejects malformed batches', function (array $payload, string $error): void {
    $this->actingAs($this->user)->postJson('/api/identifiers/check', $payload)
        ->assertUnprocessable()
        ->assertJsonValidationErrors($error);
})->with([
    'no items' => [[], 'items'],
    'empty items' => [['items' => []], 'items'],
    'too many items' => [['items' => array_fill(0, IdentifierChecksumRequest::MAX_ITEMS + 1, ['type' => 'ISBN', 'value' => '9780306406157'])], 'items'],
    'keyed items' => [['items' => ['first' => ['type' => 'ISBN', 'value' => '9780306406157']]], 'items'],
    'unsupported type' => [['items' => [['type' => 'DOI', 'value' => '10.5880/x']]], 'items.0.type'],
    'lowercase type' => [['items' => [['type' => 'isbn', 'value' => '9780306406157']]], 'items.0.type'],
    'missing value' => [['items' => [['type' => 'ISBN']]], 'items.0.value'],
    'non-string value' => [['items' => [['type' => 'ISBN', 'value' => 9780306406157]]], 'items.0.value'],
    'value too long' => [['items' => [['type' => 'ISBN', 'value' => str_repeat('9', 2184)]]], 'items.0.value'],
    'unexpected key' => [['items' => [['type' => 'ISBN', 'value' => '9780306406157', 'extra' => true]]], 'items.0'],
]);

it('requires a signed-in user', function (): void {
    $this->postJson('/api/identifiers/check', ['items' => [['type' => 'ISBN', 'value' => '9780306406157']]])
        ->assertUnauthorized();
});

it('throttles each user separately', function (): void {
    $other = User::factory()->create();
    RateLimiter::clear('identifier-checksum');
    $payload = ['items' => [['type' => 'ISBN', 'value' => '9780306406157']]];

    for ($attempt = 0; $attempt < 120; $attempt++) {
        $this->actingAs($this->user)->postJson('/api/identifiers/check', $payload)->assertOk();
    }

    $this->actingAs($this->user)->postJson('/api/identifiers/check', $payload)->assertTooManyRequests();
    $this->actingAs($other)->postJson('/api/identifiers/check', $payload)->assertOk();
});
