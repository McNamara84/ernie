import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api-client';
import { downloadFile, exportValidationErrors } from '@/lib/download';

import { http, HttpResponse, server } from '../helpers/msw-server';

const ENDPOINT = '/resources/7/export-datacite-xml';

describe('downloadFile', () => {
    let saved: Array<{ href: string; filename: string }>;
    const createObjectURL = vi.fn((_file: Blob) => 'blob:download');
    const revokeObjectURL = vi.fn();

    beforeEach(() => {
        document.head.innerHTML = '<meta name=csrf-token content=vitest-csrf-token>';
        saved = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            saved.push({ href: this.href, filename: this.download });
        });
        vi.stubGlobal(
            'URL',
            class extends URL {
                static override createObjectURL = createObjectURL;
                static override revokeObjectURL = revokeObjectURL;
            },
        );
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.head.innerHTML = '';
    });

    it.each([
        ['a quoted filename', 'attachment; filename="dataset.xml"', 'dataset.xml'],
        ['a filename without quotes', 'attachment; filename=dataset.xml', 'dataset.xml'],
        ['no filename', null, 'fallback.xml'],
    ])('saves the file for %s and returns the headers', async (_label, disposition, filename) => {
        server.use(
            http.get(ENDPOINT, () =>
                HttpResponse.text('<resource/>', {
                    headers: {
                        'Content-Type': 'application/xml',
                        'X-Validation-Warning': 'abc',
                        ...(disposition ? { 'Content-Disposition': disposition } : {}),
                    },
                }),
            ),
        );

        const headers = await downloadFile(ENDPOINT, 'fallback.xml');

        expect(saved).toEqual([{ href: 'blob:download', filename }]);
        expect(createObjectURL.mock.lastCall?.[0]).toMatchObject({ size: 11, type: expect.stringContaining('application/xml') });
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:download');
        expect(document.querySelector('a')).toBeNull();
        expect(headers.get('x-validation-warning')).toBe('abc');
    });

    it('saves nothing when the server rejects the export', async () => {
        server.use(http.get(ENDPOINT, () => HttpResponse.json({ message: 'No DOI.' }, { status: 422 })));

        await expect(downloadFile(ENDPOINT, 'fallback.xml')).rejects.toMatchObject({ status: 422, message: 'No DOI.' });

        expect(saved).toEqual([]);
    });
});

describe('exportValidationErrors', () => {
    const errors = [{ path: '/titles', message: 'Required' }];

    it('returns the findings of the schema validation', () => {
        expect(exportValidationErrors(new ApiError('Invalid', 422, { errors, schema_version: '4.7' }))).toEqual({ errors, schemaVersion: '4.7' });
    });

    it.each([
        ['a rejected export without findings', new ApiError('No DOI.', 422, { message: 'No DOI.' })],
        ['Laravel field errors', new ApiError('Invalid', 422, { errors: { profile: ['Unknown profile'] } })],
        ['another status', new ApiError('Server error', 500, { errors })],
        ['a network failure', new TypeError('Failed to fetch')],
    ])('returns null for %s', (_label, error) => {
        expect(exportValidationErrors(error)).toBeNull();
    });
});
