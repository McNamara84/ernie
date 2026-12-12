import { describe, expect, it } from 'vitest';

import {
    blockedDestination,
    DEFAULT_FIELD_LAYOUT as initial,
    FIELD_CARDS,
    FIELD_LABELS,
    moveField,
    sameLayout,
} from '@/pages/LandingPages/lib/igsn-fields';
import { IGSN_HIDDEN_SECTIONS } from '@/pages/LandingPages/lib/section-catalog';

describe('IGSN template fields', () => {
    it('contains each of the 62 fields once and keeps drilling at the end of Acquisition', () => {
        expect(FIELD_CARDS).toEqual(['general', 'acquisition', 'repositories', 'location', 'igsn_methods', 'igsn_drilling']);
        expect(Object.values(initial).map((fields) => fields.length)).toEqual([10, 28, 5, 18, 1, 0]);
        expect(new Set(Object.values(initial).flat()).size).toBe(62);
        expect(initial.acquisition[15]).toBe('collection_method');
        expect(initial.acquisition.at(-1)).toBe('end_date');
        expect(FIELD_LABELS.purpose).toBe('Purpose');
    });
    it('moves Purpose after the material-specific classification without mutating defaults', () => {
        const next = moveField(initial, 'purpose', 'acquisition', 2, IGSN_HIDDEN_SECTIONS);
        expect(next.acquisition.slice(0, 4)).toEqual(['material', 'classification', 'purpose', 'rock_type']);
        expect(next.general).not.toContain('purpose');
        expect(initial.general[8]).toBe('purpose');
        expect(sameLayout(next, initial)).toBe(false);
        expect(sameLayout(moveField(next, 'purpose', 'general', 8, []), initial)).toBe(true);
        expect(blockedDestination(initial, next, ['general'])).toBeUndefined();
        expect(blockedDestination(initial, next, ['acquisition'])).toBe('acquisition');
    });
    it('can move every field to the first and last position of every visible card, including its own', () => {
        const all = Object.values(initial).flat();
        for (const target of FIELD_CARDS) {
            for (const field of all) {
                for (const index of [0, initial[target].filter((id) => id !== field).length]) {
                    const result = moveField(initial, field, target, index, []);
                    expect(result[target][index]).toBe(field);
                    expect(Object.values(result).flat().sort()).toEqual([...all].sort());
                }
            }
        }
    });
    it('accepts only visible destinations and valid final positions', () => {
        expect(moveField(initial, 'purpose', 'igsn_drilling', 0, IGSN_HIDDEN_SECTIONS)).toBe(initial);
        for (const i of [-1, 0.5, 10, NaN]) expect(moveField(initial, 'purpose', 'general', i, [])).toBe(initial);
        const methods = moveField(initial, 'method_entries', 'igsn_drilling', 0, ['igsn_methods']);
        expect(methods.igsn_drilling).toEqual(['method_entries']);
        expect(blockedDestination(methods, initial, IGSN_HIDDEN_SECTIONS)).toBe('igsn_methods');
        expect(blockedDestination(initial, moveField(initial, 'project', 'general', 3, []), ['general'])).toBe('general');
        expect(sameLayout(initial, { ...initial, location: [] })).toBe(false);
    });
});
