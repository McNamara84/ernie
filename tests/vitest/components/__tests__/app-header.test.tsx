import '@testing-library/jest-dom/vitest';

import { render, screen, within } from '@testing-library/react';
import { normalizeTestUrl } from '@tests/vitest/utils/test-utils';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BreadcrumbItem } from '@/types';

const usePageMock = vi.fn();
const getInitialsMock = vi.fn(() => 'JD');

vi.mock('@inertiajs/react', () => ({
    Link: ({ children, href }: { children?: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
    usePage: () => usePageMock(),
}));

vi.mock('@/components/breadcrumbs', () => ({
    Breadcrumbs: ({ breadcrumbs }: { breadcrumbs: Array<BreadcrumbItem> }) => <nav data-testid="breadcrumbs">{breadcrumbs.length}</nav>,
}));
vi.mock('@/components/icon', () => ({ Icon: () => <span data-testid="icon" /> }));
vi.mock('@/components/ui/avatar', () => ({
    Avatar: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    AvatarImage: (props: ComponentProps<'img'>) => <img data-testid="avatar-image" {...props} />,
    AvatarFallback: ({ children }: { children?: React.ReactNode }) => <div data-testid="avatar-fallback">{children}</div>,
}));
vi.mock('@/components/ui/button', () => ({
    Button: ({ children, className }: { children?: React.ReactNode; className?: string }) => <button className={className}>{children}</button>,
}));
vi.mock('@/components/ui/dropdown-menu', () => ({
    DropdownMenu: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuTrigger: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuContent: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/ui/navigation-menu', () => ({
    NavigationMenu: ({ children }: { children?: React.ReactNode }) => <nav>{children}</nav>,
    NavigationMenuItem: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    NavigationMenuList: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    navigationMenuTriggerStyle: () => '',
}));
vi.mock('@/components/ui/sheet', () => ({
    Sheet: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    SheetContent: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    SheetHeader: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    SheetTitle: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    SheetTrigger: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/ui/tooltip', () => ({
    TooltipProvider: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Tooltip: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    TooltipTrigger: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    TooltipContent: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/user-menu-content', () => ({
    UserMenuContent: () => <div data-testid="user-menu-content" />,
}));
vi.mock('@/components/app-logo', () => ({
    default: () => <div>Logo</div>,
}));
vi.mock('@/components/app-logo-icon', () => ({
    default: () => <div>LogoIcon</div>,
}));
vi.mock('@/hooks/use-initials', () => ({
    useInitials: () => getInitialsMock,
}));
vi.mock('lucide-react', () => ({
    BookOpen: () => <svg />,
    LayoutGrid: () => <svg />,
    Menu: () => <svg />,
    Search: () => <svg />,
    Database: () => <svg />,
    History: () => <svg />,
    Settings: () => <svg />,
    FileText: () => <svg />,
}));
vi.mock('@/routes', () => ({
    dashboard: () => '/dashboard',
    dataEditorSettings: () => ({ url: '/data-editor-settings' }),
    changelog: () => ({ url: '/changelog' }),
    docs: () => ({ url: '/docs' }),
}));
describe('AppHeader', () => {
    beforeEach(() => {
        usePageMock.mockReturnValue({
            props: { auth: { user: { name: 'John Doe', avatar: '/avatar.png' } } },
            url: '/dashboard',
        });
    });

    it.each([true, false])('shows Manage News in desktop and mobile navigation only with permission (%s)', async (allowed) => {
        usePageMock.mockReturnValue({ props: { auth: { user: { name: 'John Doe', can_manage_news: allowed } } }, url: '/manage-news' });
        const { AppHeader } = await import('@/components/app-header');
        render(<AppHeader />);
        const links = screen.queryAllByRole('link', { name: 'Manage News' });
        expect(links).toHaveLength(allowed ? 2 : 0);
        links.forEach((link) => expect(link).toHaveAttribute('href', '/manage-news'));
    });

    it.each([true, false])('shows Data Editor Settings in desktop and mobile navigation only with permission (%s)', async (allowed) => {
        usePageMock.mockReturnValue({ props: { auth: { user: { name: 'John Doe', can_access_editor_settings: allowed } } }, url: '/dashboard' });
        const { AppHeader } = await import('@/components/app-header');
        render(<AppHeader />);
        const links = screen.queryAllByRole('link', { name: 'Data Editor Settings' });
        expect(links).toHaveLength(allowed ? 2 : 0);
        links.forEach((link) => expect(link).toHaveAttribute('href', '/data-editor-settings'));
        expect(screen.getAllByRole('link', { name: 'Changelog' })).toHaveLength(2);
    });

    it('renders navigation links, breadcrumbs and user initials', async () => {
        usePageMock.mockReturnValue({
            props: { auth: { user: { name: 'John Doe', avatar: '/avatar.png', can_access_editor_settings: true } } },
            url: '/dashboard',
        });
        const { AppHeader } = await import('@/components/app-header');

        render(
            <AppHeader
                breadcrumbs={[
                    { title: 'Home', href: '/' },
                    { title: 'Dashboard', href: '/dashboard' },
                ]}
            />,
        );
        screen
            .getAllByRole('link', { name: /dashboard/i })
            .forEach((link) => expect(normalizeTestUrl(link.getAttribute('href') || '')).toBe('/dashboard'));
        const changelogLinks = screen.getAllByRole('link', { name: /changelog/i });
        changelogLinks.forEach((link) => expect(normalizeTestUrl(link.getAttribute('href') || '')).toBe('/changelog'));
        const docLinks = screen.getAllByRole('link', { name: /^documentation$/i });
        docLinks.forEach((link) => expect(normalizeTestUrl(link.getAttribute('href') || '')).toBe('/docs'));
        const apiDocLinks = screen.getAllByRole('link', { name: /api documentation/i });
        apiDocLinks.forEach((link) => expect(link).toHaveAttribute('href', '/api/v1/doc'));
        const editorLinks = screen.getAllByRole('link', { name: /^editor$/i });
        editorLinks.forEach((link) => expect(link).toHaveAttribute('href', '/editor'));
        const settingsLinks = screen.getAllByRole('link', { name: /^data editor settings$/i });
        settingsLinks.forEach((link) => expect(link).toHaveAttribute('href', '/data-editor-settings'));
        const navs = screen.getAllByRole('navigation');
        expect(within(navs[0]).queryByRole('link', { name: /editor settings/i })).not.toBeInTheDocument();
        const changelogTexts = screen.getAllByText(/changelog/i);
        const editorTexts = screen.getAllByText(/editor settings/i);
        expect(editorTexts[1].compareDocumentPosition(changelogTexts[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(getInitialsMock).toHaveBeenCalledWith('John Doe');
        expect(screen.getByText('JD')).toBeInTheDocument();
        expect(screen.getByTestId('breadcrumbs')).toBeInTheDocument();
    });
});
