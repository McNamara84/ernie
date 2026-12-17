import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import Index from '@/pages/Users/Index';

// Mock dependencies
vi.mock('@inertiajs/react', () => ({
    Head: ({ title }: { title: string }) => <title>{title}</title>,
    usePage: () => ({
        props: {
            auth: {
                user: {
                    id: 1,
                    name: 'Admin User',
                    email: 'admin@example.com',
                    role: 'admin',
                },
            },
        },
    }),
    router: {
        patch: vi.fn(),
        post: vi.fn(),
    },
}));

vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children: React.ReactNode }) => <div data-testid="app-layout">{children}</div>,
}));

vi.mock('@/components/add-user-dialog', () => ({
    AddUserDialog: ({ disabled }: { disabled?: boolean }) => (
        <button data-testid="add-user-dialog" disabled={disabled}>
            Add User
        </button>
    ),
}));

vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
    },
}));

describe('Users/Index', () => {
    const defaultUsers = [
        {
            id: 1,
            name: 'Admin User',
            email: 'admin@example.com',
            role: 'admin',
            role_label: 'Admin',
            is_active: true,
            deactivated_at: null,
            deactivated_by: null,
            created_at: '2024-01-01T00:00:00Z',
            last_seen_at: '2026-04-01T12:00:00Z',
            is_online: true,
            guided_tour_assignments: [],
        },
        {
            id: 2,
            name: 'Regular User',
            email: 'user@example.com',
            role: 'curator',
            role_label: 'Curator',
            is_active: true,
            deactivated_at: null,
            deactivated_by: null,
            created_at: '2024-06-15T00:00:00Z',
            last_seen_at: '2024-06-15T00:00:00Z',
            is_online: false,
            guided_tour_assignments: [
                {
                    guided_tour_id: 2,
                    status: 'completed',
                    assignment_source: 'automatic',
                    assigned_at: '2024-06-16T00:00:00Z',
                    completed_at: '2024-06-16T01:00:00Z',
                },
            ],
        },
        {
            id: 3,
            name: 'Deactivated User',
            email: 'inactive@example.com',
            role: 'beginner',
            role_label: 'Beginner',
            is_active: false,
            deactivated_at: '2024-10-01T00:00:00Z',
            deactivated_by: {
                id: 1,
                name: 'Admin User',
            },
            created_at: '2024-05-01T00:00:00Z',
            last_seen_at: null,
            is_online: false,
            guided_tour_assignments: [
                {
                    guided_tour_id: 1,
                    status: 'pending',
                    assignment_source: 'manual',
                    assigned_at: '2024-10-02T00:00:00Z',
                    completed_at: null,
                },
            ],
        },
    ];

    const defaultAvailableRoles = [
        { value: 'admin', label: 'Admin' },
        { value: 'group_leader', label: 'Group Leader' },
        { value: 'curator', label: 'Curator' },
        { value: 'beginner', label: 'Beginner' },
    ];

    const defaultAvailableGuidedTours = [
        {
            id: 1,
            key: 'beginner-dashboard-main-menu',
            version: 1,
            name: 'Beginner Dashboard Tour',
            description: 'Introduces the main dashboard and navigation.',
            start_route: 'dashboard',
            target_roles: ['beginner'],
        },
        {
            id: 2,
            key: 'curator-review-tour',
            version: 1,
            name: 'Curator Review Tour',
            description: 'Explains curator review points.',
            start_route: 'dashboard',
            target_roles: ['curator'],
        },
    ];

    const defaultProps = {
        users: defaultUsers,
        available_roles: defaultAvailableRoles,
        can_promote_to_group_leader: true,
        can_create_users: true,
        available_guided_tours: defaultAvailableGuidedTours,
    };


    afterEach(() => {
        vi.useRealTimers();
    });

    it('renders the user management page', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('User Management')).toBeInTheDocument();
    });

    it('displays users table with all users', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByTestId('users-table')).toBeInTheDocument();
        expect(screen.getByText('Admin User')).toBeInTheDocument();
        expect(screen.getByText('Regular User')).toBeInTheDocument();
        expect(screen.getByText('Deactivated User')).toBeInTheDocument();
    });

    it('links open lead assignments to Tracking for the selected curator', () => {
        const curator = { ...defaultUsers[1], open_curation_leads: 3 };
        render(<Index {...defaultProps} users={[curator]} />);

        expect(screen.getByRole('link', { name: '3 open curations' })).toHaveAttribute('href', `/tracking?tab=all&open=1&curator=${curator.id}`);
    });

    it('shows user emails', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
        expect(screen.getByText('user@example.com')).toBeInTheDocument();
        expect(screen.getByText('inactive@example.com')).toBeInTheDocument();
    });

    it('displays active status for active users', () => {
        render(<Index {...defaultProps} />);

        const activeBadges = screen.getAllByText('Active');
        expect(activeBadges.length).toBeGreaterThan(0);
    });

    it('shows the inactive status and identifies the deactivator when the name is available', () => {
        const users = [...defaultUsers, { ...defaultUsers[2], id: 4, name: 'Archived User', deactivated_by: null }];
        render(<Index {...defaultProps} users={users} />);

        const named = within(screen.getByRole('row', { name: /Deactivated User/ }));
        expect(named.getByText('Deactivated')).toBeVisible();
        expect(named.getByText('by Admin User')).toBeVisible();
        const anonymous = within(screen.getByRole('row', { name: /Archived User/ }));
        expect(anonymous.getByText('Deactivated')).toBeVisible();
        expect(anonymous.queryByText(/^by /)).toBeNull();
    });

    it('shows System Admin badge for user ID 1', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('System Admin')).toBeInTheDocument();
    });

    it('shows You badge for current user', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('You')).toBeInTheDocument();
    });

    it('renders Add User dialog when can_create_users is true', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByTestId('add-user-dialog')).toBeInTheDocument();
    });

    it('does not render Add User dialog when can_create_users is false', () => {
        render(<Index {...defaultProps} can_create_users={false} />);

        expect(screen.queryByTestId('add-user-dialog')).not.toBeInTheDocument();
    });

    it('shows Deactivate button for other active users', () => {
        render(<Index {...defaultProps} />);

        // Should have Deactivate button for user 2 (Regular User who is active)
        expect(screen.getByRole('button', { name: /^Deactivate$/i })).toBeInTheDocument();
    });

    it('shows Reactivate button for deactivated users', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByRole('button', { name: /Reactivate/i })).toBeInTheDocument();
    });

    it('shows password reset button for non-system users', () => {
        render(<Index {...defaultProps} />);

        // Password reset buttons should be present for users other than ID 1
        const passwordButtons = screen.getAllByTitle('Send password reset email');
        expect(passwordButtons.length).toBeGreaterThan(0);
    });

    it('shows assign tours button only for curator and beginner users', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByRole('button', { name: /assign tours to regular user/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /assign tours to deactivated user/i })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /assign tours to admin user/i })).not.toBeInTheDocument();
    });

    it('shows only tours eligible for the selected user role in the assign dialog', async () => {
        const user = userEvent.setup();

        render(<Index {...defaultProps} />);

        await user.click(screen.getByRole('button', { name: /assign tours to regular user/i }));

        expect(screen.getByText('Assign Guided Tours')).toBeInTheDocument();
        expect(screen.getByText('Curator Review Tour')).toBeInTheDocument();
        expect(screen.queryByText('Beginner Dashboard Tour')).not.toBeInTheDocument();
        expect(screen.getByText('Completed')).toBeInTheDocument();
    });

    it('submits selected guided tours for the chosen user', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();

        render(<Index {...defaultProps} />);

        await user.click(screen.getByRole('button', { name: /assign tours to deactivated user/i }));
        await user.click(screen.getByRole('checkbox', { name: /beginner dashboard tour/i }));
        await user.click(screen.getByRole('button', { name: /assign selected tours/i }));

        await waitFor(() => {
            expect(router.post).toHaveBeenCalledWith(
                '/users/3/guided-tours',
                { tour_ids: [1] },
                expect.objectContaining({
                    preserveScroll: true,
                }),
            );
        });
    });

    it('displays formatted registration dates', () => {
        render(<Index {...defaultProps} />);

        // Check for formatted dates
        expect(screen.getByText('Jan 1, 2024')).toBeInTheDocument();
        expect(screen.getByText('Jun 15, 2024')).toBeInTheDocument();
    });

    it('shows alert when no users exist', () => {
        render(<Index {...defaultProps} users={[]} />);

        expect(screen.getByText('No users found in the system.')).toBeInTheDocument();
    });

    it('displays role hierarchy info', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText(/Role Hierarchy:/)).toBeInTheDocument();
        expect(screen.getByText(/Admin > Group Leader > Curator > Beginner/)).toBeInTheDocument();
    });

    it('displays password reset info', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText(/Password Reset:/)).toBeInTheDocument();
    });

    it('calls router.post when deactivate button is clicked', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        const deactivateButton = screen.getByRole('button', { name: /^Deactivate$/i });
        await user.click(deactivateButton);

        await waitFor(() => {
            expect(router.post).toHaveBeenCalledWith(
                '/users/2/deactivate',
                {},
                expect.objectContaining({
                    preserveScroll: true,
                }),
            );
        });
    });

    it('calls router.post when reactivate button is clicked', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        const reactivateButton = screen.getByRole('button', { name: /Reactivate/i });
        await user.click(reactivateButton);

        await waitFor(() => {
            expect(router.post).toHaveBeenCalledWith(
                '/users/3/reactivate',
                {},
                expect.objectContaining({
                    preserveScroll: true,
                }),
            );
        });
    });

    it('calls router.post when password reset button is clicked', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        // Click the first password reset button (for user 2)
        const passwordButtons = screen.getAllByTitle('Send password reset email');
        await user.click(passwordButtons[0]);

        await waitFor(() => {
            expect(router.post).toHaveBeenCalledWith(
                expect.stringMatching(/\/users\/\d+\/reset-password/),
                {},
                expect.objectContaining({
                    preserveScroll: true,
                }),
            );
        });
    });

    it.each([
        { actor: 'admin', canPromote: true, roles: ['Admin', 'Group Leader', 'Curator', 'Beginner'] },
        { actor: 'group leader', canPromote: false, roles: ['Curator', 'Beginner'] },
    ])('offers only roles assignable by the $actor when editing a colleague', async ({ canPromote, roles }) => {
        const user = userEvent.setup();
        render(<Index {...defaultProps} can_promote_to_group_leader={canPromote} />);

        const systemAdmin = within(screen.getByRole('row', { name: /System Admin/ }));
        expect(systemAdmin.queryByRole('combobox')).toBeNull();
        expect(systemAdmin.queryByRole('button', { name: /^Deactivate$/ })).toBeNull();
        const colleague = within(screen.getByRole('row', { name: /Regular User/ }));
        await user.click(colleague.getByRole('combobox'));
        expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(roles);
    });

    it('shows role badges for each user', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('Admin')).toBeInTheDocument();
        expect(screen.getByText('Curator')).toBeInTheDocument();
        expect(screen.getByText('Beginner')).toBeInTheDocument();
    });

    it('shows the user table when no roles are available', () => {
        render(<Index {...defaultProps} available_roles={[]} />);

        expect(screen.getByTestId('users-table')).toBeInTheDocument();
    });

    it('hides deactivate button for current user', () => {
        render(<Index {...defaultProps} />);

        // The current user (id=1) should not have a deactivate button
        // Count deactivate buttons - should be 1 for user 2 (user 3 is already deactivated)
        const deactivateButtons = screen.getAllByRole('button', { name: /^Deactivate$/i });
        expect(deactivateButtons.length).toBe(1);
    });

    it('displays table headers', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('Name')).toBeInTheDocument();
        expect(screen.getByText('Email')).toBeInTheDocument();
        expect(screen.getByText('Role')).toBeInTheDocument();
        expect(screen.getByText('Status')).toBeInTheDocument();
        expect(screen.getByText('Registered')).toBeInTheDocument();
        expect(screen.getByText('Last Seen')).toBeInTheDocument();
        expect(screen.getByText('Actions')).toBeInTheDocument();
    });

    it('renders card with correct title', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('User Management')).toBeInTheDocument();
    });

    describe('Last Seen Column', () => {
        it('renders the Last Seen column header', () => {
            render(<Index {...defaultProps} />);

            expect(screen.getByText('Last Seen')).toBeInTheDocument();
        });

        it('shows green online indicator for online users', () => {
            const users = [
                { ...defaultUsers[0], last_seen_at: '2026-04-01T12:00:00Z', is_online: true },
            ];

            render(<Index {...defaultProps} users={users} />);

            const indicator = screen.getByTestId('online-indicator');
            expect(indicator).toBeInTheDocument();
            expect(indicator).toHaveClass('bg-green-500');
        });

        it('shows gray offline indicator for offline users', () => {
            const users = [
                { ...defaultUsers[1], last_seen_at: '2024-01-01T00:00:00Z', is_online: false },
            ];

            render(<Index {...defaultProps} users={users} />);

            const indicator = screen.getByTestId('offline-indicator');
            expect(indicator).toBeInTheDocument();
            expect(indicator).toHaveClass('bg-gray-400');
        });

        it('shows "Never" for users with null last_seen_at', () => {
            const users = [
                { ...defaultUsers[0], last_seen_at: null, is_online: false },
            ];

            render(<Index {...defaultProps} users={users} />);

            expect(screen.getByText('Never')).toBeInTheDocument();
        });

        it('shows offline indicator for users with null last_seen_at', () => {
            const users = [
                { ...defaultUsers[0], last_seen_at: null, is_online: false },
            ];

            render(<Index {...defaultProps} users={users} />);

            const indicator = screen.getByTestId('offline-indicator');
            expect(indicator).toBeInTheDocument();
            expect(indicator).toHaveClass('bg-gray-400');
        });

        it('displays relative time for last seen users', () => {
            vi.useFakeTimers();
            vi.setSystemTime(new Date('2026-04-01T12:00:00Z'));

            const oneHourAgo = new Date('2026-04-01T11:00:00Z').toISOString();
            const users = [
                { ...defaultUsers[0], last_seen_at: oneHourAgo, is_online: false },
            ];

            render(<Index {...defaultProps} users={users} />);

            expect(screen.getByText(/hour.*ago/i)).toBeInTheDocument();
        });

        it('shows one online user, two offline users and a never-seen label', () => {
            const users = [
                { ...defaultUsers[0], last_seen_at: '2026-04-01T12:00:00Z', is_online: true },
                { ...defaultUsers[1], last_seen_at: '2024-01-01T00:00:00Z', is_online: false },
                { ...defaultUsers[2], last_seen_at: null, is_online: false },
            ];

            render(<Index {...defaultProps} users={users} />);

            expect(screen.getAllByTestId('online-indicator')).toHaveLength(1);
            expect(screen.getAllByTestId('offline-indicator')).toHaveLength(2);
            expect(screen.getByText('Never')).toBeInTheDocument();
        });

        it('provides accessible "Online" label for screen readers when user is online', () => {
            const users = [
                { ...defaultUsers[0], last_seen_at: '2026-04-01T12:00:00Z', is_online: true },
            ];

            render(<Index {...defaultProps} users={users} />);

            expect(screen.getByText('Online')).toBeInTheDocument();
            expect(screen.getByText('Online')).toHaveClass('sr-only');
        });

        it('provides accessible "Offline" label for screen readers when user is offline', () => {
            const users = [
                { ...defaultUsers[1], last_seen_at: '2024-01-01T00:00:00Z', is_online: false },
            ];

            render(<Index {...defaultProps} users={users} />);

            expect(screen.getByText('Offline')).toBeInTheDocument();
            expect(screen.getByText('Offline')).toHaveClass('sr-only');
        });

        it('hides the color dot from assistive technology via aria-hidden', () => {
            const users = [
                { ...defaultUsers[0], last_seen_at: '2026-04-01T12:00:00Z', is_online: true },
            ];

            render(<Index {...defaultProps} users={users} />);

            const indicator = screen.getByTestId('online-indicator');
            expect(indicator).toHaveAttribute('aria-hidden', 'true');
        });
    });
});
