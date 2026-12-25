import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    initialize: vi.fn(),
    onApiFailure: vi.fn(),
    path: vi.fn((value?: string) => {
        if (!value) return null;
        const url = new URL(value, window.location.origin);
        return url.origin === window.location.origin ? url.pathname : null;
    }),
    record: vi.fn(),
    removeFailureListener: vi.fn(),
    removeFinish: vi.fn(),
    routerOn: vi.fn(),
    sanitize: vi.fn((value: string) => value),
}));

vi.unmock('@/hooks/use-feedback-diagnostics');

vi.mock('@inertiajs/react', () => ({
    router: { on: mocks.routerOn },
    usePage: () => ({ props: { auth: { user: { id: 17 } } } }),
}));

vi.mock('@/lib/api-client', () => ({ onApiFailure: mocks.onApiFailure }));

vi.mock('@/lib/feedback-diagnostics', () => ({
    feedbackPathFromUrl: mocks.path,
    initializeFeedbackDiagnostics: mocks.initialize,
    recordFeedbackDiagnostic: mocks.record,
    sanitizeFeedbackDiagnosticMessage: mocks.sanitize,
}));

import { useFeedbackDiagnostics } from '@/hooks/use-feedback-diagnostics';
import type { ApiFailure } from '@/lib/api-client';

describe('useFeedbackDiagnostics', () => {
    let finish: (event: { detail: { visit: { completed: boolean } } }) => void;
    let requestFailed: (failure: ApiFailure) => void;

    beforeEach(() => {
        window.history.replaceState({}, '', '/dashboard?private=yes');
        mocks.routerOn.mockImplementation((_event: string, callback: typeof finish) => {
            finish = callback;
            return mocks.removeFinish;
        });
        mocks.onApiFailure.mockImplementation((listener: typeof requestFailed) => {
            requestFailed = listener;
            return mocks.removeFailureListener;
        });
    });

    it('registers the initial navigation and cleans up every listener', () => {
        const removeError = vi.spyOn(window, 'removeEventListener');
        const { unmount } = renderHook(() => useFeedbackDiagnostics());

        expect(mocks.initialize).toHaveBeenCalledWith(17);
        expect(mocks.record).toHaveBeenCalledWith(17, expect.objectContaining({ type: 'navigation', path: '/dashboard' }));
        expect(mocks.routerOn).toHaveBeenCalledWith('finish', expect.any(Function));
        expect(mocks.onApiFailure).toHaveBeenCalledOnce();

        unmount();

        expect(mocks.removeFinish).toHaveBeenCalledOnce();
        expect(mocks.removeFailureListener).toHaveBeenCalledOnce();
        expect(removeError).toHaveBeenCalledWith('error', expect.any(Function));
        expect(removeError).toHaveBeenCalledWith('unhandledrejection', expect.any(Function));
    });

    it('records completed Inertia navigation with no query string', () => {
        renderHook(() => useFeedbackDiagnostics());
        mocks.record.mockClear();
        window.history.replaceState({}, '', '/resources?secret=yes#row');

        act(() => finish({ detail: { visit: { completed: true } } }));

        expect(mocks.record).toHaveBeenCalledWith(17, expect.objectContaining({ type: 'navigation', path: '/resources' }));
    });

    it('ignores cancelled or interrupted Inertia visits', () => {
        renderHook(() => useFeedbackDiagnostics());
        mocks.record.mockClear();

        act(() => finish({ detail: { visit: { completed: false } } }));

        expect(mocks.record).not.toHaveBeenCalled();
    });

    it.each([
        [503, 'HTTP request failed (503)', { status: 503 }],
        [null, 'Network request failed', {}],
    ])('records same-origin requests that fail with status %s, without the query string', (status, message, recorded) => {
        renderHook(() => useFeedbackDiagnostics());
        mocks.record.mockClear();

        requestFailed({ url: '/resources?token=secret', method: 'POST', status });

        expect(mocks.record).toHaveBeenCalledExactlyOnceWith(17, {
            type: 'http_error',
            occurred_at: expect.any(String),
            method: 'POST',
            path: '/resources',
            message,
            ...recorded,
        });
    });

    it.each([
        ['the feedback request itself', { url: '/feedback', method: 'POST', status: 503 }],
        ['a foreign-origin request', { url: 'https://external.example/data', method: 'GET', status: 500 }],
    ])('ignores %s', (_label, failure) => {
        renderHook(() => useFeedbackDiagnostics());
        mocks.record.mockClear();

        requestFailed(failure);

        expect(mocks.record).not.toHaveBeenCalled();
    });

    it('records sanitized JavaScript errors and unhandled rejections without stack traces', () => {
        renderHook(() => useFeedbackDiagnostics());
        mocks.record.mockClear();
        mocks.sanitize.mockImplementation((value: string) => value.replace('jane@example.org', '[redacted-email]'));

        act(() => {
            window.dispatchEvent(new ErrorEvent('error', { error: new Error('Failed for jane@example.org'), message: 'fallback' }));
            const rejection = new Event('unhandledrejection') as PromiseRejectionEvent;
            Object.defineProperty(rejection, 'reason', { value: 'Rejected for jane@example.org' });
            window.dispatchEvent(rejection);
        });

        expect(mocks.record).toHaveBeenNthCalledWith(
            1,
            17,
            expect.objectContaining({ type: 'javascript_error', message: 'Error: Failed for [redacted-email]' }),
        );
        expect(mocks.record).toHaveBeenNthCalledWith(
            2,
            17,
            expect.objectContaining({ type: 'javascript_error', message: 'Rejected for [redacted-email]' }),
        );
        expect(JSON.stringify(mocks.record.mock.calls)).not.toContain('at ');
    });
});
