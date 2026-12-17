/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IGSNS_VIEW_STORAGE_KEY, persistIgsnsView, readStoredIgsnsView } from '@/lib/igsns-view-storage';

describe('IGSN view storage', () => {
    beforeEach(() => localStorage.clear());

    it.each(['list', 'hierarchy'] as const)('remembers the selected %s view', (view) => {
        persistIgsnsView(view);
        expect(readStoredIgsnsView()).toBe(view);
    });

    it('uses the default when no supported preference is available', () => {
        expect(readStoredIgsnsView()).toBeNull();
        localStorage.setItem(IGSNS_VIEW_STORAGE_KEY, 'unsupported');
        expect(readStoredIgsnsView()).toBeNull();
    });

    it('allows navigation when storage is blocked', () => {
        const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
            throw new DOMException('Blocked');
        });
        const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
            throw new DOMException('Blocked');
        });
        try {
            expect(readStoredIgsnsView()).toBeNull();
            expect(() => persistIgsnsView('hierarchy')).not.toThrow();
        } finally {
            getItem.mockRestore();
            setItem.mockRestore();
        }
    });
});
