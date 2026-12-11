import userEvent from '@testing-library/user-event';
import { act, screen, waitFor } from '@tests/vitest/utils/render';
import { describe, it } from 'vitest';

import {
    axios,
    createDeferred,
    createPreopenedPreviewWindow,
    type Mock,
    mockRouterReplace,
    mockRouterVisit,
    mockSetupLandingPageModal,
    type MockSetupLandingPageModalProps,
    pasteText,
    renderDataCiteForm,
} from './datacite-form.fixtures';

describe('DataCiteForm', () => {
    describe('Landing page preview', () => {
        it('renders the preview button and enables it after a Main Title is entered', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderDataCiteForm();

            const previewButton = screen.getByTestId('show-lp-preview-button');
            expect(previewButton).toBeDisabled();

            await pasteText(user, screen.getByRole('textbox', { name: /Title/ }), 'Preview Dataset');

            expect(previewButton).toBeEnabled();
        });

        it('shows guided date validation feedback when landing page preview is clicked with invalid dates', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Invalid Preview Date Dataset', titleType: 'main-title' }],
                initialDates: [{ dateType: 'created', dateMode: 'single', startDate: '2999-01-01', endDate: '' }],
            });

            const previewButton = screen.getByTestId('show-lp-preview-button');
            expect(previewButton).toBeEnabled();

            await user.click(previewButton);

            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(openSpy).not.toHaveBeenCalled();
            expect(await screen.findByText('Please resolve the date validation issues before opening the landing page preview.')).toBeInTheDocument();
        });

        it('saves the current editor state as a draft and opens an existing draft landing page preview URL', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { documentWrite, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Preview Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 7,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/draft-without-token',
                    preview_url: 'https://example.test/draft-preview?preview=token',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
            expect(documentWrite).toHaveBeenCalledWith(expect.stringContaining('name="referrer"'));
            expect(documentWrite).toHaveBeenCalledWith(expect.stringContaining('content="no-referrer"'));
            expect(previewWindow.opener).toBeNull();
            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ resourceId: 42, intent: 'landing-page-preview' }),
                    expect.objectContaining({ headers: expect.objectContaining({ Accept: 'application/json' }) }),
                );
            });
            await waitFor(() => {
                expect(previewWindow.location.href).toBe('https://example.test/draft-preview?preview=token');
            });
            expect(openSpy).toHaveBeenCalledTimes(1);
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('opens a public embargo landing page without entering the draft workflow', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 43 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '43',
                initialPublicStatus: 'embargo',
                initialAccessLevel: 'embargoed',
                initialDates: [{ dateType: 'available', dateMode: 'single', startDate: '2099-01-01', endDate: '' }],
                initialTitles: [{ title: 'Published Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 8,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/published-resource',
                    preview_url: 'https://example.test/published-resource?preview=token',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('https://example.test/published-resource', '_blank', 'noopener,noreferrer');
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(screen.queryByTestId('save-draft-button')).not.toBeInTheDocument();
            expect(openSpy).toHaveBeenCalledTimes(1);
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('shows a toast when the browser blocks the landing page tab', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
            const { toast } = await import('sonner');
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 43 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '43',
                initialTitles: [{ title: 'Blocked Popup Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 8,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/published-resource',
                    preview_url: 'https://example.test/published-resource?preview=token',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('https://example.test/published-resource', '_blank', 'noopener,noreferrer');
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(toast.error).toHaveBeenCalledWith('Your browser blocked the landing page tab. Please allow pop-ups for ERNIE and try again.');
        });

        it('opens the setup landing page modal after draft saving when no landing page exists', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 99 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                resourceTypes: [
                    { id: 1, name: 'Dataset' },
                    { id: 2, name: 'PhysicalObject' },
                ],
                initialResourceType: '2',
                initialTitles: [{ title: 'Sample Preview', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();
            const calls = mockSetupLandingPageModal.mock.calls;
            const modalProps = calls[calls.length - 1][0];

            expect(modalProps.resource).toEqual(
                expect.objectContaining({
                    id: 99,
                    title: 'Sample Preview',
                    resourcetypegeneral: 'PhysicalObject',
                }),
            );
            expect(modalProps.openPreviewOnSuccess).toBe(true);
            expect(modalProps.context).toBe('editor-preview');
            expect(window.location.search).toBe('?resourceId=99');
            expect(mockRouterReplace).toHaveBeenCalledWith(expect.objectContaining({ url: '/editor?resourceId=99' }));
            expect(openSpy).not.toHaveBeenCalled();
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('closes the setup landing page modal from the editor flow', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 98 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Close Setup Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));
            expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();

            const calls = mockSetupLandingPageModal.mock.calls;
            const modalProps = calls[calls.length - 1][0];

            await act(async () => {
                modalProps.onClose();
            });

            await waitFor(() => {
                expect(screen.queryByTestId('setup-landing-page-modal')).not.toBeInTheDocument();
            });
        });

        it('opens the new landing page preview in the tab preopened by setup save', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 100 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'New LP Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));
            expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();

            const calls = mockSetupLandingPageModal.mock.calls;
            const modalProps = calls[calls.length - 1][0];

            await act(async () => {
                modalProps.onSuccess(
                    {
                        id: 15,
                        resource_id: 100,
                        template: 'default_gfz',
                        status: 'draft',
                        public_url: 'https://example.test/draft-new-lp',
                        preview_url: 'https://example.test/draft-new-lp?preview=token',
                        external_url: null,
                        view_count: 0,
                        created_at: '2026-07-03T00:00:00Z',
                        updated_at: '2026-07-03T00:00:00Z',
                    },
                    previewWindow,
                );
            });

            expect(openSpy).not.toHaveBeenCalled();
            expect(previewWindow.location.href).toBe('https://example.test/draft-new-lp?preview=token');
        });

        it.each([false, true])(
            'locks a curator DOI immediately when setup publishes the resource (tombstone: %s)',
            { timeout: 30000 },
            async (isTombstone) => {
                const user = userEvent.setup({ pointerEventsCheck: 0 });
                const { previewWindow } = createPreopenedPreviewWindow();
                const mockedAxios = axios as unknown as { post: Mock };
                mockedAxios.post.mockResolvedValue({
                    data: { message: 'Draft saved.', resource: { id: 42, publicStatus: 'review', canEditDoi: true } },
                    status: 200,
                    statusText: 'OK',
                    headers: {},
                    config: {},
                });

                await renderDataCiteForm({
                    initialResourceId: '42',
                    initialDoi: '10.5880/publish-transition.001',
                    initialPublicStatus: 'review',
                    initialTitles: [{ title: 'Publish transition', titleType: 'main-title' }],
                    canEditDoi: true,
                    isUserAdmin: false,
                });

                expect(screen.getByLabelText('DOI')).not.toHaveAttribute('readonly');
                await user.click(screen.getByTestId('show-lp-preview-button'));
                expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();

                const modalProps = mockSetupLandingPageModal.mock.lastCall?.[0] as MockSetupLandingPageModalProps;
                await act(async () => {
                    await modalProps.onSuccess?.(
                        {
                            id: 17,
                            resource_id: 42,
                            template: 'default_gfz',
                            is_tombstone: isTombstone,
                            status: 'published',
                            public_url: 'https://example.test/published-transition',
                            preview_url: 'https://example.test/published-transition?preview=token',
                            external_url: null,
                            view_count: 0,
                            created_at: '2026-09-14T00:00:00Z',
                            updated_at: '2026-09-14T00:00:00Z',
                        },
                        previewWindow,
                    );
                });

                expect(screen.getByLabelText('DOI')).toHaveAttribute('readonly');
            },
        );

        it('shows the preparing state while the preview draft save is in progress', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const draftSave = createDeferred<{
                data: { message: string; resource: { id: number } };
                status: number;
                statusText: string;
                headers: Record<string, never>;
                config: Record<string, never>;
            }>();
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockReturnValue(draftSave.promise);

            await renderDataCiteForm({
                initialResourceId: '102',
                initialTitles: [{ title: 'Preparing Preview Dataset', titleType: 'main-title' }],
                initialGcmdKeywords: [
                    {
                        id: 'legacy-preview-keyword',
                        path: 'MSL > Legacy Preview Keyword',
                        text: 'Legacy Preview Keyword',
                        scheme: 'MSL',
                        isLegacy: 'true',
                    },
                ],
                initialLandingPage: {
                    id: 16,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/preparing-draft',
                    preview_url: 'https://example.test/preparing-draft?preview=token',
                    external_url: null,
                },
            });

            const previewButton = screen.getByTestId('show-lp-preview-button');
            const saveButton = screen.getByTestId('save-resource-button');

            expect(saveButton).toBeDisabled();
            expect(saveButton.parentElement).toHaveAttribute('tabindex', '0');

            await user.click(previewButton);

            expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
            await waitFor(() => {
                expect(previewButton).toHaveTextContent('Preparing...');
            });
            expect(screen.getByTestId('save-draft-button')).toBeDisabled();
            expect(saveButton).toBeDisabled();
            expect(saveButton.parentElement).not.toHaveAttribute('tabindex');

            await act(async () => {
                draftSave.resolve({
                    data: { message: 'Draft saved.', resource: { id: 102 } },
                    status: 200,
                    statusText: 'OK',
                    headers: {},
                    config: {},
                });
            });

            await waitFor(() => {
                expect(previewWindow.location.href).toBe('https://example.test/preparing-draft?preview=token');
            });
            expect(openSpy).toHaveBeenCalledTimes(1);
        });

        it('opens a published external landing page directly without a draft save', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.' },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '44',
                initialTitles: [{ title: 'External Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 9,
                    is_published: true,
                    status: 'published',
                    public_url: '   ',
                    preview_url: null,
                    external_url: '  https://external.example.org/dataset  ',
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('https://external.example.org/dataset', '_blank', 'noopener,noreferrer');
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('shows an error instead of opening a draft landing page without a preview URL', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { close, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const { toast } = await import('sonner');
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 45 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '45',
                initialTitles: [{ title: 'Draft Without Preview URL', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 10,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/draft-without-preview',
                    preview_url: '   ',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Unable to open landing page preview. The preview URL is missing.');
            });
            expect(close).toHaveBeenCalledTimes(1);
            expect(previewWindow.location.href).toBe('about:blank');
        });

        it('shows an error instead of opening a published landing page without any URL', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { close, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const { toast } = await import('sonner');
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 46 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '46',
                initialTitles: [{ title: 'Published Without URL', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 11,
                    is_published: true,
                    status: 'published',
                    public_url: '   ',
                    preview_url: null,
                    external_url: '',
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).not.toHaveBeenCalled();
            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Unable to open landing page. The public or external URL is missing.');
            });
            expect(close).not.toHaveBeenCalled();
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(previewWindow.location.href).toBe('about:blank');
        });

        it('closes the preopened landing page tab when preview draft saving fails', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { close, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue({
                isAxiosError: true,
                response: { status: 419, data: {} },
            });

            await renderDataCiteForm({
                initialResourceId: '47',
                initialTitles: [{ title: 'Existing Preview Save Failure', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 12,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/save-failure',
                    preview_url: 'https://example.test/save-failure?preview=token',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
            expect(await screen.findByText('Your session has expired. Please refresh the page and try again.')).toBeInTheDocument();
            expect(close).toHaveBeenCalledTimes(1);
            expect(previewWindow.location.href).toBe('about:blank');
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('shows an error when draft saving succeeds without any resource ID', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved without resource.' },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Missing Resource ID Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByText('Unable to open landing page preview because the draft resource ID is missing.')).toBeInTheDocument();
            expect(screen.queryByTestId('setup-landing-page-modal')).not.toBeInTheDocument();
            expect(openSpy).not.toHaveBeenCalled();
        });

        it('keeps the user in the editor when the preview draft save hits an expired session', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue({
                isAxiosError: true,
                response: { status: 419, data: {} },
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Expired Session Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByText('Your session has expired. Please refresh the page and try again.')).toBeInTheDocument();
            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(mockSetupLandingPageModal).not.toHaveBeenCalledWith(expect.objectContaining({ isOpen: true }));
        });

        it('shows backend messages when preview draft saving fails without field errors', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue({
                isAxiosError: true,
                response: {
                    status: 500,
                    data: { message: 'Preview draft generation is temporarily unavailable.' },
                },
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Backend Message Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByText('Preview draft generation is temporarily unavailable.')).toBeInTheDocument();
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('shows mapped backend validation errors when preview draft saving fails with field errors', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue({
                isAxiosError: true,
                response: {
                    status: 422,
                    data: {
                        message: 'Preview draft validation failed.',
                        errors: {
                            titles: ['A landing page preview title is required.'],
                        },
                    },
                },
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Validation Error Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByText('Preview draft validation failed.')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /^A landing page preview title is required\.$/i })).toBeInTheDocument();
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('shows a network error when preview draft saving fails without an axios response', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue(new Error('Network Error'));

            await renderDataCiteForm({
                initialTitles: [{ title: 'Network Error Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(
                await screen.findByText('A network error prevented saving the draft before opening the landing page preview. Please try again.'),
            ).toBeInTheDocument();
            expect(consoleSpy).toHaveBeenCalledWith('Failed to save draft before opening landing page preview', expect.any(Error));
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('closes the setup modal and preopened tab when setup reports no landing page', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { close, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 101 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Setup Removed Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));
            expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();

            const calls = mockSetupLandingPageModal.mock.calls;
            const modalProps = calls[calls.length - 1][0];

            await act(async () => {
                modalProps.onSuccess(null, previewWindow);
            });

            await waitFor(() => {
                expect(screen.queryByTestId('setup-landing-page-modal')).not.toBeInTheDocument();
            });
            expect(openSpy).not.toHaveBeenCalled();
            expect(close).toHaveBeenCalledTimes(1);
            expect(previewWindow.location.href).toBe('about:blank');
        });
    });
});
