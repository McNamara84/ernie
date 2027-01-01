import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatDate, formatDateTime, formatNumber, formatTime, formatWeekday } from '@/lib/format';

describe('formatDate', () => {
    it('shows a timestamp as an ISO date in the requested time zone', () => {
        expect(formatDate('2026-12-24T23:30:00Z', { timeZone: 'Europe/Berlin' })).toBe('2026-12-25');
        expect(formatDate('2026-12-24T23:30:00Z', { timeZone: 'UTC' })).toBe('2026-12-24');
    });

    it('uses the local time zone by default', () => {
        expect(formatDate(new Date(2026, 9, 11, 0, 5))).toBe('2026-10-11');
        expect(formatDate(new Date(2026, 9, 11, 23, 55).getTime())).toBe('2026-10-11');
    });

    it.each(['2027', '2027-06', '2027-06-30'])('keeps the calendar date %s in every time zone', (value) => {
        expect(formatDate(value, { timeZone: 'America/Los_Angeles' })).toBe(value);
    });

    it('returns text that is not a date unchanged', () => {
        expect(formatDate('unknown')).toBe('unknown');
    });
});

describe('formatDateTime', () => {
    it('shows date and time on the 24-hour clock', () => {
        expect(formatDateTime('2026-12-25T09:54:30Z', { timeZone: 'Europe/Berlin' })).toBe('2026-12-25 10:54');
        expect(formatDateTime('2026-12-25T21:05:00Z', { timeZone: 'UTC' })).toBe('2026-12-25 21:05');
    });

    it('starts the day at 00:00', () => {
        expect(formatDateTime('2026-12-25T00:00:00Z', { timeZone: 'UTC' })).toBe('2026-12-25 00:00');
    });

    it('can name the time zone', () => {
        expect(formatDateTime('2026-07-01T10:00:00Z', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' })).toBe('2026-07-01 12:00 GMT+02:00');
        expect(formatDateTime('2026-07-01T10:00:00Z', { timeZone: 'UTC', timeZoneName: 'short' })).toBe('2026-07-01 10:00 UTC');
    });

    it('does not invent a time for a calendar date', () => {
        expect(formatDateTime('2027-06-30')).toBe('2027-06-30');
    });

    it('returns text that is not a date unchanged', () => {
        expect(formatDateTime('unknown')).toBe('unknown');
    });
});

describe('formatTime and formatWeekday', () => {
    it('shows the time on the 24-hour clock', () => {
        expect(formatTime('2026-12-25T21:05:00Z', { timeZone: 'UTC' })).toBe('21:05');
        expect(formatTime(new Date(2026, 11, 25, 0, 5))).toBe('00:05');
    });

    it('names the weekday in English', () => {
        expect(formatWeekday('2026-12-25T21:05:00Z', { timeZone: 'UTC' })).toBe('Fri');
    });

    it('returns text that is not a date unchanged', () => {
        expect(formatTime('unknown')).toBe('unknown');
        expect(formatWeekday('unknown')).toBe('unknown');
    });
});

describe('formatNumber', () => {
    it('groups thousands with a comma and uses a decimal point', () => {
        expect(formatNumber(999)).toBe('999');
        expect(formatNumber(5669)).toBe('5,669');
        expect(formatNumber(1234567.891, { maximumFractionDigits: 1 })).toBe('1,234,567.9');
    });
});

describe('browser language', () => {
    afterEach(() => vi.restoreAllMocks());

    it('is never the source of a format', () => {
        const dateTimeFormat = vi.spyOn(Intl, 'DateTimeFormat');
        const numberFormat = vi.spyOn(Number.prototype, 'toLocaleString');
        const value = '2026-12-25T09:54:30Z';

        formatDate(value);
        formatDateTime(value);
        formatTime(value);
        formatWeekday(value);
        formatNumber(5669);

        expect(dateTimeFormat.mock.calls.map(([locale]) => locale)).toEqual(['en-US', 'en-US', 'en-US', 'en-US']);
        expect(numberFormat.mock.calls.map(([locale]) => locale)).toEqual(['en-US']);
    });

    it('is not used by any other interface code', () => {
        const root = join(process.cwd(), 'resources', 'js');
        // calendar.tsx writes data-day, an attribute that nobody sees.
        const allowed = new Map([
            ['lib/format.ts', Infinity],
            ['lib/feedback-diagnostics.ts', 1],
            ['components/ui/calendar.tsx', 1],
        ]);
        const generated = /^(routes|actions|wayfinder)\//;
        const localeCall = /\.toLocale(?:Date|Time)?String\(|Intl\.(?:DateTime|Number)Format\b/g;

        const offenders = readdirSync(root, { recursive: true, encoding: 'utf8' })
            .map((file) => relative(root, join(root, file)).split(sep).join('/'))
            .filter((file) => /\.tsx?$/.test(file) && !generated.test(file))
            .filter((file) => (readFileSync(join(root, file), 'utf8').match(localeCall)?.length ?? 0) > (allowed.get(file) ?? 0));

        expect(offenders).toEqual([]);
    });
});
