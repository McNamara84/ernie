import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildCsrfHeaders, getMetaCsrfToken, getXsrfTokenFromCookie, preferCookieCsrfToken } from '@/lib/csrf-token';

describe('getMetaCsrfToken', () => {
    beforeEach(() => {
        document.head.innerHTML = '';
    });

    it('returns token from meta tag', () => {
        const meta = document.createElement('meta');
        meta.name = 'csrf-token';
        meta.content = 'test-token-123';
        document.head.appendChild(meta);

        expect(getMetaCsrfToken()).toBe('test-token-123');
    });

    it('returns null when no meta tag', () => {
        expect(getMetaCsrfToken()).toBeNull();
    });

    it('returns null for empty content', () => {
        const meta = document.createElement('meta');
        meta.name = 'csrf-token';
        meta.content = '';
        document.head.appendChild(meta);

        expect(getMetaCsrfToken()).toBeNull();
    });

    it('returns null for whitespace-only content', () => {
        const meta = document.createElement('meta');
        meta.name = 'csrf-token';
        meta.content = '   ';
        document.head.appendChild(meta);

        expect(getMetaCsrfToken()).toBeNull();
    });
});

describe('getXsrfTokenFromCookie', () => {
    afterEach(() => {
        // Clear cookies
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    });

    it('returns null when no cookie exists', () => {
        expect(getXsrfTokenFromCookie()).toBeNull();
    });

    it('reads XSRF-TOKEN cookie', () => {
        document.cookie = 'XSRF-TOKEN=cookie-token-value';
        expect(getXsrfTokenFromCookie()).toBe('cookie-token-value');
    });

    it('decodes URI-encoded cookie values', () => {
        document.cookie = 'XSRF-TOKEN=token%20with%20spaces';
        expect(getXsrfTokenFromCookie()).toBe('token with spaces');
    });
});

describe('buildCsrfHeaders', () => {
    beforeEach(() => {
        document.head.innerHTML = '';
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        vi.spyOn(console, 'debug').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('includes X-CSRF-TOKEN from meta tag', () => {
        const meta = document.createElement('meta');
        meta.name = 'csrf-token';
        meta.content = 'meta-token';
        document.head.appendChild(meta);

        const headers = buildCsrfHeaders();
        expect(headers['X-CSRF-TOKEN']).toBe('meta-token');
    });

    it('includes X-XSRF-TOKEN from cookie', () => {
        document.cookie = 'XSRF-TOKEN=cookie-token';

        const headers = buildCsrfHeaders();
        expect(headers['X-XSRF-TOKEN']).toBe('cookie-token');
    });

    it('includes both headers when both sources available', () => {
        const meta = document.createElement('meta');
        meta.name = 'csrf-token';
        meta.content = 'meta-token';
        document.head.appendChild(meta);
        document.cookie = 'XSRF-TOKEN=cookie-token';

        const headers = buildCsrfHeaders();
        expect(headers['X-CSRF-TOKEN']).toBe('meta-token');
        expect(headers['X-XSRF-TOKEN']).toBe('cookie-token');
    });

    it('returns empty headers when no tokens', () => {
        const headers = buildCsrfHeaders();
        expect(Object.keys(headers)).toHaveLength(0);
    });
});

describe('preferCookieCsrfToken', () => {
    beforeEach(() => {
        document.head.innerHTML = '<meta name="csrf-token" content="outdated-token">';
        document.cookie = 'XSRF-TOKEN=; Max-Age=0';
    });

    it('ignores the meta token when a cookie token exists, but keeps its tag for others', () => {
        document.cookie = 'XSRF-TOKEN=new-token';

        expect(preferCookieCsrfToken()).toBe(true);
        expect(buildCsrfHeaders()).toEqual({ 'X-XSRF-TOKEN': 'new-token' });
        expect(document.querySelector('meta[name="csrf-token"]')).toHaveProperty('content', 'outdated-token');
    });

    it('uses the meta token without a cookie token', () => {
        expect(preferCookieCsrfToken()).toBe(false);
        expect(buildCsrfHeaders()).toEqual({ 'X-CSRF-TOKEN': 'outdated-token' });
    });
});
