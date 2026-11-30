<?php

use App\Http\Middleware\ValidateAccountSession;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;

uses(RefreshDatabase::class);

test('login screen can be rendered', function () {
    $response = $this->get(route('login'));

    $response->assertStatus(200);
});

test('users can authenticate using the login screen', function () {
    $user = User::factory()->create();

    $response = $this->post(route('login.store'), [
        'email' => $user->email,
        'password' => 'password',
    ]);

    $this->assertAuthenticated();
    $response->assertRedirect(route('dashboard', absolute: false));
    $response->assertSessionHas('guided_tours.autostart_after_login', true);
});

test('users can not authenticate with invalid password', function () {
    $user = User::factory()->create();

    $this->post(route('login.store'), [
        'email' => $user->email,
        'password' => 'wrong-password',
    ]);

    $this->assertGuest();
});

test('users can logout', function () {
    $user = User::factory()->create();

    $response = $this->actingAs($user)->post(route('logout'));

    $this->assertGuest();
    $response->assertRedirect(route('home'));
});

test('users are rate limited', function () {
    $user = User::factory()->create();

    for ($i = 0; $i < 5; $i++) {
        $this->post(route('login.store'), [
            'email' => $user->email,
            'password' => 'wrong-password',
        ])->assertStatus(302)->assertSessionHasErrors([
            'email' => 'These credentials do not match our records.',
        ]);
    }

    $response = $this->post(route('login.store'), [
        'email' => $user->email,
        'password' => 'wrong-password',
    ]);

    $response->assertSessionHasErrors('email');

    $errors = session('errors');

    $this->assertStringContainsString('Too many login attempts', $errors->first('email'));
});

test('legacy active sessions acquire revision zero and revoked credentials stay invalid after reactivation', function () {
    $user = User::factory()->create(['password_set_at' => null]);
    $guard = Auth::guard('web');
    $key = $guard->getName();
    $remember = $user->getRememberToken();
    $this->withSession([$key => $user->id])->get(route('profile.edit'))
        ->assertOk()->assertSessionHas(ValidateAccountSession::REVISION, 0);
    $user->revokeSessions(['is_active' => false]);
    Auth::forgetGuards();
    $this->get(route('profile.edit'))->assertRedirect(route('login'));
    $user->revokeSessions(['is_active' => true]);
    expect($user->refresh()->getRememberToken())->not->toBe($remember)
        ->and($user->password_set_at)->toBeNull();
    Auth::forgetGuards();
    $this->withSession([$key => $user->id, ValidateAccountSession::REVISION => 0])->get(route('profile.edit'))
        ->assertRedirect(route('login'));
    $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password'])
        ->assertSessionHas(ValidateAccountSession::REVISION, 2);
});

test('remembered credentials restore a new session only while their token remains current', function () {
    $user = User::factory()->create();
    $response = $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password', 'remember' => true]);
    $cookie = Auth::guard('web')->getRecallerName();
    $remember = $response->getCookie($cookie)?->getValue();
    expect($remember)->toBeString();
    session()->invalidate();
    Auth::forgetGuards();
    $this->withCookie($cookie, $remember)->get(route('profile.edit'))
        ->assertOk()->assertSessionHas(ValidateAccountSession::REVISION, 0);
    $user->revokeSessions(['is_active' => false]);
    $user->revokeSessions(['is_active' => true]);
    session()->invalidate();
    Auth::forgetGuards();
    $this->withCookie($cookie, $remember)->get(route('profile.edit'))->assertRedirect(route('login'));
    $this->assertGuest();
});
