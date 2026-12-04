import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { act, fireEvent, render, screen, waitFor, within } from '@tests/vitest/utils/render';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SidebarProvider } from '@/components/ui/sidebar';
import type { FeedbackTechnicalSnapshot } from '@/types/feedback';

const mocks = vi.hoisted(() => ({
    createPreview: vi.fn((file: File) => `blob:feedback/${file.name}`),
    post: vi.fn(),
    revokePreview: vi.fn(),
    snapshot: vi.fn(),
    toastSuccess: vi.fn(),
}));

vi.mock('@inertiajs/react', () => ({
    usePage: () => ({
        props: {
            auth: {
                user: {
                    id: 17,
                    name: 'Jane Curator',
                    email: 'jane@example.org',
                    role: 'curator',
                },
            },
        },
    }),
}));

vi.mock('axios', () => ({
    default: {
        isAxiosError: (error: unknown) => typeof error === 'object' && error !== null && 'isAxiosError' in error,
        post: mocks.post,
    },
}));

vi.mock('sonner', () => ({
    toast: { success: mocks.toastSuccess },
}));

vi.mock('@/lib/feedback-diagnostics', () => ({
    createFeedbackTechnicalSnapshot: mocks.snapshot,
}));

import { ResourceFeedbackButton, UserFeedbackDialog } from '@/components/user-feedback-dialog';

const technicalSnapshot: FeedbackTechnicalSnapshot = {
    page: { path: '/resources', title: 'Resources — ERNIE' },
    environment: {
        appearance: 'system',
        resolved_theme: 'dark',
        viewport_width: 1440,
        viewport_height: 900,
        device_pixel_ratio: 2,
        locale: 'en-GB',
        timezone: 'Europe/Berlin',
    },
    diagnostics: [
        { type: 'navigation', occurred_at: '2026-09-02T12:00:00.000Z', path: '/resources' },
        {
            type: 'http_error',
            occurred_at: '2026-09-02T12:01:00.000Z',
            method: 'GET',
            path: '/resource-inventory',
            status: 503,
            message: 'HTTP request failed (503)',
        },
    ],
};

function renderDialog(resourceId?: number | string) {
    const sidebar = (id?: number | string) => (
        <SidebarProvider defaultOpen>
            <UserFeedbackDialog resourceId={id} />
        </SidebarProvider>
    );
    const view = render(sidebar(resourceId));

    return { changeResource: (id?: number | string) => view.rerender(sidebar(id)), unmount: view.unmount };
}

async function openDialog() {
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: /give feedback/i });
    await user.click(trigger);
    return { dialog: screen.getByRole('dialog'), trigger, user };
}

async function completeValidForm(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('radio', { name: /idea/i }));
    await user.type(screen.getByRole('textbox', { name: /your feedback/i }), 'Please keep the new resource filters after navigating back.');
}

describe('UserFeedbackDialog', () => {
    beforeEach(() => {
        vi.stubGlobal(
            'URL',
            class extends URL {
                static override createObjectURL = mocks.createPreview;
                static override revokeObjectURL = mocks.revokePreview;
            },
        );
        mocks.snapshot.mockReturnValue(structuredClone(technicalSnapshot));
        mocks.post.mockResolvedValue({ data: { message: 'Feedback submitted.', feedback_id: 'feedback-id' } });
    });

    afterEach(() => vi.unstubAllGlobals());

    it('offers a quiet, accessible sidebar action and explains the feedback flow', async () => {
        renderDialog();
        const { dialog } = await openDialog();

        expect(within(dialog).getByRole('heading', { name: 'Give feedback' })).toBeInTheDocument();
        expect(within(dialog).getByText(/usually takes less than a minute/i)).toBeInTheDocument();
        expect(within(dialog).getAllByRole('radio')).toHaveLength(4);
        expect(within(dialog).getByRole('radio', { name: /problem/i })).not.toBeChecked();
        expect(within(dialog).getByRole('radio', { name: /idea/i })).not.toBeChecked();
        expect(within(dialog).getByRole('radio', { name: /praise/i })).not.toBeChecked();
        expect(within(dialog).getByRole('radio', { name: /other/i })).not.toBeChecked();
        expect(within(dialog).getByText('Jane Curator')).toBeInTheDocument();
        expect(within(dialog).getByText('jane@example.org')).toBeInTheDocument();
        expect(within(dialog).getByText(/emailed to all active ERNIE administrators/i)).toBeInTheDocument();
        expect(within(dialog).getByRole('link', { name: /data privacy protection/i })).toHaveAttribute(
            'href',
            'https://gfz-data-services.gfz.de/about-us/data-protection',
        );
        expect(mocks.snapshot).toHaveBeenCalledOnce();
        expect(mocks.snapshot).toHaveBeenCalledWith(17);
    });

    it('shows exactly the technical snapshot that will be submitted', async () => {
        renderDialog();
        const { user } = await openDialog();

        expect(screen.queryByText('/resource-inventory')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /technical details included/i }));

        expect(screen.getByText('Resources — ERNIE')).toBeInTheDocument();
        expect(screen.getByText('/resources')).toBeInTheDocument();
        expect(screen.getByText('system (resolved: dark)')).toBeInTheDocument();
        expect(screen.getByText(/1440 × 900 CSS px · DPR 2/)).toBeInTheDocument();
        expect(screen.getByText('en-GB · Europe/Berlin')).toBeInTheDocument();
        expect(screen.getByText('GET /resource-inventory · HTTP 503')).toBeInTheDocument();
        expect(screen.getByText(/2 recent events/)).toBeInTheDocument();
        expect(screen.queryByText('Resource database ID')).not.toBeInTheDocument();
    });

    it('sends the resource shown at opening and reloads the context on the next report', async () => {
        const { changeResource } = renderDialog('41');
        const { user } = await openDialog();
        await completeValidForm(user);
        await user.click(screen.getByRole('button', { name: /technical details included/i }));
        expect(screen.getByText('Resource database ID').nextElementSibling).toHaveTextContent('41');

        changeResource(52);
        await user.click(screen.getByRole('button', { name: 'Send feedback' }));
        expect(mocks.post).toHaveBeenLastCalledWith('/feedback', expect.objectContaining({ page: { ...technicalSnapshot.page, resource_id: 41 } }));

        await user.click(screen.getByRole('button', { name: 'Give feedback' }));
        await user.click(screen.getByRole('button', { name: /technical details included/i }));
        expect(screen.getByText('Resource database ID').nextElementSibling).toHaveTextContent('52');
    });

    it('combines file selection and clipboard images in the same multipart report', async () => {
        renderDialog(42);
        const { user } = await openDialog();
        await completeValidForm(user);
        const first = new File([new Uint8Array(2_000_000)], 'first.png', { type: 'image/png' });
        const second = new File([new Uint8Array(2_000_000)], 'second.jpg', { type: 'image/jpeg' });
        const third = new File([new Uint8Array(1_000_000)], 'clipboard.png', { type: 'image/png' });

        await user.upload(screen.getByLabelText('Screenshot files'), [first, second]);
        const textbox = screen.getByRole('textbox', { name: /your feedback/i });
        fireEvent.paste(textbox, { clipboardData: { files: [third] } });
        expect(within(screen.getByRole('list', { name: 'Attached screenshots' })).getAllByRole('listitem')).toHaveLength(3);
        expect(textbox).toHaveValue('Please keep the new resource filters after navigating back.');

        await user.click(screen.getByRole('button', { name: 'Send feedback' }));

        const [endpoint, body] = mocks.post.mock.lastCall as [string, FormData];
        expect(endpoint).toBe('/feedback');
        expect(body).toBeInstanceOf(FormData);
        expect(JSON.parse(String(body.get('feedback')))).toEqual({
            ...technicalSnapshot,
            page: { ...technicalSnapshot.page, resource_id: 42 },
            category: 'idea',
            message: 'Please keep the new resource filters after navigating back.',
        });
        expect(body.getAll('screenshots[]')).toEqual([first, second, third]);

        await user.click(screen.getByRole('button', { name: 'Give feedback' }));
        expect(screen.queryByRole('list', { name: 'Attached screenshots' })).not.toBeInTheDocument();
        expect(mocks.revokePreview).toHaveBeenCalledWith('blob:feedback/clipboard.png');
    });

    it('keeps ordinary text paste and supports keyboard removal of screenshots', async () => {
        const { unmount } = renderDialog();
        const { user } = await openDialog();
        const textbox = screen.getByRole('textbox', { name: /your feedback/i });
        await user.click(textbox);
        await user.paste('Some plain text for the report.');
        expect(textbox).toHaveValue('Some plain text for the report.');

        const png = new File(['image'], 'first.png', { type: 'image/png' });
        await user.upload(screen.getByLabelText('Screenshot files'), png);
        const remove = screen.getByRole('button', { name: 'Remove screenshot 1, first.png' });
        remove.focus();
        await user.keyboard('{Enter}');
        expect(screen.getByRole('button', { name: 'Attach screenshots' })).toHaveFocus();
        expect(screen.queryByText('first.png')).not.toBeInTheDocument();
        expect(mocks.revokePreview).toHaveBeenCalledWith('blob:feedback/first.png');

        await user.upload(screen.getByLabelText('Screenshot files'), png);
        expect(screen.getByText('first.png')).toBeInTheDocument();
        unmount();
        expect(mocks.revokePreview).toHaveBeenCalledTimes(2);
    });

    it('can read a pasted image from the clipboard item list', async () => {
        renderDialog();
        await openDialog();
        const file = new File(['image'], 'clipboard.png', { type: 'image/png' });
        fireEvent.paste(screen.getByRole('textbox', { name: /your feedback/i }), {
            clipboardData: {
                files: [],
                items: [{ kind: 'string' }, { kind: 'file', getAsFile: () => file }, { kind: 'file', getAsFile: () => null }],
            },
        });
        expect(within(screen.getByRole('list', { name: 'Attached screenshots' })).getByText(file.name)).toBeInTheDocument();
    });

    it('rejects invalid additions while retaining valid attachments and the text draft', async () => {
        renderDialog();
        const { user } = await openDialog();
        await completeValidForm(user);
        const input = screen.getByLabelText('Screenshot files');
        const textbox = screen.getByRole('textbox', { name: /your feedback/i });
        const small = new File(['x'], 'accepted.png', { type: 'image/png' });
        await user.upload(input, small);

        const gif = new File(['GIF'], 'bad.gif', { type: 'image/gif' });
        fireEvent.paste(textbox, { clipboardData: { files: [gif] } });
        expect(screen.getByRole('alert')).toHaveTextContent('Choose a PNG or JPEG screenshot.');

        const overLimit = new File([new Uint8Array(5_000_000)], 'over-limit.png', { type: 'image/png' });
        await user.upload(input, overLimit);
        expect(screen.getByRole('alert')).toHaveTextContent('Screenshots must not exceed 5 MB in total.');

        fireEvent.paste(textbox, { clipboardData: { files: [small, small, small] } });
        expect(screen.getByRole('alert')).toHaveTextContent('You can attach up to three screenshots.');
        expect(within(screen.getByRole('list', { name: 'Attached screenshots' })).getAllByRole('listitem')).toHaveLength(1);
        expect(screen.getByRole('textbox', { name: /your feedback/i })).toHaveValue('Please keep the new resource filters after navigating back.');
    });

    it.each([
        { status: 422, data: { errors: { 'screenshots.0': ['The screenshot is not an image.'] } }, message: 'The screenshot is not an image.' },
        { status: 413, data: {}, message: 'The upload is too large. Remove a screenshot and try again.' },
    ])('keeps attachments for correction after an upload error ($status)', async ({ status, data, message }) => {
        mocks.post.mockRejectedValueOnce({ isAxiosError: true, response: { status, data } });
        renderDialog();
        const { user } = await openDialog();
        await completeValidForm(user);
        await user.upload(screen.getByLabelText('Screenshot files'), new File(['x'], 'error.png', { type: 'image/png' }));
        await user.click(screen.getByRole('button', { name: 'Send feedback' }));

        expect(await screen.findByText(message)).toHaveAttribute('role', 'alert');
        await waitFor(() => expect(screen.getByRole('button', { name: 'Attach screenshots' })).toHaveFocus());
        expect(screen.getByText('error.png')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        await user.click(screen.getByRole('button', { name: 'Give feedback' }));
        expect(screen.getByText('error.png')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Remove screenshot 1, error.png' }));
        await user.click(screen.getByRole('button', { name: 'Send feedback' }));
        expect(mocks.post).toHaveBeenLastCalledWith('/feedback', expect.objectContaining({ category: 'idea' }));
    });

    it('returns to the resource dialog without submitting its surrounding form', async () => {
        const submitParent = vi.fn((event: React.FormEvent) => event.preventDefault());
        render(
            <Dialog open>
                <DialogContent>
                    <DialogTitle>Update metadata</DialogTitle>
                    <DialogDescription>Review the saved resource before updating.</DialogDescription>
                    <form onSubmit={submitParent}>
                        <label htmlFor="saved-title">Title</label>
                        <input id="saved-title" defaultValue="Unsaved title" />
                        <ResourceFeedbackButton resourceId={42} />
                    </form>
                </DialogContent>
            </Dialog>,
        );
        const { trigger, user } = await openDialog();
        await completeValidForm(user);
        await user.click(screen.getByRole('button', { name: 'Send feedback' }));

        expect(submitParent).not.toHaveBeenCalled();
        expect(mocks.post).toHaveBeenCalledWith('/feedback', expect.objectContaining({ page: { ...technicalSnapshot.page, resource_id: 42 } }));
        expect(screen.getByRole('dialog')).toHaveAccessibleName('Update metadata');
        expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Unsaved title');
        await waitFor(() => expect(trigger).toHaveFocus());
    });

    it('validates both required inputs and focuses the first invalid control', async () => {
        renderDialog();
        const { user } = await openDialog();

        await user.click(screen.getByRole('button', { name: /send feedback/i }));

        expect(screen.getByText('Choose what you would like to share.')).toHaveAttribute('role', 'alert');
        expect(screen.getByText('Enter at least 10 characters.')).toHaveAttribute('role', 'alert');
        await waitFor(() => expect(screen.getByRole('radio', { name: /problem/i })).toHaveFocus());

        await user.click(screen.getByRole('radio', { name: /problem/i }));
        await user.click(screen.getByRole('button', { name: /send feedback/i }));
        await waitFor(() => expect(screen.getByRole('textbox', { name: /your feedback/i })).toHaveFocus());
        expect(mocks.post).not.toHaveBeenCalled();
    });

    it('updates the character count and rejects more than 5,000 characters', async () => {
        renderDialog();
        const { user } = await openDialog();
        await user.click(screen.getByRole('radio', { name: /problem/i }));
        const textbox = screen.getByRole('textbox', { name: /your feedback/i });

        fireEvent.change(textbox, { target: { value: 'x'.repeat(5001) } });
        await user.click(screen.getByRole('button', { name: /send feedback/i }));

        expect(screen.getByText('5,001 / 5,000')).toBeInTheDocument();
        expect(screen.getByText('Feedback must not exceed 5,000 characters.')).toBeInTheDocument();
        expect(mocks.post).not.toHaveBeenCalled();
    });

    it('retains the unsent in-memory draft when closed and refreshes only the technical snapshot', async () => {
        renderDialog();
        const { user } = await openDialog();
        await completeValidForm(user);

        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await user.click(screen.getByRole('button', { name: /give feedback/i }));

        expect(screen.getByRole('radio', { name: /idea/i })).toBeChecked();
        expect(screen.getByRole('textbox', { name: /your feedback/i })).toHaveValue('Please keep the new resource filters after navigating back.');
        expect(mocks.snapshot).toHaveBeenCalledTimes(2);
        expect(window.sessionStorage.length).toBe(0);
    });

    it('submits the visible snapshot once, disables dismissal while pending, then clears the form', async () => {
        let resolveRequest: ((value: unknown) => void) | undefined;
        mocks.post.mockImplementationOnce(() => new Promise((resolve) => (resolveRequest = resolve)));
        renderDialog();
        const { user } = await openDialog();
        await completeValidForm(user);

        await user.click(screen.getByRole('button', { name: /send feedback/i }));
        expect(screen.getByRole('button', { name: /sending/i })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: /sending/i }));
        expect(mocks.post).toHaveBeenCalledOnce();
        expect(mocks.post).toHaveBeenCalledWith('/feedback', {
            category: 'idea',
            message: 'Please keep the new resource filters after navigating back.',
            ...technicalSnapshot,
        });

        await act(async () => resolveRequest?.({ data: { feedback_id: 'feedback-id' } }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Thanks — your feedback has been submitted.');

        await user.click(screen.getByRole('button', { name: /give feedback/i }));
        expect(screen.getByRole('textbox', { name: /your feedback/i })).toHaveValue('');
        expect(screen.getByRole('radio', { name: /idea/i })).not.toBeChecked();
    });

    it('keeps the draft and focuses a server-invalid field', async () => {
        mocks.post.mockRejectedValueOnce({
            isAxiosError: true,
            response: {
                status: 422,
                data: { message: 'The given data was invalid.', errors: { message: ['The feedback message contains invalid content.'] } },
            },
        });
        renderDialog();
        const { user } = await openDialog();
        await completeValidForm(user);

        await user.click(screen.getByRole('button', { name: /send feedback/i }));

        expect(await screen.findByText('The feedback message contains invalid content.')).toHaveAttribute('role', 'alert');
        expect(screen.getByRole('textbox', { name: /your feedback/i })).toHaveValue('Please keep the new resource filters after navigating back.');
        await waitFor(() => expect(screen.getByRole('textbox', { name: /your feedback/i })).toHaveFocus());
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it.each([
        [429, {}, 'You have submitted feedback several times. Please wait a few minutes and try again.'],
        [
            503,
            { message: 'Feedback cannot be submitted right now because no administrator is available.' },
            'Feedback cannot be submitted right now because no administrator is available.',
        ],
        [undefined, undefined, 'Feedback could not be submitted. Check your connection and try again.'],
    ])('keeps the form open after a %s submission failure', async (status, data, expected) => {
        mocks.post.mockRejectedValueOnce(status ? { isAxiosError: true, response: { status, data } } : new TypeError('Network error'));
        renderDialog();
        const { user } = await openDialog();
        await completeValidForm(user);

        await user.click(screen.getByRole('button', { name: /send feedback/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(expected);
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: /idea/i })).toBeChecked();
    });

    it('closes on Escape and restores focus to the sidebar trigger', async () => {
        renderDialog();
        const { trigger, user } = await openDialog();

        await user.keyboard('{Escape}');

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(trigger).toHaveFocus();
    });
});
