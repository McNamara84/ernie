import userEvent from '@testing-library/user-event';
import { act, fireEvent, screen, waitFor, within } from '@tests/vitest/utils/render';
import { describe, it } from 'vitest';

import { type TagifyEnabledInput } from '../../../tagify-helpers';
import {
    advanceAccordionPreferenceDebounce,
    authorRoles,
    availableCommunities,
    contributorInstitutionRoles,
    contributorPersonRoles,
    createDefaultFetchResponse,
    createDeferred,
    createJsonResponse,
    createPreopenedPreviewWindow,
    type CurationAccordionPreferencePayload,
    DataCiteForm,
    dateTypes,
    descriptionTypes,
    ensureContributorsOpen,
    ensureFreeKeywordsOpen,
    feedback,
    getAccordionTrigger,
    getResourceInfoSection,
    languages,
    licenses,
    mockApi,
    mockRouterPut,
    mockSetupLandingPageModal,
    type MockSetupLandingPageModalProps,
    mockUsePageProps,
    render,
    renderDataCiteForm,
    resourceTypes,
    titleTypes,
} from './datacite-form.fixtures';

describe('DataCiteForm', () => {
    describe('unsaved editor changes', () => {
        const unloadIsBlocked = () => {
            const event = new Event('beforeunload', { cancelable: true });
            window.dispatchEvent(event);
            return event.defaultPrevented;
        };

        it.each(['autosave', 'save-draft', 'validate', 'landing-page-preview'] as const)(
            'accepts returned citation labels without a leave warning or a second autosave after %s',
            async (mode) => {
                vi.useFakeTimers();
                const post = mockApi.post.mockResolvedValue({
                    resource: { id: 42 },
                    relatedWorkLabels: [
                        { id: 11, citation_label: 'Generated APA citation', citation_label_hash: 'new' },
                        { id: 12, citation_label: 'Concurrent correction', citation_label_hash: 'corrected' },
                    ],
                });
                const open = vi.spyOn(window, 'open').mockReturnValue(createPreopenedPreviewWindow().previewWindow);
                const view = await renderDataCiteForm({
                    initialResourceId: '42',
                    initialTitles: [{ title: 'Citation changes', titleType: 'main-title' }],
                    initialYear: '2025',
                    initialResourceType: '1',
                    initialLicenses: ['MIT'],
                    initialAuthors: [{ type: 'person', firstName: 'Jane', lastName: 'Doe', isContact: true, email: 'jane@example.org' }],
                    initialDescriptions: [{ type: 'Abstract', description: 'A complete abstract describing this dataset for validation.' }],
                    availableCommunities,
                    initialCommunityId: 1,
                    initialLandingPage: {
                        id: 7,
                        is_published: false,
                        status: 'draft',
                        public_url: 'https://example.test/public',
                        preview_url: 'https://example.test/preview',
                    },
                    initialRelatedWorks: [
                        { identifier: '10.1234/one', identifier_type: 'DOI', relation_type: 'Cites', source: 'relation_suggestion_assistant' },
                        { identifier: '10.1234/two', identifier_type: 'DOI', relation_type: 'References', citation_label: 'Earlier text' },
                    ],
                });
                try {
                    const section = screen.getByTestId('related-work-accordion-trigger');
                    if (section.getAttribute('aria-expanded') === 'false') fireEvent.click(section);
                    fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Changed title' } });
                    await act(async () => {
                        if (mode === 'autosave') vi.advanceTimersByTime(60_000);
                        else if (mode === 'validate') fireEvent.click(screen.getByRole('button', { name: /^validate$/i }));
                        else fireEvent.click(screen.getByTestId(mode === 'save-draft' ? 'save-draft-button' : 'show-lp-preview-button'));
                    });
                    expect(post).toHaveBeenCalledTimes(1);
                    expect(post.mock.calls[0][0]).toBe(mode === 'validate' ? '/editor/resources' : '/editor/resources/draft');
                    if (mode !== 'validate') expect(post.mock.calls[0][1]).toMatchObject({ intent: mode });
                    expect(screen.getByDisplayValue('Generated APA citation')).toBeInTheDocument();
                    expect(screen.getByDisplayValue('Concurrent correction')).toBeInTheDocument();
                    expect(unloadIsBlocked()).toBe(false);
                    await act(async () => {
                        vi.advanceTimersByTime(60_000);
                    });
                    expect(post).toHaveBeenCalledTimes(1);
                } finally {
                    open.mockRestore();
                    view.unmount();
                    vi.useRealTimers();
                }
            },
        );

        it('keeps a citation edited during a draft request dirty until that edit is saved', async () => {
            vi.useFakeTimers();
            const saved = (label: string) => ({
                resource: { id: 42 },
                relatedWorkLabels: [{ id: 11, citation_label: label, citation_label_hash: 'hash' }],
            });
            const first = createDeferred<ReturnType<typeof saved>>();
            const post = mockApi.post.mockReturnValueOnce(first.promise).mockResolvedValue(saved('Edited while saving'));
            const view = await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Concurrent edits', titleType: 'main-title' }],
                initialRelatedWorks: [{ identifier: '10.1234/one', identifier_type: 'DOI', relation_type: 'Cites', citation_label: 'Stored label' }],
            });
            try {
                const section = screen.getByTestId('related-work-accordion-trigger');
                if (section.getAttribute('aria-expanded') === 'false') fireEvent.click(section);
                fireEvent.click(screen.getByTestId('save-draft-button'));
                expect(post).toHaveBeenCalledTimes(1);
                fireEvent.change(screen.getByDisplayValue('Stored label'), { target: { value: 'Edited while saving' } });
                await act(async () => first.resolve(saved('Stored label')));
                expect(screen.getByDisplayValue('Edited while saving')).toBeInTheDocument();
                expect(unloadIsBlocked()).toBe(true);
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(post.mock.calls[1][1]).toMatchObject({
                    intent: 'autosave',
                    relatedIdentifiers: [{ id: 11, citationLabel: 'Edited while saving', originalCitationLabelHash: 'hash' }],
                });
                expect(unloadIsBlocked()).toBe(false);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('drains an in-flight embargo autosave and pauses new writes until release finishes', async () => {
            vi.useFakeTimers();
            const autosave = createDeferred<{ resource: { id: number } }>();
            const release = createDeferred<{ synchronized: boolean; message: string }>();
            mockApi.post
                .mockReturnValueOnce(autosave.promise)
                .mockReturnValueOnce(release.promise)
                .mockResolvedValue({ resource: { id: 42 } });
            const view = await renderDataCiteForm({
                initialResourceId: '42',
                initialAccessLevel: 'embargoed',
                initialTitles: [{ title: 'Embargo data', titleType: 'main-title' }],
                initialDates: [{ dateType: 'available', dateMode: 'single', startDate: '2020-01-01', endDate: '' }],
            });
            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'New metadata' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockApi.post).toHaveBeenCalledTimes(1);
                fireEvent.click(screen.getByRole('button', { name: 'Release data' }));
                fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Release data' }));
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockApi.post).toHaveBeenCalledTimes(1);
                await act(async () => {
                    autosave.resolve({ resource: { id: 42 } });
                });
                expect(mockApi.post).toHaveBeenNthCalledWith(2, '/resources/42/release-data-embargo');
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Changed during release' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockApi.post).toHaveBeenCalledTimes(2);
                expect(screen.getByTestId('save-draft-button')).toBeDisabled();
                await act(async () => {
                    release.resolve({ synchronized: true, message: 'Released' });
                });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockApi.post).toHaveBeenNthCalledWith(
                    3,
                    '/editor/resources/draft',
                    expect.objectContaining({ accessLevel: 'open', intent: 'autosave' }),
                );
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('warns only while a metadata edit differs from the last saved state', async () => {
            await renderDataCiteForm();
            expect(unloadIsBlocked()).toBe(false);

            fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Unsaved title' } });
            await waitFor(() => expect(unloadIsBlocked()).toBe(true));
            fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: '' } });
            await waitFor(() => expect(unloadIsBlocked()).toBe(false));
        });

        it('treats imported initial metadata as unsaved until the first successful draft save', async () => {
            mockApi.post.mockResolvedValue({ resource: { id: 42 } });
            await renderDataCiteForm({
                initialTitles: [{ title: 'Imported title', titleType: 'main-title' }],
                hasUnpersistedPrefill: true,
            });

            expect(unloadIsBlocked()).toBe(true);
            await userEvent.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(unloadIsBlocked()).toBe(false));
            expect(window.location.search).toBe('?resourceId=42');
        });

        it('keeps changes made during autosave dirty after the older request succeeds', async () => {
            vi.useFakeTimers();
            const response = createDeferred<{ resource: { id: number } }>();
            mockApi.post.mockReturnValue(response.promise);
            const view = await renderDataCiteForm();

            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'First title' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                expect(mockApi.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ intent: 'autosave', titles: [expect.objectContaining({ title: 'First title' })] }),
                );
                expect(unloadIsBlocked()).toBe(true);

                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Newer title' } });
                await act(async () => {
                    response.resolve({ resource: { id: 42 } });
                });
                expect(window.location.search).toBe('?resourceId=42');
                expect(unloadIsBlocked()).toBe(true);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('clears the warning after a successful autosave and makes the first draft reloadable', async () => {
            vi.useFakeTimers();
            mockApi.post.mockResolvedValue({ resource: { id: 42 } });
            const view = await renderDataCiteForm();

            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Autosaved title' } });
                expect(unloadIsBlocked()).toBe(true);
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockApi.post).toHaveBeenCalledTimes(1);
                expect(window.location.search).toBe('?resourceId=42');
                expect(unloadIsBlocked()).toBe(false);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('keeps the warning after autosave fails', async () => {
            vi.useFakeTimers();
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
            mockApi.post.mockRejectedValue(new Error('Network error'));
            const view = await renderDataCiteForm();

            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Unsaved title' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockApi.post).toHaveBeenCalledTimes(1);
                expect(screen.getByTestId('draft-autosave-status')).toHaveTextContent('Autosave failed');
                expect(unloadIsBlocked()).toBe(true);
            } finally {
                view.unmount();
                vi.useRealTimers();
                consoleError.mockRestore();
            }
        });

        it('does not treat a new draft as saved if autosave omits its resource ID', async () => {
            vi.useFakeTimers();
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
            mockApi.post.mockResolvedValue({ message: 'Draft autosaved.' });
            const view = await renderDataCiteForm();

            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Unsaved title' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(window.location.search).toBe('');
                expect(screen.getByTestId('draft-autosave-status')).toHaveTextContent('Autosave failed');
                expect(unloadIsBlocked()).toBe(true);
            } finally {
                view.unmount();
                vi.useRealTimers();
                consoleError.mockRestore();
            }
        });

        it('warns while Tagify contains uncommitted text and clears after discarding it', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm();
            await ensureFreeKeywordsOpen(user);
            const keywordInput = screen.getByTestId('free-keywords-input') as TagifyEnabledInput;
            const pendingInput = keywordInput.parentElement?.querySelector<HTMLInputElement>('.tagify__input');
            expect(pendingInput).toBeTruthy();

            expect(unloadIsBlocked()).toBe(false);
            fireEvent.input(pendingInput!, { target: { value: 'unfinished keyword' } });
            await waitFor(() => expect(unloadIsBlocked()).toBe(true));
            fireEvent.input(pendingInput!, { target: { value: '' } });
            await waitFor(() => expect(unloadIsBlocked()).toBe(false));
        });

        it('protects a retained landing-page draft even when the setup modal is closed', async () => {
            mockApi.post.mockResolvedValue({ resource: { id: 42 } });
            await renderDataCiteForm({ initialResourceId: '42', initialTitles: [{ title: 'Saved resource', titleType: 'main-title' }] });
            expect(unloadIsBlocked()).toBe(false);

            await userEvent.click(screen.getByTestId('show-lp-preview-button'));
            await waitFor(() => expect(mockSetupLandingPageModal).toHaveBeenCalledWith(expect.objectContaining({ isOpen: true })));
            const modal = mockSetupLandingPageModal.mock.calls.at(-1)?.[0] as MockSetupLandingPageModalProps;
            act(() => modal.onDirtyChange?.(true));
            expect(unloadIsBlocked()).toBe(true);
            act(() => modal.onClose?.());
            expect(unloadIsBlocked()).toBe(true);
        });

        it('clears the landing-page warning after the setup is saved', async () => {
            mockApi.post.mockResolvedValue({ resource: { id: 42 } });
            await renderDataCiteForm({ initialResourceId: '42', initialTitles: [{ title: 'Saved resource', titleType: 'main-title' }] });

            await userEvent.click(screen.getByTestId('show-lp-preview-button'));
            const modal = mockSetupLandingPageModal.mock.calls.at(-1)?.[0] as MockSetupLandingPageModalProps;
            act(() => modal.onDirtyChange?.(true));
            expect(unloadIsBlocked()).toBe(true);
            await act(async () => modal.onSuccess?.(null));
            expect(unloadIsBlocked()).toBe(false);
        });

        it('restores the landing-page warning from session storage for an existing resource', async () => {
            window.sessionStorage.setItem('setup-landing-page-modal:draft:42', '{"template":"default_gfz"}');
            await renderDataCiteForm({ initialResourceId: '42' });
            expect(unloadIsBlocked()).toBe(true);
        });
    });

    describe('Floating editor actions', () => {
        it('keeps the editor action buttons in a fixed bottom-right action cluster', async () => {
            await renderDataCiteForm();

            const floatingActions = screen.getByTestId('editor-floating-actions');
            const floatingPanel = screen.getByTestId('editor-floating-actions-panel');
            const form = floatingActions.closest('form');

            expect(form).toHaveClass('pb-36');
            expect(form).toHaveClass('sm:pb-28');
            expect(form).toHaveClass('lg:pb-24');
            expect(floatingActions).toHaveClass('fixed');
            expect(floatingActions).toHaveClass('right-2');
            expect(floatingActions).toHaveClass('bottom-2');
            expect(floatingActions).toHaveClass('z-40');
            expect(floatingActions).toHaveClass('lg:right-6');
            expect(floatingActions).toHaveClass('lg:bottom-6');
            expect(floatingPanel).toHaveClass('flex');
            expect(floatingPanel).toHaveClass('flex-wrap');
            expect(floatingPanel).toHaveClass('justify-end');

            expect(screen.getAllByTestId('save-draft-button')).toHaveLength(1);
            expect(screen.getAllByTestId('show-lp-preview-button')).toHaveLength(1);
            expect(screen.getAllByTestId('save-resource-button')).toHaveLength(1);
        });

        it('opens editor action guidance in a new tab so unsaved form values remain available', async () => {
            mockUsePageProps.mockReturnValue({
                auth: { user: { can_register_doi: true } },
                curationAccordionOpenItems: null,
                curationAccordionRevision: null,
            });

            const { unmount } = await renderDataCiteForm();
            const draftActions = within(screen.getByTestId('editor-floating-actions'));
            const validateHelp = draftActions.getByRole('link', { name: 'Details (opens in a new tab)' });
            const registerHelp = draftActions.getByRole('link', { name: 'What happens? (opens in a new tab)' });

            expect(validateHelp).toHaveAttribute('href', '/docs?tab=datasets&section=editor-validate');
            expect(registerHelp).toHaveAttribute('href', '/docs?tab=datasets&section=editor-register');
            for (const link of [validateHelp, registerHelp]) {
                expect(link).toHaveAttribute('target', '_blank');
                expect(link).toHaveAttribute('rel', 'noopener noreferrer');
            }

            unmount();
            await renderDataCiteForm({
                initialDoi: '10.5880/existing.001',
                initialPublicStatus: 'published',
                initialLandingPage: {
                    id: 7,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/page',
                    preview_url: null,
                    external_url: null,
                },
            });
            const updateHelp = within(screen.getByTestId('editor-floating-actions')).getByRole('link', {
                name: 'What happens? (opens in a new tab)',
            });
            expect(updateHelp).toHaveAttribute('href', '/docs?tab=datasets&section=editor-update-metadata');
            expect(updateHelp).toHaveAttribute('target', '_blank');
            expect(updateHelp).toHaveAttribute('rel', 'noopener noreferrer');
        });

        it('uses transparent small-screen idle state with hover, focus, and touch reveal fallbacks', async () => {
            await renderDataCiteForm();

            const floatingPanel = screen.getByTestId('editor-floating-actions-panel');

            expect(floatingPanel).toHaveClass('opacity-20');
            expect(floatingPanel).toHaveClass('group-hover:opacity-100');
            expect(floatingPanel).toHaveClass('hover:opacity-100');
            expect(floatingPanel).toHaveClass('focus-within:opacity-100');
            expect(floatingPanel).toHaveClass('lg:opacity-100');
            expect(floatingPanel.className).toContain('[@media(hover:none)]:opacity-100');
        });

        it('keeps actions compact and preserves form submit semantics', async () => {
            await renderDataCiteForm();

            const draftButton = screen.getByTestId('save-draft-button');
            const previewButton = screen.getByTestId('show-lp-preview-button');
            const saveButton = screen.getByTestId('save-resource-button');
            const form = screen.getByTestId('editor-floating-actions').closest('form');

            for (const button of [draftButton, previewButton, saveButton]) {
                expect(button).toHaveClass('h-8');
                expect(button).toHaveClass('px-3');
                expect(button).toHaveClass('text-xs');
                expect(button).toHaveClass('sm:h-9');
                expect(button).toHaveClass('sm:px-4');
                expect(button).toHaveClass('sm:text-sm');
                expect(button.closest('form')).toBe(form);
            }

            expect(saveButton).toHaveAttribute('type', 'submit');
        });

        it('only makes action tooltip wrappers tabbable while their disabled tooltip is available', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm();

            const draftButton = screen.getByTestId('save-draft-button');
            const previewButton = screen.getByTestId('show-lp-preview-button');
            const saveButton = screen.getByTestId('save-resource-button');

            expect(draftButton.parentElement).toHaveAttribute('tabindex', '0');
            expect(previewButton.parentElement).toHaveAttribute('tabindex', '0');
            expect(saveButton).toBeEnabled();
            expect(saveButton.parentElement).not.toHaveAttribute('tabindex');

            await user.click(screen.getByTestId('main-title-input'));
            await user.paste('Keyboard Friendly Dataset');

            expect(draftButton).toBeEnabled();
            expect(previewButton).toBeEnabled();
            expect(draftButton.parentElement).not.toHaveAttribute('tabindex');
            expect(previewButton.parentElement).not.toHaveAttribute('tabindex');
        });

        it('keeps the Save & Validate wrapper tabbable only for the legacy-keywords tooltip state', async () => {
            await renderDataCiteForm({
                initialTitles: [{ title: 'Legacy Keyword Dataset', titleType: 'main-title' }],
                initialGcmdKeywords: [
                    {
                        id: 'legacy-msl-keyword',
                        path: 'MSL > Legacy Keyword',
                        text: 'Legacy Keyword',
                        scheme: 'MSL',
                        isLegacy: 'true',
                    },
                ],
            });

            const saveButton = screen.getByTestId('save-resource-button');

            expect(saveButton).toBeDisabled();
            expect(saveButton.parentElement).toHaveAttribute('tabindex', '0');
        });
    });

    describe('Consolidated form section headers', () => {
        it('renders Resource Information as a permanently visible non-collapsible section', async () => {
            await renderDataCiteForm();

            const resourceSection = getResourceInfoSection();

            expect(screen.getAllByText('Resource Information')).toHaveLength(1);
            const resourceInfoHeading = within(resourceSection).getByRole('heading', { level: 3, name: /Resource Information/i });
            expect(resourceInfoHeading).toHaveAttribute('id', 'resource-info-heading');
            expect(resourceInfoHeading.querySelector('div, p')).toBeNull();
            expect(resourceInfoHeading).not.toHaveTextContent('Basic metadata about your dataset including identifiers and type.');
            expect(resourceSection).toHaveAttribute('aria-labelledby', 'resource-info-heading');
            expect(within(resourceSection).getByText('Resource Information')).toBeInTheDocument();
            expect(within(resourceSection).getByText('Basic metadata about your dataset including identifiers and type.')).toBeInTheDocument();
            expect(within(resourceSection).getByLabelText('Required')).toBeInTheDocument();
            expect(within(resourceSection).getByLabelText('Section incomplete or has errors')).toBeInTheDocument();
            expect(within(resourceSection).getByLabelText('DOI')).toBeVisible();
            expect(resourceSection.querySelector('[data-slot="accordion-trigger"]')).toBeNull();
            expect(resourceSection).not.toHaveAttribute('aria-expanded');

            const helpButton = screen.getByRole('button', { name: /Help for Resource Information/i });
            expect(helpButton.closest('[data-slot="accordion-trigger"]')).toBeNull();
        });

        it('marks Resource Information complete without a language selection', async () => {
            await renderDataCiteForm({
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Dataset without language metadata', titleType: 'main-title' }],
                availableCommunities,
                initialCommunityId: 1,
            });

            const resourceSection = getResourceInfoSection();

            expect(within(resourceSection).getByLabelText('Section complete')).toBeInTheDocument();
            expect(within(resourceSection).queryByLabelText('Section incomplete or has errors')).not.toBeInTheDocument();
            expect(within(resourceSection).getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
        });

        it('reports Resource Information as incomplete while a title is too long', async () => {
            await renderDataCiteForm({
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'x'.repeat(256), titleType: 'main-title' }],
                availableCommunities,
                initialCommunityId: 1,
            });

            const resourceSection = getResourceInfoSection();
            expect(within(resourceSection).getByLabelText('Section incomplete or has errors')).toBeInTheDocument();

            fireEvent.change(within(resourceSection).getByTestId('main-title-input'), { target: { value: 'x'.repeat(255) } });
            expect(await within(resourceSection).findByLabelText('Section complete')).toBeInTheDocument();
        });

        it('keeps counters and status indicators in accordion triggers without duplicate content headings', async () => {
            await renderDataCiteForm();

            const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
            const authorsTrigger = getAccordionTrigger(/Authors/i);
            const contributorsTrigger = getAccordionTrigger(/Contributors/i);

            expect(screen.getAllByText('Licenses and Rights')).toHaveLength(1);
            expect(within(licensesTrigger).getByText('Specify usage rights and restrictions for your dataset.')).toBeInTheDocument();
            expect(within(licensesTrigger).getByText('(1)')).toBeInTheDocument();
            expect(within(licensesTrigger).getByLabelText('Required')).toBeInTheDocument();
            expect(within(licensesTrigger).getByLabelText('Section incomplete or has errors')).toBeInTheDocument();

            expect(screen.getAllByText('Authors')).toHaveLength(1);
            expect(within(authorsTrigger).getByText('(0)')).toBeInTheDocument();
            expect(within(authorsTrigger).getByLabelText('Required')).toBeInTheDocument();

            expect(screen.getAllByText('Contributors')).toHaveLength(1);
            expect(within(contributorsTrigger).getByText('(0)')).toBeInTheDocument();
            expect(within(contributorsTrigger).getByLabelText('Optional section')).toBeInTheDocument();
        });

        it('reports Related Work as incomplete while an imported entry has no type', async () => {
            await renderDataCiteForm({
                initialRelatedWorks: [
                    { identifier: '10.1234/typed', identifier_type: 'DOI', relation_type: 'Cites', citation_label: 'Typed' },
                    { identifier: 'hdl:20.500.12345/abc', identifier_type: '', relation_type: 'References', citation_label: 'Untyped' },
                ],
            });
            const trigger = screen.getByTestId('related-work-accordion-trigger');
            expect(within(trigger).getByLabelText('Section incomplete or has errors')).toBeInTheDocument();
        });

        it('reports Contributors as incomplete until a contact person has an email address', async () => {
            await renderDataCiteForm({
                initialContributors: [{ type: 'person', firstName: 'Ada', lastName: 'Lovelace', roles: ['ContactPerson'] }],
            });
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureContributorsOpen(user);
            const trigger = getAccordionTrigger(/Contributors/i);
            const emailInput = within(screen.getByRole('region', { name: 'Contributor 1' })).getByRole('textbox', { name: /^Email/ });
            expect(within(trigger).getByLabelText('Section incomplete or has errors')).toBeInTheDocument();

            fireEvent.change(emailInput, { target: { value: 'ada@example.org' } });
            expect(await within(trigger).findByLabelText('Section complete')).toBeInTheDocument();

            fireEvent.change(emailInput, { target: { value: '' } });
            expect(await within(trigger).findByLabelText('Section incomplete or has errors')).toBeInTheDocument();
        });

        it('reports Contributors as incomplete while a contact person has neither a name nor an email address', async () => {
            await renderDataCiteForm({ initialContributors: [{ type: 'person', roles: ['Contact Person'] }] });

            expect(within(getAccordionTrigger(/Contributors/i)).getByLabelText('Section incomplete or has errors')).toBeInTheDocument();
        });

        it.each([
            ['a person without the Contact Person role', { type: 'person', lastName: 'Lovelace', roles: ['Researcher'] }],
            ['an institution, which has no email field', { type: 'institution', institutionName: 'Example Institute', roles: ['ContactPerson'] }],
        ] as const)('does not require an email address for %s', async (_description, contributor) => {
            await renderDataCiteForm({ initialContributors: [{ ...contributor, roles: [...contributor.roles] }] });

            expect(within(getAccordionTrigger(/Contributors/i)).getByLabelText('Section complete')).toBeInTheDocument();
        });

        it('keeps help actions outside accordion trigger buttons', async () => {
            await renderDataCiteForm();

            const resourceSection = getResourceInfoSection();
            const resourceHelp = screen.getByRole('button', { name: /Help for Resource Information/i });
            const licenseHelp = screen.getByRole('button', { name: /Help for Licenses and Rights/i });

            expect(resourceSection.querySelector('[data-slot="accordion-trigger"]')).toBeNull();
            expect(resourceHelp.closest('[data-slot="accordion-trigger"]')).toBeNull();
            expect(licenseHelp.closest('[data-slot="accordion-trigger"]')).toBeNull();
        });
    });

    describe('Accordion bulk controls', () => {
        // Used Instruments shows while the PID4INST availability is checked.
        const waitForUsedInstrumentsHidden = () =>
            waitFor(() => {
                expect(screen.queryByTestId('used-instruments-section')).not.toBeInTheDocument();
            });

        it('renders collapse-all actions next to visible field group triggers and hides expand-all while all are open', async () => {
            await renderDataCiteForm();

            await waitFor(() => {
                expect(screen.getAllByTestId('collapse-all-field-groups').length).toBeGreaterThanOrEqual(12);
            });

            expect(screen.queryAllByTestId('expand-all-field-groups')).toHaveLength(0);

            const firstCollapseAllButton = screen.getAllByRole('button', { name: /Collapse all field groups/i })[0];
            expect(firstCollapseAllButton).not.toHaveAttribute('data-slot', 'accordion-trigger');
            expect(firstCollapseAllButton.closest('[data-slot="accordion-trigger"]')).toBeNull();
        });

        it('ignores a legacy saved resource-info preference while keeping the static section visible', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: ['resource-info'],
                curationAccordionRevision: null,
            });

            await renderDataCiteForm();

            expect(getResourceInfoSection()).toBeVisible();
            expect(within(getResourceInfoSection()).getByLabelText('DOI')).toBeVisible();
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            expect(screen.getAllByRole('button', { name: /Expand all field groups/i }).length).toBeGreaterThan(0);
            expect(mockApi.put).not.toHaveBeenCalled();
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('collapses every visible field group and persists an empty open item list', async () => {
            await renderDataCiteForm();
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await user.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);

            expect(getResourceInfoSection()).toBeVisible();
            expect(within(getResourceInfoSection()).getByLabelText('DOI')).toBeVisible();
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            expect(getAccordionTrigger(/Funding References/i)).toHaveAttribute('aria-expanded', 'false');
            expect(screen.queryAllByTestId('collapse-all-field-groups')).toHaveLength(0);
            expect(screen.getAllByTestId('expand-all-field-groups').length).toBeGreaterThanOrEqual(12);
            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith('/settings/curation-accordion', {
                    open_items: [],
                    revision: expect.any(Number),
                });
            });
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('preserves hidden conditional field groups when collapsing all visible field groups', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: ['resource-info', 'authors', 'funding-references', 'used-instruments'],
                curationAccordionRevision: null,
            });
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();

                if (url.includes('/api/v1/vocabularies/pid-availability')) {
                    return Promise.resolve(createJsonResponse({ pid4inst: { available: false } }));
                }

                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm();
            await waitForUsedInstrumentsHidden();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);

            expect(getResourceInfoSection()).toBeVisible();
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            expect(getAccordionTrigger(/Funding References/i)).toHaveAttribute('aria-expanded', 'false');
            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith('/settings/curation-accordion', {
                    open_items: ['used-instruments'],
                    revision: expect.any(Number),
                });
            });
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('expands every visible field group from a saved collapsed preference', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: [],
                curationAccordionRevision: null,
            });
            await renderDataCiteForm();
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            expect(getResourceInfoSection()).toBeVisible();
            expect(within(getResourceInfoSection()).getByLabelText('DOI')).toBeVisible();

            await user.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);

            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'true');
            expect(getAccordionTrigger(/Funding References/i)).toHaveAttribute('aria-expanded', 'true');
            expect(screen.queryAllByTestId('expand-all-field-groups')).toHaveLength(0);
            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    '/settings/curation-accordion',
                    expect.objectContaining({
                        open_items: expect.arrayContaining(['authors', 'funding-references']),
                        revision: expect.any(Number),
                    }),
                );
            });
            const payload = mockApi.put.mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.open_items).not.toContain('resource-info');
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('preserves hidden conditional field groups when expanding all visible field groups', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: ['used-instruments'],
                curationAccordionRevision: null,
            });
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();

                if (url.includes('/api/v1/vocabularies/pid-availability')) {
                    return Promise.resolve(createJsonResponse({ pid4inst: { available: false } }));
                }

                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm();
            await waitForUsedInstrumentsHidden();

            fireEvent.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);

            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'true');
            expect(getAccordionTrigger(/Funding References/i)).toHaveAttribute('aria-expanded', 'true');
            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledTimes(1);
            });
            const payload = mockApi.put.mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.open_items).toEqual(expect.arrayContaining(['authors', 'funding-references', 'used-instruments']));
            expect(payload.open_items).not.toContain('resource-info');
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('does not include hidden conditional field groups when expanding all', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: [],
                curationAccordionRevision: null,
            });
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();

                if (url.includes('/api/v1/vocabularies/pid-availability')) {
                    return Promise.resolve(createJsonResponse({ pid4inst: { available: false } }));
                }

                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm();
            await waitForUsedInstrumentsHidden();
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await user.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledTimes(1);
            });
            const payload = mockApi.put.mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.open_items).not.toContain('msl-laboratories');
            expect(payload.open_items).not.toContain('used-instruments');
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('preserves hidden conditional field groups when toggling a visible field group', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: ['authors', 'used-instruments'],
                curationAccordionRevision: null,
            });
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();

                if (url.includes('/api/v1/vocabularies/pid-availability')) {
                    return Promise.resolve(createJsonResponse({ pid4inst: { available: false } }));
                }

                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm();
            await waitForUsedInstrumentsHidden();
            vi.useFakeTimers();

            try {
                fireEvent.click(getAccordionTrigger(/Authors/i));
                await advanceAccordionPreferenceDebounce();
            } finally {
                vi.useRealTimers();
            }

            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            expect(getResourceInfoSection()).toBeVisible();
            const payload = mockApi.put.mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.open_items).toContain('used-instruments');
            expect(payload.open_items).not.toContain('authors');
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('debounces rapid individual toggles and persists only the latest complete state', async () => {
            await renderDataCiteForm();
            vi.useFakeTimers();

            try {
                fireEvent.click(getAccordionTrigger(/Authors/i));
                fireEvent.click(getAccordionTrigger(/Contributors/i));

                expect(mockApi.put).not.toHaveBeenCalled();
                await advanceAccordionPreferenceDebounce();

                expect(mockApi.put).toHaveBeenCalledTimes(1);
                const payload = mockApi.put.mock.calls[0][1] as CurationAccordionPreferencePayload;
                expect(payload.open_items).not.toContain('authors');
                expect(payload.open_items).not.toContain('contributors');
                expect(payload.open_items).toContain('funding-references');
                expect(mockRouterPut).not.toHaveBeenCalled();
            } finally {
                vi.useRealTimers();
            }
        });

        it('cancels the pending accordion preference save when the editor unmounts', async () => {
            const view = await renderDataCiteForm();
            vi.useFakeTimers();
            try {
                const authors = getAccordionTrigger(/Authors/i);
                const previousState = authors.getAttribute('aria-expanded');
                fireEvent.click(authors);
                expect(authors.getAttribute('aria-expanded')).not.toBe(previousState);
                view.unmount();
                await advanceAccordionPreferenceDebounce();
                expect(mockApi.put).not.toHaveBeenCalled();
            } finally {
                vi.useRealTimers();
            }
        });

        it('seeds preference revisions from the latest server revision', async () => {
            const serverRevision = 4_000_000_000_000_000;
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: null,
                curationAccordionRevision: serverRevision,
            });
            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledTimes(1);
            });
            const payload = mockApi.put.mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.revision).toBe(serverRevision + 1);
        });

        it('resynchronizes future preference revisions returned by the server', async () => {
            const serverRevision = 4_000_000_000_000_000;
            mockApi.put.mockResolvedValueOnce(
                new Response(null, { headers: { 'x-curation-accordion-revision': String(serverRevision) } }) as Awaited<
                    ReturnType<typeof mockApi.put>
                >,
            );
            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);
            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledTimes(1);
            });
            await act(async () => {
                await Promise.resolve();
            });

            fireEvent.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);
            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledTimes(2);
            });
            const payload = mockApi.put.mock.calls[1][1] as CurationAccordionPreferencePayload;
            expect(payload.revision).toBe(serverRevision + 1);
        });

        it('serializes immediate preference writes so the newest state is persisted last', async () => {
            const firstRequest = createDeferred<unknown>();
            mockApi.put.mockReturnValueOnce(firstRequest.promise as ReturnType<typeof mockApi.put>);
            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);
            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledTimes(1);
            });

            fireEvent.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);
            expect(mockApi.put).toHaveBeenCalledTimes(1);

            firstRequest.resolve({});

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledTimes(2);
            });
            const firstPayload = mockApi.put.mock.calls[0][1] as CurationAccordionPreferencePayload;
            const secondPayload = mockApi.put.mock.calls[1][1] as CurationAccordionPreferencePayload;
            expect(firstPayload.open_items).not.toContain('authors');
            expect(firstPayload.open_items).not.toContain('funding-references');
            expect(secondPayload.open_items).toEqual(expect.arrayContaining(['authors', 'funding-references']));
            expect(secondPayload.revision).toBeGreaterThan(firstPayload.revision);
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('keeps the local accordion state and reports background persistence failures', async () => {
            const feedbackErrorSpy = vi.spyOn(feedback, 'error');
            mockApi.put.mockRejectedValueOnce(new Error('Network error'));
            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);

            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            await waitFor(() => {
                expect(feedbackErrorSpy).toHaveBeenCalledWith('Failed to save the form group display preference.');
            });
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');

            fireEvent.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);
            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledTimes(2);
            });
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'true');
            expect(mockRouterPut).not.toHaveBeenCalled();
            feedbackErrorSpy.mockRestore();
        });
    });

    it('uses complete responsive resource information rows and keeps long selected community badges wrapped', async () => {
        const longCommunityName = 'DEKORP - German Continental Seismic Reflection Program';

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                availableCommunities={[{ id: 1, name: longCommunityName }]}
                initialCommunityId={1}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(screen.getByTestId('resource-information-fields-grid')).toHaveClass('grid', 'gap-4', 'md:grid-cols-12', '2xl:grid-cols-14');

        const fieldSpans = [
            { field: screen.getByLabelText('DOI').parentElement, medium: 4, wide: 3 },
            { field: screen.getByLabelText('Year', { exact: false }).parentElement, medium: 2, wide: 1 },
            { field: screen.getByTestId('resource-type-select').parentElement, medium: 3, wide: 2 },
            { field: screen.getByTestId('access-level-select').parentElement, medium: 3, wide: 2 },
            { field: screen.getByTestId('community-select').parentElement, medium: 6, wide: 3 },
            { field: screen.getByLabelText('Version').parentElement, medium: 2, wide: 1 },
            { field: screen.getByTestId('language-select').parentElement, medium: 4, wide: 2 },
        ];

        for (const { field, medium, wide } of fieldSpans) {
            expect(field).toHaveClass(`md:col-span-${medium}`, `2xl:col-span-${wide}`);
        }

        expect(fieldSpans.slice(0, 4).reduce((sum, { medium }) => sum + medium, 0)).toBe(12);
        expect(fieldSpans.slice(4).reduce((sum, { medium }) => sum + medium, 0)).toBe(12);
        expect(fieldSpans.reduce((sum, { wide }) => sum + wide, 0)).toBe(14);

        const resourceTypeField = screen.getByTestId('resource-type-select').parentElement;
        const accessLevelField = screen.getByTestId('access-level-select').parentElement;
        const communityField = screen.getByTestId('community-select').parentElement;
        const versionField = screen.getByLabelText('Version').parentElement;
        const languageField = screen.getByTestId('language-select').parentElement;
        expect(resourceTypeField).toHaveClass('min-w-0');
        expect(accessLevelField).toHaveClass('min-w-0');
        expect(communityField).toHaveClass('min-w-0');
        expect(versionField).toHaveClass('min-w-0');
        expect(languageField).toHaveClass('min-w-0');

        const selectedCommunity = screen.getByText(longCommunityName);
        expect(selectedCommunity).toHaveClass('whitespace-normal');
        expect(selectedCommunity).toHaveClass('wrap-break-word');
    });
});
