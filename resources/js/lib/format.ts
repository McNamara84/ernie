/**
 * The one display format for dates, times and numbers.
 *
 * The interface is English for everyone, so nothing here follows the browser language.
 * Dates are ISO 8601 (2026-12-25), times use the 24-hour clock, and numbers read 5,669.
 */
const LOCALE = 'en-US';

/** A year, month or day without a time. It names the same date in every time zone. */
const CALENDAR_DATE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;

type DateValue = Date | number | string;

interface DateOptions {
    /** IANA name such as Europe/Berlin. Defaults to the time zone of the browser. */
    timeZone?: string;
}

function dateParts(value: DateValue, { timeZone, timeZoneName }: DateOptions & Pick<Intl.DateTimeFormatOptions, 'timeZoneName'>) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;

    const parts = new Intl.DateTimeFormat(LOCALE, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone,
        timeZoneName,
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';

    return {
        date: `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`,
        time: `${part('hour')}:${part('minute')}`,
        zone: part('timeZoneName'),
    };
}

/** 2026-12-25. Calendar dates such as 2027 or 2027-06 keep their precision; other text is returned unchanged. */
export function formatDate(value: DateValue, options: DateOptions = {}): string {
    if (typeof value === 'string' && CALENDAR_DATE.test(value)) return value;

    return dateParts(value, options)?.date ?? String(value);
}

/** 2026-12-25 10:54, on request with the time zone. A calendar date without a time stays a date. */
export function formatDateTime(value: DateValue, options: DateOptions & Pick<Intl.DateTimeFormatOptions, 'timeZoneName'> = {}): string {
    if (typeof value === 'string' && CALENDAR_DATE.test(value)) return value;

    const parts = dateParts(value, options);
    return parts ? [parts.date, parts.time, parts.zone].filter(Boolean).join(' ') : String(value);
}

/** 10:54 */
export function formatTime(value: DateValue, options: DateOptions = {}): string {
    return dateParts(value, options)?.time ?? String(value);
}

/** Fri */
export function formatWeekday(value: DateValue, { timeZone }: DateOptions = {}): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(LOCALE, { weekday: 'short', timeZone }).format(date);
}

/** 5,669 */
export function formatNumber(value: number, options?: Pick<Intl.NumberFormatOptions, 'maximumFractionDigits'>): string {
    return value.toLocaleString(LOCALE, options);
}
