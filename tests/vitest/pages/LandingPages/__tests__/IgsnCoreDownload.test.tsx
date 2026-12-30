/** @vitest-environment jsdom */
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@tests/vitest/utils/render';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DownloadMetadataSection } from '@/pages/LandingPages/components/DownloadMetadataSection';
import { IgsnCoreDownload } from '@/pages/LandingPages/components/IgsnCoreDownload';
import type { LandingPageMetadataLink } from '@/types/landing-page';

const link: LandingPageMetadataLink = {
    format: 'igsn-core-2.0',
    standard: 'IGSN 2.0 Core',
    label: 'IGSN Core 2.0 XML',
    url: '/10.58052/TEST/sample/metadata/igsn-core-2.0.xml',
    mediaType: 'application/xml',
    profile: '/schemas/igsn/2.0/core.xsd',
};
const action = () => screen.getByRole('button', { name: 'Download IGSN Core 2.0 metadata as XML' });
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('IGSN Core metadata download', () => {
    it('tells visitors that a sample without a DOI is not registered yet', () => {
        render(<DownloadMetadataSection resourceId={1} supportsIgsnCore igsnCoreMissingFields={['identifier', 'publication_year']} />);
        expect(screen.getByText('This sample is not registered yet.')).toBeVisible();
        expect(screen.queryByText(/A DOI must be assigned first|Add a valid publication year/)).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'JSON' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Download IGSN Core 2.0 metadata as XML' })).not.toBeInTheDocument();
    });

    it.each(['publication_year', 'collector_type', 'name', 'publisher', 'creators'])(
        'shows visitors no curation instruction for a registered sample with an incomplete %s',
        (field) => {
            render(<DownloadMetadataSection resourceId={1} supportsIgsnCore igsnCoreMissingFields={[field]} />);
            expect(screen.getByText('This sample cannot be exported as IGSN Core yet. Required metadata is missing or unsupported.')).toBeVisible();
        },
    );

    it('shows visitors no curation instruction when a public download is incomplete', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"fields":["publication_year"]}', { status: 422 })));
        render(<DownloadMetadataSection resourceId={1} metadataLinks={[link]} />);
        await userEvent.click(action());
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('This sample cannot be exported as IGSN Core yet. Required metadata is missing or unsupported.');
        expect(alert).not.toHaveTextContent('Add a valid publication year.');
    });

    it('shows an actionable collector message when an internal preview is incomplete', async () => {
        const fetch = vi.fn().mockResolvedValue(new Response('{"fields":["collector_type"]}', { status: 422 }));
        vi.stubGlobal('fetch', fetch);
        render(<IgsnCoreDownload preview url="/synthetic-preview/core.xml" />);
        await userEvent.click(screen.getByRole('button', { name: 'Download IGSN Core XML preview' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The collector type requires review.');
        expect(fetch).toHaveBeenCalledWith('/synthetic-preview/core.xml', expect.anything());
    });

    it('explains an unavailable Core schema before requesting a download', () => {
        render(<DownloadMetadataSection resourceId={1} supportsIgsnCore igsnCoreMissingFields={['schema_unavailable']} />);

        expect(screen.getByText('The IGSN Core 2.0 schema is unavailable for this export.')).toBeVisible();
        expect(screen.getByRole('link', { name: 'JSON' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Download IGSN Core 2.0 metadata as XML' })).not.toBeInTheDocument();
    });

    it('is absent from ordinary resource pages and does not invent a public endpoint', () => {
        render(<DownloadMetadataSection resourceId={1} supportsIgsnCore />);
        expect(screen.queryByText('IGSN Core 2.0 XML')).not.toBeInTheDocument();
    });

    it('offers the preview dialog without requesting metadata', async () => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        render(<DownloadMetadataSection resourceId={1} isPreview supportsIgsnCore />);
        await userEvent.click(screen.getByTitle('Download as IGSN Core 2.0 XML'));
        expect(await screen.findByRole('dialog')).toHaveTextContent('Metadata download unavailable');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('downloads a validated XML blob, releases its URL and omits the schema links', async () => {
        const create = vi.fn().mockReturnValue('blob:test');
        const revoke = vi.fn();
        Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
        Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const fetch = vi.fn().mockResolvedValue(new Response('<resource/>', { headers: { 'Content-Type': 'application/xml; charset=UTF-8' } }));
        vi.stubGlobal('fetch', fetch);
        render(<DownloadMetadataSection resourceId={1} metadataLinks={[link]} />);
        expect(screen.queryByRole('link', { name: 'IGSN Core schema' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Schema guide' })).not.toBeInTheDocument();
        await userEvent.click(action());
        await waitFor(() => expect(click).toHaveBeenCalledOnce());
        expect(fetch).toHaveBeenCalledWith(link.url, expect.objectContaining({ signal: expect.any(AbortSignal) }));
        expect(fetch.mock.calls[0][1].headers.get('Accept')).toBe('application/xml');
        expect(create).toHaveBeenCalledOnce();
        await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:test'), { timeout: 2000 });
    });

    it.each([
        { status: 422, expected: 'Required metadata is missing or unsupported.' },
        { status: 500, expected: 'Please try again later.' },
        { status: 500, reason: 'xml_generation', expected: 'could not generate IGSN Core XML' },
        { status: 500, reason: 'schema_unavailable', expected: 'The IGSN Core 2.0 schema is unavailable for this export.' },
        { status: 500, reason: 'schema_mismatch', expected: 'failed IGSN Core 2.0 schema validation' },
        { status: 404, expected: 'no longer available' },
        { status: 429, expected: 'Too many download requests.' },
        { status: 200, expected: 'unexpected content type' },
    ])('explains a failed XML response ($status $reason)', async ({ status, reason, expected }) => {
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                new Response(JSON.stringify({ reason, message: 'private server path' }), {
                    status,
                    headers: { 'Content-Type': 'application/json' },
                }),
            ),
        );
        render(<DownloadMetadataSection resourceId={1} metadataLinks={[link]} />);
        await userEvent.click(action());
        expect(await screen.findByRole('alert')).toHaveTextContent(expected);
        expect(screen.getByRole('alert')).not.toHaveTextContent('private server path');
        expect(click).not.toHaveBeenCalled();
        expect(action()).not.toBeDisabled();
    });

    it('allows retry after a network error', async () => {
        const fetch = vi.fn().mockRejectedValue(new TypeError('Network error'));
        vi.stubGlobal('fetch', fetch);
        render(<DownloadMetadataSection resourceId={1} metadataLinks={[link]} />);
        await userEvent.click(action());
        expect(await screen.findByRole('alert')).toHaveTextContent('check your connection');
        await userEvent.click(action());
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('prevents duplicate downloads and cancels pending requests on unmount', async () => {
        const fetch = vi.fn().mockImplementation(() => new Promise(() => {}));
        vi.stubGlobal('fetch', fetch);
        const view = render(<DownloadMetadataSection resourceId={1} metadataLinks={[link]} />);
        await userEvent.dblClick(action());
        expect(fetch).toHaveBeenCalledOnce();
        expect(action()).toBeDisabled();
        const signal = fetch.mock.calls[0][1].signal as AbortSignal;
        view.unmount();
        expect(signal.aborted).toBe(true);
    });
});
