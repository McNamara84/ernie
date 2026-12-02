import { describe, expect, it } from 'vitest';

import { getTypeLabels } from '@/components/settings/pid-settings-card';

describe('getTypeLabels', () => {
    it('names both instrument sources for PIDINST settings', () => {
        expect(getTypeLabels('pid4inst')).toEqual({
            countLabel: 'instruments',
            sourceName: 'B2INST + DataCite',
        });
    });

    it('returns ROR labels for organization settings', () => {
        expect(getTypeLabels('ror')).toEqual({
            countLabel: 'organizations',
            sourceName: 'ROR',
        });
    });

    it('returns RAiD labels for research activity settings', () => {
        expect(getTypeLabels('raid')).toEqual({
            countLabel: 'projects',
            sourceName: 'DataCite RAiD search',
        });
    });
});
