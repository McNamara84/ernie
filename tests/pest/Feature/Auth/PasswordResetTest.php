<?php

use App\Models\User;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;

uses(RefreshDatabase::class);

test('reset password link screen can be rendered', function () {
    $response = $this->get(route('password.request'));

    $response->assertStatus(200);
});

test('reset password link can be requested', function () {
    Notification::fake();

    $user = User::factory()->create();

    $this->post(route('password.email'), ['email' => $user->email]);

    Notification::assertSentTo($user, ResetPassword::class);
});

test('reset password screen can be rendered', function () {
    Notification::fake();

    $user = User::factory()->create();

    $this->post(route('password.email'), ['email' => $user->email]);

    Notification::assertSentTo($user, ResetPassword::class, function ($notification) {
        $response = $this->get(route('password.reset', $notification->token));

        $response->assertStatus(200);

        return true;
    });
});

test('password can be reset with valid token', function () {
    Notification::fake();

    $user = User::factory()->create();

    $this->post(route('password.email'), ['email' => $user->email]);

    Notification::assertSentTo($user, ResetPassword::class, function ($notification) use ($user) {
        $response = $this->post(route('password.store'), [
            'token' => $notification->token,
            'email' => $user->email,
            'password' => 'password',
            'password_confirmation' => 'password',
        ]);

        $response
            ->assertSessionHasNoErrors()
            ->assertRedirect(route('login'));

        return true;
    });
});

test('password cannot be reset with invalid token', function () {
    $user = User::factory()->create();

    $response = $this->post(route('password.store'), [
        'token' => 'invalid-token',
        'email' => $user->email,
        'password' => 'newpassword123',
        'password_confirmation' => 'newpassword123',
    ]);

    $response->assertSessionHasErrors('email');
});

test('new reset tokens last one hour while existing tokens retain their original expiry and cleanup window', function () {
    $old = User::factory()->create();
    $new = User::factory()->create();
    $oldToken = Password::createToken($old);
    DB::table('password_reset_tokens')->where('email', $old->email)->update(['expires_at' => null]);
    $newToken = Password::createToken($new);
    expect(DB::table('password_reset_tokens')->where('email', $new->email)->value('expires_at'))->not->toBeNull();
    $this->travel(61)->minutes();
    Password::getRepository()->deleteExpired();
    expect(Password::tokenExists($old, $oldToken))->toBeTrue()
        ->and(Password::tokenExists($new, $newToken))->toBeFalse();
    $this->travel(72)->hours();
    Password::getRepository()->deleteExpired();
    $this->assertDatabaseMissing('password_reset_tokens', ['email' => $old->email]);
});
