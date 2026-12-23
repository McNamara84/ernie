import '@testing-library/jest-dom/vitest';

import { createMockUser } from '@test-helpers';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithQueryClient as render } from '@tests/vitest/helpers/render-with-query-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { UserMenuContent } from '@/components/user-menu-content';

const { mockCleanup, flushAll } = vi.hoisted(() => ({
    mockCleanup: vi.fn(),
    flushAll: vi.fn(),
}));

vi.mock('@inertiajs/react', () => ({
    Link: ({ children, href, onClick }: { children?: React.ReactNode; href: string; onClick?: () => void }) => (
        <a
            href={href}
            onClick={(e) => {
                e.preventDefault();
                onClick?.();
            }}
        >
            {children}
        </a>
    ),
    router: {
        flushAll,
    },
}));

vi.mock('@/hooks/use-mobile-navigation', () => ({
    useMobileNavigation: () => mockCleanup,
}));

vi.mock('@/routes', () => ({
    logout: () => '/logout',
    about: () => '/about',
    legalNotice: () => '/legal-notice',
}));

vi.mock('@/routes/profile', () => ({
    edit: () => '/profile/edit',
}));

vi.mock('@/components/user-info', () => ({
    UserInfo: ({ user, showEmail }: { user: { name: string; email: string }; showEmail?: boolean }) => (
        <div>
            <span>{user.name}</span>
            {showEmail && <span>{user.email}</span>}
        </div>
    ),
}));

vi.mock('@/components/ui/dropdown-menu', () => ({
    DropdownMenuGroup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuItem: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuLabel: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuSeparator: () => <hr />,
}));

describe('UserMenuContent', () => {
    const mockUser = createMockUser({ name: 'Jane', email: 'jane@example.com' });

    beforeEach(() => {
        mockCleanup.mockClear();
        flushAll.mockClear();
    });

    it('renders user info and menu links', () => {
        render(<UserMenuContent user={mockUser} />);
        expect(screen.getByText('Jane')).toBeInTheDocument();
        expect(screen.getByText('jane@example.com')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /settings/i })).toHaveAttribute('href', '/profile/edit');
        expect(screen.getByRole('link', { name: /log out/i })).toHaveAttribute('href', '/logout');
    });

    it('closes the menu on every link and drops cached data on logout', async () => {
        const user = userEvent.setup();
        const { client } = render(<UserMenuContent user={mockUser} />);
        client.setQueryDefaults(['curation'], { gcTime: Infinity });
        client.setQueryData(['curation'], 'private');

        await user.click(screen.getByRole('link', { name: /settings/i }));
        expect(mockCleanup).toHaveBeenCalledTimes(1);
        expect(client.getQueryData(['curation'])).toBe('private');

        await user.click(screen.getByRole('link', { name: /log out/i }));
        expect(mockCleanup).toHaveBeenCalledTimes(2);
        expect(flushAll).toHaveBeenCalledTimes(1);
        expect(client.getQueryData(['curation'])).toBeUndefined();
    });
});
