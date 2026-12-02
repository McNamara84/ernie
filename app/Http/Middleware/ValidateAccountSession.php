<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

final class ValidateAccountSession
{
    public const REVISION = 'account.session_revision';

    /** @param Closure(Request): Response $next */
    public function handle(Request $request, Closure $next): Response
    {
        if ($request->hasSession()) {
            $guard = Auth::guard('web');
            $user = $guard->user();
            if ($user !== null) {
                $session = $request->session();
                $validRevision = $guard->viaRemember() || $session->get(self::REVISION, 0) === $user->session_revision;
                if ($user->is_active && $validRevision) {
                    $session->put(self::REVISION, $user->session_revision);
                } else {
                    $guard->logoutCurrentDevice();
                    $session->invalidate();
                    $session->regenerateToken();
                }
            }
        }

        return $next($request);
    }
}
