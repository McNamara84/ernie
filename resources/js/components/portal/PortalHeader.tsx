import { Link, usePage } from '@inertiajs/react';
import { ChevronDown, Home, Menu, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { gfzDataServicesUrls } from '@/data/gfz-data-services';
import { cn } from '@/lib/utils';
import { legalNotice } from '@/routes';
import type { SharedData } from '@/types';
import type { PortalKind } from '@/types/portal';

export type PublicContentPage = 'home' | 'find' | 'communities' | 'communities-description' | 'schemas' | 'usage-statistics';

interface NavItem {
    label: string;
    href: string;
    external: boolean;
    active?: boolean;
    current?: boolean;
    icon?: React.ReactNode;
}

const NAV_ITEMS: NavItem[] = [
    { label: 'Publish Data', href: gfzDataServicesUrls.publicationInstructions, external: true },
    { label: 'Samples (IGSN)', href: gfzDataServicesUrls.igsnService, external: true },
    { label: 'Support', href: gfzDataServicesUrls.aboutUs, external: true },
    { label: 'About Us', href: gfzDataServicesUrls.aboutUs, external: true },
    { label: 'Legal Notice', href: legalNotice().url, external: false },
    { label: 'Data Protection', href: gfzDataServicesUrls.dataProtection, external: true },
];

function NavLink({ item }: { item: NavItem }) {
    const baseClasses = 'px-3 py-2 text-sm font-medium transition-colors hover:bg-portal-nav-active rounded-sm';
    const activeClasses = item.active ? 'bg-portal-nav-active font-semibold' : '';
    const className = `${baseClasses} ${activeClasses}`.trim();
    const ariaCurrent = item.active ? ('page' as const) : undefined;

    if (item.external) {
        return (
            <a href={item.href} className={`flex items-center gap-1.5 text-portal-nav-foreground ${className}`} aria-current={ariaCurrent}>
                {item.icon}
                {item.label}
            </a>
        );
    }

    return (
        <Link href={item.href} className={`flex items-center gap-1.5 text-portal-nav-foreground ${className}`} aria-current={ariaCurrent}>
            {item.icon}
            {item.label}
        </Link>
    );
}

function MobileNavLink({ item, onClick }: { item: NavItem; onClick: () => void }) {
    const baseClasses = 'block w-full px-4 py-3 text-sm font-medium transition-colors hover:bg-portal-nav-active';
    const activeClasses = item.active ? 'bg-portal-nav-active font-semibold' : '';
    const className = `${baseClasses} ${activeClasses}`.trim();
    const ariaCurrent = (item.current ?? item.active) ? ('page' as const) : undefined;

    if (item.external) {
        return (
            <a
                href={item.href}
                className={`flex items-center gap-2 text-portal-nav-foreground ${className}`}
                onClick={onClick}
                aria-current={ariaCurrent}
            >
                {item.icon}
                {item.label}
            </a>
        );
    }

    return (
        <Link
            href={item.href}
            className={`flex items-center gap-2 text-portal-nav-foreground ${className}`}
            onClick={onClick}
            aria-current={ariaCurrent}
        >
            {item.icon}
            {item.label}
        </Link>
    );
}

export function PortalHeader({ portalKind = 'doi' }: { portalKind?: PortalKind | PublicContentPage }) {
    const { publicHomeEnabled, publicCommunitiesEnabled } = usePage<SharedData>().props;
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    const [menuContainer, setMenuContainer] = useState<HTMLElement | null>(null);
    const mobileMenuId = useId();
    const mobileMenuTrigger = useRef<HTMLButtonElement>(null);
    const isHome = portalKind === 'home';
    const isContentPage = portalKind !== 'doi' && portalKind !== 'igsn';
    const Wordmark = isContentPage && !isHome ? 'p' : 'h1';
    const homeItem: NavItem = {
        label: 'Home',
        href: publicHomeEnabled ? '/' : `${gfzDataServicesUrls.home}/`,
        external: !publicHomeEnabled,
        active: publicHomeEnabled && isHome,
        icon: <Home className="h-4 w-4" />,
    };
    const navigation: Array<NavItem & { kind: PortalKind | 'find' | 'communities' }> = [
        { kind: 'find', label: 'Overview', href: '/find', external: false },
        { kind: 'doi', label: 'Data Portal', href: '/doi-search', external: false },
        {
            kind: 'communities',
            label: 'Communities',
            href: publicCommunitiesEnabled ? '/communities' : gfzDataServicesUrls.communities,
            external: !publicCommunitiesEnabled,
        },
        { kind: 'igsn', label: 'IGSN Portal', href: '/igsn-search', external: false },
    ];
    const findItems = navigation.map((item) => ({
        ...item,
        active: portalKind === item.kind || (item.kind === 'communities' && portalKind === 'communities-description'),
        current: !item.external && portalKind === item.kind,
    }));
    const isFindActive = findItems.some((item) => item.active);

    return (
        <header data-slot="portal-header">
            {/* Top Branding Bar */}
            <div className="bg-portal-header">
                <div className={cn('flex min-h-16 items-center justify-between gap-4 px-6', isContentPage && 'flex-wrap py-3 sm:flex-nowrap')}>
                    <Wordmark
                        className={cn(
                            'text-xl font-semibold tracking-wide text-portal-header-foreground',
                            !isContentPage && 'sr-only md:not-sr-only',
                        )}
                        data-testid="portal-wordmark"
                    >
                        {isContentPage ? 'GFZ Data Services' : 'GFZ Data Services Portal'}
                    </Wordmark>
                    {/* The intrinsic size reserves the logo's width before it loads. On narrow
                        screens the logo wraps below the wordmark, and a late wrap would move the menu. */}
                    <img
                        src="/images/gfz-logo_en.svg"
                        alt="GFZ Helmholtz Centre for Geosciences"
                        width={678}
                        height={124}
                        className="ml-auto h-10 w-auto"
                    />
                </div>
            </div>

            {/* Navigation Bar – Desktop */}
            <nav
                ref={setMenuContainer}
                className="bg-portal-nav"
                aria-label="Portal navigation"
                onKeyDown={(event) => {
                    if (event.key === 'Escape' && mobileMenuOpen) {
                        event.preventDefault();
                        setMobileMenuOpen(false);
                        mobileMenuTrigger.current?.focus();
                    }
                }}
            >
                <div className="flex items-center justify-between px-6">
                    {/* Desktop menu */}
                    <ul className="hidden flex-wrap items-center gap-1 py-1 md:flex">
                        <li>
                            <NavLink item={homeItem} />
                        </li>
                        <li>
                            <DropdownMenu modal={false}>
                                <DropdownMenuTrigger asChild>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        className={cn(
                                            'h-auto gap-1 rounded-sm px-3 py-2 text-sm text-portal-nav-foreground hover:bg-portal-nav-active hover:text-portal-nav-foreground dark:hover:bg-portal-nav-active',
                                            isFindActive && 'bg-portal-nav-active font-semibold',
                                        )}
                                        aria-current={isFindActive ? 'page' : undefined}
                                    >
                                        Find
                                        <ChevronDown className="size-3.5" aria-hidden="true" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent portalContainer={menuContainer} align="start" className="min-w-44">
                                    {findItems.map((item) => {
                                        const ItemLink = item.external ? 'a' : Link;
                                        return (
                                            <DropdownMenuItem key={item.kind} asChild>
                                                <ItemLink
                                                    href={item.href}
                                                    aria-current={item.current ? 'page' : undefined}
                                                    className={cn(item.active && 'bg-portal-nav-active font-semibold text-portal-nav-foreground')}
                                                >
                                                    {item.label}
                                                </ItemLink>
                                            </DropdownMenuItem>
                                        );
                                    })}
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </li>
                        {NAV_ITEMS.map((item) => (
                            <li key={item.label}>
                                <NavLink item={item} />
                            </li>
                        ))}
                    </ul>

                    {/* Mobile hamburger button */}
                    <div className="flex w-full items-center justify-between py-2 md:hidden">
                        <span className="text-sm font-semibold text-portal-nav-foreground">Menu</span>
                        <Button
                            ref={mobileMenuTrigger}
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => setMobileMenuOpen((prev) => !prev)}
                            aria-expanded={mobileMenuOpen}
                            aria-controls={mobileMenuId}
                            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
                            className="text-portal-nav-foreground hover:bg-portal-nav-active hover:text-portal-nav-foreground dark:hover:bg-portal-nav-active"
                        >
                            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                        </Button>
                    </div>
                </div>

                {/* Mobile menu dropdown */}
                {mobileMenuOpen && (
                    <div id={mobileMenuId} className="border-t border-portal-nav-active md:hidden" data-testid="mobile-menu">
                        <ul className="py-1">
                            <li>
                                <MobileNavLink item={homeItem} onClick={() => setMobileMenuOpen(false)} />
                            </li>
                            <li>
                                <span className="block px-4 pt-3 pb-1 text-xs font-semibold tracking-wide text-portal-nav-foreground uppercase">
                                    Find
                                </span>
                                <ul>
                                    {findItems.map((item) => (
                                        <li key={item.kind}>
                                            <MobileNavLink item={item} onClick={() => setMobileMenuOpen(false)} />
                                        </li>
                                    ))}
                                </ul>
                            </li>
                            {NAV_ITEMS.map((item) => (
                                <li key={item.label}>
                                    <MobileNavLink item={item} onClick={() => setMobileMenuOpen(false)} />
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </nav>
        </header>
    );
}
