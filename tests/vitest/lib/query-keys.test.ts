import { describe, expect, it } from 'vitest';

import { apiEndpoints, queryKeys } from '@/lib/query-keys';

describe('queryKeys', () => {
    describe('ror', () => {
        it('produces a stable key for all affiliations', () => {
            expect(queryKeys.ror.all()).toEqual(['ror', 'affiliations']);
            expect(queryKeys.ror.all()).toEqual(queryKeys.ror.all());
        });

        it('sorts batch input for resolve keys', () => {
            const a = queryKeys.ror.resolve(['b', 'a', 'c']);
            const b = queryKeys.ror.resolve(['a', 'b', 'c']);

            expect(a).toEqual(['ror', 'resolve', ['a', 'b', 'c']]);
            expect(a).toEqual(b);
        });

        it('does not mutate the caller-provided array', () => {
            const input = ['b', 'a'];
            queryKeys.ror.resolve(input);
            expect(input).toEqual(['b', 'a']);
        });
    });

    describe('doi', () => {
        it('encodes DOI and excludeResourceId', () => {
            const key = queryKeys.doi.validate('10.5880/test', 42);
            expect(key[1]).toBe('10.5880/test');
            expect(key[2]).toBe(42);
        });

        it('uses null when excludeResourceId is not provided', () => {
            const key = queryKeys.doi.validate('10.5880/test');
            expect(key[2]).toBeNull();
        });

        it('keeps the check before saving apart from the check on entry', () => {
            const onEntry = queryKeys.doi.validate('10.5880/test', 42);
            const beforeSave = queryKeys.doi.checkBeforeSave('10.5880/test', 42);
            expect(beforeSave).not.toEqual(onEntry);
            expect(beforeSave.slice(0, onEntry.length)).toEqual(onEntry);
        });

        it('shares the same leading URL segment across invocations', () => {
            const a = queryKeys.doi.validate('a');
            const b = queryKeys.doi.validate('b', 1);
            expect(a[0]).toBe(b[0]);
        });
    });

    describe('pid4inst', () => {
        it('produces a stable instruments key', () => {
            expect(queryKeys.pid4inst.instruments()).toEqual(['pid4inst', 'instruments']);
        });
    });

    describe('msl', () => {
        it('uses the local laboratories endpoint as its stable key', () => {
            expect(queryKeys.msl.laboratories()).toEqual(['/vocabularies/msl-laboratories']);
        });
    });

    describe('portal', () => {
        it('keeps resource previews isolated by portal and resource', () => {
            expect(queryKeys.portal.resourcePreview('/doi-search', 42)).toEqual(['portal', 'resource-preview', '/doi-search', 42]);
            expect(queryKeys.portal.resourcePreview('/igsn-search', 42)).not.toEqual(queryKeys.portal.resourcePreview('/doi-search', 42));
            expect(queryKeys.portal.resourcePreview('/doi-search', 43)).not.toEqual(queryKeys.portal.resourcePreview('/doi-search', 42));
        });
    });
});

describe('apiEndpoints', () => {
    it('exposes all expected endpoints as non-empty strings', () => {
        expect(apiEndpoints.rorAffiliations).toBe('/api/v1/ror-affiliations');
        expect(apiEndpoints.rorResolve).toBe('/api/v1/ror-resolve');
        expect(typeof apiEndpoints.doiValidate).toBe('string');
        expect(apiEndpoints.doiValidate.length).toBeGreaterThan(0);
        expect(apiEndpoints.pid4instInstruments).toBe('/vocabularies/pid4inst-instruments');
        expect(apiEndpoints.mslLaboratories).toBe('/vocabularies/msl-laboratories');
    });
});
