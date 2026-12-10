import changelog from '@data/changelog.json';
import { describe, expect, it } from 'vitest';

import { latestVersion } from '@/lib/version';

describe('version', () => {
    it('exports the current changelog version in semantic version format', () => {
        expect(typeof latestVersion).toBe('string');
        expect(latestVersion).toBe(changelog[0].version);
        expect(latestVersion).toMatch(/^\d+\.\d+\.\d+(-?[\da-zA-Z-]+(\.[\da-zA-Z-]+)*)?(\+[\da-zA-Z-]+(\.[\da-zA-Z-]+)*)?$/);
    });
});
