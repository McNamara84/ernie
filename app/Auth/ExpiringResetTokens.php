<?php

declare(strict_types=1);

namespace App\Auth;

use Illuminate\Auth\Passwords\DatabaseTokenRepository;
use Illuminate\Contracts\Auth\CanResetPassword;
use Illuminate\Database\Query\Builder;
use SensitiveParameter;

final class ExpiringResetTokens extends DatabaseTokenRepository
{
    private const LEGACY_MINUTES = 4320;

    /** @return array<string, mixed> */
    protected function getPayload($email, #[SensitiveParameter] $token): array
    {
        return [...parent::getPayload($email, $token), 'expires_at' => now()->addSeconds($this->expires)];
    }

    public function exists(CanResetPassword $user, #[SensitiveParameter] $token): bool
    {
        $hash = $this->getTable()->where('email', $user->getEmailForPasswordReset())
            ->where(fn (Builder $q) => $q->where('expires_at', '>=', now())
                ->orWhere(fn (Builder $legacy) => $legacy->whereNull('expires_at')
                    ->where('created_at', '>=', now()->subMinutes(self::LEGACY_MINUTES))))
            ->value('token');

        return is_string($hash) && $this->hasher->check($token, $hash);
    }

    public function deleteExpired(): void
    {
        $this->getTable()->where('expires_at', '<', now())
            ->orWhere(fn (Builder $legacy) => $legacy->whereNull('expires_at')
                ->where('created_at', '<', now()->subMinutes(self::LEGACY_MINUTES)))
            ->delete();
    }
}
