<?php

use App\Models\User;
use App\Notifications\ConfirmEmailChange;
use App\Notifications\EmailAddressChanged;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Symfony\Component\Mailer\Exception\TransportException;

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
    $user = User::factory()->create();
    $old = $user->email;
    $reset = Password::createToken($user);
    $url = requestAccountEmailChange($this, $user, 'new@example.com');
    $this->get($url)->assertOk()->assertSee('Confirm email change');
    expect($user->refresh()->email)->toBe($old)->and($user->name)->toBe('Test User')
        ->and(Password::tokenExists($user, $reset))->toBeTrue()
        ->and($user->email_change_hash)->not->toBe(basename($url));
    $this->post($url)->assertRedirect(route('login'));
    expect($user->refresh()->email)->toBe('new@example.com')
        ->and($user->email_verified_at)->not->toBeNull()->and($user->pending_email)->toBeNull()
        ->and($user->session_revision)->toBe(1);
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

test('a mail transport failure clears the undelivered request so the profile can retry', function () {
    $user = User::factory()->create();
    Notification::shouldReceive('send')->once()->andThrow(new TransportException('Test transport unavailable.'));
    $this->actingAs($user)->patch(route('profile.update'), [
        'name' => $user->name, 'email' => 'new@example.com', 'current_password' => 'password',
    ])->assertSessionHasErrors('email');
    expect($user->refresh()->pending_email)->toBeNull();
});

test('a completed password reset revokes all existing sessions and the pending email change', function () {
    Notification::fake();
    $user = User::factory()->create();
    $url = requestAccountEmailChange($this, $user, 'pending@example.com');
    $this->post(route('logout'));
    $token = Password::createToken($user);
    expect($user->refresh()->session_revision)->toBe(0);
    $this->post(route('password.store'), [
        'token' => $token, 'email' => $user->email, 'password' => 'new-password', 'password_confirmation' => 'new-password',
    ])->assertRedirect(route('login'));
    expect($user->refresh()->session_revision)->toBe(1)->and($user->pending_email)->toBeNull();
    $this->get($url)->assertGone();
});
