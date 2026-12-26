import { useEffect } from 'react';

import { refreshCsrfToken } from '@/lib/api-client';

/**
 * Hook that ensures the session and CSRF token are properly initialized.
 *
 * The 419 CSRF error typically occurs when:
 * 1. Docker containers are freshly started (empty session database)
 * 2. The session has expired
 * 3. The CSRF token cookie and meta tag are out of sync
 *
 * A new token before the first request prevents these errors. If this fails, the
 * user can still go on, because `apiFetch` refreshes a rejected token on its own.
 */
export function useSessionWarmup(): void {
    useEffect(() => {
        void refreshCsrfToken();
    }, []);
}
