<?php

declare(strict_types=1);

namespace App\Http\Controllers\Settings;

use App\Http\Controllers\Controller;
use App\Http\Requests\Settings\DeleteProfileRequest;
use App\Http\Requests\Settings\ProfileUpdateRequest;
use App\Models\User;
use App\Notifications\ConfirmEmailChange;
use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;

class ProfileController extends Controller
{
    /**
     * Show the user's profile settings page.
     */
    public function edit(Request $request): Response
    {
        return Inertia::render('settings/profile', [
            'mustVerifyEmail' => $request->user() instanceof MustVerifyEmail,
            'pendingEmail' => $request->user()?->email_change_expires_at?->isFuture() ? $request->user()->pending_email : null,
            'status' => $request->session()->get('status'),
        ]);
    }

    /**
     * Update the user's profile settings.
     */
    public function update(ProfileUpdateRequest $request): RedirectResponse
    {
        $user = $request->user();

        if (! $user) {
            return redirect()->route('login');
        }

        $confirmation = DB::transaction(function () use ($user, $request): ?ConfirmEmailChange {
            $account = User::query()->lockForUpdate()->findOrFail($user->id);
            $account->name = $request->validated('name');
            $email = $request->validated('email');
            $notification = null;
            if ($email !== mb_strtolower($account->email)) {
                if (! $account->is_active || ! Hash::check((string) $request->validated('current_password'), (string) $account->password)) {
                    throw ValidationException::withMessages(['current_password' => __('auth.password')]);
                }
                $token = Str::random(64);
                $account->pending_email = $email;
                $account->email_change_hash = hash('sha256', $token);
                $account->email_change_expires_at = now()->addHour();
                $notification = new ConfirmEmailChange(route('profile.email.confirm', ['user' => $account->id, 'token' => $token]));
            }
            $account->save();

            return $notification;
        });

        if ($confirmation !== null) {
            try {
                Notification::route('mail', $request->validated('email'))->notify($confirmation);
            } catch (TransportExceptionInterface) {
                // A concurrent, successfully delivered request must keep its own token.
                User::whereKey($user->id)->where('email_change_hash', hash('sha256', basename($confirmation->url)))
                    ->update(['pending_email' => null, 'email_change_hash' => null, 'email_change_expires_at' => null]);

                return back()->withErrors(['email' => 'The confirmation email could not be delivered. Submit the change again to retry.']);
            }

            return to_route('profile.edit')->with('status', 'email-change-requested');
        }

        return to_route('profile.edit');
    }

    /**
     * Delete the user's account.
     */
    public function destroy(DeleteProfileRequest $request): RedirectResponse
    {
        $user = $request->user();

        if (! $user) {
            return redirect()->route('login');
        }

        Auth::logout();

        $user->delete();

        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return redirect('/');
    }
}
