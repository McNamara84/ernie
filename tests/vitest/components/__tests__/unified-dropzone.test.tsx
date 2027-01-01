import '@testing-library/jest-dom/vitest';

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock Inertia
const { mockVisit } = vi.hoisted(() => ({ mockVisit: vi.fn() }));
vi.mock('@inertiajs/react', () => ({
    router: { visit: mockVisit },
}));

// Mock routes
vi.mock('@/routes', () => ({
    dashboard: { url: () => '/dashboard' },
    login: { url: () => '/login' },
}));
vi.mock('@/routes/dashboard', () => ({
    uploadIgsnCsv: { url: () => '/dashboard/upload-igsn-csv' },
}));
vi.mock('@/routes/igsns', () => ({
    index: { url: () => '/igsns' },
}));

// Mock sonner - the module exports toast as a function with methods
const { mockToastSuccess, mockToastError, mockToastFn } = vi.hoisted(() => {
    const mockToastSuccess = vi.fn();
    const mockToastError = vi.fn();
    const mockToastFn = vi.fn();
    return { mockToastSuccess, mockToastError, mockToastFn };
});
vi.mock('sonner', () => {
    const toast = Object.assign(mockToastFn, {
        success: mockToastSuccess,
        error: mockToastError,
    });
    return { toast };
});

import { UnifiedDropzone } from '@/components/unified-dropzone';
import { formatDateTime } from '@/lib/format';

function createFile(name: string, type: string, content = 'dummy') {
    return new File([content], name, { type });
}

const statusUrl = '/dashboard/igsn-csv-imports/run-1';

function receipt() {
    return Response.json({ id: 'run-1', status_url: statusUrl }, { status: 202 });
}

function status(overrides: Record<string, unknown> = {}) {
    return Response.json({
        id: 'run-1',
        filename: 'samples.csv',
        status: 'completed',
        total: 3,
        processed: 3,
        created: 3,
        failed: 0,
        message: '3 IGSN(s) successfully imported.',
        errors: [],
        warnings: [],
        page: 1,
        last_page: 1,
        ...overrides,
    });
}

describe('UnifiedDropzone', () => {
    const mockOnXmlUpload = vi.fn();
    const mockOnJsonUpload = vi.fn();

    beforeEach(() => {
        vi.restoreAllMocks();
        mockVisit.mockClear();
        mockOnXmlUpload.mockClear();
        mockOnJsonUpload.mockClear();
        window.localStorage.clear();
        document.head.innerHTML = '<meta name="csrf-token" content="test-token">';
        mockOnXmlUpload.mockImplementation(async (files: File[]) => ({
            success: true,
            uploadKind: 'datacite',
            filename: files[0]?.name ?? 'metadata.xml',
            resourceId: '1',
            editorUrl: '/editor?resourceId=1',
        }));
        mockOnJsonUpload.mockImplementation(async (files: File[]) => ({
            success: true,
            uploadKind: 'datacite',
            filename: files[0]?.name ?? 'metadata.json',
            resourceId: '2',
            editorUrl: '/editor?resourceId=2',
        }));
    });

    describe('idle state', () => {
        it('renders the dropzone container', () => {
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            expect(screen.getByTestId('unified-dropzone')).toBeInTheDocument();
        });

        it('renders the file input', () => {
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            const input = screen.getByTestId('unified-file-input');
            expect(input).toBeInTheDocument();
            expect(input).toHaveAttribute('type', 'file');
            expect(input).toHaveAttribute('accept', '.xml,.json,.jsonld,.csv,.txt');
        });

        it('renders the browse button', () => {
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            expect(screen.getByTestId('unified-upload-button')).toBeInTheDocument();
        });

        it('shows supported file types text', () => {
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            expect(screen.getByText(/DataCite.*XML.*JSON/)).toBeInTheDocument();
        });
    });

    describe('XML upload', () => {
        it('delegates XML files to onXmlUpload prop', async () => {
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            const input = screen.getByTestId('unified-file-input');
            const xmlFile = createFile('metadata.xml', 'text/xml');

            await userEvent.upload(input, xmlFile);

            await waitFor(() => {
                expect(mockOnXmlUpload).toHaveBeenCalledWith([xmlFile]);
            });
        });

        it('shows uploading state during XML upload', async () => {
            mockOnXmlUpload.mockImplementation(() => new Promise(() => {})); // never resolves

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            const input = screen.getByTestId('unified-file-input');

            await userEvent.upload(input, createFile('test.xml', 'text/xml'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-uploading-state')).toBeInTheDocument();
            });
        });
        it('shows a DataCite success state and opens the editor only on click', async () => {
            mockOnXmlUpload.mockResolvedValue({
                success: true,
                uploadKind: 'datacite',
                filename: 'metadata.xml',
                resourceId: '42',
                editorUrl: '/editor?resourceId=42',
            });

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('metadata.xml', 'text/xml'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-success-state')).toBeInTheDocument();
            });

            expect(screen.getByText('DataCite upload complete')).toBeInTheDocument();
            expect(screen.getByText(/Draft resource #42 is ready to review/i)).toBeInTheDocument();
            expect(mockVisit).not.toHaveBeenCalled();

            await userEvent.click(screen.getByRole('button', { name: /open in editor/i }));
            expect(mockVisit).toHaveBeenCalledWith('/editor?resourceId=42');
        });
        it('shows an error when XML upload returns no editor target', async () => {
            mockOnXmlUpload.mockResolvedValue(undefined);

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('metadata.xml', 'text/xml'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-error-state')).toBeInTheDocument();
            });

            expect(screen.getByTestId('dropzone-error-alert').textContent).toMatch(/no editor target was returned/i);
            expect(screen.queryByText('Row Errors:')).not.toBeInTheDocument();
            expect(screen.queryByTestId('dropzone-success-state')).not.toBeInTheDocument();
            expect(mockVisit).not.toHaveBeenCalled();
        });
    });

    describe('JSON upload', () => {
        it('delegates JSON files to onJsonUpload prop', async () => {
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            const input = screen.getByTestId('unified-file-input');
            const jsonFile = createFile('metadata.json', 'application/json');

            await userEvent.upload(input, jsonFile);

            await waitFor(() => {
                expect(mockOnJsonUpload).toHaveBeenCalledWith([jsonFile]);
            });
        });

        it('delegates .jsonld files to onJsonUpload prop', async () => {
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            const input = screen.getByTestId('unified-file-input');
            const jsonLdFile = createFile('metadata.jsonld', 'application/ld+json');

            await userEvent.upload(input, jsonLdFile);

            await waitFor(() => {
                expect(mockOnJsonUpload).toHaveBeenCalledWith([jsonLdFile]);
            });
        });

        it('shows uploading state during JSON upload', async () => {
            mockOnJsonUpload.mockImplementation(() => new Promise(() => {})); // never resolves

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            const input = screen.getByTestId('unified-file-input');

            await userEvent.upload(input, createFile('test.json', 'application/json'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-uploading-state')).toBeInTheDocument();
            });
        });
        it('shows a DataCite success state for JSON without navigating automatically', async () => {
            mockOnJsonUpload.mockResolvedValue({
                success: true,
                uploadKind: 'datacite',
                filename: 'metadata.json',
                resourceId: '77',
                editorUrl: '/editor?resourceId=77',
            });

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('metadata.json', 'application/json'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-success-state')).toBeInTheDocument();
            });

            expect(screen.getByText('DataCite upload complete')).toBeInTheDocument();
            expect(mockVisit).not.toHaveBeenCalled();
        });
        it('shows an error when JSON upload returns no editor target', async () => {
            mockOnJsonUpload.mockResolvedValue(undefined);

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('metadata.json', 'application/json'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-error-state')).toBeInTheDocument();
            });

            expect(screen.getByTestId('dropzone-error-alert').textContent).toMatch(/no editor target was returned/i);
            expect(screen.queryByText('Row Errors:')).not.toBeInTheDocument();
            expect(screen.queryByTestId('dropzone-success-state')).not.toBeInTheDocument();
            expect(mockVisit).not.toHaveBeenCalled();
        });
    });

    describe('CSV import', () => {
        it('submits multipart CSV and renders the committed result', async () => {
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(receipt()).mockResolvedValueOnce(status());
            const file = createFile('samples.csv', 'text/csv');

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), file);

            expect(await screen.findByTestId('dropzone-success-alert')).toHaveTextContent('samples.csv imported 3 IGSN resource(s)');
            expect(fetchSpy).toHaveBeenNthCalledWith(1, '/dashboard/upload-igsn-csv', expect.objectContaining({ method: 'POST' }));
            expect((fetchSpy.mock.calls[0][1]?.headers as Headers).get('X-CSRF-TOKEN')).toBe('test-token');
            const body = fetchSpy.mock.calls[0][1]?.body as FormData;
            expect(body.get('file')).toEqual(file);
            expect(body.get('request_id')).toMatch(/^[a-f0-9-]{36}$/);
            expect(fetchSpy).toHaveBeenNthCalledWith(2, statusUrl + '?page=1', expect.objectContaining({ method: 'GET' }));

            await userEvent.click(screen.getByRole('button', { name: 'View IGSNs' }));
            expect(mockVisit).toHaveBeenCalledWith('/igsns');
            expect(window.localStorage.getItem('ernie.igsn-csv-import.standalone')).toBeNull();
        });

        it('shows queued, validating and measured writing progress before the final result', async () => {
            window.localStorage.setItem('ernie.igsn-csv-import.standalone', JSON.stringify({ id: 'run-1', status_url: statusUrl }));
            vi.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(status({ status: 'queued', total: null, processed: 0, created: 0, message: null }))
                .mockResolvedValueOnce(status({ status: 'validating', total: null, processed: 0, created: 0, message: null }))
                .mockResolvedValueOnce(status({ status: 'importing', processed: 1, created: 1, message: null }))
                .mockResolvedValueOnce(status({ status: 'importing', processed: 2, created: 2, message: null }))
                .mockResolvedValueOnce(status());
            vi.useFakeTimers();
            try {
                await act(async () => {
                    render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
                });
                const next = () =>
                    act(async () => {
                        await vi.advanceTimersByTimeAsync(3000);
                    });
                expect(screen.getByText('Waiting for an import worker')).toBeInTheDocument();
                await next();
                expect(screen.getByText('Validating CSV')).toBeInTheDocument();
                expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
                await next();
                expect(screen.getByText('1 of 3 rows processed')).toBeInTheDocument();
                expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33.33333333333333');
                expect(screen.queryByTestId('dropzone-success-state')).not.toBeInTheDocument();
                await next();
                expect(screen.getByText('20 rows/min · About 1 min remaining')).toBeInTheDocument();
                await next();
                expect(screen.getByTestId('dropzone-success-state')).toBeInTheDocument();
            } finally {
                vi.useRealTimers();
            }
        });

        it('backs off when progress stalls and checks immediately on return to a visible tab', async () => {
            window.localStorage.setItem('ernie.igsn-csv-import.standalone', JSON.stringify({ id: 'run-1', status_url: statusUrl }));
            const queued = { status: 'queued', total: null, processed: 0, created: 0, message: null };
            const fetchSpy = vi
                .spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(status(queued))
                .mockResolvedValueOnce(status(queued))
                .mockResolvedValueOnce(status(queued))
                .mockResolvedValueOnce(status());
            const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
            vi.useFakeTimers();
            try {
                await act(async () => {
                    render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
                });
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(8999);
                });
                expect(fetchSpy).toHaveBeenCalledTimes(2);
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(1);
                });
                expect(fetchSpy).toHaveBeenCalledTimes(3);
                hidden.mockReturnValue(true);
                document.dispatchEvent(new Event('visibilitychange'));
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(60000);
                });
                expect(fetchSpy).toHaveBeenCalledTimes(3);
                hidden.mockReturnValue(false);
                await act(async () => {
                    document.dispatchEvent(new Event('visibilitychange'));
                });
                expect(screen.getByTestId('dropzone-success-state')).toBeInTheDocument();
                document.dispatchEvent(new Event('visibilitychange'));
                expect(fetchSpy).toHaveBeenCalledTimes(4);
            } finally {
                hidden.mockRestore();
                vi.useRealTimers();
            }
        });

        it('pauses and resumes the accepted run without uploading it again', async () => {
            const progress = { status: 'importing', processed: 1, created: 1, message: null };
            const deadline = '2026-12-21T11:30:00.000000Z';
            const fetchSpy = vi
                .spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(receipt())
                .mockResolvedValueOnce(status(progress))
                .mockResolvedValueOnce(new Response(null, { status: 204 }))
                .mockResolvedValueOnce(status({ ...progress, status: 'paused', pause_expires_at: deadline }))
                .mockResolvedValueOnce(new Response(null, { status: 204 }))
                .mockResolvedValueOnce(status());
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));
            await userEvent.click(await screen.findByRole('button', { name: 'Pause import' }));
            expect(await screen.findByText('IGSN import paused')).toBeInTheDocument();
            expect(screen.getByText(/Resume before/).querySelector('time')).toHaveAttribute('datetime', deadline);
            expect(screen.getByText(/Resume before/)).toHaveTextContent(`Resume before ${formatDateTime(deadline)} (local time)`);
            expect(screen.getByText('1 of 3 rows processed')).toBeInTheDocument();
            await userEvent.click(screen.getByRole('button', { name: 'Resume import' }));
            expect(await screen.findByTestId('dropzone-success-state')).toBeInTheDocument();
            for (const [index, paused] of [
                [3, true],
                [5, false],
            ] as const) {
                expect(fetchSpy).toHaveBeenNthCalledWith(
                    index,
                    statusUrl,
                    expect.objectContaining({
                        method: 'PATCH',
                        body: JSON.stringify({ paused }),
                    }),
                );
            }
            expect(fetchSpy).toHaveBeenCalledTimes(6);
        });

        it('resumes the saved run after remount and stops polling after completion', async () => {
            const fetchSpy = vi
                .spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(receipt())
                .mockResolvedValueOnce(status({ status: 'importing', processed: 1, created: 1, message: null }))
                .mockResolvedValueOnce(status());
            const props = { userId: 7, onXmlUpload: mockOnXmlUpload, onJsonUpload: mockOnJsonUpload };
            const { unmount } = render(<UnifiedDropzone {...props} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));
            expect(await screen.findByText('1 of 3 rows processed')).toBeInTheDocument();
            unmount();
            render(<UnifiedDropzone {...props} />);

            expect(await screen.findByTestId('dropzone-success-alert')).toHaveTextContent('imported 3 IGSN');
            expect(fetchSpy).toHaveBeenCalledTimes(3);
            await userEvent.click(screen.getByRole('button', { name: 'Upload another file' }));
            expect(screen.getByTestId('unified-dropzone')).toBeInTheDocument();
            expect(window.localStorage.getItem('ernie.igsn-csv-import.7')).toBeNull();
        });

        it('retries an unconfirmed POST with the original file and idempotency key', async () => {
            const fetchSpy = vi
                .spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(new Response('<h1>Gateway error</h1>', { status: 502 }))
                .mockResolvedValueOnce(receipt())
                .mockResolvedValueOnce(status());
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByText('Import status unknown')).toBeInTheDocument();
            await userEvent.click(screen.getByRole('button', { name: 'Retry upload' }));
            expect(await screen.findByTestId('dropzone-success-state')).toBeInTheDocument();
            const first = fetchSpy.mock.calls[0][1]?.body as FormData;
            const retry = fetchSpy.mock.calls[1][1]?.body as FormData;
            expect(retry.get('file')).toEqual(first.get('file'));
            expect(retry.get('request_id')).toBe(first.get('request_id'));
        });

        it('retries a failed status request without submitting another upload', async () => {
            const fetchSpy = vi
                .spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(receipt())
                .mockRejectedValueOnce(new Error('offline'))
                .mockResolvedValueOnce(status());
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByText('The current import status could not be loaded.')).toBeInTheDocument();
            await userEvent.click(screen.getByRole('button', { name: 'Check status again' }));
            expect(await screen.findByTestId('dropzone-success-state')).toBeInTheDocument();
            expect(fetchSpy.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
        });

        it('renders committed partial results and paginated row errors and warnings', async () => {
            const fetchSpy = vi
                .spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(receipt())
                .mockResolvedValueOnce(
                    status({
                        created: 2,
                        failed: 1,
                        last_page: 2,
                        errors: [{ row: 3, identifier: 'SAMPLE-3', message: 'A sample could not be saved.' }],
                    }),
                )
                .mockResolvedValueOnce(
                    status({
                        created: 2,
                        failed: 1,
                        page: 2,
                        last_page: 2,
                        warnings: [{ row: 4, message: 'An unknown relation type was omitted.' }],
                    }),
                );
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByText('IGSN import completed with errors')).toBeInTheDocument();
            expect(screen.getByText('1 row(s) could not be saved.')).toBeInTheDocument();
            expect(screen.getByText('SAMPLE-3')).toBeInTheDocument();
            await userEvent.click(screen.getByRole('button', { name: 'Next' }));
            expect(await screen.findByTestId('igsn-import-warnings')).toHaveTextContent('Row 4: An unknown relation type was omitted.');
            expect(fetchSpy.mock.calls[2][0]).toBe(statusUrl + '?page=2');
        });

        it('shows the expiry message and lets the owner start a new upload on return', async () => {
            const key = 'ernie.igsn-csv-import.standalone';
            const message = 'This import expired while paused. Upload a CSV containing only the remaining rows.';
            window.localStorage.setItem(key, JSON.stringify({ id: 'run-1', status_url: statusUrl }));
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(status({ status: 'failed', message, processed: 1, created: 1 }));

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);

            expect(await screen.findByTestId('dropzone-error-alert')).toHaveTextContent(message);
            expect(screen.queryByRole('button', { name: 'Resume import' })).not.toBeInTheDocument();
            await userEvent.click(screen.getByRole('button', { name: 'Try Again' }));
            expect(window.localStorage.getItem(key)).toBeNull();
            expect(screen.getByTestId('unified-file-input')).toBeInTheDocument();
        });

        it('shows confirmed rows and outstanding rows after a fatal import failure', async () => {
            vi.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(receipt())
                .mockResolvedValueOnce(
                    status({
                        status: 'failed',
                        total: 3,
                        processed: 1,
                        created: 1,
                        message: 'The import was interrupted.',
                    }),
                );
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByTestId('dropzone-error-alert')).toHaveTextContent('samples.csv imported 1 IGSN resource(s).');
            expect(screen.getByText('2 row(s) were not processed.')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'View IGSNs' })).toBeInTheDocument();
        });

        it('displays a structured file rejection and allows a different file', async () => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                Response.json(
                    {
                        message: 'The file must be a CSV file.',
                        error: { message: 'The file must be a CSV file.' },
                        errors: { file: ['CSV required'] },
                    },
                    { status: 422 },
                ),
            );
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByTestId('dropzone-error-alert')).toHaveTextContent('The file must be a CSV file.');
            await userEvent.click(screen.getByRole('button', { name: 'Try Again' }));
            expect(screen.getByTestId('unified-dropzone')).toBeInTheDocument();
        });

        it('repeats the upload with a new token after a single HTTP 419 response', async () => {
            const uploads: FormData[] = [];
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
                if (url === '/sanctum/csrf-cookie') {
                    document.cookie = 'XSRF-TOKEN=new-token';
                    return new Response(null, { status: 204 });
                }
                if (options?.method !== 'POST') return status();
                uploads.push(options.body as FormData);
                return uploads.length === 1 ? new Response('<h1>Page expired</h1>', { status: 419 }) : receipt();
            });

            try {
                render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
                await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

                expect(await screen.findByTestId('dropzone-success-alert')).toHaveTextContent('samples.csv imported 3 IGSN resource(s)');
                expect(uploads).toHaveLength(2);
                expect(uploads[1].get('request_id')).toBe(uploads[0].get('request_id'));
                const headers = fetchSpy.mock.calls[2][1]?.headers as Headers;
                expect([headers.get('X-CSRF-TOKEN'), headers.get('X-XSRF-TOKEN')]).toEqual([null, 'new-token']);
            } finally {
                document.cookie = 'XSRF-TOKEN=; Max-Age=0';
            }
        });

        it.each([
            { code: 401, action: 'Log in again' },
            { code: 419, action: 'Reload page' },
        ])('offers the session recovery action for an HTTP $code response', async ({ code, action }) => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<h1>Session expired</h1>', { status: code }));
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));
            expect(await screen.findByText(action)).toBeInTheDocument();
        });
    });

    describe('file type detection', () => {
        it('rejects unsupported file types', async () => {
            const fetchSpy = vi.spyOn(globalThis, 'fetch');

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            const input = screen.getByTestId('unified-file-input');

            await userEvent.upload(input, createFile('photo.png', 'image/png'));

            // Neither fetch nor onXmlUpload should be called for unsupported files
            expect(fetchSpy).not.toHaveBeenCalled();
            expect(mockOnXmlUpload).not.toHaveBeenCalled();
        });
    });

    it('shows an imported GeoLocation merge notice in the upload result', async () => {
        mockOnXmlUpload.mockResolvedValue({
            success: true,
            uploadKind: 'datacite',
            filename: 'locations.xml',
            resourceId: '42',
            editorUrl: '/editor?resourceId=42',
            message: '2 identical location entries were merged.',
        });
        render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
        await userEvent.upload(screen.getByTestId('unified-file-input'), new File(['<resource/>'], 'locations.xml', { type: 'application/xml' }));
        expect(await screen.findByText('2 identical location entries were merged.')).toBeInTheDocument();
    });

    it('lists every related identifier that was not imported and names the incomplete ones', async () => {
        mockOnXmlUpload.mockResolvedValue({
            success: true,
            uploadKind: 'datacite',
            filename: 'elmo.xml',
            resourceId: '42',
            editorUrl: '/editor?resourceId=42',
            relatedIdentifierReport: {
                withoutType: 2,
                notImported: [
                    { entry: 2, identifier: '20.500.12345/abc', reason: 'The relation type is missing.' },
                    { entry: 5, identifier: '', reason: 'The identifier is empty.' },
                ],
            },
        });
        render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
        await userEvent.upload(screen.getByTestId('unified-file-input'), new File(['<resource/>'], 'elmo.xml', { type: 'application/xml' }));

        const notice = await screen.findByTestId('related-identifier-import-notice');
        expect(notice).toHaveTextContent('2 related identifiers were not imported');
        expect(within(notice).getAllByRole('listitem').map((entry) => entry.textContent)).toEqual([
            'Entry 2 (20.500.12345/abc): The relation type is missing.',
            'Entry 5: The identifier is empty.',
        ]);
        expect(notice).toHaveTextContent('2 related identifiers have no recognized type.');
        expect(mockToastSuccess).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Open in editor' })).toBeInTheDocument();
    });

    it.each([
        {
            case: 'only incomplete entries',
            report: { withoutType: 1, notImported: [] },
            shown: ['Related Work is incomplete', '1 related identifier has no recognized type.'],
            hidden: 'not imported',
        },
        {
            case: 'only entries that were not imported',
            report: { withoutType: 0, notImported: [{ entry: 1, identifier: '', reason: 'The identifier is empty.' }] },
            shown: ['1 related identifier was not imported', 'Entry 1: The identifier is empty.'],
            hidden: 'no recognized type',
        },
    ])('mentions nothing else for $case', async ({ report, shown, hidden }) => {
        mockOnXmlUpload.mockResolvedValue({
            success: true,
            uploadKind: 'datacite',
            filename: 'elmo.xml',
            resourceId: '42',
            editorUrl: '/editor?resourceId=42',
            relatedIdentifierReport: report,
        });
        render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
        await userEvent.upload(screen.getByTestId('unified-file-input'), new File(['<resource/>'], 'elmo.xml', { type: 'application/xml' }));

        const notice = await screen.findByTestId('related-identifier-import-notice');
        shown.forEach((text) => expect(notice).toHaveTextContent(text));
        expect(notice).not.toHaveTextContent(hidden);
    });

    it.each([
        { kind: 'XML', upload: mockOnXmlUpload, file: new File(['<resource/>'], 'long.xml', { type: 'application/xml' }) },
        { kind: 'JSON', upload: mockOnJsonUpload, file: new File(['{}'], 'long.json', { type: 'application/json' }) },
    ])('warns about shortened titles of $kind files with the original titles', async ({ upload, file }) => {
        upload.mockResolvedValue({
            success: true,
            uploadKind: 'datacite',
            filename: file.name,
            resourceId: '42',
            editorUrl: '/editor?resourceId=42',
            shortenedTitles: ['The first original title', 'The second original title'],
        });
        render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
        await userEvent.upload(screen.getByTestId('unified-file-input'), file);

        const notice = await screen.findByTestId('shortened-titles-notice');
        expect(notice).toHaveTextContent('2 titles were shortened');
        expect(within(notice).getAllByRole('listitem').map((entry) => entry.textContent)).toEqual([
            'The first original title',
            'The second original title',
        ]);
        expect(mockToastSuccess).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Open in editor' })).toBeInTheDocument();
    });

    it.each([
        { kind: 'XML', upload: mockOnXmlUpload, file: new File(['<resource/>'], 'EMPTY.xml', { type: 'application/xml' }) },
        { kind: 'JSON', upload: mockOnJsonUpload, file: new File(['{}'], 'EMPTY.json', { type: 'application/json' }) },
    ])('reports a missing main title of $kind files', async ({ upload, file }) => {
        upload.mockResolvedValue({
            success: true,
            uploadKind: 'datacite',
            filename: file.name,
            resourceId: '42',
            editorUrl: '/editor?resourceId=42',
            missingMainTitle: true,
        });
        render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
        await userEvent.upload(screen.getByTestId('unified-file-input'), file);

        expect(await screen.findByTestId('missing-title-notice')).toHaveTextContent('The main title is missing');
        expect(mockToastSuccess).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Open in editor' })).toBeInTheDocument();
    });

    it('shows no related identifier notice after a complete import', async () => {
        mockOnXmlUpload.mockResolvedValue({
            success: true,
            uploadKind: 'datacite',
            filename: 'complete.xml',
            resourceId: '42',
            editorUrl: '/editor?resourceId=42',
        });
        render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
        await userEvent.upload(screen.getByTestId('unified-file-input'), new File(['<resource/>'], 'complete.xml', { type: 'application/xml' }));

        expect(await screen.findByTestId('dropzone-success-alert')).toBeInTheDocument();
        expect(screen.queryByTestId('related-identifier-import-notice')).not.toBeInTheDocument();
        expect(screen.queryByTestId('shortened-titles-notice')).not.toBeInTheDocument();
        expect(screen.queryByTestId('missing-title-notice')).not.toBeInTheDocument();
        expect(mockToastSuccess).toHaveBeenCalledWith('Upload finished: complete.xml', expect.anything());
    });

    describe('browse button', () => {
        it('clicks hidden file input when browse button is clicked', async () => {
            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            const input = screen.getByTestId('unified-file-input');
            const clickSpy = vi.spyOn(input, 'click');

            await userEvent.click(screen.getByTestId('unified-upload-button'));
            expect(clickSpy).toHaveBeenCalled();
        });
    });
});
