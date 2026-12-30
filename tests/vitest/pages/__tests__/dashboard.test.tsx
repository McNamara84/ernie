import '@testing-library/jest-dom/vitest';

import { act, fireEvent, render as rawRender, screen, waitFor } from '@testing-library/react';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { settleRender } from '@tests/vitest/helpers/settled-render';
import { normalizeTestUrl } from '@tests/vitest/utils/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { latestVersion } from '@/lib/version';
import Dashboard, { handleJsonFiles, handleXmlFiles } from '@/pages/dashboard';

const render = settleRender(rawRender);

const usePageMock = vi.fn();
const handleXmlFilesSpy = vi.fn();
const routerMock = vi.hoisted(() => ({ get: vi.fn(), visit: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

vi.mock('@inertiajs/react', () => ({
    Head: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    usePage: () => usePageMock(),
    router: routerMock,
    Link: ({ href, children, ...props }: { href: unknown; children?: React.ReactNode } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => {
        const resolvedHref =
            typeof href === 'string'
                ? href
                : href && typeof href === 'object' && 'url' in (href as Record<string, unknown>)
                  ? String((href as { url: string }).url)
                  : '';

        return (
            <a href={resolvedHref} {...props}>
                {children}
            </a>
        );
    },
}));

vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/components/tours/guided-tour-autostart', () => ({
    GuidedTourAutostart: ({ guidedTour }: { guidedTour?: { assignmentId?: number } | null }) => (
        <div data-testid="guided-tour-autostart" data-assignment-id={guidedTour?.assignmentId ?? ''} />
    ),
}));

vi.mock('@/routes', () => {
    const makeRoute = (path: string, queryParams?: Record<string, string | number>) => {
        let url = path;
        if (queryParams && Object.keys(queryParams).length > 0) {
            const searchParams = new URLSearchParams();
            Object.entries(queryParams).forEach(([key, value]) => {
                searchParams.append(key, String(value));
            });
            url += `?${searchParams.toString()}`;
        }
        return { url };
    };

    return {
        dashboard: () => makeRoute('/dashboard'),
        dataEditorSettings: (params?: { query?: Record<string, string | number> }) => makeRoute('/data-editor-settings', params?.query),
        editor: (params?: { query?: Record<string, string | number> }) => makeRoute('/editor', params?.query),
        changelog: () => makeRoute('/changelog'),
        about: () => makeRoute('/about'),
        legalNotice: () => makeRoute('/legal-notice'),
    };
});

vi.mock('@/routes/dashboard', () => ({
    uploadXml: { url: () => '/dashboard/upload-xml' },
    uploadJson: { url: () => '/dashboard/upload-json' },
    uploadIgsnCsv: { url: () => '/dashboard/upload-igsn-csv' },
}));

vi.mock('@/routes/igsns', () => ({
    index: { url: () => '/igsns' },
}));

let csrfMeta: HTMLMetaElement | null = null;

const appendCsrfMeta = (content = 'test-token') => {
    removeCsrfMeta();
    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = content;
    document.head.appendChild(csrfMeta);
};

const removeCsrfMeta = () => {
    csrfMeta?.remove();
    csrfMeta = null;
};

describe('Dashboard', () => {
    it('links all three assignment counts to their Tracking filters', async () => {
        const props = usePageMock().props;
        usePageMock.mockReturnValue({ props: { ...props, curationCounts: { open: 4, waiting: 2, help: 1 } } });

        await render(<Dashboard />);

        expect(screen.getByRole('link', { name: '4 open' })).toHaveAttribute('href', '/tracking?tab=all&mine=1&open=1');
        expect(screen.getByRole('link', { name: '2 waiting too long' })).toHaveAttribute('href', '/tracking?tab=all&mine=1&open=1&waiting_overdue=1');
        expect(screen.getByRole('link', { name: '1 need help' })).toHaveAttribute('href', '/tracking?tab=all&mine=1&open=1&help=1');
    });

    it.each([null, undefined, { period: '2026-Q4', isDue: false, completedAt: '2026-10-19T10:00:00Z' }])(
        'does not show an unavailable or completed review reminder (%j)',
        async (thesaurusReviewReminder) => {
            const props = usePageMock().props;
            usePageMock.mockReturnValue({ props: { ...props, thesaurusReviewReminder } });
            await render(<Dashboard />);
            expect(screen.queryByRole('link', { name: /Quarterly thesaurus review/ })).not.toBeInTheDocument();
        },
    );

    it('links the entire due reminder to the thesauri section', async () => {
        const props = usePageMock().props;
        usePageMock.mockReturnValue({ props: { ...props, thesaurusReviewReminder: { period: '2026-Q4', isDue: true, completedAt: null } } });
        await render(<Dashboard />);
        expect(screen.getByRole('link', { name: /Quarterly thesaurus review/ })).toHaveAttribute('href', '/data-editor-settings?section=thesauri');
    });

    beforeEach(() => {
        usePageMock.mockReturnValue({
            props: {
                auth: { user: { name: 'Jane', can_access_assistance: true, can_access_editor_settings: true } },
                dataResourceCount: 17,
                igsnCount: 5,
                dataInstitutionCount: 3,
                igsnInstitutionCount: 2,
                pendingAssistanceTotalCount: 4,
                phpVersion: '8.4.12',
                laravelVersion: '12.28.1',
                draftCount: 2,
                recentResources: [
                    { id: 12, title: 'Arctic campaign dataset', updated_at: '2026-05-11T10:00:00Z', status: 'curation' },
                    { id: 15, title: 'Rock core collection', updated_at: null, status: 'draft' },
                ],
            },
        });
        handleXmlFilesSpy.mockClear();
        mockApi.get.mockReset();
        mockApi.get.mockResolvedValue({
            dataResourceCount: 0,
            igsnCount: 0,
            dataInstitutionCount: 0,
            igsnInstitutionCount: 0,
            draftCount: 0,
        });
    });

    it('greets the user by name', async () => {
        await render(<Dashboard />);
        expect(screen.getByText(/hello jane!/i)).toBeInTheDocument();
    });

    it('passes the guided tour payload to the autostart component and renders stable tour anchors', async () => {
        usePageMock.mockReturnValue({
            props: {
                auth: { user: { name: 'Jane' } },
                dataResourceCount: 17,
                igsnCount: 5,
                dataInstitutionCount: 3,
                igsnInstitutionCount: 2,
                guidedTour: {
                    assignmentId: 99,
                    key: 'beginner-dashboard-main-menu',
                    version: 1,
                    startRoute: 'dashboard',
                    status: 'pending',
                    autostart: true,
                },
            },
        });

        await render(<Dashboard />);

        expect(screen.getByTestId('guided-tour-autostart')).toHaveAttribute('data-assignment-id', '99');
        expect(screen.getByText(/hello jane!/i).closest('[data-tour="dashboard-welcome"]')).toBeInTheDocument();
        expect(screen.getByText(/upload files/i).closest('[data-tour="dashboard-upload"]')).toBeInTheDocument();
    });

    it('displays the data resource count and institution count in the statistics card', async () => {
        await render(<Dashboard />);
        expect(screen.getByText('Datasets')).toBeInTheDocument();
        expect(screen.getByText('17')).toBeInTheDocument();
        expect(screen.getByText('3 institutions with registered data resources')).toBeInTheDocument();
    });

    it('displays the IGSN count and institution count in the statistics card', async () => {
        await render(<Dashboard />);
        expect(screen.getByText('IGSNs')).toBeInTheDocument();
        expect(screen.getByText('5')).toBeInTheDocument();
        expect(screen.getByText('2 institutions with sample records')).toBeInTheDocument();
    });

    it('loads metrics asynchronously when aggregate props are unavailable', async () => {
        const metrics = {
            dataResourceCount: 0,
            igsnCount: 0,
            dataInstitutionCount: 0,
            igsnInstitutionCount: 0,
            draftCount: 0,
        };
        const request = Promise.withResolvers<typeof metrics>();
        mockApi.get.mockReturnValueOnce(request.promise);
        usePageMock.mockReturnValue({ props: { auth: { user: { name: 'Jane' } } } });
        await render(<Dashboard />);

        expect(screen.getAllByText('…').length).toBeGreaterThanOrEqual(3);
        await act(async () => {
            request.resolve(metrics);
        });
        await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith('/dashboard/metrics', expect.objectContaining({ signal: expect.anything() })));
        expect(await screen.findByText('0 institutions with registered data resources')).toBeInTheDocument();
        expect(screen.getByText('0 institutions with sample records')).toBeInTheDocument();
    });

    it('offers a retry when asynchronous metrics fail', async () => {
        mockApi.get.mockRejectedValueOnce(new Error('temporarily unavailable')).mockResolvedValueOnce({
            dataResourceCount: 8,
            igsnCount: 3,
            dataInstitutionCount: 6,
            igsnInstitutionCount: 2,
            draftCount: 4,
        });
        usePageMock.mockReturnValue({ props: { auth: { user: { name: 'Jane' } } } });
        await render(<Dashboard />);

        expect(await screen.findByText('Metrics are temporarily unavailable.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(await screen.findByText('6 institutions with registered data resources')).toBeInTheDocument();
    });

    it('renders role-aware quick actions and recent resources', async () => {
        await render(<Dashboard />);

        expect(screen.getByRole('link', { name: /create resource/i })).toHaveAttribute('href', '/editor');
        expect(screen.getByRole('link', { name: /resume latest resource/i })).toHaveAttribute('href', '/editor?resourceId=12');
        expect(screen.getByRole('link', { name: /review assistance/i })).toHaveAttribute('href', '/assistance');
        expect(screen.getByRole('link', { name: /adjust settings/i })).toHaveAttribute('href', '/data-editor-settings');
        expect(screen.getByRole('link', { name: /arctic campaign dataset/i })).toHaveAttribute('href', '/editor?resourceId=12');
        expect(screen.getByText('Curation')).toBeInTheDocument();
        expect(screen.getByText('Draft')).toBeInTheDocument();
        expect(screen.getByText('Resource available to resume')).toBeInTheDocument();
        expect(screen.getByText(/updated/i)).toBeInTheDocument();
    });

    it('renders review, published and dead status labels while skipping unknown status labels', async () => {
        usePageMock.mockReturnValue({
            props: {
                auth: { user: { name: 'Jane' } },
                dataResourceCount: 17,
                igsnCount: 5,
                dataInstitutionCount: 3,
                igsnInstitutionCount: 2,
                draftCount: 2,
                recentResources: [
                    { id: 21, title: 'Review resource', updated_at: null, status: 'review' },
                    { id: 22, title: 'Published resource', updated_at: null, status: 'published' },
                    { id: 23, title: 'Tombstone resource', updated_at: null, status: 'dead' },
                    { id: 24, title: 'Resource without status', updated_at: null },
                ],
            },
        });

        await render(<Dashboard />);

        expect(screen.getByText('Review')).toBeInTheDocument();
        expect(screen.getByText('Published')).toBeInTheDocument();
        expect(screen.getByText('Dead')).toBeInTheDocument();
        expect(screen.getByText('Resource without status')).toBeInTheDocument();
        expect(screen.getAllByText('Resource available to resume')).toHaveLength(4);
    });

    it('keeps the page container overflow-safe and surfaces the import hub in the side column', async () => {
        await render(<Dashboard />);

        expect(screen.getByTestId('dashboard-page')).toHaveClass('overflow-x-hidden');
        expect(screen.getByTestId('dashboard-side-column')).toBeInTheDocument();
        expect(screen.getByTestId('dashboard-upload-card')).toBeInTheDocument();
    });

    it('marks create resource as the primary quick action', async () => {
        await render(<Dashboard />);

        expect(screen.getByRole('link', { name: /create resource/i })).toHaveAttribute('data-variant', 'default');
    });

    it('does not render a redundant upload metadata quick action', async () => {
        await render(<Dashboard />);

        expect(screen.queryByRole('button', { name: /upload metadata/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /upload metadata/i })).not.toBeInTheDocument();
    });

    it('renders an actionable empty state when there are no recent resources', async () => {
        usePageMock.mockReturnValue({
            props: {
                auth: { user: { name: 'Jane' } },
                dataResourceCount: 17,
                igsnCount: 5,
                dataInstitutionCount: 3,
                igsnInstitutionCount: 2,
                draftCount: 0,
                recentResources: [],
            },
        });

        await render(<Dashboard />);

        expect(screen.getByText('No recent resources')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /browse resources/i })).toHaveAttribute('href', '/resources');
    });

    it('links the ERNIE version to the changelog', async () => {
        await render(<Dashboard />);
        const versionLink = screen.getByRole('link', {
            name: new RegExp(`view changelog for version ${latestVersion}`, 'i'),
        });
        expect(versionLink).toHaveAttribute('href', '/changelog');
        expect(versionLink).toHaveTextContent(latestVersion);
    });

    it('displays PHP version badge with link to PHP release notes', async () => {
        await render(<Dashboard />);
        const phpVersionLink = screen.getByRole('link', {
            name: /view php 8\.4 release notes/i,
        });
        expect(phpVersionLink).toHaveAttribute('href', 'https://www.php.net/releases/8.4/en.php');
        expect(phpVersionLink).toHaveAttribute('target', '_blank');
        expect(phpVersionLink).toHaveAttribute('rel', 'noopener noreferrer');
        expect(phpVersionLink).toHaveTextContent('8.4.12');
    });

    it('displays Laravel version badge with link to Laravel release notes', async () => {
        await render(<Dashboard />);
        const laravelVersionLink = screen.getByRole('link', {
            name: /view laravel 12\.x release notes/i,
        });
        expect(laravelVersionLink).toHaveAttribute('href', 'https://laravel.com/docs/12.x/releases');
        expect(laravelVersionLink).toHaveAttribute('target', '_blank');
        expect(laravelVersionLink).toHaveAttribute('rel', 'noopener noreferrer');
        expect(laravelVersionLink).toHaveTextContent('12.28.1');
    });

    it('generates correct PHP release link for major.minor version', async () => {
        usePageMock.mockReturnValue({
            props: {
                auth: { user: { name: 'Jane' } },
                dataResourceCount: 17,
                igsnCount: 5,
                dataInstitutionCount: 3,
                igsnInstitutionCount: 2,
                phpVersion: '8.5.3',
                laravelVersion: '12.28.1',
            },
        });
        await render(<Dashboard />);
        const phpVersionLink = screen.getByRole('link', {
            name: /view php 8\.5 release notes/i,
        });
        expect(phpVersionLink).toHaveAttribute('href', 'https://www.php.net/releases/8.5/en.php');
        expect(phpVersionLink).toHaveTextContent('8.5.3');
    });

    it('generates correct Laravel release link for major version', async () => {
        usePageMock.mockReturnValue({
            props: {
                auth: { user: { name: 'Jane' } },
                dataResourceCount: 17,
                igsnCount: 5,
                dataInstitutionCount: 3,
                igsnInstitutionCount: 2,
                phpVersion: '8.4.12',
                laravelVersion: '13.5.10',
            },
        });
        await render(<Dashboard />);
        const laravelVersionLink = screen.getByRole('link', {
            name: /view laravel 13\.x release notes/i,
        });
        expect(laravelVersionLink).toHaveAttribute('href', 'https://laravel.com/docs/13.x/releases');
        expect(laravelVersionLink).toHaveTextContent('13.5.10');
    });

    it('falls back to default versions when props are missing', async () => {
        usePageMock.mockReturnValue({
            props: {
                auth: { user: { name: 'Jane' } },
                dataResourceCount: 17,
                igsnCount: 5,
                dataInstitutionCount: 3,
                igsnInstitutionCount: 2,
            },
        });
        await render(<Dashboard />);

        // Should still display badges with fallback values
        const phpBadge = screen.getByText('8.4.12');
        const laravelBadge = screen.getByText('12.28.1');

        expect(phpBadge).toBeInTheDocument();
        expect(laravelBadge).toBeInTheDocument();
    });

    it('toggles dropzone highlight on drag events', async () => {
        await render(<Dashboard />);
        const dropzone = screen.getByTestId('unified-dropzone');
        expect(dropzone).toHaveClass('bg-muted/60');
        fireEvent.dragOver(dropzone);
        expect(dropzone).toHaveClass('bg-accent/60');
        fireEvent.dragLeave(dropzone);
        expect(dropzone).toHaveClass('bg-muted/60');
    });

    it('renders unicorn overlay as decorative when the easter egg is active', async () => {
        await render(<Dashboard />);
        const welcomeCard = screen.getByTestId('dashboard-welcome-card');
        const environmentCard = screen.getByTestId('dashboard-environment-card');

        for (let i = 0; i < 11; i += 1) {
            fireEvent.mouseEnter(welcomeCard);
            fireEvent.mouseEnter(environmentCard);
        }

        const unicornImage = await waitFor(() => {
            const image = document.querySelector<HTMLImageElement>('img[src="/images/unicorn.png"]');
            expect(image).toBeInTheDocument();
            if (!image) {
                throw new Error('Expected unicorn overlay image to be rendered');
            }
            return image;
        });

        expect(unicornImage).toHaveAttribute('alt', '');
        expect(unicornImage).toHaveAttribute('aria-hidden', 'true');
    });

    it('triggers file input when clicking upload button', async () => {
        const { container } = await render(<Dashboard />);
        const input = container.querySelector('input[type="file"]') as HTMLInputElement;
        const clickSpy = vi.spyOn(input, 'click');
        fireEvent.click(screen.getByRole('button', { name: /browse files/i }));
        expect(clickSpy).toHaveBeenCalled();
    });

    it('handles only xml files on drop', async () => {
        await render(<Dashboard onXmlFiles={handleXmlFilesSpy} />);
        const dropzone = screen.getByTestId('unified-dropzone');
        const xmlFile = new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' });
        const otherFile = new File(['data'], 'image.png', { type: 'image/png' });
        await act(async () => {
            fireEvent.dragOver(dropzone, { dataTransfer: { files: [xmlFile, otherFile] } });
        });
        await act(async () => {
            fireEvent.drop(dropzone, { dataTransfer: { files: [xmlFile, otherFile] } });
        });
        expect(handleXmlFilesSpy).toHaveBeenCalledTimes(1);
        expect(handleXmlFilesSpy).toHaveBeenCalledWith([xmlFile]);
    });

    it('ignores unsupported file types on drop', async () => {
        await render(<Dashboard onXmlFiles={handleXmlFilesSpy} />);
        const dropzone = screen.getByTestId('unified-dropzone');
        const imageFile = new File(['data'], 'image.png', { type: 'image/png' });
        fireEvent.dragOver(dropzone, { dataTransfer: { files: [imageFile] } });
        fireEvent.drop(dropzone, { dataTransfer: { files: [imageFile] } });
        // PNG files are not supported (only XML and CSV)
        expect(handleXmlFilesSpy).not.toHaveBeenCalled();
    });

    it('handles only xml files on file selection', async () => {
        const { container } = await render(<Dashboard onXmlFiles={handleXmlFilesSpy} />);
        const input = container.querySelector('input[type="file"]') as HTMLInputElement;
        const xmlFile = new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' });
        const otherFile = new File(['data'], 'note.txt', { type: 'text/plain' });
        await act(async () => {
            fireEvent.change(input, { target: { files: [xmlFile, otherFile] } });
        });
        expect(handleXmlFilesSpy).toHaveBeenCalledTimes(1);
        expect(handleXmlFilesSpy).toHaveBeenCalledWith([xmlFile]);
    });

    it('shows an error alert when upload fails', async () => {
        handleXmlFilesSpy.mockRejectedValue(new Error('Invalid file'));
        await render(<Dashboard onXmlFiles={handleXmlFilesSpy} />);
        const dropzone = screen.getByTestId('unified-dropzone');
        const xmlFile = new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' });
        fireEvent.dragOver(dropzone, { dataTransfer: { files: [xmlFile] } });
        fireEvent.drop(dropzone, { dataTransfer: { files: [xmlFile] } });
        await screen.findByText('Invalid file');
        expect(screen.getByRole('alert')).toHaveTextContent('Invalid file');
    });
});

describe('handleXmlFiles', () => {
    beforeEach(() => {
        routerMock.get.mockReset();
        appendCsrfMeta();
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    });

    it('posts xml file with csrf token and returns an editor target without redirecting', async () => {
        const file = new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' });
        const sessionKey = 'xml_upload_test123';
        const resourceId = 123;
        const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async () =>
            Response.json({
                resourceId,
                sessionKey,
            }),
        );

        const result = await handleXmlFiles([file]);

        expect(fetchMock).toHaveBeenCalled();
        const [url, options] = fetchMock.mock.calls[0];
        expect(normalizeTestUrl(url as string)).toBe('/dashboard/upload-xml');
        expect(((options as RequestInit).headers as Headers).get('X-CSRF-TOKEN')).toBe('test-token');
        expect(result).toEqual({
            success: true,
            uploadKind: 'datacite',
            filename: 'test.xml',
            resourceId: String(resourceId),
            sessionKey,
            editorUrl: `/editor?resourceId=${resourceId}`,
        });
        expect(routerMock.get).not.toHaveBeenCalled();

        fetchMock.mockRestore();
        routerMock.get.mockReset();
    });

    it('returns what a curator has to know about the related identifiers', async () => {
        const notImported = [{ entry: 2, identifier: '', reason: 'The identifier is empty.' }];
        using fetchMock = vi
            .spyOn(global, 'fetch')
            .mockResolvedValueOnce(Response.json({ resourceId: 5, relatedIdentifiersWithoutType: 1, relatedIdentifiersNotImported: notImported }))
            .mockResolvedValueOnce(Response.json({ resourceId: 6, relatedIdentifiersWithoutType: 0, relatedIdentifiersNotImported: [] }))
            .mockResolvedValueOnce(Response.json({ sessionKey: 'xml_1', relatedIdentifiersWithoutType: 1, relatedIdentifiersNotImported: [] }));
        const file = new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' });

        expect(await handleXmlFiles([file])).toMatchObject({ resourceId: '5', relatedIdentifierReport: { withoutType: 1, notImported } });
        expect(await handleXmlFiles([file])).not.toHaveProperty('relatedIdentifierReport');
        expect(await handleXmlFiles([file])).toMatchObject({ resourceId: null, relatedIdentifierReport: { withoutType: 1, notImported: [] } });
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('returns how many identical locations were merged', async () => {
        using fetchMock = vi
            .spyOn(global, 'fetch')
            .mockResolvedValueOnce(Response.json({ resourceId: 5, deduplicatedGeoLocations: 1 }))
            .mockResolvedValueOnce(Response.json({ resourceId: 6, deduplicatedGeoLocations: 2 }))
            .mockResolvedValueOnce(Response.json({ resourceId: 7, deduplicatedGeoLocations: 0 }));
        const file = new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' });

        expect(await handleXmlFiles([file])).toMatchObject({ message: '1 identical location entry was merged.' });
        expect(await handleXmlFiles([file])).toMatchObject({ message: '2 identical location entries were merged.' });
        expect(await handleXmlFiles([file])).not.toHaveProperty('message');
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('returns that the main title is missing', async () => {
        using fetchMock = vi
            .spyOn(global, 'fetch')
            .mockResolvedValueOnce(Response.json({ resourceId: 5, missingMainTitle: true }))
            .mockResolvedValueOnce(Response.json({ resourceId: 6, missingMainTitle: false }));

        expect(await handleXmlFiles([new File(['<resource/>'], 'EMPTY.xml', { type: 'text/xml' })])).toMatchObject({ missingMainTitle: true });
        expect(await handleJsonFiles([new File(['{}'], 'test.json', { type: 'application/json' })])).not.toHaveProperty('missingMainTitle');
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('returns the original titles that the import had to shorten', async () => {
        using fetchMock = vi
            .spyOn(global, 'fetch')
            .mockResolvedValueOnce(Response.json({ resourceId: 5, shortenedTitles: ['The original title'] }))
            .mockResolvedValueOnce(Response.json({ resourceId: 6, shortenedTitles: [] }));

        expect(await handleXmlFiles([new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' })])).toMatchObject({
            shortenedTitles: ['The original title'],
        });
        expect(await handleJsonFiles([new File(['{}'], 'test.json', { type: 'application/json' })])).not.toHaveProperty('shortenedTitles');
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('falls back to the XSRF cookie and returns a legacy session editor target when the meta token is unavailable', async () => {
        removeCsrfMeta();
        document.cookie = 'XSRF-TOKEN=cookie-token';

        const file = new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' });
        const sessionKey = 'xml_upload_fallback123';
        const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async () => Response.json({ sessionKey }));

        const result = await handleXmlFiles([file]);

        const [, options] = fetchMock.mock.calls[0];
        const headers = (options as RequestInit).headers as Headers;
        // The encrypted cookie value must NOT be sent as X-CSRF-TOKEN because
        // Laravel does not decrypt that header; only X-XSRF-TOKEN is decrypted.
        expect(headers.has('X-CSRF-TOKEN')).toBe(false);
        expect(headers.get('X-XSRF-TOKEN')).toBe('cookie-token');
        expect(result).toEqual({
            success: true,
            uploadKind: 'datacite',
            filename: 'test.xml',
            resourceId: null,
            sessionKey,
            editorUrl: `/editor?xmlSession=${sessionKey}`,
        });
        expect(routerMock.get).not.toHaveBeenCalled();

        fetchMock.mockRestore();
        routerMock.get.mockReset();
    });

    it('throws server error message', async () => {
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const file = new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' });
        const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async () => Response.json({ message: 'Bad request' }, { status: 500 }));

        await expect(handleXmlFiles([file])).rejects.toThrow('Bad request');
        expect(routerMock.get).not.toHaveBeenCalled();

        fetchMock.mockRestore();
        routerMock.get.mockReset();

        expect(diagnostic).toHaveBeenCalledTimes(1);
        expect(diagnostic).toHaveBeenCalledWith('xmlSession upload failed', expect.objectContaining({ message: 'Bad request' }));
    });

    it('logs and throws when fetch fails', async () => {
        const file = new File(['<xml></xml>'], 'test.xml', { type: 'text/xml' });
        const fetchMock = vi.spyOn(global, 'fetch').mockRejectedValue(new Error('network down'));
        const consoleErrorMock = vi.spyOn(console, 'error').mockImplementation(() => {});

        // The error is re-thrown as-is from the catch block
        await expect(handleXmlFiles([file])).rejects.toThrow('network down');
        expect(consoleErrorMock).toHaveBeenCalled();

        fetchMock.mockRestore();
        consoleErrorMock.mockRestore();
    });

    afterEach(() => {
        removeCsrfMeta();
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    });
});

describe('handleJsonFiles', () => {
    beforeEach(() => {
        routerMock.get.mockReset();
        appendCsrfMeta();
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    });

    it('posts json file with csrf token and returns an editor target without redirecting', async () => {
        const file = new File(['{"title":"Test"}'], 'metadata.json', { type: 'application/json' });
        const sessionKey = 'json_upload_test123';
        const resourceId = 456;
        const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async () =>
            Response.json({
                resourceId,
                sessionKey,
            }),
        );

        const result = await handleJsonFiles([file]);

        expect(fetchMock).toHaveBeenCalled();
        const [url, options] = fetchMock.mock.calls[0];
        expect(normalizeTestUrl(url as string)).toBe('/dashboard/upload-json');
        expect(((options as RequestInit).headers as Headers).get('X-CSRF-TOKEN')).toBe('test-token');
        expect(result).toEqual({
            success: true,
            uploadKind: 'datacite',
            filename: 'metadata.json',
            resourceId: String(resourceId),
            sessionKey,
            editorUrl: `/editor?resourceId=${resourceId}`,
        });
        expect(routerMock.get).not.toHaveBeenCalled();

        fetchMock.mockRestore();
        routerMock.get.mockReset();
    });

    afterEach(() => {
        removeCsrfMeta();
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    });
});
