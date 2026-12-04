<?php

declare(strict_types=1);

use App\Enums\FeedbackCategory;
use App\Enums\UserRole;
use App\Http\Controllers\UserFeedbackController;
use App\Http\Requests\StoreUserFeedbackRequest;
use App\Jobs\DispatchUserFeedbackEmails;
use App\Jobs\SendUserFeedbackEmail;
use App\Mail\UserFeedbackMail;
use App\Models\Resource;
use App\Models\User;
use App\Services\UserFeedbackScreenshotService;
use Illuminate\Filesystem\FilesystemAdapter;
use Illuminate\Http\UploadedFile;
use Illuminate\Mail\Transport\ArrayTransport;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\Mailer\Exception\TransportException;
use Symfony\Component\Mailer\Transport\TransportInterface;
use Symfony\Component\Mime\Email;

covers(
    UserFeedbackController::class,
    StoreUserFeedbackRequest::class,
    UserFeedbackScreenshotService::class,
    DispatchUserFeedbackEmails::class,
    SendUserFeedbackEmail::class,
    UserFeedbackMail::class,
);

const FEEDBACK_MULTIPART_HEADERS = ['Content-Type' => 'multipart/form-data; boundary=feedback-test', 'Accept' => 'application/json'];

function paddedFeedbackScreenshot(int $bytes): UploadedFile
{
    $png = UploadedFile::fake()->image('screen.png')->getContent();

    return UploadedFile::fake()->createWithContent('screen.png', str_pad($png, $bytes, "\0"));
}

/**
 * @return array<string, mixed>
 */
function validUserFeedbackPayload(array $overrides = []): array
{
    $payload = array_replace_recursive([
        'category' => FeedbackCategory::PROBLEM->value,
        'message' => 'The resource filter reset after returning from the editor.',
        'page' => [
            'path' => '/resources',
            'title' => 'Resources — ERNIE',
        ],
        'environment' => [
            'appearance' => 'system',
            'resolved_theme' => 'dark',
            'viewport_width' => 1440,
            'viewport_height' => 900,
            'device_pixel_ratio' => 1.25,
            'locale' => 'en-GB',
            'timezone' => 'Europe/Berlin',
        ],
        'diagnostics' => [
            [
                'type' => 'navigation',
                'occurred_at' => '2026-09-02T12:30:00.000Z',
                'path' => '/resources',
            ],
            [
                'type' => 'http_error',
                'occurred_at' => '2026-09-02T12:31:10.000Z',
                'method' => 'GET',
                'path' => '/resources/filter-options',
                'status' => 500,
                'message' => 'Failed for jane@example.test at https://example.test/path?token=secret',
            ],
            [
                'type' => 'javascript_error',
                'occurred_at' => '2026-09-02T12:31:12.000Z',
                'message' => 'TypeError: Unexpected value',
            ],
        ],
    ], $overrides);

    if (array_key_exists('diagnostics', $overrides)) {
        $payload['diagnostics'] = $overrides['diagnostics'];
    }

    return $payload;
}

it('requires authentication', function (): void {
    $this->postJson('/feedback', validUserFeedbackPayload())
        ->assertUnauthorized();
});

it('rejects inactive submitters', function (): void {
    $user = User::factory()->create(['is_active' => false]);

    $this->actingAs($user)
        ->postJson('/feedback', validUserFeedbackPayload())
        ->assertUnauthorized();
    $this->assertGuest();
});

it('queues one sanitized fan-out job containing every active admin', function (UserRole $role): void {
    Bus::fake();

    $submitter = User::factory()->create([
        'name' => 'Feedback Sender',
        'email' => 'sender@example.test',
        'role' => $role,
    ]);
    $firstAdmin = User::factory()->admin()->create(['email' => 'first-admin@example.test']);
    $secondAdmin = User::factory()->admin()->create(['email' => 'second-admin@example.test']);
    User::factory()->admin()->create(['email' => 'inactive-admin@example.test', 'is_active' => false]);
    User::factory()->create(['role' => UserRole::CURATOR, 'email' => 'curator@example.test']);

    $response = $this->actingAs($submitter)
        ->withHeader('User-Agent', 'Test Browser 12.3')
        ->postJson('/feedback', validUserFeedbackPayload());

    $response->assertAccepted()
        ->assertJsonPath('message', 'Feedback submitted.')
        ->assertJsonStructure(['feedback_id']);

    $feedbackId = (string) $response->json('feedback_id');
    expect($feedbackId)->toBeUuid();

    $expectedAdmins = $role === UserRole::ADMIN ? [$submitter, $firstAdmin, $secondAdmin] : [$firstAdmin, $secondAdmin];
    $expectedRecipientIds = array_map(static fn (User $admin): int => $admin->id, $expectedAdmins);
    sort($expectedRecipientIds);

    Bus::assertDispatched(DispatchUserFeedbackEmails::class, function (DispatchUserFeedbackEmails $job) use ($expectedRecipientIds, $feedbackId): bool {
        $actualRecipientIds = array_column($job->recipients, 'id');
        sort($actualRecipientIds);

        return $job->feedbackId === $feedbackId
            && $job->submittedByName === 'Feedback Sender'
            && $job->submittedByEmail === 'sender@example.test'
            && $job->submittedByRole !== ''
            && $job->userAgent === 'Test Browser 12.3'
            && $actualRecipientIds === $expectedRecipientIds
            && ! in_array('inactive-admin@example.test', array_column($job->recipients, 'email'), true)
            && ! in_array('curator@example.test', array_column($job->recipients, 'email'), true)
            && str_contains((string) $job->diagnostics[1]['message'], '[redacted-email]')
            && ! str_contains((string) $job->diagnostics[1]['message'], 'token=secret');
    });
    Bus::assertDispatchedTimes(DispatchUserFeedbackEmails::class, 1);
})->with([
    'admin' => UserRole::ADMIN,
    'group leader' => UserRole::GROUP_LEADER,
    'curator' => UserRole::CURATOR,
    'beginner' => UserRole::BEGINNER,
]);

it('includes an administrator who submits feedback once in the fan-out', function (): void {
    Bus::fake();
    $admin = User::factory()->admin()->create(['email' => 'submitting-admin@example.test']);

    $this->actingAs($admin)
        ->postJson('/feedback', validUserFeedbackPayload())
        ->assertAccepted();

    Bus::assertDispatched(DispatchUserFeedbackEmails::class, fn (DispatchUserFeedbackEmails $job): bool => count($job->recipients) === 1
        && $job->recipients[0]['id'] === $admin->id
        && $job->recipients[0]['email'] === $admin->email);
});

it('returns a service error when no active administrator exists', function (): void {
    Bus::fake();
    Log::spy();
    $submitter = User::factory()->create(['role' => UserRole::CURATOR]);
    User::factory()->admin()->create(['is_active' => false]);

    $this->actingAs($submitter)
        ->postJson('/feedback', validUserFeedbackPayload())
        ->assertServiceUnavailable()
        ->assertJsonPath('message', 'Feedback cannot be submitted right now because no administrator is available.');

    Bus::assertNotDispatched(DispatchUserFeedbackEmails::class);
    Log::shouldHaveReceived('warning')->once()->withArgs(fn (string $message, array $context): bool => $message === 'User feedback could not be queued because no active administrators exist'
        && $context === ['submitted_by_user_id' => $submitter->id]);
});

it('returns a safe service error when queue dispatch fails', function (): void {
    Log::spy();
    $disk = Storage::fake('local');
    $submitter = User::factory()->create(['role' => UserRole::CURATOR]);
    User::factory()->admin()->create();

    Bus::shouldReceive('dispatch')->once()->andThrow(new RuntimeException('Queue secret detail'));

    $this->actingAs($submitter)
        ->post('/feedback', [
            'feedback' => json_encode(validUserFeedbackPayload(), JSON_THROW_ON_ERROR),
            'screenshots' => [UploadedFile::fake()->image('screen.png')],
        ], FEEDBACK_MULTIPART_HEADERS)
        ->assertServiceUnavailable()
        ->assertJsonPath('message', 'Feedback could not be submitted. Please try again.');

    Log::shouldHaveReceived('error')->once()->withArgs(function (string $message, array $context): bool {
        return $message === 'User feedback queue dispatch failed'
            && isset($context['feedback_id'], $context['submitted_by_user_id'], $context['recipient_count'])
            && ! array_key_exists('feedback', $context)
            && ! array_key_exists('diagnostics', $context);
    });
    expect($disk->allFiles('feedback'))->toBeEmpty();
});

it('cleans up a partially stored upload before reporting an error', function (): void {
    Bus::fake();
    $disk = Storage::fake('local');
    $writeFails = Mockery::mock(FilesystemAdapter::class);
    $writeFails->shouldReceive('put')->once()->withArgs(fn (string $path): bool => str_ends_with($path, '/screenshot-1.png'))
        ->andReturnUsing(fn (string $path, string $contents, string $visibility): bool => $disk->put($path, $contents, $visibility));
    $writeFails->shouldReceive('put')->once()->withArgs(fn (string $path): bool => str_ends_with($path, '/screenshot-2.png'))->andReturnFalse();
    $writeFails->shouldReceive('deleteDirectory')->once()->andReturnUsing(fn (string $path): bool => $disk->deleteDirectory($path));
    Storage::shouldReceive('disk')->with('local')->andReturn($writeFails);
    User::factory()->admin()->create();

    $this->actingAs(User::factory()->create())->post('/feedback', [
        'feedback' => json_encode(validUserFeedbackPayload(), JSON_THROW_ON_ERROR),
        'screenshots' => [UploadedFile::fake()->image('first.png'), UploadedFile::fake()->image('second.png')],
    ], FEEDBACK_MULTIPART_HEADERS)->assertServiceUnavailable();

    Bus::assertNotDispatched(DispatchUserFeedbackEmails::class);
    expect($disk->allFiles('feedback'))->toBeEmpty();
});

it('validates the closed feedback payload and diagnostic event variants', function (array $payload, array $errors): void {
    Bus::fake();
    $submitter = User::factory()->create();
    User::factory()->admin()->create();

    $this->actingAs($submitter)
        ->postJson('/feedback', $payload)
        ->assertUnprocessable()
        ->assertJsonValidationErrors($errors);

    Bus::assertNotDispatched(DispatchUserFeedbackEmails::class);
})->with([
    'unknown category' => [validUserFeedbackPayload(['category' => 'angry']), ['category']],
    'short message' => [validUserFeedbackPayload(['message' => 'Too short']), ['message']],
    'absolute page URL' => [validUserFeedbackPayload(['page' => ['path' => 'https://example.test/resources']]), ['page.path']],
    'page query' => [validUserFeedbackPayload(['page' => ['path' => '/resources?search=secret']]), ['page.path']],
    'resource URL' => [validUserFeedbackPayload(['page' => ['resource_url' => 'https://other.example.test']]), ['page']],
    'resource ID zero' => [validUserFeedbackPayload(['page' => ['resource_id' => 0]]), ['page.resource_id']],
    'resource ID negative' => [validUserFeedbackPayload(['page' => ['resource_id' => -5]]), ['page.resource_id']],
    'resource ID boolean' => [validUserFeedbackPayload(['page' => ['resource_id' => true]]), ['page.resource_id']],
    'resource ID fractional' => [validUserFeedbackPayload(['page' => ['resource_id' => 1.5]]), ['page.resource_id']],
    'resource ID numeric string' => [validUserFeedbackPayload(['page' => ['resource_id' => '123']]), ['page.resource_id']],
    'screenshots in JSON' => [validUserFeedbackPayload(['screenshots' => ['data:image/png;base64,abc']]), ['screenshots']],
    'invalid appearance' => [validUserFeedbackPayload(['environment' => ['appearance' => 'sepia']]), ['environment.appearance']],
    'too many events' => [validUserFeedbackPayload(['diagnostics' => array_fill(0, 11, [
        'type' => 'navigation',
        'occurred_at' => '2026-09-02T12:30:00.000Z',
        'path' => '/resources',
    ])]), ['diagnostics']],
    'malformed events' => [validUserFeedbackPayload(['diagnostics' => [['type' => 1], false]]), ['diagnostics.0.type', 'diagnostics.1']],
    'unknown event type' => [validUserFeedbackPayload(['diagnostics' => [[
        'type' => 'unknown',
        'occurred_at' => '2026-09-02T12:30:00.000Z',
    ]]]), ['diagnostics.0.type']],
    'navigation missing path' => [validUserFeedbackPayload(['diagnostics' => [[
        'type' => 'navigation',
        'occurred_at' => '2026-09-02T12:30:00.000Z',
    ]]]), ['diagnostics.0.path']],
    'javascript error missing message' => [validUserFeedbackPayload(['diagnostics' => [[
        'type' => 'javascript_error',
        'occurred_at' => '2026-09-02T12:30:00.000Z',
    ]]]), ['diagnostics.0.message']],
    'variant-specific extra key' => [validUserFeedbackPayload(['diagnostics' => [[
        'type' => 'navigation',
        'occurred_at' => '2026-09-02T12:30:00.000Z',
        'path' => '/resources',
        'status' => 200,
    ]]]), ['diagnostics.0.status']],
    'unknown nested environment key' => [validUserFeedbackPayload(['environment' => ['secret' => 'value']]), ['environment']],
    'forged submitter identity' => [validUserFeedbackPayload(['submitted_by_email' => 'forged@example.test']), ['submitted_by_email']],
]);

it('omits a missing or inaccessible resource ID while accepting the rest of the report', function (bool $resourceExists): void {
    Bus::fake();
    User::factory()->admin()->create();
    $submitter = User::factory()->create(['role' => UserRole::CURATOR]);
    $resourceId = $resourceExists ? Resource::factory()->create()->id : PHP_INT_MAX;
    Gate::before(fn (User $user, string $ability): ?bool => $user->is($submitter) && $ability === 'view' ? false : null);

    $this->actingAs($submitter)
        ->postJson('/feedback', validUserFeedbackPayload(['page' => ['resource_id' => $resourceId]]))
        ->assertAccepted();

    Bus::assertDispatched(DispatchUserFeedbackEmails::class, fn (DispatchUserFeedbackEmails $job): bool => $job->page === [
        'path' => '/resources',
        'title' => 'Resources — ERNIE',
    ]);
})->with(['missing' => false, 'inaccessible' => true]);

it('queues three screenshots at the exact byte limit with a saved resource and no diagnostics', function (): void {
    Bus::fake();
    $disk = Storage::fake('local');
    User::factory()->admin()->create();
    $resource = Resource::factory()->create();
    $jpeg = base64_decode('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z', true);
    $images = [
        paddedFeedbackScreenshot(2_000_000),
        paddedFeedbackScreenshot(2_000_000),
        UploadedFile::fake()->createWithContent('private-filename.jpeg', str_pad($jpeg, 1_000_000, "\0")),
    ];

    $response = $this->actingAs(User::factory()->create())->post('/feedback', [
        'feedback' => json_encode(validUserFeedbackPayload(['page' => ['resource_id' => $resource->id], 'diagnostics' => []]), JSON_THROW_ON_ERROR),
        'screenshots' => $images,
    ], FEEDBACK_MULTIPART_HEADERS)->assertAccepted();

    $names = ['screenshot-1.png', 'screenshot-2.png', 'screenshot-3.jpg'];
    $feedbackId = $response->json('feedback_id');
    Bus::assertDispatched(DispatchUserFeedbackEmails::class, fn (DispatchUserFeedbackEmails $job): bool => $job->page['resource_id'] === $resource->id
        && $job->diagnostics === [] && $job->screenshots === $names);

    foreach ($names as $index => $name) {
        $path = "feedback/{$feedbackId}/{$name}";
        expect($disk->get($path))->not->toBe($images[$index]->getContent())
            ->and($disk->getVisibility($path))->toBe('private')
            ->and(app(UserFeedbackScreenshotService::class)->read($feedbackId, $name))->toBe($images[$index]->getContent());
    }
});

it('rejects invalid multipart requests before creating files or jobs', function (Closure $mutate, string $error): void {
    Bus::fake();
    $disk = Storage::fake('local');
    User::factory()->admin()->create();
    $data = [
        'feedback' => json_encode(validUserFeedbackPayload(['diagnostics' => []]), JSON_THROW_ON_ERROR),
        'screenshots' => [UploadedFile::fake()->image('screen.png')],
    ];

    $this->actingAs(User::factory()->create())
        ->post('/feedback', $mutate($data), FEEDBACK_MULTIPART_HEADERS)
        ->assertUnprocessable()
        ->assertJsonValidationErrors($error);

    Bus::assertNotDispatched(DispatchUserFeedbackEmails::class);
    expect($disk->allFiles('feedback'))->toBeEmpty();
})->with([
    'malformed metadata' => [fn (array $data) => [...$data, 'feedback' => '{'], 'feedback'],
    'metadata is a list' => [fn (array $data) => [...$data, 'feedback' => '[1]'], 'feedback'],
    'outer fields are checked' => [fn (array $data) => [...$data, 'message' => 'Unexpected metadata'], 'message'],
    'nested screenshot references are rejected' => [fn (array $data) => [
        ...$data, 'feedback' => json_encode(validUserFeedbackPayload(['screenshots' => ['local.png']]), JSON_THROW_ON_ERROR),
    ], 'screenshots'],
    'more than three images' => [fn (array $data) => [...$data, 'screenshots' => array_fill(0, 4, $data['screenshots'][0])], 'screenshots'],
    'associative file keys' => [fn (array $data) => [...$data, 'screenshots' => ['first' => $data['screenshots'][0]]], 'screenshots'],
    'over the combined limit by one byte' => [fn (array $data) => [
        ...$data, 'screenshots' => [paddedFeedbackScreenshot(2_500_001), paddedFeedbackScreenshot(2_500_000)],
    ], 'screenshots'],
    'a filename that pretends to be a PNG' => [fn (array $data) => [
        ...$data, 'screenshots' => [UploadedFile::fake()->createWithContent('fake.png', 'this is plain text')],
    ], 'screenshots.0'],
    'a GIF' => [fn (array $data) => [...$data, 'screenshots' => [UploadedFile::fake()->image('file.gif')]], 'screenshots.0'],
]);

it('keeps attachments for a failed delivery retry and removes them after the whole batch succeeds', function (): void {
    config(['queue.default' => 'database', 'mail.default' => 'array']);
    $disk = Storage::fake('local');
    $admins = User::factory()->admin()->count(2)->create();
    $resource = Resource::factory()->create();
    $screenshot = UploadedFile::fake()->image('editor.png');
    $bytes = $screenshot->getContent();
    $response = $this->actingAs(User::factory()->create())->post('/feedback', [
        'feedback' => json_encode(validUserFeedbackPayload(['page' => ['resource_id' => $resource->id]]), JSON_THROW_ON_ERROR),
        'screenshots' => [$screenshot],
    ], FEEDBACK_MULTIPART_HEADERS)->assertAccepted();
    $path = "feedback/{$response->json('feedback_id')}/screenshot-1.png";

    $queue = Queue::connection('database');
    $fanOut = $queue->pop();
    expect($fanOut)->not->toBeNull();
    $fanOut->fire();

    $unavailable = Mockery::mock(TransportInterface::class);
    $unavailable->shouldReceive('send')->once()->andThrow(new TransportException('Test transport unavailable.'));
    Mail::mailer('array')->setSymfonyTransport($unavailable);
    $delivery = $queue->pop();
    expect($delivery)->not->toBeNull();
    expect(fn () => $delivery->fire())->toThrow(TransportException::class);
    $delivery->release();
    $disk->assertExists($path);

    $outbox = new ArrayTransport;
    Mail::mailer('array')->setSymfonyTransport($outbox);
    $queue->pop()->fire();
    $disk->assertExists($path);
    $queue->pop()->fire();
    $disk->assertMissing($path);

    $url = route('editor', ['resourceId' => $resource->id]);
    $recipients = [];
    foreach ($outbox->messages() as $sent) {
        $email = $sent->getOriginalMessage();
        expect($email)->toBeInstanceOf(Email::class);
        $recipients[] = $email->getTo()[0]->getAddress();
        expect($email->getHtmlBody())->toContain('Resource database ID', (string) $resource->id, $url)
            ->and($email->getTextBody())->toContain("Resource database ID: {$resource->id}", $url)
            ->and($email->getAttachments())->toHaveCount(1);
        $attachment = $email->getAttachments()[0];
        expect($attachment->getFilename())->toBe('screenshot-1.png')
            ->and($attachment->getMediaType().'/'.$attachment->getMediaSubtype())->toBe('image/png')
            ->and($attachment->getBody())->toBe($bytes);
    }
    expect($recipients)->toEqualCanonicalizing($admins->pluck('email')->all());
});

it('trims feedback and accepts an empty diagnostic history', function (): void {
    Bus::fake();
    $submitter = User::factory()->create();
    User::factory()->admin()->create();

    $this->actingAs($submitter)
        ->postJson('/feedback', validUserFeedbackPayload([
            'message' => '   Useful feedback with surrounding space.   ',
            'diagnostics' => [],
        ]))
        ->assertAccepted();

    Bus::assertDispatched(DispatchUserFeedbackEmails::class, fn (DispatchUserFeedbackEmails $job): bool => $job->feedbackMessage === 'Useful feedback with surrounding space.'
        && $job->diagnostics === []);
});

it('rate limits repeated submissions independently per user', function (): void {
    Bus::fake();
    $firstUser = User::factory()->create();
    $secondUser = User::factory()->create();
    User::factory()->admin()->create();

    foreach (range(1, 5) as $_) {
        $this->actingAs($firstUser)
            ->postJson('/feedback', validUserFeedbackPayload())
            ->assertAccepted();
    }

    $this->actingAs($firstUser)
        ->postJson('/feedback', validUserFeedbackPayload())
        ->assertTooManyRequests()
        ->assertHeader('Retry-After');

    $this->actingAs($secondUser)
        ->postJson('/feedback', validUserFeedbackPayload())
        ->assertAccepted();
});
