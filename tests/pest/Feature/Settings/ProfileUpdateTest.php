<?php

use App\Mail\WelcomeNewUser;
use App\Models\User;
use App\Notifications\ConfirmEmailChange;
use App\Notifications\EmailAddressChanged;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Mail\Transport\ArrayTransport;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Symfony\Component\Mailer\Exception\TransportException;
use Symfony\Component\Mailer\Transport\TransportInterface;

uses(RefreshDatabase::class);

test('profile page is displayed', function () {
    $user = User::factory()->create();

    $response = $this
        ->actingAs($user)
        ->get(route('profile.edit'));

    $response->assertOk();
});

function requestAccountEmailChange($test, User $user, string $email): string
{
    $test->actingAs($user)->patch(route('profile.update'), [
        'name' => 'Test User', 'email' => $email, 'current_password' => 'password',
    ])->assertSessionHasNoErrors()->assertSessionHas('status', 'email-change-requested');

    $url = '';
    Notification::assertSentOnDemand(ConfirmEmailChange::class, function ($message, $channels, $recipient) use ($email, &$url) {
        if ($recipient->routes['mail'] !== $email) {
            return false;
        }
        $url = $message->url;

        return true;
    });

    return $url;
}

test('changing the sign-in address requires the password and confirmation from the new mailbox', function () {
    Notification::fake();
    $user = User::factory()->create(['password_set_at' => null]);
    $old = $user->email;
    $reset = Password::createToken($user);
    $url = requestAccountEmailChange($this, $user, 'new@example.com');
    $this->get($url)->assertOk()->assertSee('Confirm email change');
    expect($user->refresh()->email)->toBe($old)->and($user->name)->toBe('Test User')
        ->and($user->password_set_at)->toBeNull()
        ->and(Password::tokenExists($user, $reset))->toBeTrue()
        ->and($user->email_change_hash)->not->toBe(basename($url));
    $this->post($url)->assertRedirect(route('login'));
    expect($user->refresh()->email)->toBe('new@example.com')
        ->and($user->email_verified_at)->not->toBeNull()->and($user->pending_email)->toBeNull()
        ->and($user->session_revision)->toBe(1)->and($user->password_set_at)->not->toBeNull();
    $this->assertDatabaseMissing('password_reset_tokens', ['email' => $old]);
    Notification::assertSentOnDemand(EmailAddressChanged::class, fn ($message, $channels, $recipient) => $recipient->routes['mail'] === $old);
    $this->post($url)->assertGone();
});

test('an incorrect password cannot request a mailbox change', function () {
    Notification::fake();
    $user = User::factory()->create();
    $this->actingAs($user)->patch(route('profile.update'), [
        'name' => $user->name, 'email' => 'new@example.com', 'current_password' => 'incorrect',
    ])->assertSessionHasErrors('current_password');
    expect($user->refresh()->pending_email)->toBeNull();
    Notification::assertNothingSent();
});

test('superseded and expired email confirmations cannot change the active address', function () {
    Notification::fake();
    $user = User::factory()->create();
    $old = $user->email;
    $first = requestAccountEmailChange($this, $user, 'first@example.com');
    $last = requestAccountEmailChange($this, $user, 'second@example.com');
    $this->post($first)->assertGone()->assertSee('request a new link');
    $this->travel(61)->minutes();
    $this->post($last)->assertGone();
    expect($user->fresh()->email)->toBe($old);
});

test('a competing registration preserves the old sign-in address', function () {
    Notification::fake();
    $user = User::factory()->create();
    $url = requestAccountEmailChange($this, $user, 'claimed@example.com');
    User::factory()->create(['email' => 'claimed@example.com']);
    $this->post($url)->assertConflict();
    expect($user->fresh()->email)->toBe($user->email);
});

test('email verification status is unchanged when the email address is unchanged', function () {
    $user = User::factory()->create(['email' => 'Legacy.Address@example.org']);

    $response = $this
        ->actingAs($user)
        ->patch(route('profile.update'), [
            'name' => 'Test User',
            'email' => $user->email,
        ]);

    $response
        ->assertSessionHasNoErrors()
        ->assertRedirect(route('profile.edit'));

    expect($user->refresh()->email_verified_at)->not->toBeNull();
});

test('user can delete their account', function () {
    $user = User::factory()->create();

    $response = $this
        ->actingAs($user)
        ->delete(route('profile.destroy'), [
            'password' => 'password',
        ]);

    $response
        ->assertSessionHasNoErrors()
        ->assertRedirect(route('home'));

    $this->assertGuest();
    expect($user->fresh())->toBeNull();
});

test('correct password must be provided to delete account', function () {
    $user = User::factory()->create();

    $response = $this
        ->actingAs($user)
        ->from(route('profile.edit'))
        ->delete(route('profile.destroy'), [
            'password' => 'wrong-password',
        ]);

    $response
        ->assertSessionHasErrors('password')
        ->assertRedirect(route('profile.edit'));

    expect($user->fresh())->not->toBeNull();
});

dataset('live email change mailers with a discard path', [
    'production failover' => ['production', 'failover'],
    'staging log' => ['staging', 'log'],
    'production array' => ['production', 'array'],
]);

test('a failed live email confirmation clears the pending request and can be retried', function (string $environment, string $defaultMailer) {
    $user = User::factory()->create();
    $originalEmail = $user->email;
    $changes = ['name' => $user->name, 'email' => 'new@example.com', 'current_password' => 'password'];
    $this->app->detectEnvironment(fn () => $environment);
    config(['mail.default' => $defaultMailer, 'mail.mailers.log.channel' => 'null']);

    $unavailable = Mockery::mock(TransportInterface::class);
    $unavailable->shouldReceive('send')->once()->andThrow(new TransportException('Test transport unavailable.'));
    Mail::extend('smtp', fn () => $unavailable);

    $this->actingAs($user)->patch(route('profile.update'), $changes)
        ->assertSessionHasErrors('email')->assertSessionMissing('status');
    expect($user->refresh()->email)->toBe($originalEmail)
        ->and($user->pending_email)->toBeNull()->and($user->email_change_hash)->toBeNull()
        ->and($user->email_change_expires_at)->toBeNull();

    $outbox = new ArrayTransport;
    Mail::mailer('smtp')->setSymfonyTransport($outbox);
    $this->patch(route('profile.update'), $changes)
        ->assertSessionHasNoErrors()->assertSessionHas('status', 'email-change-requested');
    expect($outbox->messages())->toHaveCount(1)
        ->and($outbox->messages()->first()->getEnvelope()->getRecipients()[0]->getAddress())->toBe($changes['email'])
        ->and($user->refresh()->pending_email)->toBe($changes['email']);
})->with('live email change mailers with a discard path');

test('queued email change alerts surface live transport failures and can be retried', function (string $environment, string $defaultMailer) {
    $this->app->detectEnvironment(fn () => $environment);
    config(['mail.default' => $defaultMailer, 'mail.mailers.log.channel' => 'null']);
    $recipient = Notification::route('mail', 'previous@example.com');
    $unavailable = Mockery::mock(TransportInterface::class);
    $unavailable->shouldReceive('send')->once()->andThrow(new TransportException('Test transport unavailable.'));
    Mail::extend('smtp', fn () => $unavailable);

    expect(fn () => $recipient->notify(new EmailAddressChanged))->toThrow(TransportException::class, 'Test transport unavailable.');

    $outbox = new ArrayTransport;
    Mail::mailer('smtp')->setSymfonyTransport($outbox);
    $recipient->notify(new EmailAddressChanged);
    expect($outbox->messages())->toHaveCount(1)
        ->and($outbox->messages()->first()->getEnvelope()->getRecipients()[0]->getAddress())->toBe('previous@example.com');
})->with('live email change mailers with a discard path');

test('email change notifications respect the configured provider in production and the preview mailer locally', function (string $environment, string $mailer) {
    $this->app->detectEnvironment(fn () => $environment);
    config(['mail.default' => $mailer]);
    $outbox = new ArrayTransport;
    Mail::extend($mailer, fn () => $outbox);

    Notification::route('mail', 'new@example.com')->notify(new ConfirmEmailChange('https://example.org/confirm'));
    Notification::route('mail', 'previous@example.com')->notify(new EmailAddressChanged);
    expect($outbox->messages())->toHaveCount(2);
})->with([
    'production provider' => ['production', 'postmark'],
    'local preview' => ['local', 'log'],
]);

test('a completed password reset revokes all existing sessions and the pending email change', function () {
    Notification::fake();
    $user = User::factory()->create(['password_set_at' => null]);
    $welcomeUrl = (new WelcomeNewUser($user))->welcomeUrl;
    $url = requestAccountEmailChange($this, $user, 'pending@example.com');
    $this->post(route('logout'));
    $token = Password::createToken($user);
    expect($user->refresh()->session_revision)->toBe(0);
    $this->post(route('password.store'), [
        'token' => $token, 'email' => $user->email, 'password' => 'new-password', 'password_confirmation' => 'new-password',
    ])->assertRedirect(route('login'));
    expect($user->refresh()->session_revision)->toBe(1)->and($user->pending_email)->toBeNull()
        ->and($user->password_set_at)->not->toBeNull();
    $this->get($welcomeUrl)->assertRedirect(route('login'))->assertSessionHas('status', 'Your password has already been set. Please log in.');
    $this->get($url)->assertGone();
});
