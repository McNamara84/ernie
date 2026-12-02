<?php

declare(strict_types=1);

namespace App\Http\Controllers\Settings;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Notifications\EmailAddressChanged;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;

final class EmailChangeController extends Controller
{
    public function show(User $user, string $token): Response
    {
        $this->pendingAddress($user, $token);

        return response()->view('auth.confirm-email-change', ['user' => $user, 'token' => $token])->header('Cache-Control', 'private, no-store');
    }

    public function store(User $user, string $token): RedirectResponse
    {
        try {
            DB::transaction(function () use ($user, $token): void {
                $account = User::query()->lockForUpdate()->findOrFail($user->id);
                $email = $this->pendingAddress($account, $token);
                abort_if(User::where('email', $email)->whereKeyNot($account->id)->exists(), 409, 'This address is already in use.');
                $previous = $account->email;
                Password::deleteToken($account);
                $account->revokeSessions(['email' => $email, 'email_verified_at' => now()]);
                $account->email = $email;
                Password::deleteToken($account);
                Notification::route('mail', $previous)->notify((new EmailAddressChanged)->afterCommit());
            });
        } catch (UniqueConstraintViolationException) {
            abort(409, 'This address is already in use.');
        }

        return to_route('login')->with('status', 'Your email address has been confirmed. Sign in with your new address.');
    }

    private function pendingAddress(User $user, string $token): string
    {
        $email = $user->pending_email;
        if (! $user->is_active || $email === null || $user->email_change_hash === null
            || ! $user->email_change_expires_at?->isFuture() || ! hash_equals($user->email_change_hash, hash('sha256', $token))) {
            abort(response()->view('auth.confirm-email-change', ['expired' => true], 410)->header('Cache-Control', 'private, no-store'));
        }

        return $email;
    }
}
