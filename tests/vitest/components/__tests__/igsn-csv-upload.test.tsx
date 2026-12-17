import '@testing-library/jest-dom/vitest';

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IgsnCsvUpload } from '@/components/igsn-csv-upload';

vi.mock('@/lib/csrf-token', () => ({ buildCsrfHeaders: () => ({ 'X-CSRF-TOKEN': 'test-token' }) }));
vi.mock('@/routes/dashboard', () => ({ uploadIgsnCsv: { url: () => '/dashboard/upload-igsn-csv' } }));

describe('IgsnCsvUpload', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        window.localStorage.clear();
    });

    it('lets the user browse for a pipe-delimited CSV file', async () => {
        render(<IgsnCsvUpload />);
        expect(screen.getByText('IGSN CSV Upload')).toBeInTheDocument();
        const input = screen.getByTestId('igsn-file-input');
        expect(input).toHaveAttribute('accept', '.csv,.txt');
        const click = vi.spyOn(input, 'click');
        await userEvent.click(screen.getByRole('button', { name: 'Select CSV File' }));
        expect(click).toHaveBeenCalled();
    });

    it('ignores a dropped file with an unrelated format', () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        render(<IgsnCsvUpload />);
        fireEvent.drop(screen.getByTestId('igsn-dropzone'), { dataTransfer: { files: [new File(['{}'], 'data.json')] } });
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('accepts a dropped CSV and displays the same status and completion as the dashboard', async () => {
        const statusUrl = '/dashboard/igsn-csv-imports/run-1';
        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(Response.json({ id: 'run-1', status_url: statusUrl }, { status: 202 }))
            .mockResolvedValueOnce(
                Response.json({
                    id: 'run-1',
                    filename: 'samples.CSV',
                    status: 'completed',
                    total: 1,
                    processed: 1,
                    created: 1,
                    failed: 0,
                    message: '1 IGSN(s) successfully imported.',
                    errors: [],
                    warnings: [],
                    page: 1,
                    last_page: 1,
                }),
            );
        render(<IgsnCsvUpload />);
        const file = new File(['igsn|name\nSAMPLE|Sample'], 'samples.CSV');
        fireEvent.drop(screen.getByTestId('igsn-dropzone'), { dataTransfer: { files: [file] } });

        expect(await screen.findByTestId('dropzone-success-alert')).toHaveTextContent('samples.CSV imported 1 IGSN resource(s).');
        expect(fetchSpy.mock.calls[1][0]).toBe(statusUrl + '?page=1');
    });
});
