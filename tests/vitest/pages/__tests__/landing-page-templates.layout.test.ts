import { describe, expect, it } from 'vitest';

import { moveIgsnSection, moveResourceSection } from '@/pages/landing-page-templates';
import {
    IGSN_HIDDEN_SECTIONS,
    IGSN_LEFT_COLUMN_SECTIONS,
    IGSN_RIGHT_COLUMN_SECTIONS,
    IGSN_SECTIONS,
    normalizeIgsnColumnOrders,
    normalizeResourceColumnOrders,
    RESOURCE_LEFT_COLUMN_SECTIONS,
    RESOURCE_METADATA_SECTIONS,
    RESOURCE_SECTIONS,
    RIGHT_COLUMN_SECTIONS,
} from '@/pages/LandingPages/lib/section-catalog';
import type { IgsnSection, ResourceSection } from '@/types/landing-page';

describe('Resource landing-page template layout', () => {
    it('normalizes legacy and malformed layouts to one complete resource module set', () => {
        const orders = normalizeResourceColumnOrders(
            ['files', 'files', 'unknown' as ResourceSection],
            ['location', 'descriptions', 'keywords', 'keywords'],
        );
        const combined = [...orders.left, ...orders.right];

        expect(combined).toHaveLength(RESOURCE_SECTIONS.length);
        expect(new Set(combined).size).toBe(RESOURCE_SECTIONS.length);
        expect(orders.left).toContain('licenses');
        expect(orders.left.at(-1)).toBe('citation');
        expect(orders.right.slice(0, 1)).toEqual(['location']);
        expect(orders.right).toEqual(expect.arrayContaining(RESOURCE_METADATA_SECTIONS));
    });

    it('preserves modules that are already stored in their non-canonical column', () => {
        const orders = normalizeResourceColumnOrders(
            ['location', ...RESOURCE_LEFT_COLUMN_SECTIONS],
            RIGHT_COLUMN_SECTIONS.filter((section) => section !== 'location'),
        );

        expect(orders.left[0]).toBe('location');
        expect(orders.right).not.toContain('location');
    });

    it('moves standalone modules between columns and into an empty column', () => {
        const moved = moveResourceSection(RESOURCE_LEFT_COLUMN_SECTIONS, RIGHT_COLUMN_SECTIONS, 'files', 'abstract');

        expect(moved.left).not.toContain('files');
        expect(moved.right.indexOf('files')).toBe(moved.right.indexOf('abstract') - 1);

        const allRight = normalizeResourceColumnOrders([], RESOURCE_SECTIONS).right;
        const toEmpty = moveResourceSection([], allRight, 'location', 'resource-left-column');

        expect(toEmpty.left).toEqual(['location']);
        expect(toEmpty.right).not.toContain('location');
    });

    it('keeps metadata modules contiguous after a cross-column move', () => {
        const moved = moveResourceSection(
            ['methods', ...RESOURCE_LEFT_COLUMN_SECTIONS],
            RIGHT_COLUMN_SECTIONS.filter((section) => section !== 'methods'),
            'abstract',
            'files',
        );
        const normalized = normalizeResourceColumnOrders(moved.left, moved.right);
        const metadataIndexes = normalized.left
            .map((section, index) => (RESOURCE_METADATA_SECTIONS.includes(section) ? index : -1))
            .filter((index) => index >= 0);

        expect(normalized.left).toContain('abstract');
        expect(normalized.left).toContain('methods');
        expect(normalized.right).not.toContain('abstract');
        expect(metadataIndexes).toEqual(metadataIndexes.map((_, offset) => metadataIndexes[0] + offset));
    });

    it('reorders modules within one column without changing ownership', () => {
        const moved = moveResourceSection(['files', 'licenses', 'citation'], [], 'citation', 'files');

        expect(moved.left).toEqual(['citation', 'files', 'licenses']);
        expect(moved.right).toEqual([]);
    });
});

describe('IGSN landing-page template layout', () => {
    it('normalizes sparse layouts across visible and hidden zones exactly once', () => {
        const orders = normalizeIgsnColumnOrders(['general', 'general'], ['abstract', 'location']);

        expect([...orders.left, ...orders.right, ...orders.hidden]).toHaveLength(IGSN_SECTIONS.length);
        expect(new Set([...orders.left, ...orders.right, ...orders.hidden]).size).toBe(IGSN_SECTIONS.length);
        expect(orders.right[0]).toBe('version_notice');
        expect(orders.hidden).toContain('sample_image');
    });

    it('preserves an explicitly stored citation position across columns', () => {
        const orders = normalizeIgsnColumnOrders(['general'], ['citation', 'location']);

        expect(orders.left).not.toContain('citation');
        expect(orders.right[1]).toBe('citation');
    });

    it('moves modules between columns and into an empty column without losing order', () => {
        const moved = moveIgsnSection(
            IGSN_LEFT_COLUMN_SECTIONS as IgsnSection[],
            IGSN_RIGHT_COLUMN_SECTIONS,
            IGSN_HIDDEN_SECTIONS,
            'sample_image',
            'general',
        );
        expect(moved.left[0]).toBe('sample_image');
        expect(moved.right).not.toContain('sample_image');
        expect(moved.hidden).not.toContain('sample_image');

        const allRight = normalizeIgsnColumnOrders([], IGSN_SECTIONS, []).right;
        const toEmpty = moveIgsnSection([], allRight, [], 'location', 'igsn-left-column');
        expect(toEmpty.left).toEqual(['location']);
        expect(toEmpty.right).not.toContain('location');
    });

    it('reorders modules within one column', () => {
        const moved = moveIgsnSection(['general', 'citation', 'dates'], ['version_notice'], [], 'dates', 'general');
        expect(moved.left).toEqual(['dates', 'general', 'citation']);
    });

    it('never moves the Version Notice into the hidden zone', () => {
        const moved = moveIgsnSection([], ['version_notice'], IGSN_HIDDEN_SECTIONS, 'version_notice', 'igsn-hidden-column');

        expect(moved.right).toEqual(['version_notice']);
        expect(moved.hidden).not.toContain('version_notice');

        const visibleMove = moveIgsnSection([], ['version_notice'], IGSN_HIDDEN_SECTIONS, 'version_notice', 'igsn-left-column');
        expect(visibleMove.left).toEqual(['version_notice']);
        expect(visibleMove.right).toEqual([]);
    });
});
