<?php

declare(strict_types=1);

namespace App\Http\Controllers\Settings;

use App\Http\Controllers\Controller;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;

/**
 * Sends old links to /settings to the right page until the Repository Settings take over this URL (#1446).
 *
 * The redirect is temporary (302) on purpose: browsers cache permanent redirects, and /settings is reused later.
 */
final class SettingsRedirectController extends Controller
{
    public function __invoke(Request $request): RedirectResponse
    {
        if ($request->user()?->can('access-editor-settings') === true) {
            return redirect()->route('data-editor-settings', $request->query());
        }

        return redirect()->route('profile.edit');
    }
}
