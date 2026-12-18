import '@testing-library/jest-dom/vitest';

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { templateIsInUse, TemplateUsageList, usageEntryLabel } from '@/components/landing-pages/template-usage-list';
import type { LandingPageTemplateUsage, LandingPageTemplateUsageEntry } from '@/types/landing-page';

vi.mock('axios', () => {
    const get = vi.fn();
    const isCancel = vi.fn(
        (value: unknown) => typeof value === 'object' && value !== null && (value as { __CANCEL__?: boolean }).__CANCEL__ === true,
    );
    const isAxiosError = vi.fn((value: unknown): value is { isAxiosError: true } => {
        return typeof value === 'object' && value !== null && (value as { isAxiosError?: boolean }).isAxiosError === true;
    });

    return { default: { get, isCancel, isAxiosError }, get, isCancel, isAxiosError };
});

vi.mock('@inertiajs/react', () => ({
    Link: ({ href, children, ...props }: { href: string; children?: React.ReactNode }) => (
        <a href={href} {...props}>
            {children}
        </a>
    ),
}));

vi.mock('sonner', () => ({
    toast: { success: vi.fn(), error: vi.fn() },
}));

const mockedGet = axios.get as Mock;

const igsnTemplate = {
    id: 9,
    template_type: 'igsn' as const,
    landing_pages_count: 3,
    communities: [],
    communities_count: 0,
};

function entry(overrides: Partial<LandingPageTemplateUsageEntry> = {}): LandingPageTemplateUsageEntry {
    return {
        landing_page_id: 1,
        resource_id: 101,
        identifier: '10.60510/ICDP5054EHW1001',
        title: 'Core section 1',
        is_published: true,
        list_url: '/igsns?view=list&search=10.60510%2FICDP5054EHW1001',
        ...overrides,
    };
}

function usage(overrides: Partial<LandingPageTemplateUsage> = {}): LandingPageTemplateUsage {
    return {
        template_type: 'igsn',
        total: 3,
        limit: 50,
        landing_pages: [
            entry(),
            entry({
                landing_page_id: 2,
                resource_id: 102,
                identifier: '10.60510/ICDP5054EHW1002',
                title: null,
                is_published: false,
                list_url: '/igsns?view=list&search=10.60510%2FICDP5054EHW1002',
            }),
            entry({ landing_page_id: 3, resource_id: 103, identifier: null, title: null, is_published: false, list_url: null }),
        ],
        communities: [],
        ...overrides,
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, resolve, reject };
}

describe('usageEntryLabel', () => {
    it('prefers the identifier and falls back to the draft resource ID', () => {
        expect(usageEntryLabel(entry())).toBe('10.60510/ICDP5054EHW1001');
        expect(usageEntryLabel(entry({ identifier: null, resource_id: 55 }))).toBe('Draft #55');
    });
});

describe('templateIsInUse', () => {
    it.each([
        { name: 'used by landing pages', counts: { landing_pages_count: 1, communities_count: 0 }, expected: true },
        { name: 'assigned to communities', counts: { landing_pages_count: 0, communities_count: 2 }, expected: true },
        { name: 'with zero counts', counts: { landing_pages_count: 0, communities_count: 0 }, expected: false },
        { name: 'without counts', counts: {}, expected: false },
    ])('returns $expected for a template $name', ({ counts, expected }) => {
        expect(templateIsInUse({ id: 1, template_type: 'resource', ...counts })).toBe(expected);
    });
});

describe('TemplateUsageList', () => {
    const originalClipboard = navigator.clipboard;

    beforeEach(() => {
        mockedGet.mockResolvedValue({ data: usage() });
    });

    afterEach(() => {
        Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true });
    });

    it('shows a usage loaded by the caller without sending a request', () => {
        render(<TemplateUsageList template={igsnTemplate} initialUsage={usage({ total: 4 })} />);

        expect(mockedGet).not.toHaveBeenCalled();
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(within(screen.getByRole('list', { name: 'Landing pages using this template' })).getAllByRole('listitem')).toHaveLength(3);
        expect(screen.getByTestId('template-usage-more')).toHaveTextContent('… and 1 more');
    });

    it('reports the loaded usage to the caller', async () => {
        const loaded = usage({ total: 9 });
        mockedGet.mockResolvedValue({ data: loaded });
        const onUsageLoaded = vi.fn();

        render(<TemplateUsageList template={igsnTemplate} onUsageLoaded={onUsageLoaded} />);

        await waitFor(() => expect(onUsageLoaded).toHaveBeenCalledWith(loaded));
        expect(onUsageLoaded).toHaveBeenCalledTimes(1);
    });

    it('reports nothing when the usage cannot be loaded or was passed in', async () => {
        mockedGet.mockRejectedValue({ isAxiosError: true, code: 'ERR_BAD_RESPONSE' });
        const onUsageLoaded = vi.fn();

        const { unmount } = render(<TemplateUsageList template={igsnTemplate} onUsageLoaded={onUsageLoaded} />);
        await screen.findByRole('alert');
        unmount();
        render(<TemplateUsageList template={igsnTemplate} initialUsage={usage()} onUsageLoaded={onUsageLoaded} />);

        expect(onUsageLoaded).not.toHaveBeenCalled();
    });

    it('does not refetch when the caller passes a new callback', async () => {
        const { rerender } = render(<TemplateUsageList template={igsnTemplate} onUsageLoaded={vi.fn()} />);
        await screen.findByRole('list', { name: 'Landing pages using this template' });

        const latest = vi.fn();
        rerender(<TemplateUsageList template={igsnTemplate} onUsageLoaded={latest} />);

        expect(mockedGet).toHaveBeenCalledTimes(1);
        expect(latest).not.toHaveBeenCalled();
    });

    it('renders nothing and sends no request for an unused template', () => {
        const { container } = render(
            <TemplateUsageList template={{ id: 1, template_type: 'resource', landing_pages_count: 0, communities_count: 0 }} />,
        );

        expect(container).toBeEmptyDOMElement();
        expect(mockedGet).not.toHaveBeenCalled();
    });

    it('shows a loading state, then the IGSNs with list links, titles and status', async () => {
        const request = deferred<{ data: LandingPageTemplateUsage }>();
        mockedGet.mockReturnValue(request.promise);

        render(<TemplateUsageList template={igsnTemplate} />);

        expect(screen.getByRole('heading', { name: 'IGSNs using this template' })).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('Loading the landing pages that use this template');
        expect(mockedGet).toHaveBeenCalledWith('/landing-pages/9/usage', expect.objectContaining({ signal: expect.any(AbortSignal) }));

        request.resolve({ data: usage() });

        const list = await screen.findByRole('list', { name: 'Landing pages using this template' });
        const items = within(list).getAllByRole('listitem');
        expect(items).toHaveLength(3);

        expect(within(items[0]).getByRole('link', { name: '10.60510/ICDP5054EHW1001' })).toHaveAttribute(
            'href',
            '/igsns?view=list&search=10.60510%2FICDP5054EHW1001',
        );
        expect(within(items[0]).getByText('Core section 1')).toBeInTheDocument();
        expect(within(items[0]).getByText('Published')).toBeInTheDocument();

        expect(within(items[1]).getByRole('link', { name: '10.60510/ICDP5054EHW1002' })).toBeInTheDocument();
        expect(within(items[1]).getByText('Draft')).toBeInTheDocument();

        expect(within(items[2]).queryByRole('link')).not.toBeInTheDocument();
        expect(within(items[2]).getByText('Draft #103')).toBeInTheDocument();

        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.queryByTestId('template-usage-more')).not.toBeInTheDocument();
    });

    it('uses DOIs in the heading of a Resource template', async () => {
        mockedGet.mockResolvedValue({ data: usage({ template_type: 'resource' }) });

        render(<TemplateUsageList template={{ ...igsnTemplate, template_type: 'resource' }} />);

        expect(screen.getByRole('heading', { name: 'DOIs using this template' })).toBeInTheDocument();
        await screen.findByRole('list', { name: 'Landing pages using this template' });
    });

    it('notes how many landing pages are not listed', async () => {
        mockedGet.mockResolvedValue({ data: usage({ total: 120 }) });

        render(<TemplateUsageList template={{ ...igsnTemplate, landing_pages_count: 120 }} />);

        expect(await screen.findByTestId('template-usage-more')).toHaveTextContent('… and 117 more');
    });

    it('shows an error when the usage cannot be loaded', async () => {
        mockedGet.mockRejectedValue({ isAxiosError: true, code: 'ERR_BAD_RESPONSE' });

        render(<TemplateUsageList template={igsnTemplate} />);

        expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the landing pages that use this template.');
        expect(screen.queryByRole('list')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Copy IDs/i })).not.toBeInTheDocument();
    });

    it('ignores cancelled requests', async () => {
        mockedGet.mockRejectedValue({ __CANCEL__: true });

        render(<TemplateUsageList template={igsnTemplate} />);

        await waitFor(() => expect(mockedGet).toHaveBeenCalled());
        await Promise.resolve();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('status')).toBeInTheDocument();
    });

    it('ignores requests aborted with ERR_CANCELED', async () => {
        mockedGet.mockRejectedValue({ isAxiosError: true, code: 'ERR_CANCELED' });

        render(<TemplateUsageList template={igsnTemplate} />);

        await waitFor(() => expect(mockedGet).toHaveBeenCalled());
        await Promise.resolve();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('aborts the request when it unmounts', () => {
        mockedGet.mockReturnValue(new Promise(() => undefined));

        const { unmount } = render(<TemplateUsageList template={igsnTemplate} />);
        const signal = (mockedGet.mock.calls[0][1] as { signal: AbortSignal }).signal;

        expect(signal.aborted).toBe(false);
        unmount();
        expect(signal.aborted).toBe(true);
    });

    it('does not show an empty list button when no landing page is returned', async () => {
        mockedGet.mockResolvedValue({ data: usage({ total: 0, landing_pages: [] }) });

        render(<TemplateUsageList template={igsnTemplate} />);

        await screen.findByRole('list', { name: 'Landing pages using this template' });
        expect(screen.queryByRole('button', { name: /Copy IDs/i })).not.toBeInTheDocument();
    });

    it('copies the listed identifiers one per line', async () => {
        const { toast } = await import('sonner');
        const user = userEvent.setup();
        const writeText = vi.fn().mockResolvedValue(undefined);
        render(<TemplateUsageList template={igsnTemplate} />);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

        await user.click(await screen.findByRole('button', { name: /Copy IDs/i }));

        expect(writeText).toHaveBeenCalledWith('10.60510/ICDP5054EHW1001\n10.60510/ICDP5054EHW1002\nDraft #103');
        expect(toast.success).toHaveBeenCalledWith('Copied 3 identifiers');
    });

    it('uses the singular when one identifier is copied', async () => {
        const { toast } = await import('sonner');
        mockedGet.mockResolvedValue({ data: usage({ total: 1, landing_pages: [entry()] }) });
        const user = userEvent.setup();
        const writeText = vi.fn().mockResolvedValue(undefined);
        render(<TemplateUsageList template={{ ...igsnTemplate, landing_pages_count: 1 }} />);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

        await user.click(await screen.findByRole('button', { name: /Copy IDs/i }));

        expect(toast.success).toHaveBeenCalledWith('Copied 1 identifier');
    });

    it('reports a failed copy', async () => {
        const { toast } = await import('sonner');
        const user = userEvent.setup();
        render(<TemplateUsageList template={igsnTemplate} />);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true });

        await user.click(await screen.findByRole('button', { name: /Copy IDs/i }));

        expect(toast.error).toHaveBeenCalledWith('Could not copy the identifiers to the clipboard');
    });

    it('reports a missing Clipboard API', async () => {
        const { toast } = await import('sonner');
        const user = userEvent.setup();
        render(<TemplateUsageList template={igsnTemplate} />);
        Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });

        await user.click(await screen.findByRole('button', { name: /Copy IDs/i }));

        expect(toast.error).toHaveBeenCalledWith('Could not copy the identifiers to the clipboard');
    });

    it('names the assigned communities from the template while loading and from the response afterwards', async () => {
        const request = deferred<{ data: LandingPageTemplateUsage }>();
        mockedGet.mockReturnValue(request.promise);

        render(
            <TemplateUsageList
                template={{
                    id: 4,
                    template_type: 'resource',
                    landing_pages_count: 0,
                    communities: [{ id: 1, name: 'GIPP' }],
                    communities_count: 1,
                }}
            />,
        );

        expect(screen.getByTestId('template-usage-communities')).toHaveTextContent('Assigned to community: GIPP.');
        expect(screen.queryByRole('heading')).not.toBeInTheDocument();

        request.resolve({
            data: usage({
                template_type: 'resource',
                total: 0,
                landing_pages: [],
                communities: [
                    { id: 1, name: 'GIPP' },
                    { id: 2, name: 'ICDP' },
                ],
            }),
        });

        await waitFor(() => expect(screen.getByTestId('template-usage-communities')).toHaveTextContent('Assigned to communities: GIPP, ICDP.'));
    });

    it('shows only the communities when the landing page count is missing', () => {
        mockedGet.mockReturnValue(new Promise(() => undefined));

        render(<TemplateUsageList template={{ id: 4, template_type: 'igsn', communities: [{ id: 1, name: 'ICDP' }], communities_count: 1 }} />);

        expect(mockedGet).toHaveBeenCalledWith('/landing-pages/4/usage', expect.anything());
        expect(screen.queryByRole('heading')).not.toBeInTheDocument();
        expect(screen.getByTestId('template-usage-communities')).toHaveTextContent('Assigned to community: ICDP.');
    });

    it.each([
        [1, 'Assigned to 1 community. Remove the assignment in the template editor first.'],
        [3, 'Assigned to 3 communities. Remove the assignment in the template editor first.'],
    ])('falls back to the count when no community names are loaded (%i)', (count, text) => {
        mockedGet.mockReturnValue(new Promise(() => undefined));

        render(<TemplateUsageList template={{ id: 4, template_type: 'resource', landing_pages_count: 0, communities_count: count }} />);

        expect(screen.getByTestId('template-usage-communities')).toHaveTextContent(text);
    });
});
