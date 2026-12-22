import '@testing-library/jest-dom/vitest';

import { act, render as rawRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { settleRender } from '@tests/vitest/helpers/settled-render';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, Mock, vi } from 'vitest';

import Changelog, { browserNavigation } from '@/pages/changelog';

const render = settleRender(rawRender);

type TimelineNavProps = {
    releases: Array<{ version: string; date: string }>;
    activeIndex: number | null;
    onNavigate: (index: number) => void;
};

const pageMocks = vi.hoisted(() => ({
    timelineNavProps: null as TimelineNavProps | null,
    skipListItemRefAssignment: false,
    reducedMotionMatches: false,
    reducedMotionListeners: new Set<(event: MediaQueryListEvent) => void>(),
    panelAnimations: new Map<string, () => void>(),
}));

vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@inertiajs/react', () => ({
    Head: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/changelog-timeline-nav', () => ({
    ChangelogTimelineNav: (props: TimelineNavProps) => {
        pageMocks.timelineNavProps = props;
        return null;
    },
}));

vi.mock('@/components/ui/badge', () => ({
    Badge: ({ children, ...props }: { children?: React.ReactNode }) => <span {...props}>{children}</span>,
}));

type MotionButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
    whileHover?: unknown;
    whileTap?: unknown;
};

type MotionDivProps = React.HTMLAttributes<HTMLDivElement> & {
    initial?: unknown;
    animate?: unknown;
    exit?: unknown;
    transition?: unknown;
    onAnimationComplete?: () => void;
};

type MotionLiProps = React.HTMLAttributes<HTMLLIElement> & {
    initial?: unknown;
    animate?: unknown;
    transition?: unknown;
};

const consumeMotionOnlyProps = (...values: unknown[]) => {
    values.forEach(() => {
        // Accessing via forEach keeps Oxlint satisfied without mutating output.
    });
};

const sanitizeButtonMotionProps = ({ whileHover, whileTap, ...rest }: MotionButtonProps) => {
    consumeMotionOnlyProps(whileHover, whileTap);
    return rest;
};

const sanitizeDivMotionProps = ({ initial, animate, exit, transition, onAnimationComplete, ...rest }: MotionDivProps) => {
    consumeMotionOnlyProps(initial, animate, exit, transition);
    if (rest.id && onAnimationComplete) pageMocks.panelAnimations.set(rest.id, onAnimationComplete);
    return rest;
};

const sanitizeLiMotionProps = ({ initial, animate, transition, ...rest }: MotionLiProps) => {
    consumeMotionOnlyProps(initial, animate, transition);
    return rest;
};

vi.mock('framer-motion', () => ({
    AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    motion: {
        button: ({ children, ...props }: MotionButtonProps & { children?: React.ReactNode }) => {
            const rest = sanitizeButtonMotionProps(props);
            return <button {...rest}>{children}</button>;
        },
        div: ({ children, ...props }: MotionDivProps & { children?: React.ReactNode }) => {
            const rest = sanitizeDivMotionProps(props);
            return <div {...rest}>{children}</div>;
        },
        li: ({ children, ref, ...props }: MotionLiProps & { children?: React.ReactNode; ref?: React.Ref<HTMLLIElement> }) => {
            const rest = sanitizeLiMotionProps(props);

            if (pageMocks.skipListItemRefAssignment) {
                return <li {...rest}>{children}</li>;
            }

            return (
                <li ref={ref} {...rest}>
                    {children}
                </li>
            );
        },
    },
}));

vi.mock('lucide-react', () => ({
    Bug: () => <svg data-testid="bug-icon" />,
    ExternalLink: (props: React.SVGProps<SVGSVGElement>) => <svg data-testid="external-link-icon" {...props} />,
    Sparkles: () => <svg data-testid="sparkles-icon" />,
    TrendingUp: () => <svg data-testid="trending-up-icon" />,
}));

const setReducedMotion = (matches: boolean, options: { notify?: boolean } = {}) => {
    pageMocks.reducedMotionMatches = matches;

    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
            matches: query === '(prefers-reduced-motion: reduce)' ? pageMocks.reducedMotionMatches : false,
            media: query,
            onchange: null,
            addListener: vi.fn((listener: (event: MediaQueryListEvent) => void) => {
                if (query === '(prefers-reduced-motion: reduce)') {
                    pageMocks.reducedMotionListeners.add(listener);
                }
            }),
            removeListener: vi.fn((listener: (event: MediaQueryListEvent) => void) => {
                pageMocks.reducedMotionListeners.delete(listener);
            }),
            addEventListener: vi.fn((eventName: string, listener: (event: MediaQueryListEvent) => void) => {
                if (query === '(prefers-reduced-motion: reduce)' && eventName === 'change') {
                    pageMocks.reducedMotionListeners.add(listener);
                }
            }),
            removeEventListener: vi.fn((eventName: string, listener: (event: MediaQueryListEvent) => void) => {
                if (eventName === 'change') {
                    pageMocks.reducedMotionListeners.delete(listener);
                }
            }),
            dispatchEvent: vi.fn(),
        })),
    });

    if (options.notify) {
        const event = {
            matches,
            media: '(prefers-reduced-motion: reduce)',
        } as MediaQueryListEvent;

        pageMocks.reducedMotionListeners.forEach((listener) => {
            listener(event);
        });
    }
};

describe('Changelog', () => {
    beforeEach(() => {
        pageMocks.timelineNavProps = null;
        pageMocks.skipListItemRefAssignment = false;
        pageMocks.reducedMotionMatches = false;
        pageMocks.reducedMotionListeners.clear();
        pageMocks.panelAnimations.clear();

        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            json: () =>
                Promise.resolve([
                    {
                        version: '0.1.0',
                        date: '2024-12-01',
                        features: [
                            {
                                title: 'Resources workspace',
                                description: 'Browse curated resources with metadata badges and quick actions.',
                                references: [
                                    {
                                        type: 'pull_request',
                                        number: 1297,
                                        url: 'https://github.com/McNamara84/ernie/pull/1297',
                                    },
                                ],
                            },
                            {
                                title: 'Dashboard overview',
                                description: 'Surface key statistics like the total resource count.',
                                references: [
                                    {
                                        type: 'issue',
                                        number: 1285,
                                        url: 'https://github.com/McNamara84/ernie/issues/1285',
                                    },
                                    {
                                        type: 'pull_request',
                                        number: 1301,
                                        url: 'https://github.com/McNamara84/ernie/pull/1301',
                                    },
                                ],
                            },
                            {
                                title: 'Unsafe reference metadata',
                                description: 'Invalid reference URLs must remain plain text.',
                                references: [
                                    {
                                        type: 'issue',
                                        number: 1,
                                        url: 'javascript:alert(1)',
                                    },
                                    {
                                        type: 'pull_request',
                                        number: 2,
                                        url: 'https://example.com/McNamara84/ernie/pull/2',
                                    },
                                    {
                                        type: 'issue',
                                        number: 3,
                                        url: 'https://github.com/McNamara84/ernie/pull/3',
                                    },
                                    {
                                        type: 'issue',
                                        number: 4,
                                        url: 'not a URL',
                                    },
                                ],
                            },
                        ],
                    },
                    {
                        version: '0.1.1',
                        date: '2024-12-10',
                        fixes: [
                            {
                                title: 'Hotfix',
                                description: 'Quick patch release.',
                            },
                        ],
                    },
                    {
                        version: '0.2.0',
                        date: '2024-12-20',
                        improvements: [
                            {
                                title: 'Minor improvements',
                                description: 'UI enhancements.',
                            },
                        ],
                    },
                ]),
        }) as unknown as typeof fetch;

        // Mock scrollTo and scrollIntoView
        window.scrollTo = vi.fn();
        Element.prototype.scrollIntoView = vi.fn();
        setReducedMotion(false);

        // Reset hash between tests (handleNavigate uses pushState which persists)
        window.history.replaceState(null, '', window.location.pathname);

        // Mock IntersectionObserver without automatic callbacks so tests can
        // drive visibility changes explicitly through the test helper.
        global.IntersectionObserver = vi.fn().mockImplementation(function (this: IntersectionObserver, callback: IntersectionObserverCallback) {
            consumeMotionOnlyProps(callback);
            return {
                observe: vi.fn(),
                unobserve: vi.fn(),
                disconnect: vi.fn(),
                root: null,
                rootMargin: '',
                thresholds: [],
                takeRecords: vi.fn(() => []),
            };
        }) as unknown as typeof IntersectionObserver;
    });

    it('renders releases on a timeline, expands the latest by default, and toggles grouped details', async () => {
        const user = userEvent.setup();
        await render(<Changelog />);

        const list = await screen.findByRole('list', { name: /changelog timeline/i });
        expect(list).toBeInTheDocument();
        const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });
        const lastButton = await screen.findByRole('button', { name: /version 0.2.0/i });
        expect(firstButton).toBeInTheDocument();
        expect(lastButton).toBeInTheDocument();
        expect(firstButton).toHaveAttribute('aria-expanded', 'true');
        expect(await screen.findByText(/Resources workspace/i)).toBeInTheDocument();
        expect(screen.getByText(/Dashboard overview/i)).toBeInTheDocument();
        expect(screen.queryByText('No changes have been recorded for this version yet.')).not.toBeInTheDocument();
        await user.click(lastButton);
        expect(lastButton).toHaveAttribute('aria-expanded', 'true');
        expect(firstButton).toHaveAttribute('aria-expanded', 'false');
        expect(await screen.findByText(/Minor improvements/i)).toBeInTheDocument();
        expect(screen.getByText(/UI enhancements/i)).toBeInTheDocument();
        await user.click(lastButton);
        await vi.waitFor(() => {
            expect(screen.queryByText(/Minor improvements/i)).not.toBeInTheDocument();
        });
    });

    it.each([
        { name: 'empty change arrays', sections: { features: [], improvements: [], fixes: [] } },
        { name: 'omitted change arrays', sections: {} },
    ])('shows an empty state for a version with $name', async ({ sections }) => {
        vi.mocked(fetch).mockResolvedValueOnce({
            ok: true,
            json: async () => [{ version: '1.2.0dev', date: '2026-10-20', ...sections }],
        } as Response);

        const user = userEvent.setup();
        await render(<Changelog />);

        const button = await screen.findByRole('button', { name: /version 1\.2\.0dev/i });
        expect(button).toHaveAttribute('aria-expanded', 'true');
        const panel = screen.getByRole('region', { name: /version 1\.2\.0dev/i });
        expect(within(panel).getByText('No changes have been recorded for this version yet.')).toBeVisible();
        expect(within(panel).queryByRole('heading')).not.toBeInTheDocument();

        await user.click(button);
        expect(button).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByRole('region', { name: /version 1\.2\.0dev/i })).not.toBeInTheDocument();
        await user.click(button);
        expect(screen.getByText('No changes have been recorded for this version yet.')).toBeVisible();
    });

    it('renders optional GitHub references as safe external links with accessible labels', async () => {
        const user = userEvent.setup();
        await render(<Changelog />);

        await screen.findByRole('list', { name: /changelog timeline/i });

        const singleReferenceGroup = screen.getByRole('group', {
            name: 'Related GitHub references for Resources workspace',
        });
        const pullRequestLink = within(singleReferenceGroup).getByRole('link', {
            name: 'Open PR #1297 on GitHub (opens in a new tab)',
        });

        expect(pullRequestLink).toHaveTextContent('PR #1297');
        expect(pullRequestLink).toHaveAttribute('href', 'https://github.com/McNamara84/ernie/pull/1297');
        expect(pullRequestLink).toHaveAttribute('target', '_blank');
        expect(pullRequestLink).toHaveAttribute('rel', expect.stringContaining('noopener'));
        expect(pullRequestLink).toHaveAttribute('rel', expect.stringContaining('noreferrer'));
        expect(within(pullRequestLink).getByTestId('external-link-icon')).toHaveAttribute('aria-hidden', 'true');

        const multipleReferenceGroup = screen.getByRole('group', {
            name: 'Related GitHub references for Dashboard overview',
        });
        const issueLink = within(multipleReferenceGroup).getByRole('link', {
            name: 'Open Issue #1285 on GitHub (opens in a new tab)',
        });
        const secondPullRequestLink = within(multipleReferenceGroup).getByRole('link', {
            name: 'Open PR #1301 on GitHub (opens in a new tab)',
        });

        expect(issueLink).toHaveAttribute('href', 'https://github.com/McNamara84/ernie/issues/1285');
        expect(secondPullRequestLink).toHaveAttribute('href', 'https://github.com/McNamara84/ernie/pull/1301');
        expect(within(multipleReferenceGroup).getAllByRole('link')).toHaveLength(2);
        expect(screen.queryByRole('group', { name: 'Related GitHub references for Unsafe reference metadata' })).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /version 0\.1\.1/i }));

        expect(screen.queryByRole('group', { name: 'Related GitHub references for Hotfix' })).not.toBeInTheDocument();
    });

    it('colors anchors based on version changes', async () => {
        await render(<Changelog />);
        const anchors = await screen.findAllByTestId('version-anchor');
        expect(anchors[0]).toHaveClass('ring-red-500');
        expect(anchors[1]).toHaveClass('ring-blue-500');
        expect(anchors[2]).toHaveClass('ring-green-500');
    });

    it('shows an error message when fetch fails', async () => {
        (global.fetch as unknown as Mock).mockRejectedValueOnce(new Error('fail'));
        await render(<Changelog />);
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toMatch(/unable to load changelog/i);
    });

    it('shows an error message when the changelog request returns a non-ok response', async () => {
        (global.fetch as unknown as Mock).mockResolvedValueOnce({
            ok: false,
            json: vi.fn(),
        });

        const reloadSpy = vi.spyOn(browserNavigation, 'reload').mockImplementation(() => undefined);
        const user = userEvent.setup();

        await render(<Changelog />);

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toMatch(/unable to load changelog/i);

        await user.click(screen.getByRole('button', { name: /reload page/i }));

        expect(reloadSpy).toHaveBeenCalledTimes(1);
    });

    it.each([
        [401, /session has expired/i],
        [403, /unable to load changelog/i],
    ])('explains a %i response from the protected changelog API', async (status, message) => {
        (global.fetch as unknown as Mock).mockResolvedValueOnce({ ok: false, status, json: vi.fn() });

        await render(<Changelog />);

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toMatch(message);
    });

    it('fetches releases from /api/changelog', async () => {
        const fetchSpy = global.fetch as unknown as Mock;

        await render(<Changelog />);

        await screen.findByRole('list', { name: /changelog timeline/i });

        await vi.waitFor(() => {
            expect(fetchSpy).toHaveBeenCalledWith('/api/changelog', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
        });
    });

    it('does not refetch changelog data when reduced motion preference changes', async () => {
        const fetchSpy = global.fetch as unknown as Mock;

        await render(<Changelog />);

        await screen.findByRole('list', { name: /changelog timeline/i });
        expect(fetchSpy).toHaveBeenCalledTimes(1);

        await act(async () => {
            setReducedMotion(true, { notify: true });
        });

        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('opens the hash-targeted release on initial load', async () => {
        window.history.replaceState(null, '', '/changelog#v0.1.1');

        await render(<Changelog />);

        const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });
        const targetButton = screen.getByRole('button', { name: /version 0.1.1/i });

        expect(targetButton).toHaveAttribute('aria-expanded', 'true');
        expect(firstButton).toHaveAttribute('aria-expanded', 'false');
    });

    it('falls back to the first release for a missing version hash', async () => {
        window.history.replaceState(null, '', '/changelog#v9.9.9');

        await render(<Changelog />);

        const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });
        const secondButton = screen.getByRole('button', { name: /version 0.1.1/i });

        expect(firstButton).toHaveAttribute('aria-expanded', 'true');
        expect(secondButton).toHaveAttribute('aria-expanded', 'false');
    });

    it('ignores non-version hashes and keeps the default release open', async () => {
        window.history.replaceState(null, '', '/changelog#notes');

        await render(<Changelog />);

        const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });
        const secondButton = screen.getByRole('button', { name: /version 0.1.1/i });

        expect(firstButton).toHaveAttribute('aria-expanded', 'true');
        expect(secondButton).toHaveAttribute('aria-expanded', 'false');
    });

    it('opens the hash-targeted release when the hash changes', async () => {
        await render(<Changelog />);

        const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });
        const targetButton = screen.getByRole('button', { name: /version 0.2.0/i });

        await vi.waitFor(() => {
            expect(firstButton).toHaveAttribute('aria-expanded', 'true');
        });

        await act(async () => {
            window.history.pushState(null, '', '/changelog#v0.2.0');
            window.dispatchEvent(new HashChangeEvent('hashchange'));
        });

        await vi.waitFor(() => {
            expect(targetButton).toHaveAttribute('aria-expanded', 'true');
            expect(firstButton).toHaveAttribute('aria-expanded', 'false');
        });
    });

    it('keeps the open release stable when scroll-based highlighting changes', async () => {
        Object.defineProperty(window, 'innerHeight', { value: 1000, writable: true });

        await render(<Changelog />);

        const list = await screen.findByRole('list', { name: /changelog timeline/i });
        const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });
        const secondButton = screen.getByRole('button', { name: /version 0.1.1/i });
        const items = Array.from(list.children) as HTMLLIElement[];
        const createRect = (top: number, bottom: number) => ({
            x: 0,
            y: top,
            width: 400,
            height: bottom - top,
            top,
            right: 400,
            bottom,
            left: 0,
            toJSON: () => ({}),
        });

        Object.defineProperty(items[0], 'getBoundingClientRect', {
            configurable: true,
            value: () => createRect(0, 220),
        });
        Object.defineProperty(items[1], 'getBoundingClientRect', {
            configurable: true,
            value: () => createRect(320, 720),
        });
        Object.defineProperty(items[2], 'getBoundingClientRect', {
            configurable: true,
            value: () => createRect(760, 960),
        });

        await act(async () => {
            window.__testHelper_updateActiveRelease?.();
        });

        expect(pageMocks.timelineNavProps?.activeIndex).toBe(1);
        expect(firstButton).toHaveAttribute('aria-expanded', 'true');
        expect(secondButton).toHaveAttribute('aria-expanded', 'false');
    });

    it('announces release expansion and collapse in English', async () => {
        const user = userEvent.setup();

        await render(<Changelog />);

        const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });
        const status = screen.getByRole('status');

        await user.click(firstButton);
        expect(status).toHaveTextContent('Version 0.1.0 collapsed');

        await user.click(firstButton);
        expect(status).toHaveTextContent('Version 0.1.0 expanded');
    });

    it('updates the hash when opening a release by click and keeps it when collapsing', async () => {
        const user = userEvent.setup();

        await render(<Changelog />);

        const secondButton = await screen.findByRole('button', { name: /version 0.1.1/i });

        await user.click(secondButton);

        expect(window.location.hash).toBe('#v0.1.1');
        expect(secondButton).toHaveAttribute('aria-expanded', 'true');

        await user.click(secondButton);

        expect(window.location.hash).toBe('#v0.1.1');
        expect(secondButton).toHaveAttribute('aria-expanded', 'false');
    });

    it('clears a pending scroll when the target element ref is missing', async () => {
        pageMocks.skipListItemRefAssignment = true;
        setReducedMotion(true);
        window.history.replaceState(null, '', '/changelog#v0.1.1');
        const user = userEvent.setup();

        await render(<Changelog />);

        const targetButton = await screen.findByRole('button', { name: /version 0.1.1/i });

        expect(targetButton).toHaveAttribute('aria-expanded', 'true');
        expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();

        pageMocks.skipListItemRefAssignment = false;

        await user.click(targetButton);

        expect(targetButton).toHaveAttribute('aria-expanded', 'false');
        expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    });

    describe('scrolling after panel transitions', () => {
        let frames: Map<number, FrameRequestCallback>;
        let nextFrame: number;

        beforeEach(() => {
            frames = new Map();
            nextFrame = 0;
            vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
                frames.set(++nextFrame, callback);
                return nextFrame;
            });
            vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
                frames.delete(id);
            });
        });

        afterEach(() => {
            vi.restoreAllMocks();
        });

        const completePanel = (button: HTMLElement) => {
            const callback = pageMocks.panelAnimations.get(button.getAttribute('aria-controls')!);
            expect(callback).toBeDefined();
            act(() => callback!());
        };

        const renderFrame = () => {
            const callbacks = [...frames.values()];
            frames.clear();
            act(() => callbacks.forEach((callback) => callback(0)));
        };

        it('waits for the target panel animation and layout after timeline navigation', async () => {
            await render(<Changelog />);
            const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });
            const targetButton = screen.getByRole('button', { name: /version 0.1.1/i });
            const oldCompletion = pageMocks.panelAnimations.get(firstButton.getAttribute('aria-controls')!);

            act(() => pageMocks.timelineNavProps?.onNavigate(1));

            expect(targetButton).toHaveAttribute('aria-expanded', 'true');
            expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
            if (oldCompletion) act(() => oldCompletion());
            expect(frames.size).toBe(0);

            completePanel(targetButton);
            completePanel(targetButton);
            expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
            expect(frames.size).toBe(1);
            renderFrame();

            expect(Element.prototype.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ behavior: 'smooth', block: 'center' });
            expect((Element.prototype.scrollIntoView as Mock).mock.instances[0]).toBe(targetButton.closest('li'));
        });

        it('scrolls to an initial deep link without waiting for its disabled enter animation', async () => {
            window.history.replaceState(null, '', '/changelog#v0.1.1');
            await render(<Changelog />);
            const targetButton = await screen.findByRole('button', { name: /version 0.1.1/i });

            expect(targetButton).toHaveAttribute('aria-expanded', 'true');
            await waitFor(() => {
                expect(Element.prototype.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ behavior: 'smooth', block: 'center' });
            });
            expect(frames.size).toBe(0);
            expect((Element.prototype.scrollIntoView as Mock).mock.instances[0]).toBe(targetButton.closest('li'));
        });

        it('ignores a completed or queued scroll after another release is selected', async () => {
            await render(<Changelog />);
            const secondButton = await screen.findByRole('button', { name: /version 0.1.1/i });
            const thirdButton = screen.getByRole('button', { name: /version 0.2.0/i });

            act(() => pageMocks.timelineNavProps?.onNavigate(1));
            completePanel(secondButton);
            act(() => pageMocks.timelineNavProps?.onNavigate(2));
            renderFrame();
            completePanel(secondButton);

            expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
            expect(frames.size).toBe(0);
            completePanel(thirdButton);
            renderFrame();
            expect(Element.prototype.scrollIntoView).toHaveBeenCalledOnce();
            expect((Element.prototype.scrollIntoView as Mock).mock.instances[0]).toBe(thirdButton.closest('li'));
        });

        it('does not scroll to a release collapsed before the layout frame', async () => {
            const user = userEvent.setup();
            await render(<Changelog />);
            const targetButton = await screen.findByRole('button', { name: /version 0.1.1/i });
            act(() => pageMocks.timelineNavProps?.onNavigate(1));
            completePanel(targetButton);
            await user.click(targetButton);
            renderFrame();

            expect(targetButton).toHaveAttribute('aria-expanded', 'false');
            expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
        });

        it('cancels the pending layout frame when the page is unmounted', async () => {
            const page = await render(<Changelog />);
            const targetButton = await screen.findByRole('button', { name: /version 0.1.1/i });
            act(() => pageMocks.timelineNavProps?.onNavigate(1));
            completePanel(targetButton);
            expect(frames.size).toBe(1);

            page.unmount();

            expect(frames.size).toBe(0);
            expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
        });
    });

    it('ignores navigation requests for an out-of-range release index', async () => {
        await render(<Changelog />);

        const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });

        await act(async () => {
            pageMocks.timelineNavProps?.onNavigate(99);
        });

        expect(firstButton).toHaveAttribute('aria-expanded', 'true');
    });

    it('uses auto scrolling and reduced-motion variants when reduced motion is enabled', async () => {
        setReducedMotion(true);
        window.history.replaceState(null, '', '/changelog#v0.1.1');

        await render(<Changelog />);

        const targetButton = await screen.findByRole('button', { name: /version 0.1.1/i });

        expect(targetButton).toHaveAttribute('aria-expanded', 'true');
        await vi.waitFor(() => {
            expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' });
        });
    });

    it('gives each release the anchor that its fragment points to', async () => {
        await render(<Changelog />);

        const button = await screen.findByRole('button', { name: /version 0.1.1/i });

        expect(document.getElementById('v0.1.1')).toContainElement(button);
    });

    it('uses auto scrolling when opening a release by click in reduced-motion mode', async () => {
        setReducedMotion(true);

        const user = userEvent.setup();

        await render(<Changelog />);

        const secondButton = await screen.findByRole('button', { name: /version 0.1.1/i });

        (Element.prototype.scrollIntoView as Mock).mockClear();

        await user.click(secondButton);

        expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' });
    });

    describe('keyboard navigation', () => {
        beforeEach(() => {
            vi.useFakeTimers({ shouldAdvanceTime: false });
        });
        afterEach(() => {
            vi.useRealTimers();
        });

        it('moves to next release with ArrowDown', async () => {
            await render(<Changelog />);
            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
            });

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
            });

            expect(screen.getByRole('button', { name: /version 0.1.1/i })).toHaveAttribute('aria-expanded', 'true');
        });

        it('moves to previous release with ArrowUp', async () => {
            await render(<Changelog />);
            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
            });

            // Navigate to second release first
            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
            });
            expect(screen.getByRole('button', { name: /version 0.1.1/i })).toHaveAttribute('aria-expanded', 'true');

            // Navigate back up
            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
            });
            expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
        });

        it('moves down with j key', async () => {
            await render(<Changelog />);
            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
            });

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
            });

            expect(screen.getByRole('button', { name: /version 0.1.1/i })).toHaveAttribute('aria-expanded', 'true');
        });

        it('goes to first release with Home', async () => {
            await render(<Changelog />);
            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toBeInTheDocument();
            });

            // Navigate down twice to reach the last release
            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
            });
            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
            });

            // Then Home
            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
            });

            expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
        });

        it('goes to last release with End', async () => {
            await render(<Changelog />);
            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toBeInTheDocument();
            });

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
            });

            expect(screen.getByRole('button', { name: /version 0.2.0/i })).toHaveAttribute('aria-expanded', 'true');
        });

        it('does not move past the last release with ArrowDown', async () => {
            await render(<Changelog />);

            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
            });

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
                await vi.runAllTimersAsync();
            });

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
                await vi.runAllTimersAsync();
            });

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
                await vi.runAllTimersAsync();
            });

            expect(screen.getByRole('button', { name: /version 0.2.0/i })).toHaveAttribute('aria-expanded', 'true');
        });

        it('does not move above the first release with ArrowUp', async () => {
            await render(<Changelog />);
            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
            });

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
            });

            expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
        });

        it('toggles the current release with Enter and Space', async () => {
            await render(<Changelog />);

            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
            });

            const firstButton = screen.getByRole('button', { name: /version 0.1.0/i });
            const status = screen.getByRole('status');
            expect(firstButton).toHaveAttribute('aria-expanded', 'true');

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                await vi.runAllTimersAsync();
            });

            expect(firstButton).toHaveAttribute('aria-expanded', 'false');
            expect(status).toHaveTextContent('Version 0.1.0 collapsed');

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
                await vi.runAllTimersAsync();
            });

            expect(firstButton).toHaveAttribute('aria-expanded', 'true');
            expect(status).toHaveTextContent('Version 0.1.0 expanded');
        });

        it('opens the currently highlighted release with Enter and synchronizes the hash', async () => {
            Object.defineProperty(window, 'innerHeight', { value: 1000, writable: true });

            await render(<Changelog />);

            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
            });

            const list = screen.getByRole('list', { name: /changelog timeline/i });
            const firstButton = screen.getByRole('button', { name: /version 0.1.0/i });
            const secondButton = screen.getByRole('button', { name: /version 0.1.1/i });
            const items = Array.from(list.children) as HTMLLIElement[];
            const createRect = (top: number, bottom: number) => ({
                x: 0,
                y: top,
                width: 400,
                height: bottom - top,
                top,
                right: 400,
                bottom,
                left: 0,
                toJSON: () => ({}),
            });

            Object.defineProperty(items[0], 'getBoundingClientRect', {
                configurable: true,
                value: () => createRect(0, 220),
            });
            Object.defineProperty(items[1], 'getBoundingClientRect', {
                configurable: true,
                value: () => createRect(320, 720),
            });
            Object.defineProperty(items[2], 'getBoundingClientRect', {
                configurable: true,
                value: () => createRect(760, 960),
            });

            await act(async () => {
                window.__testHelper_updateActiveRelease?.();
            });

            expect(pageMocks.timelineNavProps?.activeIndex).toBe(1);

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                await vi.runAllTimersAsync();
            });

            expect(firstButton).toHaveAttribute('aria-expanded', 'false');
            expect(secondButton).toHaveAttribute('aria-expanded', 'true');
            expect(window.location.hash).toBe('#v0.1.1');
        });

        it('ignores shortcut handling for interactive timeline buttons', async () => {
            await render(<Changelog />);

            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
            });

            const firstButton = screen.getByRole('button', { name: /version 0.1.0/i });
            const secondButton = screen.getByRole('button', { name: /version 0.1.1/i });

            secondButton.focus();

            const arrowEvent = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });

            await act(async () => {
                secondButton.dispatchEvent(arrowEvent);
                await vi.runAllTimersAsync();
            });

            expect(arrowEvent.defaultPrevented).toBe(false);
            expect(firstButton).toHaveAttribute('aria-expanded', 'true');
            expect(secondButton).toHaveAttribute('aria-expanded', 'false');

            const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });

            await act(async () => {
                secondButton.dispatchEvent(enterEvent);
                await vi.runAllTimersAsync();
            });

            expect(enterEvent.defaultPrevented).toBe(false);
            expect(firstButton).toHaveAttribute('aria-expanded', 'true');
            expect(secondButton).toHaveAttribute('aria-expanded', 'false');
        });

        it('ignores shortcuts when the keyboard event is already prevented', async () => {
            await render(<Changelog />);

            await vi.waitFor(() => {
                expect(screen.getByRole('button', { name: /version 0.1.0/i })).toHaveAttribute('aria-expanded', 'true');
            });

            const firstButton = screen.getByRole('button', { name: /version 0.1.0/i });
            const secondButton = screen.getByRole('button', { name: /version 0.1.1/i });
            const preventedEvent = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });

            preventedEvent.preventDefault();

            await act(async () => {
                window.dispatchEvent(preventedEvent);
                await vi.runAllTimersAsync();
            });

            expect(preventedEvent.defaultPrevented).toBe(true);
            expect(firstButton).toHaveAttribute('aria-expanded', 'true');
            expect(secondButton).toHaveAttribute('aria-expanded', 'false');
        });

        it('ignores keyboard navigation when there are no releases', async () => {
            (global.fetch as unknown as Mock).mockResolvedValueOnce({
                ok: true,
                json: () => Promise.resolve([]),
            });

            await render(<Changelog />);
            expect(screen.getByRole('heading', { name: /changelog/i })).toBeInTheDocument();

            await vi.waitFor(() => {
                expect(screen.queryByRole('button', { name: /version/i })).not.toBeInTheDocument();
            });

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
                await vi.runAllTimersAsync();
            });

            expect(screen.queryByRole('button', { name: /version/i })).not.toBeInTheDocument();
        });
    });

    describe('isNewRelease badge', () => {
        it('shows New badge for releases within 14 days', async () => {
            const today = new Date().toISOString().split('T')[0];
            (global.fetch as unknown as Mock).mockResolvedValueOnce({
                ok: true,
                json: () =>
                    Promise.resolve([
                        {
                            version: '2.0.0',
                            date: today,
                            features: [{ title: 'Fresh Feature', description: 'Just added.' }],
                        },
                    ]),
            });

            await render(<Changelog />);
            await screen.findByRole('button', { name: /version 2.0.0/i });

            expect(screen.getByText('New')).toBeInTheDocument();
        });

        it('does not show New badge for releases older than 14 days', async () => {
            (global.fetch as unknown as Mock).mockResolvedValueOnce({
                ok: true,
                json: () =>
                    Promise.resolve([
                        {
                            version: '1.0.0',
                            date: '2020-01-01',
                            features: [{ title: 'Old Feature', description: 'Long ago.' }],
                        },
                    ]),
            });

            await render(<Changelog />);
            await screen.findByRole('button', { name: /version 1.0.0/i });

            expect(screen.queryByText('New')).not.toBeInTheDocument();
        });

        it('does not show New badge for releases at index > 2 even if recent', async () => {
            const today = new Date().toISOString().split('T')[0];
            (global.fetch as unknown as Mock).mockResolvedValueOnce({
                ok: true,
                json: () =>
                    Promise.resolve([
                        { version: '4.0.0', date: today, features: [{ title: 'F1', description: 'D1' }] },
                        { version: '3.0.0', date: today, features: [{ title: 'F2', description: 'D2' }] },
                        { version: '2.0.0', date: today, features: [{ title: 'F3', description: 'D3' }] },
                        { version: '1.0.0', date: today, features: [{ title: 'F4', description: 'D4' }] },
                    ]),
            });

            await render(<Changelog />);
            await screen.findByRole('button', { name: /version 1.0.0/i });

            // First 3 releases (index 0,1,2) get the badge; 4th (index 3) does not
            const badges = screen.getAllByText('New');
            expect(badges).toHaveLength(3);
        });
    });

    describe('section icons', () => {
        it('renders sparkles icon for features section', async () => {
            const user = userEvent.setup();
            await render(<Changelog />);
            // First release should be expanded by default; click to ensure it's open
            const firstButton = await screen.findByRole('button', { name: /version 0.1.0/i });
            if (firstButton.getAttribute('aria-expanded') !== 'true') {
                await user.click(firstButton);
            }

            expect(await screen.findByTestId('sparkles-icon')).toBeInTheDocument();
        });

        it('renders bug icon for fixes section', async () => {
            const user = userEvent.setup();
            await render(<Changelog />);
            const fixesButton = await screen.findByRole('button', { name: /version 0.1.1/i });
            await user.click(fixesButton);

            expect(await screen.findByTestId('bug-icon')).toBeInTheDocument();
        });

        it('renders trending-up icon for improvements section', async () => {
            const user = userEvent.setup();
            await render(<Changelog />);
            const improvementsButton = await screen.findByRole('button', { name: /version 0.2.0/i });
            // Ensure it's collapsed first, then open it
            if (improvementsButton.getAttribute('aria-expanded') === 'true') {
                await user.click(improvementsButton); // collapse
            }
            await user.click(improvementsButton); // expand

            expect(await screen.findByTestId('trending-up-icon')).toBeInTheDocument();
        });
    });
});
