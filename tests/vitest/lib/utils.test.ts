import { describe, expect, it } from 'vitest';

import { cn } from '@/lib/utils';

describe('cn', () => {
    it('merges class names', () => {
        expect(cn('foo', 'bar')).toBe('foo bar');
    });

    it('handles conditional classes', () => {
        const shouldHide = false;
        expect(cn('base', shouldHide && 'hidden', 'visible')).toBe('base visible');
    });

    it('merges tailwind classes', () => {
        expect(cn('px-2 py-1', 'px-4')).toBe('py-1 px-4');
        expect(cn('p-2', 'p-4')).toBe('p-4');
    });

    it('handles undefined and null', () => {
        expect(cn('base', undefined, null, 'end')).toBe('base end');
        expect(cn('p-2', false, undefined, 'text-sm')).toBe('p-2 text-sm');
    });

    it('handles empty input', () => {
        expect(cn()).toBe('');
    });

    it('handles arrays', () => {
        expect(cn(['foo', 'bar'])).toBe('foo bar');
    });
});
