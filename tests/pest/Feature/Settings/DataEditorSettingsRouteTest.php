<?php

declare(strict_types=1);

use App\Models\User;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\withoutVite;

/*
 * Issue #1445: the Editor Settings moved from /settings to /data-editor-settings.
 * /settings stays a temporary redirect until the Repository Settings use it.
 */

beforeEach(function () {
    withoutVite();
});

dataset('editor settings roles', [
    'admin' => fn () => User::factory()->admin()->create(),
    'group leader' => fn () => User::factory()->groupLeader()->create(),
]);

dataset('other roles', [
    'curator' => fn () => User::factory()->curator()->create(),
    'beginner' => fn () => User::factory()->beginner()->create(),
]);

test('admins and group leaders open the Data Editor Settings at their new address', function (User $user) {
    $this->actingAs($user)
        ->get('/data-editor-settings?section=thesauri')
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->component('data-editor-settings')
            ->where('focusSection', 'thesauri'));
})->with('editor settings roles');

test('curators and beginners cannot open or save the Data Editor Settings', function (User $user) {
    $this->actingAs($user)->get('/data-editor-settings')->assertForbidden();
    $this->actingAs($user)->post('/data-editor-settings', [])->assertForbidden();
})->with('other roles');

test('guests are sent to the login from the old and the new address', function (string $url) {
    $this->get($url)->assertRedirect(route('login'));
})->with(['/data-editor-settings', '/settings']);

test('the old address sends admins and group leaders to the Data Editor Settings with a temporary redirect', function (User $user) {
    $this->actingAs($user)
        ->get('/settings')
        ->assertStatus(302)
        ->assertRedirect('/data-editor-settings');

    $this->actingAs($user)
        ->get('/settings?section=thesauri')
        ->assertStatus(302)
        ->assertRedirect('/data-editor-settings?section=thesauri');
})->with('editor settings roles');

test('the old address sends curators and beginners to their profile settings', function (User $user) {
    $this->actingAs($user)
        ->get('/settings')
        ->assertStatus(302)
        ->assertRedirect('/settings/profile');
})->with('other roles');

test('the old address no longer accepts saving', function () {
    $this->actingAs(User::factory()->admin()->create())
        ->post('/settings', [])
        ->assertMethodNotAllowed();
});

test('personal settings keep their addresses for every role', function (User $user) {
    $this->actingAs($user);

    foreach (['/settings/profile', '/settings/password', '/settings/appearance'] as $url) {
        $this->get($url)->assertOk();
    }

    $this->put('/settings/font-size', ['font_size_preference' => 'large'])->assertSessionHasNoErrors();
})->with([
    'admin' => fn () => User::factory()->admin()->create(),
    'beginner' => fn () => User::factory()->beginner()->create(),
]);

test('invalid Data Editor Settings return to the new address with errors', function () {
    $this->actingAs(User::factory()->admin()->create())
        ->from('/data-editor-settings')
        ->post('/data-editor-settings', ['resourceTypes' => 'invalid'])
        ->assertRedirect('/data-editor-settings')
        ->assertSessionHasErrors('resourceTypes');
});
