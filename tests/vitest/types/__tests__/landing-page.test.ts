import { describe, expect, it } from 'vitest';

import type { LandingPageCitationStyle, LeftColumnSection } from '@/types/landing-page';
import {
    getDefaultIgsnTemplate,
    getDefaultTemplate,
    getIgsnTemplateOptions,
    getTemplateMetadata,
    getTemplateOptions,
    isIgsnLandingPageResourceType,
    isValidTemplate,
    LANDING_PAGE_TEMPLATES,
} from '@/types/landing-page';

describe('Landing Page Template Registry', () => {
    describe('citation contracts', () => {
        it('supports citation as a left-column section', () => {
            const section: LeftColumnSection = 'citation';

            expect(section).toBe('citation');
        });

        it('defines all five official server-rendered style identifiers', () => {
            const ids: LandingPageCitationStyle['id'][] = ['apa-7', 'harvard', 'copernicus', 'agu', 'gsa'];
            const unavailableStyle: LandingPageCitationStyle = {
                id: 'apa-7',
                label: 'APA 7',
                available: false,
                html: null,
                text: null,
            };

            expect(ids).toEqual(['apa-7', 'harvard', 'copernicus', 'agu', 'gsa']);
            expect(unavailableStyle).toMatchObject({ available: false, html: null, text: null });
        });
    });

    describe('LANDING_PAGE_TEMPLATES', () => {
        it('has default_gfz template', () => {
            expect(LANDING_PAGE_TEMPLATES).toHaveProperty('default_gfz');
        });

        it('has default_gfz_igsn template', () => {
            expect(LANDING_PAGE_TEMPLATES).toHaveProperty('default_gfz_igsn');
        });

        it('has proper structure for default_gfz', () => {
            const template = LANDING_PAGE_TEMPLATES.default_gfz;

            expect(template).toMatchObject({
                key: 'default_gfz',
                name: expect.any(String),
                description: expect.any(String),
                category: 'official',
                version: expect.any(String),
                scopes: ['resource'],
                resourceTypes: null,
            });
        });

        it('has proper structure for default_gfz_igsn', () => {
            const template = LANDING_PAGE_TEMPLATES.default_gfz_igsn;

            expect(template).toMatchObject({
                key: 'default_gfz_igsn',
                name: expect.any(String),
                description: expect.any(String),
                category: 'official',
                version: expect.any(String),
                scopes: ['igsn'],
                resourceTypes: ['PhysicalObject'], // Only for IGSNs
            });
        });

        it('has consistent keys and values', () => {
            Object.entries(LANDING_PAGE_TEMPLATES).forEach(([key, template]) => {
                expect(template.key).toBe(key);
            });
        });
    });

    describe('getTemplateOptions()', () => {
        it('returns array of template options', () => {
            const options = getTemplateOptions();

            expect(Array.isArray(options)).toBe(true);
            expect(options.length).toBeGreaterThan(0);
        });

        it('provides string values, labels and descriptions for template options', () => {
            const options = getTemplateOptions();

            options.forEach((option) => {
                expect(option).toHaveProperty('value');
                expect(option).toHaveProperty('label');
                expect(option).toHaveProperty('description');
                expect(typeof option.value).toBe('string');
                expect(typeof option.label).toBe('string');
                expect(typeof option.description).toBe('string');
            });
        });

        it('includes default_gfz in options when no resourceType specified', () => {
            const options = getTemplateOptions();
            const defaultOption = options.find((opt) => opt.value === 'default_gfz');

            expect(defaultOption).toBeDefined();
            expect(defaultOption?.label).toBe('Templates Resources');
        });

        it('excludes IGSN-only templates when no resourceType specified', () => {
            const options = getTemplateOptions();
            const igsnOption = options.find((opt) => opt.value === 'default_gfz_igsn');

            expect(igsnOption).toBeUndefined();
        });

        it('includes IGSN template when resourceType is PhysicalObject', () => {
            const options = getTemplateOptions('PhysicalObject');
            const igsnOption = options.find((opt) => opt.value === 'default_gfz_igsn');

            expect(igsnOption).toBeDefined();
            expect(igsnOption?.label).toBe('Templates IGSN');
        });

        it('only includes IGSN-compatible built-in templates when resourceType is PhysicalObject', () => {
            const options = getTemplateOptions('PhysicalObject');

            expect(options.length).toBe(2);
            expect(options.map((o) => o.value)).not.toContain('default_gfz');
            expect(options.map((o) => o.value)).toContain('default_gfz_igsn');
            expect(options.map((o) => o.value)).toContain('external');
        });

        it('excludes IGSN template for Dataset resourceType', () => {
            const options = getTemplateOptions('Dataset');
            const igsnOption = options.find((opt) => opt.value === 'default_gfz_igsn');

            expect(igsnOption).toBeUndefined();
            // External should still be available
            expect(options.map((o) => o.value)).toContain('external');
        });
    });

    describe('getIgsnTemplateOptions()', () => {
        it('returns IGSN-specific templates', () => {
            const options = getIgsnTemplateOptions();

            expect(Array.isArray(options)).toBe(true);
            expect(options.length).toBeGreaterThan(0);
        });

        it('includes default_gfz_igsn template', () => {
            const options = getIgsnTemplateOptions();
            const igsnOption = options.find((opt) => opt.value === 'default_gfz_igsn');

            expect(igsnOption).toBeDefined();
            expect(igsnOption?.label).toBe('Templates IGSN');
        });

        it('excludes resource-only templates', () => {
            const options = getIgsnTemplateOptions();
            const defaultOption = options.find((opt) => opt.value === 'default_gfz');

            expect(defaultOption).toBeUndefined();
        });

        it('is equivalent to getTemplateOptions with PhysicalObject', () => {
            const igsnOptions = getIgsnTemplateOptions();
            const physicalObjectOptions = getTemplateOptions('PhysicalObject');

            expect(igsnOptions).toEqual(physicalObjectOptions);
        });

        it('treats the human-readable Physical Object name as IGSN scope', () => {
            expect(getTemplateOptions('Physical Object').map((option) => option.value)).toEqual(
                getTemplateOptions('PhysicalObject').map((option) => option.value),
            );
        });
    });

    describe('isIgsnLandingPageResourceType()', () => {
        it('recognizes Physical Object variants', () => {
            expect(isIgsnLandingPageResourceType('PhysicalObject')).toBe(true);
            expect(isIgsnLandingPageResourceType('Physical Object')).toBe(true);
            expect(isIgsnLandingPageResourceType('physical-object')).toBe(true);
        });

        it('rejects non-IGSN resource types', () => {
            expect(isIgsnLandingPageResourceType('Dataset')).toBe(false);
            expect(isIgsnLandingPageResourceType(undefined)).toBe(false);
        });
    });

    describe('getDefaultIgsnTemplate()', () => {
        it('returns default_gfz_igsn', () => {
            expect(getDefaultIgsnTemplate()).toBe('default_gfz_igsn');
        });

        it('returns a valid template key', () => {
            const defaultKey = getDefaultIgsnTemplate();
            expect(isValidTemplate(defaultKey)).toBe(true);
        });

        it('is included in IGSN template options', () => {
            const defaultKey = getDefaultIgsnTemplate();
            const options = getIgsnTemplateOptions();

            expect(options.map((o) => o.value)).toContain(defaultKey);
        });
    });

    describe('getTemplateMetadata()', () => {
        it('returns metadata for valid template key', () => {
            const metadata = getTemplateMetadata('default_gfz');

            expect(metadata).toBeDefined();
            expect(metadata?.key).toBe('default_gfz');
            expect(metadata?.name).toBe('Templates Resources');
        });

        it('returns null for invalid template key', () => {
            const metadata = getTemplateMetadata('nonexistent_template');

            expect(metadata).toBeNull();
        });

        it('returns complete metadata structure', () => {
            const metadata = getTemplateMetadata('default_gfz');

            expect(metadata).toMatchObject({
                key: expect.any(String),
                name: expect.any(String),
                description: expect.any(String),
                category: expect.any(String),
                version: expect.any(String),
            });
        });
    });

    describe('isValidTemplate()', () => {
        it('returns true for valid template key', () => {
            expect(isValidTemplate('default_gfz')).toBe(true);
        });

        it('returns false for invalid template key', () => {
            expect(isValidTemplate('invalid_template')).toBe(false);
            expect(isValidTemplate('')).toBe(false);
            expect(isValidTemplate('modern_minimal')).toBe(false); // Not added yet
        });

        it('handles edge cases', () => {
            expect(isValidTemplate('DEFAULT_GFZ')).toBe(false); // Case-sensitive
            expect(isValidTemplate(' default_gfz ')).toBe(false); // Whitespace
            expect(isValidTemplate('default-gfz')).toBe(false); // Wrong separator
        });
    });

    describe('getDefaultTemplate()', () => {
        it('returns default_gfz', () => {
            expect(getDefaultTemplate()).toBe('default_gfz');
        });

        it('returns a valid template key', () => {
            const defaultKey = getDefaultTemplate();
            expect(isValidTemplate(defaultKey)).toBe(true);
        });

        it('has metadata available', () => {
            const defaultKey = getDefaultTemplate();
            const metadata = getTemplateMetadata(defaultKey);

            expect(metadata).toBeDefined();
            expect(metadata?.category).toBe('official');
        });
    });

    describe('Template Registry Integration', () => {
        it('allows safe iteration over templates', () => {
            const templateKeys = Object.keys(LANDING_PAGE_TEMPLATES);

            expect(templateKeys.length).toBeGreaterThan(0);

            templateKeys.forEach((key) => {
                expect(isValidTemplate(key)).toBe(true);
                expect(getTemplateMetadata(key)).toBeDefined();
            });
        });

        it('maintains consistency between functions for unrestricted templates', () => {
            // Test with no resourceType - should only get unrestricted templates
            const options = getTemplateOptions();

            options.forEach((option) => {
                expect(isValidTemplate(option.value)).toBe(true);
                const metadata = getTemplateMetadata(option.value);
                expect(metadata?.name).toBe(option.label);
                expect(metadata?.description).toBe(option.description);
                // Unrestricted templates should have null resourceTypes
                expect(metadata?.resourceTypes).toBeNull();
            });
        });

        it('supports future template additions', () => {
            // This test ensures the registry pattern is extensible
            const currentCount = Object.keys(LANDING_PAGE_TEMPLATES).length;

            expect(currentCount).toBeGreaterThanOrEqual(2); // default_gfz and default_gfz_igsn

            // Template keys should follow naming convention
            Object.keys(LANDING_PAGE_TEMPLATES).forEach((key) => {
                expect(key).toMatch(/^[a-z_]+$/); // Lowercase with underscores
            });
        });

        it('separates restricted and unrestricted templates', () => {
            const allTemplates = Object.values(LANDING_PAGE_TEMPLATES);
            const restrictedTemplates = allTemplates.filter((t) => t.resourceTypes !== null);
            const unrestrictedTemplates = allTemplates.filter((t) => t.resourceTypes === null);

            expect(restrictedTemplates.length).toBeGreaterThanOrEqual(1); // default_gfz_igsn
            expect(unrestrictedTemplates.length).toBeGreaterThanOrEqual(1); // default_gfz
        });
    });
});
