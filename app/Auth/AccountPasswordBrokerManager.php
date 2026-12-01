<?php

declare(strict_types=1);

namespace App\Auth;

use Illuminate\Auth\Passwords\DatabaseTokenRepository;
use Illuminate\Auth\Passwords\PasswordBrokerManager;
use Illuminate\Auth\Passwords\TokenRepositoryInterface;

final class AccountPasswordBrokerManager extends PasswordBrokerManager
{
    /** @param array<string, mixed> $config */
    protected function createTokenRepository(array $config): TokenRepositoryInterface
    {
        $repository = parent::createTokenRepository($config);
        if (! $repository instanceof DatabaseTokenRepository) {
            return $repository;
        }

        return new ExpiringResetTokens(
            $repository->getConnection(), $repository->getHasher(), $config['table'],
            $this->app->make('encrypter')->getKey(), ($config['expire'] ?? 60) * 60, $config['throttle'] ?? 0,
        );
    }
}
