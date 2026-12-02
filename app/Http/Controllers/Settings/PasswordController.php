<?php

declare(strict_types=1);

namespace App\Http\Controllers\Settings;

use App\Http\Controllers\Controller;
use App\Http\Middleware\ValidateAccountSession;
use App\Http\Requests\Settings\UpdatePasswordRequest;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;

class PasswordController extends Controller
{
    /**
     * Show the user's password settings page.
     */
    public function edit(): Response
    {
        return Inertia::render('settings/password');
    }

    /**
     * Update the user's password.
     */
    public function update(UpdatePasswordRequest $request): RedirectResponse
    {
        $validated = $request->validated();

        $user = $request->user();

        if (! $user) {
            return redirect()->route('login');
        }

        $revision = DB::transaction(function () use ($user, $validated): int {
            $account = User::query()->lockForUpdate()->findOrFail($user->id);
            if (! $account->is_active || ! Hash::check($validated['current_password'], (string) $account->password)) {
                throw ValidationException::withMessages(['current_password' => __('auth.password')]);
            }

            return $account->revokeSessions(['password' => Hash::make($validated['password'])]);
        });

        $request->session()->regenerate();
        $request->session()->put(ValidateAccountSession::REVISION, $revision);

        return back();
    }
}
