import userEvent from '@testing-library/user-event';
import { act, fireEvent, render, screen, waitFor } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ContactModal } from '@/pages/LandingPages/components/ContactModal';

// Mock fetch globally.
// Reassigned in beforeEach so it wins over MSW's global fetch hook
// (MSW is started in vitest.setup.ts beforeAll and would otherwise replace this stub).
const mockFetch = vi.fn();

describe('ContactModal', () => {
    const mockOnClose = vi.fn();

    const defaultContactPerson = {
        id: 1,
        name: 'Dr. John Smith',
        given_name: 'John',
        family_name: 'Smith',
        type: 'person',
        source: 'creator' as const,
        has_email: true,
    };

    const secondContactPerson = {
        id: 2,
        name: 'Dr. Jane Doe',
        given_name: 'Jane',
        family_name: 'Doe',
        type: 'person',
        source: 'creator' as const,
        has_email: true,
    };

    const defaultProps = {
        isOpen: true,
        onClose: mockOnClose,
        selectedPerson: defaultContactPerson,
        contactPersons: [defaultContactPerson, secondContactPerson],
        datasetTitle: 'Test Dataset 2024',
    };

    beforeEach(() => {
        // Reassign after MSW hook so the spy captures calls.
        global.fetch = mockFetch;
        // Setup CSRF meta tag
        document.head.innerHTML = '<meta name="csrf-token" content="test-csrf-token">';
        // Mock window.location
        Object.defineProperty(window, 'location', {
            value: { pathname: '/10.5880/test.2024.001/test-dataset' },
            writable: true,
        });
    });

    describe('rendering', () => {
        it('renders the modal when open', () => {
            render(<ContactModal {...defaultProps} />);

            expect(screen.getByRole('dialog')).toBeInTheDocument();
            expect(screen.getByText('Contact Request')).toBeInTheDocument();
        });

        it('does not render when closed', () => {
            render(<ContactModal {...defaultProps} isOpen={false} />);

            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        it('displays the dataset title in description', () => {
            render(<ContactModal {...defaultProps} />);

            expect(screen.getByText('Test Dataset 2024')).toBeInTheDocument();
        });
    });

    describe('form fields', () => {
        it('renders sender name input', () => {
            render(<ContactModal {...defaultProps} />);

            expect(screen.getByLabelText(/your name/i)).toBeInTheDocument();
        });

        it('renders sender email input', () => {
            render(<ContactModal {...defaultProps} />);

            expect(screen.getByLabelText(/your email/i)).toBeInTheDocument();
        });

        it('renders message textarea', () => {
            render(<ContactModal {...defaultProps} />);

            expect(screen.getByRole('textbox', { name: /message/i })).toBeInTheDocument();
        });

        it('renders copy to sender checkbox', () => {
            render(<ContactModal {...defaultProps} />);

            expect(screen.getByLabelText(/send me a copy/i)).toBeInTheDocument();
        });

        it('renders cancel and submit buttons', () => {
            render(<ContactModal {...defaultProps} />);

            expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /send message/i })).toBeInTheDocument();
        });
    });

    describe('recipient selection', () => {
        it('shows recipient selection when multiple contacts and person selected', () => {
            render(<ContactModal {...defaultProps} />);

            expect(screen.getByText(/dr\. john smith only/i)).toBeInTheDocument();
            expect(screen.getByText(/all contact persons \(2\)/i)).toBeInTheDocument();
        });

        it('shows single recipient when only one contact person', () => {
            render(<ContactModal {...defaultProps} contactPersons={[defaultContactPerson]} selectedPerson={defaultContactPerson} />);

            expect(screen.getByText(/to:/i)).toBeInTheDocument();
            expect(screen.getByText('Dr. John Smith')).toBeInTheDocument();
        });

        it('shows "all" recipient when selectedPerson is null', () => {
            render(<ContactModal {...defaultProps} selectedPerson={null} />);

            expect(screen.getByText(/all contact persons \(2\)/i)).toBeInTheDocument();
        });

        it('shows the data publication team and all contacts for a data request', () => {
            render(<ContactModal {...defaultProps} recipientPolicy="all-contacts-and-team" hasDataPublicationTeamRecipient />);

            expect(screen.getByText('Data publication team and all contact persons (2)')).toBeInTheDocument();
            expect(screen.queryByRole('radio')).not.toBeInTheDocument();
        });

        it('shows only the data publication team when a data request has no contacts', () => {
            render(
                <ContactModal
                    {...defaultProps}
                    selectedPerson={null}
                    contactPersons={[]}
                    recipientPolicy="all-contacts-and-team"
                    hasDataPublicationTeamRecipient
                />,
            );

            expect(screen.getByText('Data publication team')).toBeInTheDocument();
            expect(screen.queryByText(/all contact persons \(0\)/i)).not.toBeInTheDocument();
        });

        it('shows only contact persons when the data publication team is unavailable', () => {
            render(<ContactModal {...defaultProps} recipientPolicy="all-contacts-and-team" />);

            expect(screen.getByText('All contact persons (2)')).toBeInTheDocument();
            expect(screen.queryByText(/data publication team/i)).not.toBeInTheDocument();
        });
    });

    describe('form input', () => {
        it('allows typing in name field', async () => {
            const user = userEvent.setup();
            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');

            expect(screen.getByLabelText(/your name/i)).toHaveValue('Test User');
        });

        it('allows typing in email field', async () => {
            const user = userEvent.setup();
            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');

            expect(screen.getByLabelText(/your email/i)).toHaveValue('test@example.com');
        });

        it('allows typing in message field', async () => {
            const user = userEvent.setup();
            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a test message');

            expect(screen.getByRole('textbox', { name: /message/i })).toHaveValue('This is a test message');
        });

        it('allows toggling copy to sender checkbox', async () => {
            const user = userEvent.setup();
            render(<ContactModal {...defaultProps} />);

            const checkbox = screen.getByLabelText(/send me a copy/i);
            expect(checkbox).not.toBeChecked();

            await user.click(checkbox);

            expect(checkbox).toBeChecked();
        });

        it('allows switching recipient selection', async () => {
            const user = userEvent.setup();
            render(<ContactModal {...defaultProps} />);

            const allRadio = screen.getByRole('radio', { name: /all contact persons/i });
            await user.click(allRadio);

            expect(allRadio).toBeChecked();
        });
    });

    describe('validation', () => {
        it('shows error when name is only whitespace', async () => {
            const user = userEvent.setup();
            render(<ContactModal {...defaultProps} />);

            // Use whitespace-only to bypass HTML5 required but trigger JS validation
            await user.type(screen.getByLabelText(/your name/i), '   ');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a test message for the form');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            expect(screen.getByText('Please enter your name.')).toBeInTheDocument();
        });

        it('marks empty required fields after submission and rejects a malformed email address', async () => {
            const user = userEvent.setup();
            render(<ContactModal {...defaultProps} />);

            const email = screen.getByRole<HTMLInputElement>('textbox', { name: /your email/i });
            const fields = [screen.getByRole('textbox', { name: /your name/i }), email, screen.getByRole('textbox', { name: /^message/i })];
            for (const field of fields) {
                expect(field).toBeRequired();
                expect(field.matches(':user-invalid')).toBe(false);
            }

            await user.click(screen.getByRole('button', { name: /send message/i }));
            for (const field of fields) {
                expect(field.matches(':user-invalid')).toBe(true);
            }
            await user.type(email, 'invalid');
            expect(email.validity.typeMismatch).toBe(true);
            await user.type(email, '@example.org');
            expect(email).toBeValid();
            expect(mockFetch).not.toHaveBeenCalled();
        });

        it('shows error when message is too short', async () => {
            const user = userEvent.setup();
            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'Short');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            expect(screen.getByText('Please enter a message (at least 10 characters).')).toBeInTheDocument();
        });
    });

    describe('form submission', () => {
        it('sends form data to correct endpoint', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                expect(mockFetch).toHaveBeenCalledWith(
                    '/10.5880/test.2024.001/test-dataset/contact',
                    expect.objectContaining({
                        method: 'POST',
                        headers: expect.objectContaining({
                            'Content-Type': 'application/json',
                            'X-CSRF-TOKEN': 'test-csrf-token',
                        }),
                    }),
                );
            });
        });

        it('sends session preview form data to the preview contact endpoint', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });
            Object.defineProperty(window, 'location', {
                value: { pathname: '/resources/42/landing-page/preview' },
                writable: true,
            });

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Preview User');
            await user.type(screen.getByLabelText(/your email/i), 'preview@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid preview request.');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                expect(mockFetch).toHaveBeenCalledWith('/resources/42/landing-page/preview/contact', expect.objectContaining({ method: 'POST' }));
            });
        });

        it('shows loading state while submitting', async () => {
            const user = userEvent.setup();
            mockFetch.mockImplementation(() => new Promise(() => {})); // Never resolves

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            expect(screen.getByText(/sending\.\.\./i)).toBeInTheDocument();
        });

        it('disables form fields while submitting', async () => {
            const user = userEvent.setup();
            mockFetch.mockImplementation(() => new Promise(() => {}));

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            expect(screen.getByLabelText(/your name/i)).toBeDisabled();
            expect(screen.getByLabelText(/your email/i)).toBeDisabled();
            expect(screen.getByRole('textbox', { name: /message/i })).toBeDisabled();
        });

        it('shows success message after successful submission', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                expect(screen.getByText(/message sent successfully/i)).toBeInTheDocument();
            });
        });

        it.each(['timeout', 'dismiss', 'unmount'])('only auto-closes a still-open repository confirmation after three seconds (%s)', async (mode) => {
            vi.useFakeTimers();
            try {
                mockFetch.mockResolvedValueOnce({ ok: true });
                const { unmount } = render(
                    <ContactModal
                        {...defaultProps}
                        selectedPerson={null}
                        contactPersons={[]}
                        repositoryContact={{ type: 'current', label: 'Archive', has_email: true }}
                    />,
                );
                fireEvent.change(screen.getByLabelText(/your name/i), { target: { value: 'Test User' } });
                fireEvent.change(screen.getByLabelText(/your email/i), { target: { value: 'test@example.org' } });
                fireEvent.change(screen.getByRole('textbox', { name: /message/i }), { target: { value: 'Please describe the sample.' } });
                await act(async () => {
                    fireEvent.click(screen.getByRole('button', { name: /send message/i }));
                });
                expect(screen.getByText(/message sent successfully/i)).toBeInTheDocument();
                act(() => vi.advanceTimersByTime(2999));
                expect(mockOnClose).not.toHaveBeenCalled();

                if (mode === 'unmount') unmount();
                if (mode === 'dismiss') fireEvent.click(screen.getByRole('button', { name: 'Close' }));
                act(() => vi.advanceTimersByTime(1));
                expect(mockOnClose).toHaveBeenCalledTimes(mode === 'unmount' ? 0 : 1);
            } finally {
                vi.useRealTimers();
            }
        });

        it('does not promise team delivery for a data request when the team recipient is unavailable', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            render(<ContactModal {...defaultProps} recipientPolicy="all-contacts-and-team" />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'Please provide download information.');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                expect(screen.getByText('All contact persons will receive your message and can reply directly to your email.')).toBeInTheDocument();
            });
            expect(screen.queryByText(/data publication team.*will receive/i)).not.toBeInTheDocument();
        });

        it('shows error message on API failure', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({
                ok: false,
                json: () => Promise.resolve({ message: 'Server error occurred' }),
            });

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                expect(screen.getByText('Server error occurred')).toBeInTheDocument();
            });
        });

        it('shows default error on API failure without message', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({
                ok: false,
                json: () => Promise.resolve({}),
            });

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                expect(screen.getByText(/failed to send message/i)).toBeInTheDocument();
            });
        });

        it('shows network error on fetch failure', async () => {
            const user = userEvent.setup();
            mockFetch.mockRejectedValueOnce(new Error('Network error'));

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                expect(screen.getByText(/network error/i)).toBeInTheDocument();
            });
        });
    });

    describe('cancel behavior', () => {
        it('calls onClose when cancel button is clicked', async () => {
            const user = userEvent.setup();
            render(<ContactModal {...defaultProps} />);

            await user.click(screen.getByRole('button', { name: /cancel/i }));

            expect(mockOnClose).toHaveBeenCalled();
        });

        it('does not allow closing while submitting', async () => {
            const user = userEvent.setup();
            mockFetch.mockImplementation(() => new Promise(() => {}));

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            expect(screen.getByRole('button', { name: /cancel/i })).toBeDisabled();
        });
    });

    describe('form data', () => {
        it('sends correct data for single recipient', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
                expect(callBody).toEqual(
                    expect.objectContaining({
                        sender_name: 'Test User',
                        sender_email: 'test@example.com',
                        message: 'This is a valid test message',
                        send_to_all: false,
                        resource_creator_id: 1,
                        resource_contributor_id: null,
                    }),
                );
            });
        });

        it('sends resource_contributor_id for contributor-selected contact person', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            const contributorPerson = {
                id: 5,
                name: 'Dr. Contributor',
                given_name: 'Contributor',
                family_name: 'Person',
                type: 'person',
                source: 'contributor' as const,
                has_email: true,
            };

            render(<ContactModal {...defaultProps} selectedPerson={contributorPerson} contactPersons={[defaultContactPerson, contributorPerson]} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
                expect(callBody).toEqual(
                    expect.objectContaining({
                        send_to_all: false,
                        resource_creator_id: null,
                        resource_contributor_id: 5,
                    }),
                );
            });
        });

        it('sends only the repository contact type for a protected repository recipient', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            render(
                <ContactModal
                    {...defaultProps}
                    selectedPerson={null}
                    contactPersons={[]}
                    repositoryContact={{ type: 'current', label: 'BGR repository contact', has_email: true }}
                />,
            );

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid repository message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
                expect(callBody).toEqual(
                    expect.objectContaining({
                        send_to_all: false,
                        resource_creator_id: null,
                        resource_contributor_id: null,
                        repository_contact_type: 'current',
                    }),
                );
                expect(callBody).not.toHaveProperty('recipient_email');
            });
        });

        it('sends correct data for all recipients', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            render(<ContactModal {...defaultProps} />);

            // Switch to all recipients
            await user.click(screen.getByRole('radio', { name: /all contact persons/i }));
            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
                expect(callBody.send_to_all).toBe(true);
                expect(callBody.resource_creator_id).toBeNull();
                expect(callBody.resource_contributor_id).toBeNull();
            });
        });

        it('forces all recipients and omits selectors for a data request', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            render(<ContactModal {...defaultProps} recipientPolicy="all-contacts-and-team" hasDataPublicationTeamRecipient />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'Please provide download information.');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
                expect(callBody).toEqual(
                    expect.objectContaining({
                        send_to_all: true,
                        resource_creator_id: null,
                        resource_contributor_id: null,
                        repository_contact_type: null,
                    }),
                );
            });
        });

        it('submits a team-only data request when no contacts exist', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            render(
                <ContactModal
                    {...defaultProps}
                    selectedPerson={null}
                    contactPersons={[]}
                    recipientPolicy="all-contacts-and-team"
                    hasDataPublicationTeamRecipient
                />,
            );

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'Please provide download information.');
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
                expect(callBody.send_to_all).toBe(true);
                expect(callBody.resource_creator_id).toBeNull();
                expect(callBody.resource_contributor_id).toBeNull();
            });
        });

        it('includes copy_to_sender when checkbox is checked', async () => {
            const user = userEvent.setup();
            mockFetch.mockResolvedValueOnce({ ok: true });

            render(<ContactModal {...defaultProps} />);

            await user.type(screen.getByLabelText(/your name/i), 'Test User');
            await user.type(screen.getByLabelText(/your email/i), 'test@example.com');
            await user.type(screen.getByRole('textbox', { name: /message/i }), 'This is a valid test message');
            await user.click(screen.getByLabelText(/send me a copy/i));
            await user.click(screen.getByRole('button', { name: /send message/i }));

            await waitFor(() => {
                const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
                expect(callBody.copy_to_sender).toBe(true);
            });
        });
    });
});
