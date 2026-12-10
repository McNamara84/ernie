/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IGSNS_PAGE_SIZE_COOKIE, IGSNS_PAGE_SIZE_STORAGE_KEY, persistIgsnsPageSize, readStoredIgsnsPageSize } from '@/lib/igsns-page-size-storage';

describe('IGSN page-size storage', () => {
    beforeEach(() => {
        window.history.replaceState(null, '', '/igsns');
        document.cookie = `${IGSNS_PAGE_SIZE_COOKIE}=; Path=/igsns; Max-Age=0`;
        localStorage.clear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each([10, 100, 1000] as const)('round-trips the supported page size %i', (pageSize) => {
        persistIgsnsPageSize(pageSize);

        expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=${pageSize}`);
        expect(readStoredIgsnsPageSize()).toBe(pageSize);
        expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe(String(pageSize));
    });

    it('restores the previous values separately in both stores', () => {
        persistIgsnsPageSize(1000);
        localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '100');

        const restore = persistIgsnsPageSize(10);
        restore();

        expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=1000`);
        expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe('100');
    });

    it('restores local storage after an unsuccessful cookie write', () => {
        persistIgsnsPageSize(1000);
        vi.spyOn(document, 'cookie', 'set').mockImplementationOnce(() => {
            throw new DOMException('Blocked');
        });

        const restore = persistIgsnsPageSize(10);
        expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=1000`);
        expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe('10');
        restore();

        expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=1000`);
        expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe('1000');
    });

    it('leaves a more recent selection in both stores', () => {
        persistIgsnsPageSize(100);
        const restore = persistIgsnsPageSize(10);
        persistIgsnsPageSize(1000);

        restore();

        expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=1000`);
        expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe('1000');
    });

    it('uses the cookie ahead of local storage and scopes it to IGSNs', () => {
        persistIgsnsPageSize(10);
        localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '1000');

        expect(readStoredIgsnsPageSize()).toBe(10);
        window.history.replaceState(null, '', '/igsns/count');
        expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=10`);
        window.history.replaceState(null, '', '/resources');
        expect(document.cookie).not.toContain(IGSNS_PAGE_SIZE_COOKIE);
    });

    it('migrates a saved page size when the cookie is missing', () => {
        localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '1000');

        expect(readStoredIgsnsPageSize()).toBe(1000);
        expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=1000`);
    });

    it.each([25, 50])('normalizes the legacy page size %i to 100', (pageSize) => {
        localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, String(pageSize));

        expect(readStoredIgsnsPageSize()).toBe(100);
        expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe('100');
        expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=100`);
    });

    it.each(['25', '010', '10.0', 'invalid'])('ignores a cookie with an unsupported value: %s', (value) => {
        document.cookie = `${IGSNS_PAGE_SIZE_COOKIE}=${value}; Path=/igsns`;
        expect(readStoredIgsnsPageSize()).toBeNull();

        localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '10');
        expect(readStoredIgsnsPageSize()).toBe(10);
        expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=10`);
    });

    it.each(['not json', '0', '"100"', 'null'])('rejects and removes an invalid stored value: %s', (storedValue) => {
        localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, storedValue);

        expect(readStoredIgsnsPageSize()).toBeNull();
        expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBeNull();
    });

    it('uses the cookie when local storage is unavailable', () => {
        vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
            throw new DOMException('Blocked');
        });

        expect(readStoredIgsnsPageSize()).toBeNull();
        persistIgsnsPageSize(10);

        expect(readStoredIgsnsPageSize()).toBe(10);
    });

    it('saves the cookie when a local storage write fails', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('Storage quota reached', 'QuotaExceededError');
        });
        persistIgsnsPageSize(10);

        expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBeNull();
        expect(readStoredIgsnsPageSize()).toBe(10);
    });

    it('uses local storage when cookies are unavailable', () => {
        vi.spyOn(document, 'cookie', 'get').mockImplementation(() => {
            throw new DOMException('Blocked');
        });
        vi.spyOn(document, 'cookie', 'set').mockImplementation(() => {
            throw new DOMException('Blocked');
        });
        persistIgsnsPageSize(1000);

        expect(readStoredIgsnsPageSize()).toBe(1000);
        expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe('1000');
    });

    it('ignores a storage read error even when the stale entry cannot be removed', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new DOMException('Blocked');
        });
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
            throw new DOMException('Blocked');
        });

        expect(readStoredIgsnsPageSize()).toBeNull();
    });

    it('tolerates calls without a browser environment', () => {
        vi.stubGlobal('window', undefined);
        vi.stubGlobal('document', undefined);

        try {
            persistIgsnsPageSize(10);
            expect(readStoredIgsnsPageSize()).toBeNull();
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
