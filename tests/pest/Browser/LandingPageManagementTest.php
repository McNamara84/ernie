<?php

declare(strict_types=1);

use App\Enums\UserRole;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Models\User;
use Tests\TestCase;

uses()->group('landing-pages', 'browser');

it('opens landing page setup for a selected resource without a landing page', function (UserRole $role): void {
    /** @var TestCase $this */
    $this->actingAs(User::factory()->create(['role' => $role]));
    $resource = Resource::factory()->create();

    visit('/resources')
        ->assertNoSmoke()
        ->click('[data-testid="resources-row-checkbox-'.$resource->id.'"]')
        ->click('[data-testid="resources-action-setup-landing-page"]')
        ->assertSeeIn('[role="dialog"]', 'Setup Landing Page')
        ->assertSeeIn('#template', 'Use automatic template');
})->with([
    'curator' => [UserRole::CURATOR],
    'beginner' => [UserRole::BEGINNER],
]);

it('loads the template and download URL of a selected draft landing page', function (?string $customTemplateName): void {
    /** @var TestCase $this */
    $curator = User::factory()->curator()->create();
    $this->actingAs($curator);

    $resource = Resource::factory()->create();
    $customTemplate = $customTemplateName === null ? null : LandingPageTemplate::factory()->create([
        'name' => $customTemplateName,
        'created_by' => $curator->id,
        'is_default' => false,
    ]);
    $downloadUrl = 'https://downloads.example.org/dataset.zip';
    LandingPage::factory()->draft()->create([
        'resource_id' => $resource->id,
        'landing_page_template_id' => $customTemplate?->id,
        'ftp_url' => $downloadUrl,
    ]);

    $page = visit('/resources')
        ->assertNoSmoke()
        ->click('[data-testid="resources-row-checkbox-'.$resource->id.'"]')
        ->click('[data-testid="resources-action-setup-landing-page"]')
        ->assertSeeIn('#template', $customTemplateName ?? 'Use automatic template')
        ->assertValue('#ftp-url', $downloadUrl);

    if ($customTemplate !== null) {
        $page->assertDontSeeIn('#template', 'Templates Resources');
    }
})->with([
    'automatic resource template' => [null],
    'assigned resource template' => ['Geochemistry'],
]);
