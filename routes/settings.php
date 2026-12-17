<?php

use App\Http\Controllers\CommunityController;
use App\Http\Controllers\LandingPageDomainController;
use App\Http\Controllers\Settings\AppearanceController;
use App\Http\Controllers\Settings\AssistanceAccordionController;
use App\Http\Controllers\Settings\CurationAccordionController;
use App\Http\Controllers\Settings\EditorSettingsController;
use App\Http\Controllers\Settings\EmailChangeController;
use App\Http\Controllers\Settings\FontSizeController;
use App\Http\Controllers\Settings\PasswordController;
use App\Http\Controllers\Settings\ProfileController;
use Illuminate\Support\Facades\Route;

Route::middleware('auth')->group(function () {
    // Editor Settings (Admin, Group Leader only - Issue #379)
    Route::middleware(['can:access-editor-settings'])->group(function () {
        Route::get('settings', [EditorSettingsController::class, 'index'])->name('settings');
        Route::post('settings', [EditorSettingsController::class, 'update'])->name('settings.update');

        // Landing Page Domains API (Issue #540)
        // Note: GET listing is at /api/landing-page-domains/list in web.php (available to all authenticated users).
        Route::post('api/landing-page-domains', [LandingPageDomainController::class, 'store'])->name('landing-page-domains.store');
        Route::delete('api/landing-page-domains/{landing_page_domain}', [LandingPageDomainController::class, 'destroy'])->name('landing-page-domains.destroy');

        // Communities API (Issue: Community categorization)
        Route::post('api/communities', [CommunityController::class, 'store'])->name('api.communities.store');
        Route::patch('api/communities/{community}', [CommunityController::class, 'update'])->name('api.communities.update');
        Route::delete('api/communities/{community}', [CommunityController::class, 'destroy'])->name('api.communities.destroy');

        // Older editor sessions use the same authorization and write operations.
        Route::post('api/datacenters', [CommunityController::class, 'store'])->name('datacenters.store');
        Route::patch('api/datacenters/{community}', [CommunityController::class, 'update'])->name('datacenters.update');
        Route::delete('api/datacenters/{community}', [CommunityController::class, 'destroy'])->name('datacenters.destroy');
    });

    // Personal settings (all authenticated users)
    Route::get('settings/profile', [ProfileController::class, 'edit'])->name('profile.edit');
    Route::patch('settings/profile', [ProfileController::class, 'update'])->middleware('throttle:profile-email-change')->name('profile.update');
    Route::delete('settings/profile', [ProfileController::class, 'destroy'])->name('profile.destroy');

    Route::get('settings/password', [PasswordController::class, 'edit'])->name('password.edit');

    Route::put('settings/password', [PasswordController::class, 'update'])
        ->middleware('throttle:6,1')
        ->name('password.update');

    Route::put('settings/font-size', [FontSizeController::class, 'update'])->name('font-size.update');
    Route::put('settings/curation-accordion', [CurationAccordionController::class, 'update'])->name('curation-accordion.update');
    Route::put('settings/assistance-accordion', [AssistanceAccordionController::class, 'update'])->name('assistance-accordion.update');

    Route::get('settings/appearance', AppearanceController::class)->name('appearance');
});

Route::middleware('throttle:10,1')->prefix('settings/confirm-email/{user}/{token}')
    ->where(['user' => '[0-9]+', 'token' => '[a-zA-Z0-9]{64}'])->group(function () {
        Route::get('/', [EmailChangeController::class, 'show'])->name('profile.email.confirm');
        Route::post('/', [EmailChangeController::class, 'store'])->name('profile.email.apply');
    });
