import '@testing-library/jest-dom/vitest';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EditorMetadataUpload } from '@/components/curation/editor-metadata-upload';

describe('EditorMetadataUpload', () => {
    const onImported = vi.fn();
    const onImportingChange = vi.fn();

    beforeEach(() => {
        onImported.mockClear();
        onImportingChange.mockClear();
        document.head.innerHTML = '<meta name="csrf-token" content="test-token">';
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.head.innerHTML = '';
    });

    it('saves a complete v2 file separately only after the user selects that action', async () => {
        const user = userEvent.setup();
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(Response.json({ profileDraft: true, message: 'Preserve the complete XML.' }, { status: 409 }))
            .mockResolvedValueOnce(Response.json({ success: true, resourceId: 37, shortenedTitles: ['The original title'], missingMainTitle: true }));
        vi.stubGlobal('fetch', fetchMock);
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} />);
        const profile = screen.getByRole('combobox', { name: 'DataCite profile' });
        expect(profile).toHaveTextContent('Default');
        await user.click(profile);
        const options = await screen.findByRole('listbox', { name: 'DataCite profile' });
        await user.click(within(options).getByRole('option', { name: '4.7 (XSD profile)' }));
        expect(profile).toHaveTextContent('4.7 (XSD profile)');
        fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['test'], 'record.xml')] } });
        const save = await screen.findByRole('button', { name: 'Import as a separate draft' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][1].body.get('revision')).toBe('v2');
        await user.click(save);
        expect(await screen.findByRole('link', { name: 'Open imported draft' })).toHaveAttribute('href', '/editor?resourceId=37');
        expect(screen.getByTestId('shortened-titles-notice')).toHaveTextContent('The original title');
        expect(screen.getByTestId('missing-title-notice')).toBeInTheDocument();
        expect(onImported).not.toHaveBeenCalled();
    });

    it('shows no notice about titles when the separate draft contains them completely', async () => {
        const user = userEvent.setup();
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(Response.json({ profileDraft: true }, { status: 409 }))
                .mockResolvedValueOnce(Response.json({ success: true, resourceId: 38 })),
        );
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} />);
        fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['test'], 'record.xml')] } });
        await user.click(await screen.findByRole('button', { name: 'Import as a separate draft' }));

        expect(await screen.findByRole('link', { name: 'Open imported draft' })).toHaveAttribute('href', '/editor?resourceId=38');
        expect(screen.queryByTestId('shortened-titles-notice')).not.toBeInTheDocument();
    });

    it('can return to the default profile with the keyboard', async () => {
        const user = userEvent.setup();
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} />);
        const profile = screen.getByRole('combobox', { name: 'DataCite profile' });
        await user.click(profile);
        await user.click(await screen.findByRole('option', { name: '4.7 (XSD profile)' }));

        await waitFor(() => expect(profile).toHaveFocus());
        await user.keyboard('{Enter}');
        const defaultOption = await screen.findByRole('option', { name: 'Default' });
        await user.keyboard('{Home}');
        await waitFor(() => expect(defaultOption).toHaveFocus());
        await user.keyboard('{Enter}');
        expect(profile).toHaveTextContent('Default');
        await waitFor(() => expect(profile).toHaveFocus());
    });

    it.each([
        ['metadata.xml', '/editor/upload-xml/preview'],
        ['metadata.json', '/editor/upload-json/preview'],
        ['metadata.jsonld', '/editor/upload-json/preview'],
    ])('parses %s in place without navigating', async (filename, route) => {
        const fetchMock = vi
            .fn()
            .mockImplementation(async () => Response.json({ success: true, metadata: { titles: [{ title: 'Imported', titleType: 'main-title' }] } }));
        vi.stubGlobal('fetch', fetchMock);
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} />);

        const file = new File(['test'], filename);
        fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [file] } });

        await waitFor(() => expect(onImported).toHaveBeenCalledWith({ titles: [{ title: 'Imported', titleType: 'main-title' }] }));
        expect(fetchMock).toHaveBeenCalledWith(route, expect.objectContaining({ method: 'POST' }));
        expect(fetchMock.mock.calls[0][1].body.has('revision')).toBe(false);
        expect(onImportingChange).toHaveBeenCalledWith(true);
        expect(onImportingChange).toHaveBeenCalledWith(false);
        expect(screen.getByRole('status')).toHaveTextContent('Existing entries were kept');
    });

    it('names related identifiers that are incomplete or were not imported', async () => {
        const metadata = { relatedWorks: [{ identifier: 'hdl:20.500.12345/abc', identifier_type: '', relation_type: 'References' }] };
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(
                    Response.json({
                        success: true,
                        metadata,
                        relatedIdentifiersWithoutType: 1,
                        relatedIdentifiersNotImported: [{ entry: 2, identifier: '', reason: 'The identifier is empty.' }],
                    }),
                )
                .mockResolvedValueOnce(Response.json({ success: true, metadata: {}, relatedIdentifiersWithoutType: 0, relatedIdentifiersNotImported: [] })),
        );
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} />);
        const input = screen.getByTestId('editor-metadata-file-input');

        fireEvent.change(input, { target: { files: [new File(['test'], 'elmo.xml')] } });
        const notice = await screen.findByTestId('related-identifier-import-notice');
        expect(notice).toHaveTextContent('1 related identifier was not imported');
        expect(notice).toHaveTextContent('Entry 2: The identifier is empty.');
        expect(notice).toHaveTextContent('Choose its type under Related Work.');
        expect(onImported).toHaveBeenCalledWith(metadata);

        fireEvent.change(input, { target: { files: [new File(['test'], 'complete.xml')] } });
        await waitFor(() => expect(onImported).toHaveBeenCalledTimes(2));
        expect(screen.queryByTestId('related-identifier-import-notice')).not.toBeInTheDocument();
    });

    it('can be collapsed and reopened using its keyboard-accessible heading button', async () => {
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} />);
        const toggle = screen.getByRole('button', { name: /upload datacite metadata/i });
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await userEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByTestId('editor-metadata-file-input')).not.toBeInTheDocument();
        await userEvent.click(toggle);
        expect(screen.getByTestId('editor-metadata-file-input')).toBeInTheDocument();
    });

    it('checks a pending save before starting an upload even if the control has not rerendered yet', () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} canStartImport={() => false} />);

        fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['xml'], 'import.xml')] } });

        expect(screen.getByRole('alert')).toHaveTextContent('Wait for the current save to finish');
        expect(fetchMock).not.toHaveBeenCalled();
        expect(onImportingChange).not.toHaveBeenCalled();
    });

    it('rejects a dropped file while saving and shows why it was not imported', () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} disabled />);

        fireEvent.drop(screen.getByText('Drop a DataCite file here or choose one').parentElement!, {
            dataTransfer: { files: [new File(['xml'], 'import.xml')] },
        });

        expect(screen.getByRole('alert')).toHaveTextContent('Wait for the current save to finish');
        expect(fetchMock).not.toHaveBeenCalled();
        expect(onImportingChange).not.toHaveBeenCalled();
    });

    it('keeps the form unchanged after an invalid or rejected file', async () => {
        const fetchMock = vi.fn().mockImplementation(async () => Response.json({ success: false, message: 'Invalid DataCite document' }, { status: 500 }));
        vi.stubGlobal('fetch', fetchMock);
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} />);

        fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['x'], 'notes.csv')] } });
        expect(screen.getByRole('alert')).toHaveTextContent('Select a DataCite XML, JSON, or JSON-LD file.');
        expect(fetchMock).not.toHaveBeenCalled();

        fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['x'], 'invalid.xml')] } });
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Invalid DataCite document'));
        expect(onImported).not.toHaveBeenCalled();
    });

    it.each([
        [419, 'Your session has expired. Reload the page and try again.'],
        [500, 'The file could not be imported. Try again.'],
    ])('shows an actionable error for a non-JSON HTTP %s response', async (status, message) => {
        vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response('<h1>Error</h1>', { status })));
        render(<EditorMetadataUpload onImported={onImported} onImportingChange={onImportingChange} />);

        fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['x'], 'import.xml')] } });

        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(message));
        expect(screen.getByRole('alert')).not.toHaveTextContent('SyntaxError');
        expect(onImported).not.toHaveBeenCalled();
    });
});
