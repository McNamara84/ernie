import '../css/app.css';

import { createInertiaApp, type ResolvedComponent } from '@inertiajs/react';
import { resolvePageComponent } from 'laravel-vite-plugin/inertia-helpers';
import { createRoot } from 'react-dom/client';

import { initializeTheme } from './hooks/use-appearance';
import { initializeFontSize } from './hooks/use-font-size';
import { formatInertiaPageTitle } from './lib/inertia-page-title';
import { createQueryClient } from './lib/query-client';
import { QueryProvider } from './providers/query-provider';

const appName = import.meta.env.VITE_APP_NAME || 'Laravel';

// Inject notification animation styles once at module load.
// This avoids race conditions that could occur if styles were injected
// dynamically when the notification is created.
const notificationStyleId = 'session-refresh-notification-styles';
if (typeof document !== 'undefined' && !document.getElementById(notificationStyleId)) {
    const style = document.createElement('style');
    style.id = notificationStyleId;
    style.textContent = `
        @keyframes session-notification-slide-in {
            from { transform: translateX(100%); opacity: 0; }
            to { transform: translateX(0); opacity: 1; }
        }
        @keyframes session-notification-slide-out {
            from { transform: translateX(0); opacity: 1; }
            to { transform: translateX(100%); opacity: 0; }
        }
    `;
    document.head.appendChild(style);
}

// Track if we've shown the CSRF refresh notification to avoid spamming
let csrfRefreshNotificationShown = false;

/**
 * Shows a brief notification to the user explaining the session refresh.
 * This improves UX by informing users why the page reloaded.
 * Animation styles are pre-defined at module load to avoid race conditions.
 *
 * The notification is non-blocking (pointer-events: none) to avoid interfering
 * with user interactions, and auto-dismisses after 3 seconds.
 */
function showSessionRefreshNotification(): void {
    if (csrfRefreshNotificationShown) {
        return;
    }

    csrfRefreshNotificationShown = true;

    // Create a toast-like notification
    const notification = document.createElement('div');
    notification.id = 'session-refresh-notification';
    notification.setAttribute('role', 'status');
    notification.setAttribute('aria-live', 'polite');
    notification.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        background: #1f2937;
        color: white;
        padding: 12px 20px;
        border-radius: 8px;
        box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1);
        z-index: 9999;
        font-family: system-ui, -apple-system, sans-serif;
        font-size: 14px;
        max-width: 280px;
        pointer-events: none;
        animation: session-notification-slide-in 0.3s ease-out;
    `;
    notification.innerHTML = `
        <div style="display: flex; align-items: center; gap: 10px;">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/>
                <path d="M21 3v5h-5"/>
            </svg>
            <span>Session refreshed</span>
        </div>
    `;

    document.body.appendChild(notification);

    // Auto-remove after 3 seconds (reduced from 5s for less intrusion)
    setTimeout(() => {
        notification.style.animation = 'session-notification-slide-out 0.3s ease-out forwards';
        setTimeout(() => {
            notification.remove();
            csrfRefreshNotificationShown = false;
        }, 300);
    }, 3000);
}

// Check if lib/api-client.ts just reloaded the page because of an expired session and show notification
try {
    if (sessionStorage.getItem('csrf_refresh_pending') === 'true') {
        sessionStorage.removeItem('csrf_refresh_pending');
        // Show notification after DOM is ready
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', showSessionRefreshNotification);
        } else {
            setTimeout(showSessionRefreshNotification, 100);
        }
    }
} catch {
    // Intentionally ignored: sessionStorage may be unavailable in private browsing
    // mode or when storage quota is exceeded. This only affects the notification
    // display, not the core session refresh functionality.
}

// Single QueryClient instance shared across the entire client-side session.
// Created once at bootstrap to preserve cache across Inertia page visits.
const queryClient = createQueryClient();

createInertiaApp({
    title: (title, page) => formatInertiaPageTitle(title, page, appName),
    resolve: (name) => resolvePageComponent(`./pages/${name}.tsx`, import.meta.glob<ResolvedComponent>('./pages/**/*.tsx', { import: 'default' })),
    setup({ el, App, props }) {
        // Initialize font size before rendering
        const fontSizePreference = props.initialPage.props.fontSizePreference as 'regular' | 'large';
        initializeFontSize(fontSizePreference);

        const root = createRoot(el);
        root.render(
            <QueryProvider client={queryClient}>
                <App {...props} />
            </QueryProvider>,
        );
    },
    progress: false,
});

document.addEventListener('inertia:error', (event) => {
    const detail = (event as CustomEvent).detail;
    if (detail?.response?.status === 419) {
        console.warn('CSRF token expired, refreshing page...');
        setTimeout(() => {
            window.location.reload();
        }, 100);
    }
});

// This will set light / dark mode on load...
initializeTheme();
