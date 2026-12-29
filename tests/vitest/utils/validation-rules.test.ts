import { describe, expect, it, vi } from 'vitest';

import {
    checkDOIRegistration,
    validateDate,
    validateDOIFormat,
    validateEmail,
    validateLandingPageDOI,
    validateORCID,
    validateRequired,
    validateTextLength,
    validateTitleUniqueness,
    validateVersion,
    validateYear,
} from '@/utils/validation-rules';

describe('Validation Rules Utilities', () => {
    describe('validateDOIFormat', () => {
        it('validates direct DOI format', () => {
            const result = validateDOIFormat('10.1234/example');
            expect(result.isValid).toBe(true);
            expect(result.normalizedDOI).toBe('10.1234/example');
        });

        it('validates URL DOI format', () => {
            const result = validateDOIFormat('https://doi.org/10.1234/example');
            expect(result.isValid).toBe(true);
            expect(result.normalizedDOI).toBe('10.1234/example');
        });

        it('normalizes URL format to direct format', () => {
            const result = validateDOIFormat('https://doi.org/10.5281/zenodo.123456');
            expect(result.isValid).toBe(true);
            expect(result.normalizedDOI).toBe('10.5281/zenodo.123456');
        });

        it('accepts http protocol', () => {
            const result = validateDOIFormat('http://doi.org/10.1234/test');
            expect(result.isValid).toBe(true);
            expect(result.normalizedDOI).toBe('10.1234/test');
        });

        it('rejects invalid DOI format', () => {
            const result = validateDOIFormat('not-a-doi');
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('Invalid DOI format');
        });

        it('rejects empty DOI', () => {
            const result = validateDOIFormat('');
            expect(result.isValid).toBe(false);
            expect(result.error).toBe('DOI is required');
        });

        it('handles DOI with complex suffix', () => {
            const result = validateDOIFormat('10.1234/complex-suffix/with/slashes');
            expect(result.isValid).toBe(true);
            expect(result.normalizedDOI).toBe('10.1234/complex-suffix/with/slashes');
        });

        it('trims whitespace', () => {
            const result = validateDOIFormat('  10.1234/example  ');
            expect(result.isValid).toBe(true);
            expect(result.normalizedDOI).toBe('10.1234/example');
        });
    });

    describe('validateLandingPageDOI', () => {
        it.each([
            '10.83279/manual-test-20261225-cl(s);2:3',
            "10.5880/a~!$&'()*+,;=:@[]b",
            '10.5880/test.data/subset',
            '10.5880.12/test',
            'https://doi.org/10.5880/GFZ.1.2.2024.001',
        ])('accepts %s', (doi) => {
            expect(validateLandingPageDOI(doi).isValid).toBe(true);
        });

        it.each([
            '10.5880/a?b',
            '10.5880/a#b',
            '10.5880/a%b',
            '10.5880/a\\b',
            '10.5880/a<b>c',
            '10.5880/größe',
            '10.5880/a//b',
            '10.5880/a/',
            '10.5880/.a',
            '10.5880/a./b',
        ])('explains why %s cannot have a landing page', (doi) => {
            const result = validateLandingPageDOI(doi);
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('cannot provide a landing page');
        });

        it.each(['10.5880/with space', 'not-a-doi'])('reports %s as an invalid format', (doi) => {
            expect(validateLandingPageDOI(doi).error).toContain('Invalid DOI format');
        });
    });

    describe('checkDOIRegistration', () => {

        it('returns true for registered DOI', async () => {
            global.fetch = vi.fn().mockResolvedValue({
                status: 200,
            });

            const result = await checkDOIRegistration('10.1234/example');
            expect(result.isRegistered).toBe(true);
            const [url, init] = vi.mocked(fetch).mock.calls[0];
            expect(url).toBe('https://api.datacite.org/dois/10.1234%2Fexample');
            // Other headers would cause a CORS preflight request.
            expect([...(init?.headers as Headers)]).toEqual([['accept', 'application/vnd.api+json']]);
        });

        it('returns false for unregistered DOI', async () => {
            global.fetch = vi.fn().mockResolvedValue({
                status: 404,
            });

            const result = await checkDOIRegistration('10.1234/notfound');
            expect(result.isRegistered).toBe(false);
            expect(result.error).toBeUndefined();
        });

        it('reports an unverified DOI when the registration lookup fails', async () => {
            global.fetch = vi.fn().mockResolvedValue({
                status: 500,
            });

            const result = await checkDOIRegistration('10.1234/error');
            expect(result.isRegistered).toBe(false);
            expect(result.error).toBe('Could not verify DOI registration status');
        });

        it('handles network errors', async () => {
            global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

            const result = await checkDOIRegistration('10.1234/network-error');
            expect(result.isRegistered).toBe(false);
            expect(result.error).toBe('Network error while checking DOI registration');
        });
    });

    describe('validateYear', () => {
        it('validates year within range', () => {
            const result = validateYear(2000);
            expect(result.isValid).toBe(true);
        });

        it('validates current year', () => {
            const currentYear = new Date().getFullYear();
            const result = validateYear(currentYear);
            expect(result.isValid).toBe(true);
        });

        it('validates next year', () => {
            const nextYear = new Date().getFullYear() + 1;
            const result = validateYear(nextYear);
            expect(result.isValid).toBe(true);
        });

        it('rejects year before 1900', () => {
            const result = validateYear(1899);
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('1900');
        });

        it('rejects year more than current + 1', () => {
            const tooFarFuture = new Date().getFullYear() + 2;
            const result = validateYear(tooFarFuture);
            expect(result.isValid).toBe(false);
        });

        it('accepts later years up to the given latest year', () => {
            const embargoEnd = new Date().getFullYear() + 4;

            expect(validateYear(embargoEnd, embargoEnd).isValid).toBe(true);
            expect(validateYear(embargoEnd + 1, embargoEnd)).toEqual({
                isValid: false,
                error: `Year must be between 1900 and ${embargoEnd}`,
            });
        });

        it('accepts year as string', () => {
            const result = validateYear('2020');
            expect(result.isValid).toBe(true);
        });

        it('rejects non-numeric string', () => {
            const result = validateYear('not-a-year');
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('valid number');
        });

        it('validates boundary year 1900', () => {
            const result = validateYear(1900);
            expect(result.isValid).toBe(true);
        });
    });

    describe('validateVersion', () => {
        it('validates semantic version', () => {
            const result = validateVersion('1.2.3');
            expect(result.isValid).toBe(true);
        });

        it('validates DataCite example version', () => {
            const result = validateVersion('1.0');
            expect(result.isValid).toBe(true);
        });

        it('validates simple version number', () => {
            const result = validateVersion('1');
            expect(result.isValid).toBe(true);
        });

        it('validates free-form DataCite-compatible version text', () => {
            const result = validateVersion('2026 official release');
            expect(result.isValid).toBe(true);
        });

        it('allows empty version (optional field)', () => {
            const result = validateVersion('');
            expect(result.isValid).toBe(true);
        });

        it('trims whitespace', () => {
            const result = validateVersion('  1.2.3  ');
            expect(result.isValid).toBe(true);
        });

        it('rejects values longer than 50 characters', () => {
            const result = validateVersion('123456789012345678901234567890123456789012345678901');
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('50 characters');
        });

        it('validates version 0.0.0', () => {
            const result = validateVersion('0.0.0');
            expect(result.isValid).toBe(true);
        });
    });

    describe('validateORCID', () => {
        it('validates correct ORCID format', () => {
            const result = validateORCID('0000-0002-1825-0097');
            expect(result.isValid).toBe(true);
            expect(result.normalizedORCID).toBe('0000-0002-1825-0097');
        });

        it('validates ORCID with X checksum', () => {
            // Using a valid ORCID with X checksum: 0000-0002-1694-233X
            const result = validateORCID('0000-0002-1694-233X');
            expect(result.isValid).toBe(true);
        });

        it('normalizes ORCID with URL prefix', () => {
            const result = validateORCID('https://orcid.org/0000-0002-1825-0097');
            expect(result.isValid).toBe(true);
            expect(result.normalizedORCID).toBe('0000-0002-1825-0097');
        });

        it('normalizes ORCID with http prefix', () => {
            const result = validateORCID('http://orcid.org/0000-0002-1825-0097');
            expect(result.isValid).toBe(true);
            expect(result.normalizedORCID).toBe('0000-0002-1825-0097');
        });

        it('allows empty ORCID (optional field)', () => {
            const result = validateORCID('');
            expect(result.isValid).toBe(true);
        });

        it('rejects invalid format', () => {
            const result = validateORCID('0000-0002-1825');
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('Invalid ORCID format');
        });

        it('rejects invalid checksum', () => {
            const result = validateORCID('0000-0002-1825-0098');
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('Invalid ORCID checksum');
        });

        it('rejects ORCID with letters in wrong position', () => {
            const result = validateORCID('000A-0002-1825-0097');
            expect(result.isValid).toBe(false);
        });

        it('trims whitespace', () => {
            const result = validateORCID('  0000-0002-1825-0097  ');
            expect(result.isValid).toBe(true);
        });
    });

    describe('validateEmail', () => {
        it('validates correct email format', () => {
            const result = validateEmail('test@example.com');
            expect(result.isValid).toBe(true);
        });

        it('validates email with subdomain', () => {
            const result = validateEmail('user@mail.example.com');
            expect(result.isValid).toBe(true);
        });

        it('validates email with plus sign', () => {
            const result = validateEmail('user+tag@example.com');
            expect(result.isValid).toBe(true);
        });

        it('validates email with dots', () => {
            const result = validateEmail('first.last@example.com');
            expect(result.isValid).toBe(true);
        });

        it('rejects invalid email format', () => {
            const result = validateEmail('invalid-email');
            expect(result.isValid).toBe(false);
            expect(result.error).toBe('Invalid email format');
        });

        it('rejects empty email', () => {
            const result = validateEmail('');
            expect(result.isValid).toBe(false);
            expect(result.error).toBe('Email is required');
        });

        it('rejects email without @', () => {
            const result = validateEmail('userexample.com');
            expect(result.isValid).toBe(false);
        });

        it('rejects email without domain', () => {
            const result = validateEmail('user@');
            expect(result.isValid).toBe(false);
        });

        it('trims whitespace', () => {
            const result = validateEmail('  test@example.com  ');
            expect(result.isValid).toBe(true);
        });
    });

    describe('validateDate', () => {
        it('validates valid date', () => {
            const result = validateDate('2020-01-01');
            expect(result.isValid).toBe(true);
        });

        it('validates date at minimum boundary (1900-01-01)', () => {
            const result = validateDate('1900-01-01');
            expect(result.isValid).toBe(true);
        });

        it('rejects date before 1900', () => {
            const result = validateDate('1899-12-31');
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('1900');
        });

        it('rejects future date by default', () => {
            const futureDate = new Date();
            futureDate.setFullYear(futureDate.getFullYear() + 1);
            const result = validateDate(futureDate.toISOString());
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('cannot be in the future');
        });

        it('allows future date when specified', () => {
            const futureDate = new Date();
            futureDate.setFullYear(futureDate.getFullYear() + 1);
            const result = validateDate(futureDate.toISOString(), { allowFuture: true });
            expect(result.isValid).toBe(true);
        });

        it('rejects invalid date format', () => {
            const result = validateDate('not-a-date');
            expect(result.isValid).toBe(false);
            expect(result.error).toBe('Invalid date format');
        });

        it('rejects empty date', () => {
            const result = validateDate('');
            expect(result.isValid).toBe(false);
            expect(result.error).toBe('Date is required');
        });

        it('respects custom minDate', () => {
            const minDate = new Date('2000-01-01');
            const result = validateDate('1999-12-31', { minDate });
            expect(result.isValid).toBe(false);
        });

        it('respects custom maxDate', () => {
            const maxDate = new Date('2020-12-31');
            const result = validateDate('2021-01-01', { maxDate, allowFuture: true });
            expect(result.isValid).toBe(false);
        });

        it('validates today', () => {
            const today = new Date().toISOString();
            const result = validateDate(today);
            expect(result.isValid).toBe(true);
        });
    });

    describe('validateTextLength', () => {
        it('validates text within range', () => {
            const result = validateTextLength('Hello World', { min: 5, max: 20 });
            expect(result.isValid).toBe(true);
        });

        it('rejects text below minimum', () => {
            const result = validateTextLength('Hi', { min: 5 });
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('at least 5 characters');
        });

        it('rejects text above maximum', () => {
            const result = validateTextLength('This is a very long text', { max: 10 });
            expect(result.isValid).toBe(false);
            expect(result.error).toContain('must not exceed 10 characters');
        });

        it('provides warning when approaching maximum', () => {
            // 10 chars with max of 11: 10/11 = 90.9%, which is > 90% threshold (11 * 0.9 = 9.9)
            const result = validateTextLength('a'.repeat(10), { max: 11 });
            expect(result.isValid).toBe(true);
            expect(result.warning).toBeDefined();
            expect(result.warning).toContain('approaching maximum length');
        });

        it('uses custom field name in messages', () => {
            const result = validateTextLength('', { min: 1, fieldName: 'Title' });
            expect(result.error).toContain('Title');
        });

        it('handles undefined text', () => {
            const result = validateTextLength(undefined as unknown as string, { min: 1 });
            expect(result.isValid).toBe(false);
        });

        it('trims text before checking length', () => {
            const result = validateTextLength('  Hello  ', { min: 5, max: 10 });
            expect(result.isValid).toBe(true);
        });

        it('validates text at exact minimum', () => {
            const result = validateTextLength('12345', { min: 5 });
            expect(result.isValid).toBe(true);
        });

        it('validates text at exact maximum', () => {
            const result = validateTextLength('1234567890', { max: 10 });
            expect(result.isValid).toBe(true);
        });

        it('shows current length in error message', () => {
            const result = validateTextLength('Hi', { min: 5 });
            expect(result.error).toContain('(current: 2)');
        });
    });

    describe('validateRequired', () => {
        it('validates non-empty string', () => {
            const result = validateRequired('Hello', 'Name');
            expect(result.isValid).toBe(true);
        });

        it('rejects empty string', () => {
            const result = validateRequired('', 'Name');
            expect(result.isValid).toBe(false);
            expect(result.error).toBe('Name is required');
        });

        it('rejects null value', () => {
            const result = validateRequired(null, 'Email');
            expect(result.isValid).toBe(false);
            expect(result.error).toBe('Email is required');
        });

        it('rejects undefined value', () => {
            const result = validateRequired(undefined, 'Phone');
            expect(result.isValid).toBe(false);
        });

        it('rejects whitespace-only string', () => {
            const result = validateRequired('   ', 'Description');
            expect(result.isValid).toBe(false);
        });

        it('uses default field name if not provided', () => {
            const result = validateRequired('');
            expect(result.error).toBe('Field is required');
        });

        it('validates string with leading/trailing whitespace', () => {
            const result = validateRequired('  Hello  ', 'Name');
            expect(result.isValid).toBe(true);
        });
    });

    describe('validateTitleUniqueness', () => {
        it('validates unique titles', () => {
            const titles = [
                { title: 'First Title', type: 'main-title' },
                { title: 'Second Title', type: 'alternative' },
            ];
            const result = validateTitleUniqueness(titles);
            expect(result.isValid).toBe(true);
            expect(Object.keys(result.errors)).toHaveLength(0);
        });

        it('detects duplicate titles', () => {
            const titles = [
                { title: 'Same Title', type: 'main-title' },
                { title: 'Same Title', type: 'alternative' },
            ];
            const result = validateTitleUniqueness(titles);
            expect(result.isValid).toBe(false);
            expect(result.errors[1]).toBe('This title already exists');
        });

        it('is case-sensitive', () => {
            const titles = [
                { title: 'My Title', type: 'main-title' },
                { title: 'my title', type: 'alternative' },
            ];
            const result = validateTitleUniqueness(titles);
            expect(result.isValid).toBe(true);
        });

        it('validates across all title types', () => {
            const titles = [
                { title: 'Same Title', type: 'main-title' },
                { title: 'Same Title', type: 'alternative' },
                { title: 'Same Title', type: 'translated' },
            ];
            const result = validateTitleUniqueness(titles);
            expect(result.isValid).toBe(false);
            expect(result.errors[1]).toBe('This title already exists');
            expect(result.errors[2]).toBe('This title already exists');
        });

        it('trims whitespace before comparison', () => {
            const titles = [
                { title: '  Title  ', type: 'main-title' },
                { title: 'Title', type: 'alternative' },
            ];
            const result = validateTitleUniqueness(titles);
            expect(result.isValid).toBe(false);
            expect(result.errors[1]).toBe('This title already exists');
        });

        it('handles empty titles array', () => {
            const result = validateTitleUniqueness([]);
            expect(result.isValid).toBe(true);
        });

        it('skips empty titles in validation', () => {
            const titles = [
                { title: '', type: 'main-title' },
                { title: 'Valid Title', type: 'alternative' },
                { title: '   ', type: 'translated' },
            ];
            const result = validateTitleUniqueness(titles);
            expect(result.isValid).toBe(true);
        });

        it('detects multiple duplicates and mark newer ones', () => {
            const titles = [
                { title: 'Title A', type: 'main-title' },
                { title: 'Title A', type: 'alternative' },
                { title: 'Title B', type: 'translated' },
                { title: 'Title B', type: 'other' },
            ];
            const result = validateTitleUniqueness(titles);
            expect(result.isValid).toBe(false);
            expect(Object.keys(result.errors)).toHaveLength(2);
            expect(result.errors[1]).toBe('This title already exists');
            expect(result.errors[3]).toBe('This title already exists');
        });

        it('keeps first occurrence valid and mark subsequent as errors', () => {
            const titles = [
                { title: 'Duplicate', type: 'main-title' },
                { title: 'Unique', type: 'alternative' },
                { title: 'Duplicate', type: 'translated' },
            ];
            const result = validateTitleUniqueness(titles);
            expect(result.isValid).toBe(false);
            expect(result.errors[0]).toBeUndefined(); // First occurrence is valid
            expect(result.errors[1]).toBeUndefined(); // Unique title is valid
            expect(result.errors[2]).toBe('This title already exists'); // Second occurrence gets error
        });
    });
});
