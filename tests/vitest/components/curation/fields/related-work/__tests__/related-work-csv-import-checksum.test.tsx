import userEvent from '@testing-library/user-event';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { http, HttpResponse, server } from '@tests/vitest/helpers/msw-server';
import { render, screen, waitFor } from '@tests/vitest/utils/render';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import RelatedWorkCsvImport from '@/components/curation/fields/related-work/related-work-csv-import';
import { clearIdentifierChecksumCache, IDENTIFIER_CHECKSUM_ENDPOINT } from '@/lib/identifier-checksum';

type Item = { type: string; value: string };

const INVALID_ISBN = '978-0-306-40615-8';
const ISBN_MESSAGE = 'The ISBN check digit is wrong. Please verify the ISBN.';

function csvFile(content: string, name = 'related-works.csv') {
    const file = new File([content], name, { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: vi.fn().mockResolvedValue(content) });
    return file;
}

/** Values containing "bad" or equal to the invalid ISBN are reported as invalid. */
function installChecksumServer({ status = 200, gate }: { status?: number; gate?: Promise<void> } = {}) {
    const requests: Item[][] = [];
    server.use(
        http.post(IDENTIFIER_CHECKSUM_ENDPOINT, async ({ request }) => {
            const { items } = (await request.json()) as { items: Item[] };
            requests.push(items);
            if (gate) await gate;
            if (status !== 200) return HttpResponse.json({ message: 'Server Error' }, { status });
            return HttpResponse.json({
                results: items.map((item) =>
                    item.value === INVALID_ISBN || item.value.includes('bad')
                        ? {
                              type: item.type,
                              status: 'invalid',
                              core: item.value,
                              message: item.type === 'ISBN' ? ISBN_MESSAGE : `The ${item.type} check digit is wrong. Please verify the ${item.type}.`,
                          }
                        : { type: item.type, status: 'valid', core: item.value, message: null },
                ),
            });
        }),
    );
    return requests;
}

const settle = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
    });

describe('RelatedWorkCsvImport check digit warnings', () => {
    installCsrfFixture();

    const onImport = vi.fn();
    const onClose = vi.fn();

    beforeEach(() => clearIdentifierChecksumCache());

    async function upload(content: string, name?: string) {
        const user = userEvent.setup();
        await user.upload(document.getElementById('csv-upload') as HTMLInputElement, csvFile(content, name));
        return user;
    }

    it('imports rows with a wrong check digit and lists them as warnings', async () => {
        const requests = installChecksumServer();
        render(<RelatedWorkCsvImport onImport={onImport} onClose={onClose} />);

        const user = await upload(
            [
                'identifier,identifier_type,relation_type',
                '10.1234/example,DOI,Cites',
                `${INVALID_ISBN},ISBN,IsPartOf`,
                '0378-5955,ISSN,IsPublishedIn',
            ].join('\n'),
        );

        const warnings = await screen.findByTestId('related-work-csv-checksum-warnings', {}, { timeout: 3000 });
        expect(warnings).toHaveAttribute('role', 'status');
        expect(warnings).toHaveTextContent('Found 1 identifier with a wrong check digit. The row is still imported.');
        expect(warnings).toHaveTextContent('Save Draft keeps it, but Validate rejects it.');
        expect(warnings).toHaveTextContent(`Row 3, identifier ${INVALID_ISBN}: ${ISBN_MESSAGE}`);
        expect(requests).toEqual([
            [
                { type: 'ISBN', value: INVALID_ISBN },
                { type: 'ISSN', value: '0378-5955' },
            ],
        ]);
        // The existing validation errors stay empty: the row is not skipped.
        expect(screen.queryByText(/validation error/)).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Import 3 Items' }));
        expect(onImport).toHaveBeenCalledWith([
            { identifier: '10.1234/example', identifierType: 'DOI', relationType: 'Cites' },
            { identifier: INVALID_ISBN, identifierType: 'ISBN', relationType: 'IsPartOf' },
            { identifier: '0378-5955', identifierType: 'ISSN', relationType: 'IsPublishedIn' },
        ]);
    });

    it('shows the progress of the check and keeps the import available meanwhile', async () => {
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        installChecksumServer({ gate });
        render(<RelatedWorkCsvImport onImport={onImport} onClose={onClose} />);

        await upload(['identifier,identifier_type,relation_type', `${INVALID_ISBN},ISBN,Cites`].join('\n'));

        expect(await screen.findByText('Checking check digits…')).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: 'Import 1 Item' })).toBeEnabled();

        release();
        expect(await screen.findByTestId('related-work-csv-checksum-warnings', {}, { timeout: 3000 })).toBeInTheDocument();
        expect(screen.queryByText('Checking check digits…')).not.toBeInTheDocument();
    });

    it('lists at most ten warnings and counts the rest', async () => {
        installChecksumServer();
        render(<RelatedWorkCsvImport onImport={onImport} onClose={onClose} />);

        const rows = Array.from({ length: 12 }, (_, index) => `bad-${index},EAN13,Cites`);
        await upload(['identifier,identifier_type,relation_type', ...rows].join('\n'));

        const warnings = await screen.findByTestId('related-work-csv-checksum-warnings', {}, { timeout: 3000 });
        expect(warnings).toHaveTextContent('Found 12 identifiers with a wrong check digit. The rows are still imported.');
        expect(warnings).toHaveTextContent('Save Draft keeps them, but Validate rejects them.');
        expect(warnings.querySelectorAll('li')).toHaveLength(11);
        expect(warnings).toHaveTextContent('... and 2 more warnings');
    });

    it('shows one general warning when the check fails and still allows the import', async () => {
        installChecksumServer({ status: 500 });
        render(<RelatedWorkCsvImport onImport={onImport} onClose={onClose} />);

        await upload(['identifier,identifier_type,relation_type', `${INVALID_ISBN},ISBN,Cites`, '0378-5955,ISSN,Cites'].join('\n'));

        const warnings = await screen.findByTestId('related-work-csv-checksum-warnings', {}, { timeout: 3000 });
        expect(warnings).toHaveTextContent('Could not verify the check digit of the imported identifiers. The rows can still be imported.');
        expect(warnings.querySelectorAll('li')).toHaveLength(0);
        expect(screen.getByRole('button', { name: 'Import 2 Items' })).toBeEnabled();
    });

    it('does not send a request when no row has a checkable type', async () => {
        const requests = installChecksumServer();
        render(<RelatedWorkCsvImport onImport={onImport} onClose={onClose} />);

        await upload(['identifier,relation_type', '10.1234/example,Cites', '1234/5678,IsSupplementTo'].join('\n'));

        expect(await screen.findByRole('button', { name: 'Import 2 Items' })).toBeInTheDocument();
        await settle();
        expect(requests).toHaveLength(0);
        expect(screen.queryByTestId('related-work-csv-checksum-warnings')).not.toBeInTheDocument();
        expect(screen.queryByText('Checking check digits…')).not.toBeInTheDocument();
    });

    it('ignores the result of a check that belongs to a replaced file', async () => {
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const requests = installChecksumServer({ gate });
        render(<RelatedWorkCsvImport onImport={onImport} onClose={onClose} />);

        await upload(['identifier,identifier_type,relation_type', `${INVALID_ISBN},ISBN,Cites`].join('\n'), 'first.csv');
        await waitFor(() => expect(requests).toHaveLength(1));
        await upload(['identifier,relation_type', '10.1234/example,Cites'].join('\n'), 'second.csv');
        await screen.findByText('second.csv');

        release();
        await settle();
        expect(screen.queryByTestId('related-work-csv-checksum-warnings')).not.toBeInTheDocument();
        expect(screen.queryByText('Checking check digits…')).not.toBeInTheDocument();
    });

    it('does not check rows that are rejected by the existing validation', async () => {
        const requests = installChecksumServer();
        render(<RelatedWorkCsvImport onImport={onImport} onClose={onClose} />);

        await upload(['identifier,identifier_type,relation_type', `${INVALID_ISBN},ISBN,NotARelation`, 'bad-ean,EAN13,Cites'].join('\n'));

        expect(await screen.findByText(/Found 1 validation error/)).toBeInTheDocument();
        await waitFor(() => expect(requests).toHaveLength(1));
        expect(requests[0]).toEqual([{ type: 'EAN13', value: 'bad-ean' }]);
        expect(await screen.findByTestId('related-work-csv-checksum-warnings', {}, { timeout: 3000 })).toHaveTextContent('Row 3, identifier bad-ean');
    });
});
