import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { act, fireEvent, render, screen, waitFor, within } from '@tests/vitest/utils/render';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CommunityDescription from '@/pages/communities/description';
import Communities from '@/pages/communities/index';
import type { Community } from '@/types/communities';

import catalogue from '../../../../resources/data/communities.json';

const navigation = vi.hoisted(() => ({ callback: undefined as (() => void) | undefined, unsubscribe: vi.fn() }));
vi.mock('@inertiajs/react', () => ({
    usePage: () => ({ props: { publicHomeEnabled: true } }),
    Head: ({ children, title }: { children?: ReactNode; title: string }) => (
        <>
            <title>{title}</title>
            {children}
        </>
    ),
    Link: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a data-testid="inertia-link" {...props} />,
    router: {
        on: vi.fn((_event: string, callback: () => void) => {
            navigation.callback = callback;
            return navigation.unsubscribe;
        }),
    },
}));
vi.mock('@/hooks/use-nprogress', () => ({ useNProgress: vi.fn() }));

const communities: Community[] = catalogue;
const fid = communities.find((community) => community.slug === 'fid-geo')!;
const gfz = communities.find((community) => community.slug === 'gfz')!;
const pair = [fid, gfz];

beforeEach(() => {
    window.history.replaceState(null, '', '/communities/description');
    Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

describe('Communities overview', () => {
    it('links every production community to a fresh DOI search using its exact stored name', () => {
        render(<Communities communities={communities} />);
        const items = within(screen.getByRole('list', { name: 'Communities' })).getAllByRole('listitem');
        expect(items).toHaveLength(communities.length);
        for (const [index, community] of communities.entries()) {
            const item = within(items[index]);
            const link = item.getByRole('link', { name: `View publications: ${community.shortName} — ${community.displayName}` });
            const url = new URL(link.getAttribute('href')!, window.location.origin);
            expect(url.pathname).toBe('/doi-search');
            expect([...url.searchParams.entries()]).toEqual([['community[]', community.communityName]]);
            expect(link).toHaveAttribute('data-testid', 'inertia-link');
            expect(link).not.toHaveAttribute('target');
            expect(link).toHaveTextContent(community.shortName);
            expect(item.getByRole('link', { name: `About this community: ${community.displayName}` })).toHaveAttribute(
                'href',
                `/communities/description#${community.slug}`,
            );
            expect(items[index].querySelector('a a')).toBeNull();
            if (community.logo) {
                const image = items[index].querySelector('img');
                expect(image).toHaveAttribute('src', community.logo.src);
                expect(image).toHaveAttribute('alt', '');
                expect(image).toHaveAttribute('width', String(community.logo.width));
                expect(image).toHaveAttribute('height', String(community.logo.height));
            } else {
                expect(items[index].querySelector('img')).toBeNull();
                expect(items[index].querySelector('.community-monogram')).toHaveTextContent(community.shortName);
            }
        }
    });

    it('renders supplied unknown communities as text without interpreting their names as markup', () => {
        const unknown = {
            ...fid,
            slug: 'new-community',
            communityName: 'A+B & <rocks> / 地球',
            displayName: 'A+B & <rocks> / 地球',
            shortName: 'A+B & <rocks> / 地球',
            logo: null,
        };
        render(<Communities communities={[unknown]} />);
        const list = screen.getByRole('list', { name: 'Communities' });
        expect(list).toHaveTextContent(unknown.shortName);
        expect(list.querySelector('rocks')).toBeNull();
        expect(new URL(within(list).getAllByRole('link')[0].getAttribute('href')!, window.location.origin).searchParams.get('community[]')).toBe(
            unknown.communityName,
        );
    });
});

describe('Community descriptions', () => {
    it('starts collapsed and lets multiple real accordion panels open and close independently by keyboard', async () => {
        const user = userEvent.setup();
        render(<CommunityDescription communities={pair} />);
        const buttons = pair.map((community) => screen.getByRole('button', { name: community.displayName }));
        for (const button of buttons) expect(button).toHaveAttribute('aria-expanded', 'false');
        expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2);
        buttons[0].focus();
        await user.keyboard('{Enter}');
        buttons[1].focus();
        await user.keyboard(' ');
        for (const button of buttons) expect(button).toHaveAttribute('aria-expanded', 'true');
        for (const community of pair) {
            for (const paragraph of community.description) expect(screen.getByText(paragraph)).toBeVisible();
            const link = screen.getByRole('link', { name: `View publications: ${community.displayName}` });
            expect(new URL(link.getAttribute('href')!, window.location.origin).searchParams.get('community[]')).toBe(community.communityName);
            for (const external of community.links) expect(screen.getByRole('link', { name: external.label })).toHaveAttribute('href', external.href);
            expect(screen.getByRole('link', { name: `Direct link: ${community.displayName}` })).toHaveAttribute('href', `#${community.slug}`);
        }
        await user.click(buttons[0]);
        expect(buttons[0]).toHaveAttribute('aria-expanded', 'false');
        expect(buttons[1]).toHaveAttribute('aria-expanded', 'true');
    });

    it.each(['datacenter', 'community'])('opens generated %s bookmarks on the same community', async (prefix) => {
        const hash = 'ad'.repeat(32);
        window.history.replaceState(null, '', '#' + prefix + '-' + hash);
        render(<CommunityDescription communities={[{ ...fid, slug: 'community-' + hash }]} />);
        const trigger = screen.getByRole('button', { name: fid.displayName });
        await waitFor(() => expect(trigger).toHaveFocus());
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
    });

    it('opens and focuses an encoded fragment, then allows the visitor to close it', async () => {
        window.history.replaceState(null, '', '#fid%2Dgeo');
        const user = userEvent.setup();
        render(<CommunityDescription communities={pair} />);
        const trigger = screen.getByRole('button', { name: fid.displayName });
        await waitFor(() => expect(trigger).toHaveFocus());
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
        expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
        await user.click(trigger);
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await user.click(screen.getByRole('button', { name: gfz.displayName }));
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });

    it('keeps the revealed community focused until the visitor takes over', async () => {
        window.history.replaceState(null, '', '#fid-geo');
        const user = userEvent.setup();
        render(<CommunityDescription communities={pair} />);
        const trigger = screen.getByRole('button', { name: fid.displayName });
        await waitFor(() => expect(trigger).toHaveFocus());

        // WebKit clears the focus this way when a stylesheet arrives after the reveal.
        act(() => trigger.blur());
        expect(document.body).toHaveFocus();
        await waitFor(() => expect(trigger).toHaveFocus());

        await user.click(screen.getByRole('heading', { level: 1 }));
        await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        expect(trigger).not.toHaveFocus();
    });

    it('does not take the focus back when the visitor acts before it is restored', async () => {
        window.history.replaceState(null, '', '#fid-geo');
        render(<CommunityDescription communities={pair} />);
        const trigger = screen.getByRole('button', { name: fid.displayName });
        await waitFor(() => expect(trigger).toHaveFocus());

        act(() => trigger.blur());
        fireEvent.pointerDown(document.body);
        await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        expect(document.body).toHaveFocus();
    });

    it.each(['hashchange', 'popstate', 'pageshow', 'inertia'])(
        'reveals new fragments following %s navigation without closing other panels',
        async (event) => {
            render(<CommunityDescription communities={pair} />);
            fireEvent.click(screen.getByRole('button', { name: fid.displayName }));
            act(() => {
                window.history.replaceState(null, '', '#gfz');
                if (event === 'inertia') navigation.callback?.();
                else window.dispatchEvent(new Event(event));
            });
            await waitFor(() => expect(screen.getByRole('button', { name: gfz.displayName })).toHaveFocus());
            expect(screen.getByRole('button', { name: fid.displayName })).toHaveAttribute('aria-expanded', 'true');
            expect(screen.getByRole('button', { name: gfz.displayName })).toHaveAttribute('aria-expanded', 'true');
        },
    );

    it.each(['#missing', '#%zz', ''])('ignores an unknown or malformed fragment %s', (hash) => {
        window.history.replaceState(null, '', `/communities/description${hash}`);
        render(<CommunityDescription communities={pair} />);
        for (const community of pair) expect(screen.getByRole('button', { name: community.displayName })).toHaveAttribute('aria-expanded', 'false');
        expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    });

    it('cleans up navigation listeners and pending scrolling when leaving the page', () => {
        const removeListener = vi.spyOn(window, 'removeEventListener');
        const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame');
        window.history.replaceState(null, '', '#fid-geo');
        const { unmount } = render(<CommunityDescription communities={pair} />);
        unmount();
        expect(navigation.unsubscribe).toHaveBeenCalledOnce();
        expect(removeListener).toHaveBeenCalledWith('hashchange', expect.any(Function));
        expect(removeListener).toHaveBeenCalledWith('popstate', expect.any(Function));
        expect(removeListener).toHaveBeenCalledWith('pageshow', expect.any(Function));
        expect(cancelFrame).toHaveBeenCalled();
    });
});

describe.each([
    ['overview', Communities, 'Communities', '/communities', 'communities-content'],
    ['description', CommunityDescription, 'Community Descriptions', '/communities/description', 'communities-description-content'],
] as const)('%s page', (_name, Page, title, path, contentId) => {
    it('has one main heading, metadata, a working skip link and the public footer', () => {
        render(<Page communities={pair} />);
        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title);
        expect(document.title).toBe(title);
        expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute('href', `https://dataservices.gfz.de${path}`);
        expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', `#${contentId}`);
        expect(screen.getByRole('main')).toHaveAttribute('id', contentId);
        expect(screen.getByRole('main')).toHaveAttribute('tabindex', '-1');
        expect(screen.getByRole('navigation', { name: 'Footer navigation' })).toBeVisible();
    });

    it('provides a useful empty state without inventing communities', () => {
        render(<Page communities={[]} />);
        expect(screen.getByText('No communities with published DOI resources are currently available.')).toBeVisible();
        expect(screen.getByRole('link', { name: 'Explore the Data Portal' })).toHaveAttribute('href', '/doi-search');
        expect(screen.queryByRole('list', { name: 'Communities' })).not.toBeInTheDocument();
    });
});
