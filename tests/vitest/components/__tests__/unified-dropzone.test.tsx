import '@testing-library/jest-dom/vitest';

import { render, screen, waitFor, within } from '@testing-library/react';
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

// Mock CSRF
const { mockBuildCsrfHeaders } = vi.hoisted(() => ({ mockBuildCsrfHeaders: vi.fn<() => Record<string, string>>() }));
vi.mock('@/lib/csrf-token', () => ({
    buildCsrfHeaders: mockBuildCsrfHeaders,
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

function createFile(name: string, type: string, content = 'dummy') {
    return new File([content], name, { type });
}

describe('UnifiedDropzone', () => {
    const mockOnXmlUpload = vi.fn();
    const mockOnJsonUpload = vi.fn();

    beforeEach(() => {
        mockBuildCsrfHeaders.mockReturnValue({ 'X-CSRF-TOKEN': 'test-token' });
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

    describe('CSV upload', () => {
        it.each(['X-CSRF-TOKEN', 'X-XSRF-TOKEN'])('requests JSON for a multipart CSV upload with %s', async (csrfHeader) => {
            mockBuildCsrfHeaders.mockReturnValue({ [csrfHeader]: 'test-token' });
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ success: true, created: 3 }));
            const file = createFile('samples.csv', 'text/csv');

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), file);

            expect(await screen.findByTestId('dropzone-success-alert')).toHaveTextContent('samples.csv imported 3 IGSN resource(s)');
            expect(fetchSpy).toHaveBeenCalledWith('/dashboard/upload-igsn-csv', {
                method: 'POST',
                body: expect.any(FormData),
                headers: { [csrfHeader]: 'test-token', Accept: 'application/json' },
                credentials: 'same-origin',
            });
            expect((fetchSpy.mock.calls[0][1]?.body as FormData).get('file')).toEqual(file);
        });

        it('asks the user to reload before sending a CSV without a CSRF token', async () => {
            mockBuildCsrfHeaders.mockReturnValue({});
            const fetchSpy = vi.spyOn(globalThis, 'fetch');

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByTestId('dropzone-error-alert')).toHaveTextContent('Reload the page to refresh your session');
            expect(screen.getByRole('button', { name: 'Reload page' })).toBeVisible();
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('offers to log in again when Laravel returns HTTP 401', async () => {
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ message: 'Unauthenticated.' }, { status: 401 }));

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByTestId('dropzone-error-alert')).toHaveTextContent('samples.csv: Your session has expired.');
            expect(screen.getByRole('link', { name: 'Log in again' })).toHaveAttribute('href', '/dashboard');
            expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
            expect(fetchSpy).toHaveBeenCalledTimes(1);
        });

        it.each([
            { destination: new URL('/login?expired=1', window.location.origin).href, expectedAction: 'Log in again' },
            { destination: 'https://other.example.test/login', expectedAction: 'View IGSNs' },
            { destination: new URL('/error', window.location.origin).href, expectedAction: 'View IGSNs' },
        ])('handles an HTML redirect to $destination', async ({ destination, expectedAction }) => {
            const response = new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } });
            Object.defineProperties(response, {
                redirected: { value: true },
                url: { value: destination },
            });
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByText(expectedAction)).toBeVisible();
            expect(screen.queryByTestId('dropzone-success-state')).not.toBeInTheDocument();
        });

        it('offers a manual reload when Laravel returns HTTP 419', async () => {
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>Page expired</html>', { status: 419 }));

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByTestId('dropzone-error-alert')).toHaveTextContent('Reload the page to refresh your session');
            expect(screen.getByRole('button', { name: 'Reload page' })).toBeVisible();
            expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
            expect(fetchSpy).toHaveBeenCalledTimes(1);
        });

        it.each([
            { label: 'an HTML gateway error', status: 502, mediaType: 'text/html', body: '<html>Bad gateway</html>' },
            { label: 'an HTML success response', status: 200, mediaType: 'text/html', body: '<html>Unexpected page</html>' },
            { label: 'an empty response', status: 204, body: null },
            { label: 'a malformed JSON document', status: 200, mediaType: 'application/json', body: '{invalid' },
            { label: 'a JSON array', status: 200, mediaType: 'application/json', body: '[]' },
            { label: 'a JSON result without an outcome', status: 200, mediaType: 'application/json', body: '{"message":"OK"}' },
            { label: 'a JSON failure without details', status: 422, mediaType: 'application/json', body: '{"success":false}' },
            { label: 'a generic JSON server error', status: 500, mediaType: 'application/json', body: '{"message":"Server error"}' },
            { label: 'a success payload with an error status', status: 500, mediaType: 'application/json', body: '{"success":true,"created":1}' },
            { label: 'a success payload missing the count', status: 200, mediaType: 'application/json', body: '{"success":true}' },
            { label: 'a non-integer import count', status: 200, mediaType: 'application/json', body: '{"success":true,"created":1.5}' },
            { label: 'a zero import count', status: 200, mediaType: 'application/json', body: '{"success":true,"created":0}' },
        ])('shows an unconfirmed import for $label', async ({ status, mediaType, body }) => {
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                new Response(body, { status, headers: mediaType ? { 'Content-Type': mediaType } : undefined }),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            const alert = await screen.findByTestId('dropzone-error-alert');
            expect(alert).toHaveTextContent('Import status unknown');
            expect(alert).toHaveTextContent('samples.csv: Check the IGSN list before trying again.');
            expect(screen.getByRole('button', { name: 'View IGSNs' })).toBeVisible();
            expect(screen.queryByTestId('dropzone-success-state')).not.toBeInTheDocument();
            expect(fetchSpy).toHaveBeenCalledTimes(1);
        });

        it('offers to check the IGSN list after an unexpected import error and shows the diagnostic', async () => {
            const message = 'An error occurred during import: The upload audit log could not be written.';
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                Response.json({ success: false, message, error: { category: 'server', code: 'unexpected_error', message } }, { status: 500 }),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            const alert = await screen.findByTestId('dropzone-error-alert');
            expect(alert).toHaveTextContent('Import status unknown');
            expect(alert).toHaveTextContent(`samples.csv: ${message}`);
            expect(alert).toHaveTextContent('Check the IGSN list before trying again.');
            await userEvent.click(screen.getByRole('button', { name: 'View IGSNs' }));
            expect(mockVisit).toHaveBeenCalledWith('/igsns');
            expect(fetchSpy).toHaveBeenCalledTimes(1);
        });

        it('shows an unavailable taxon reference as a confirmed import failure', async () => {
            const message = 'The World Flora Online reference is unavailable. Please try again later.';
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                Response.json({ success: false, message, error: { category: 'server', code: 'taxon_reference_unavailable', message } }, { status: 503 }),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('plants.csv', 'text/csv'));

            const alert = await screen.findByTestId('dropzone-error-alert');
            expect(alert).toHaveTextContent("We couldn't import this file");
            expect(alert).toHaveTextContent(message);
            expect(screen.getByRole('button', { name: 'Try Again' })).toBeVisible();
            expect(screen.queryByRole('button', { name: 'View IGSNs' })).not.toBeInTheDocument();
        });

        it('shows success state after successful CSV upload without navigating automatically', async () => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                new Response(JSON.stringify({ success: true, created: 3, filename: 'test.csv' }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                }),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('test.csv', 'text/csv'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-success-state')).toBeInTheDocument();
            });

            expect(screen.getByText('IGSN import complete')).toBeInTheDocument();
            expect(screen.getByTestId('dropzone-success-alert').textContent).toMatch(/test\.csv imported 3 IGSN resource/i);
            expect(screen.queryByTestId('igsn-taxon-warnings')).not.toBeInTheDocument();
            expect(screen.getByRole('button', { name: /view igsns/i })).toBeInTheDocument();
            expect(mockVisit).not.toHaveBeenCalled();

            await userEvent.click(screen.getByRole('button', { name: /view igsns/i }));
            expect(mockVisit).toHaveBeenCalledWith('/igsns');
        });

        it('shows plant names to review alongside the successful import count', async () => {
            const message = 'Plant name matches multiple WFO taxa.';
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                Response.json({
                    success: true,
                    created: 3,
                    filename: 'plants.csv',
                    warnings: [null, { row: 4, field: 'classification', message }],
                    errors: [{ row: 5, igsn: 'TEST005', message: 'Storage error for this row' }],
                }),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('plants.csv', 'text/csv'));

            expect(await screen.findByTestId('igsn-taxon-warnings')).toHaveTextContent(`Row 4: ${message}`);
            expect(screen.getByTestId('dropzone-success-alert')).toHaveTextContent('imported 3 IGSN resource(s)');
            expect(screen.getByText('Some Rows Failed')).toBeVisible();
            expect(screen.getByText('Storage error for this row')).toBeVisible();
            await userEvent.click(screen.getByRole('button', { name: /upload another/i }));
            expect(screen.queryByTestId('igsn-taxon-warnings')).not.toBeInTheDocument();
        });

        it('shows error state when CSV upload fails', async () => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                new Response(JSON.stringify({ success: false, message: 'Invalid format' }), {
                    status: 422,
                    headers: { 'Content-Type': 'application/json' },
                }),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('bad.csv', 'text/csv'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-error-state')).toBeInTheDocument();
            });
        });

        it('preserves Laravel file validation errors in a JSON response with a structured media type', async () => {
            const message = 'The file must not be larger than 10 MB.';
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                Response.json(
                    { success: false, errors: { file: [message] }, error: { category: 'validation', code: 'file_too_large', message } },
                    { status: 422, headers: { 'Content-Type': 'Application/Problem+JSON; charset=UTF-8' } },
                ),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByTestId('dropzone-error-alert')).toHaveTextContent(message);
            expect(mockToastError).toHaveBeenCalledWith('Upload failed: samples.csv', expect.objectContaining({ description: message }));
            expect(screen.getByRole('button', { name: 'Try Again' })).toBeVisible();
            expect(screen.queryByText('Row Errors:')).not.toBeInTheDocument();
        });

        it('shows a Laravel error message without a CSV result', async () => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ message: 'This action is unauthorized.' }, { status: 403 }));

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('samples.csv', 'text/csv'));

            expect(await screen.findByTestId('dropzone-error-alert')).toHaveTextContent('This action is unauthorized.');
            expect(screen.getByRole('button', { name: 'Try Again' })).toBeVisible();
        });

        it('shows row errors for structured CSV upload failures', async () => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                new Response(
                    JSON.stringify({
                        success: false,
                        message: 'Invalid CSV data',
                        errors: [null, { row: 2, igsn: 'TEST001', message: 'Duplicate IGSN' }],
                    }),
                    {
                        status: 422,
                        headers: { 'Content-Type': 'application/json' },
                    },
                ),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('bad.csv', 'text/csv'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-error-state')).toBeInTheDocument();
            });

            expect(screen.getByText('Row Errors:')).toBeInTheDocument();
            expect(screen.getByText(/Row 2:/)).toBeInTheDocument();
            expect(screen.getByText('TEST001')).toBeInTheDocument();
            expect(screen.getByText('Duplicate IGSN')).toBeInTheDocument();
        });
        it('shows the error modal for CSV upload failures with many row errors', async () => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                new Response(
                    JSON.stringify({
                        success: false,
                        message: 'Multiple CSV rows failed',
                        errors: [
                            { row: 2, igsn: 'TEST001', message: 'Duplicate IGSN' },
                            { row: 3, igsn: 'TEST002', message: 'Missing sample type' },
                            { row: 4, igsn: 'TEST003', message: 'Invalid date' },
                            { category: 'server', code: 'storage_error', row: 5, identifier: 'TEST004', message: 'Could not store this row' },
                        ],
                    }),
                    {
                        status: 422,
                        headers: { 'Content-Type': 'application/json' },
                    },
                ),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('bad.csv', 'text/csv'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-error-state')).toBeInTheDocument();
            });

            const modal = await screen.findByTestId('upload-error-modal');
            expect(within(modal).getByText('Server Errors')).toBeVisible();
            expect(within(modal).getByText('Could not store this row')).toBeVisible();
            expect(screen.queryByText('Row Errors:')).not.toBeInTheDocument();

            await userEvent.keyboard('{Escape}');
            expect(await screen.findByText('Row Errors:')).toBeVisible();
            expect(screen.queryByTestId('upload-error-modal')).not.toBeInTheDocument();
        });
        it('lets the user review the IGSN list when the upload connection is interrupted', async () => {
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network error'));

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('test.csv', 'text/csv'));

            expect(await screen.findByTestId('dropzone-error-alert')).toHaveTextContent('Import status unknown');
            expect(mockVisit).not.toHaveBeenCalled();
            await userEvent.click(screen.getByRole('button', { name: 'View IGSNs' }));
            expect(mockVisit).toHaveBeenCalledWith('/igsns');
            expect(fetchSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe('reset behavior', () => {
        it('resets to idle when "Upload another file" button is clicked', async () => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                new Response(JSON.stringify({ success: true, created: 1 }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                }),
            );

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('test.csv', 'text/csv'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-success-state')).toBeInTheDocument();
            });

            await userEvent.click(screen.getByText('Upload another file'));
            expect(screen.getByTestId('unified-dropzone')).toBeInTheDocument();
        });

        it('resets to idle when "Try Again" button is clicked after error', async () => {
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fail'));

            render(<UnifiedDropzone onXmlUpload={mockOnXmlUpload} onJsonUpload={mockOnJsonUpload} />);
            await userEvent.upload(screen.getByTestId('unified-file-input'), createFile('test.csv', 'text/csv'));

            await waitFor(() => {
                expect(screen.getByTestId('dropzone-error-state')).toBeInTheDocument();
            });

            await userEvent.click(screen.getByText('Try Again'));
            expect(screen.getByTestId('unified-dropzone')).toBeInTheDocument();
            expect(fetchSpy).toHaveBeenCalledTimes(1);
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
