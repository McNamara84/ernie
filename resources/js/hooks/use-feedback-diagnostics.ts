import { router, usePage } from '@inertiajs/react';
import { useEffect } from 'react';

import { type ApiFailure, onApiFailure } from '@/lib/api-client';
import {
    feedbackPathFromUrl,
    initializeFeedbackDiagnostics,
    recordFeedbackDiagnostic,
    sanitizeFeedbackDiagnosticMessage,
} from '@/lib/feedback-diagnostics';
import type { SharedData } from '@/types';
import type { FeedbackHttpErrorDiagnostic } from '@/types/feedback';

function javascriptErrorMessage(value: unknown, fallback: string): string {
    if (value instanceof Error) return `${value.name}: ${value.message}`;
    if (typeof value === 'string') return value;
    return fallback;
}

function httpDiagnostic({ url, method, status }: ApiFailure): FeedbackHttpErrorDiagnostic | null {
    const path = feedbackPathFromUrl(url);
    if (path === null || /\/feedback\/?$/.test(path)) return null;

    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method)) return null;

    return {
        type: 'http_error',
        occurred_at: new Date().toISOString(),
        method: method as FeedbackHttpErrorDiagnostic['method'],
        path,
        ...(status === null ? {} : { status }),
        message: sanitizeFeedbackDiagnosticMessage(status === null ? 'Network request failed' : `HTTP request failed (${status})`),
    };
}

export function useFeedbackDiagnostics(): void {
    const userId = usePage<SharedData>().props.auth.user.id;

    useEffect(() => {
        initializeFeedbackDiagnostics(userId);

        const initialPath = feedbackPathFromUrl(window.location.href);
        if (initialPath !== null) {
            recordFeedbackDiagnostic(userId, {
                type: 'navigation',
                occurred_at: new Date().toISOString(),
                path: initialPath,
            });
        }

        const removeFinish = router.on('finish', (event) => {
            if (!event.detail.visit.completed) return;

            const path = feedbackPathFromUrl(window.location.href);
            if (path !== null) {
                recordFeedbackDiagnostic(userId, {
                    type: 'navigation',
                    occurred_at: new Date().toISOString(),
                    path,
                });
            }
        });

        const removeFailureListener = onApiFailure((failure) => {
            const diagnostic = httpDiagnostic(failure);
            if (diagnostic !== null) recordFeedbackDiagnostic(userId, diagnostic);
        });

        const handleError = (event: ErrorEvent) => {
            const message = sanitizeFeedbackDiagnosticMessage(javascriptErrorMessage(event.error, event.message || 'JavaScript error'));
            if (message !== '') {
                recordFeedbackDiagnostic(userId, {
                    type: 'javascript_error',
                    occurred_at: new Date().toISOString(),
                    message,
                });
            }
        };

        const handleRejection = (event: PromiseRejectionEvent) => {
            const message = sanitizeFeedbackDiagnosticMessage(javascriptErrorMessage(event.reason, 'Unhandled promise rejection'));
            if (message !== '') {
                recordFeedbackDiagnostic(userId, {
                    type: 'javascript_error',
                    occurred_at: new Date().toISOString(),
                    message,
                });
            }
        };

        window.addEventListener('error', handleError);
        window.addEventListener('unhandledrejection', handleRejection);

        return () => {
            removeFinish();
            removeFailureListener();
            window.removeEventListener('error', handleError);
            window.removeEventListener('unhandledrejection', handleRejection);
        };
    }, [userId]);
}
