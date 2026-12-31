<?php

use App\Models\Resource;
use App\Models\Title;
use App\Models\TitleType;
use App\Models\User;
use App\Services\DoiSuggestionService;
use Illuminate\Support\Facades\Http;

beforeEach(function () {
    // Create and authenticate a user for all requests
    // The DOI validation endpoint requires authentication
    $this->user = User::factory()->create();
    $this->actingAs($this->user);
    Http::preventStrayRequests();
});

describe('DoiValidationController - Format Validation', function () {
    test('rejects invalid DOI format', function () {
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => 'not-a-valid-doi',
        ]);

        $response->assertStatus(422)
            ->assertJson([
                'is_valid_format' => false,
                'exists' => false,
            ])
            ->assertJsonStructure(['error']);
    });

    test('accepts valid DOI format 10.XXXX/suffix', function () {
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/gfz.test.2026.001',
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
                'exists' => false,
            ]);
    });

    test('accepts DOI with URL prefix', function () {
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => 'https://doi.org/10.5880/gfz.test.2026.001',
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
                'exists' => false,
            ]);
    });

    test('accepts DOI with dx.doi.org URL prefix', function () {
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => 'https://dx.doi.org/10.5880/gfz.test.2026.001',
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
                'exists' => false,
            ]);
    });

    test('requires DOI parameter', function () {
        $response = $this->postJson('/api/v1/doi/validate', []);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['doi']);
    });
});

describe('DoiValidationController - Duplicate Detection', function () {
    test('detects existing DOI in database', function () {
        // Create a resource with a DOI
        $resource = Resource::factory()->create([
            'doi' => '10.5880/existing.2026.001',
        ]);

        // Create a main title for the resource
        $mainTitleType = TitleType::firstOrCreate(
            ['slug' => 'main-title'],
            ['name' => 'Main Title']
        );
        Title::factory()->create([
            'resource_id' => $resource->id,
            'title_type_id' => $mainTitleType->id,
            'value' => 'Existing Resource Title',
        ]);

        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/existing.2026.001',
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
                'exists' => true,
                'existing_resource' => [
                    'id' => $resource->id,
                    'title' => 'Existing Resource Title',
                ],
            ])
            ->assertJsonStructure([
                'last_assigned_doi',
                'suggested_doi',
            ]);
    });

    test('excludes specified resource ID from duplicate check', function () {
        // Create a resource with a DOI
        $resource = Resource::factory()->create([
            'doi' => '10.5880/myresource.2026.001',
        ]);

        // When editing, the resource's own DOI should not be flagged as duplicate
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/myresource.2026.001',
            'exclude_resource_id' => $resource->id,
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
                'exists' => false,
            ]);
    });

    test('still detects duplicate when exclude_resource_id does not match', function () {
        // Create a resource with a DOI
        $resource = Resource::factory()->create([
            'doi' => '10.5880/another.2026.001',
        ]);

        // Trying to use this DOI for a different resource
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/another.2026.001',
            'exclude_resource_id' => 99999, // Different resource ID
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
                'exists' => true,
            ]);
    });
});

describe('DoiValidationController - Registration at doi.org', function () {
    test('reports whether a DOI that ERNIE does not use is registered', function (array $body, int $httpStatus, string $expected) {
        Http::fake(['doi.org/api/handles/*' => Http::response($body, $httpStatus)]);

        $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/GFZ.1.4.2016.001',
            'check_registration' => true,
        ])
            ->assertOk()
            ->assertExactJson([
                'is_valid_format' => true,
                'exists' => false,
                'registration_status' => $expected,
            ]);
    })->with([
        'registered' => [['responseCode' => 1], 200, 'registered'],
        'not registered' => [['responseCode' => 100], 404, 'not_registered'],
        'doi.org fails' => [[], 503, 'unknown'],
    ]);

    test('does not ask doi.org unless requested', function () {
        Http::fake();

        $this->postJson('/api/v1/doi/validate', ['doi' => '10.5880/gfz.test.2026.001'])
            ->assertOk()
            ->assertJson(['exists' => false, 'registration_status' => null]);

        Http::assertNothingSent();
    });

    test('does not ask doi.org about the DOI that the edited resource already has', function () {
        Http::fake();
        $resource = Resource::factory()->create(['doi' => '10.5880/own.2026.001']);

        $this->postJson('/api/v1/doi/validate', [
            'doi' => 'https://doi.org/10.5880/OWN.2026.001',
            'exclude_resource_id' => $resource->id,
            'check_registration' => true,
        ])
            ->assertOk()
            ->assertJson(['exists' => false, 'registration_status' => null]);

        Http::assertNothingSent();
    });

    test('asks doi.org about a new DOI for an existing resource', function () {
        Http::fake(['doi.org/api/handles/*' => Http::response(['responseCode' => 1])]);
        $resource = Resource::factory()->create(['doi' => '10.5880/own.2026.001']);

        $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/other.2026.001',
            'exclude_resource_id' => $resource->id,
            'check_registration' => true,
        ])
            ->assertOk()
            ->assertJson(['exists' => false, 'registration_status' => 'registered']);
    });

    test('does not ask doi.org about a DOI that ERNIE already uses', function () {
        Http::fake();
        Resource::factory()->create(['doi' => '10.5880/existing.2026.001']);

        $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/existing.2026.001',
            'check_registration' => true,
        ])
            ->assertOk()
            ->assertJson(['exists' => true]);

        Http::assertNothingSent();
    });

    test('requires check_registration to be a boolean', function () {
        $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/test.2026.001',
            'check_registration' => 'maybe',
        ])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['check_registration']);
    });
});

describe('DoiValidationController - DOI Suggestions', function () {
    test('suggests next DOI for project.year.number pattern', function () {
        // Create existing DOIs
        Resource::factory()->create(['doi' => '10.5880/fidgeo.2026.001']);
        Resource::factory()->create(['doi' => '10.5880/fidgeo.2026.002']);

        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/fidgeo.2026.002',
        ]);

        $response->assertOk()
            ->assertJson([
                'exists' => true,
                'suggested_doi' => '10.5880/fidgeo.2026.003',
            ]);
    });

    test('suggests next DOI for projectdb.number pattern', function () {
        Resource::factory()->create(['doi' => '10.5880/trr228db.100']);

        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/trr228db.100',
        ]);

        $response->assertOk()
            ->assertJson([
                'exists' => true,
                'suggested_doi' => '10.5880/trr228db.101',
            ]);
    });

    test('suggests next DOI for gfz.code.year.number pattern', function () {
        Resource::factory()->create(['doi' => '10.5880/gfz.dmjq.2026.005']);

        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/gfz.dmjq.2026.005',
        ]);

        $response->assertOk()
            ->assertJson([
                'exists' => true,
                'suggested_doi' => '10.5880/gfz.dmjq.2026.006',
            ]);
    });

    test('suggests next DOI for gfz.section.section.year.number pattern', function () {
        Resource::factory()->create(['doi' => '10.5880/gfz.4.4.2026.003']);

        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/gfz.4.4.2026.003',
        ]);

        $response->assertOk()
            ->assertJson([
                'exists' => true,
                'suggested_doi' => '10.5880/gfz.4.4.2026.004',
            ]);
    });

    test('returns last assigned DOI when duplicate detected', function () {
        // Create the "last" resource
        $lastResource = Resource::factory()->create([
            'doi' => '10.5880/latest.2026.999',
            'created_at' => now(),
        ]);

        // Create the duplicate resource (older)
        Resource::factory()->create([
            'doi' => '10.5880/duplicate.2026.001',
            'created_at' => now()->subDay(),
        ]);

        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/duplicate.2026.001',
        ]);

        $response->assertOk()
            ->assertJson([
                'exists' => true,
                'last_assigned_doi' => '10.5880/latest.2026.999',
            ]);
    });

    test('skips already existing DOIs when suggesting', function () {
        // Create DOIs 001, 002, 003 - suggestion should be 004
        Resource::factory()->create(['doi' => '10.5880/test.2026.001']);
        Resource::factory()->create(['doi' => '10.5880/test.2026.002']);
        Resource::factory()->create(['doi' => '10.5880/test.2026.003']);

        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/test.2026.001',
        ]);

        $response->assertOk()
            ->assertJson([
                'exists' => true,
                'suggested_doi' => '10.5880/test.2026.004',
            ]);
    });
});

describe('DoiValidationController - Edge Cases', function () {
    test('handles DOI with whitespace', function () {
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '  10.5880/gfz.test.2026.001  ',
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
                'exists' => false,
            ]);
    });

    test('handles very long DOI suffix', function () {
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/very.long.suffix.with.many.parts.2026.001',
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
            ]);
    });

    test('handles DOI with special characters in suffix', function () {
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/test-project_v2.2026.001',
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
            ]);
    });

    test('validates exclude_resource_id must be positive integer', function () {
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/test.2026.001',
            'exclude_resource_id' => -1,
        ]);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['exclude_resource_id']);
    });

    test('validates exclude_resource_id must be integer', function () {
        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/test.2026.001',
            'exclude_resource_id' => 'not-an-integer',
        ]);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['exclude_resource_id']);
    });
});

describe('DoiValidationController - Authentication', function () {
    test('rejects unauthenticated requests', function () {
        // Create a fresh test case without authentication
        auth()->logout();

        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/test.2026.001',
        ]);

        $response->assertStatus(401);
    });
});

describe('DoiValidationController - Error Handling', function () {
    test('returns null suggested_doi when suggestion generation fails', function () {
        // Create a resource with a DOI
        $resource = Resource::factory()->create([
            'doi' => '10.5880/error.test.001',
        ]);

        // Mock the DoiSuggestionService to throw RuntimeException
        $mockService = Mockery::mock(DoiSuggestionService::class);
        $mockService->shouldReceive('normalizeDoi')->andReturnArg(0);
        $mockService->shouldReceive('isValidDoiFormat')->andReturn(true);
        $mockService->shouldReceive('getResourceByDoi')->andReturn([
            'id' => $resource->id,
            'title' => 'Test Resource',
        ]);
        $mockService->shouldReceive('getLastAssignedDoi')->andReturn('10.5880/error.test.001');
        $mockService->shouldReceive('suggestNextDoi')
            ->andThrow(new RuntimeException('Could not find available DOI after maximum attempts'));

        app()->instance(DoiSuggestionService::class, $mockService);

        $response = $this->postJson('/api/v1/doi/validate', [
            'doi' => '10.5880/error.test.001',
        ]);

        $response->assertOk()
            ->assertJson([
                'is_valid_format' => true,
                'exists' => true,
                'suggested_doi' => null,
            ])
            ->assertJsonStructure(['error']);

        // Verify error message is present
        expect($response->json('error'))->toContain('Could not generate a DOI suggestion');
    });
});
