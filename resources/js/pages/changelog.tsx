import { Head } from '@inertiajs/react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bug, ExternalLink, Sparkles, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ChangelogTimelineNav } from '@/components/changelog-timeline-nav';
import { Button } from '@/components/ui/button';
import AppLayout from '@/layouts/app-layout';
import { getReleaseKind } from '@/lib/changelog-release-kind';

// Type declaration for test helpers exposed on window object
declare global {
    interface Window {
        __enableChangelogTestHelpers?: boolean;
        __testHelper_updateActiveRelease?: () => void;
        __testHelper_expandRelease?: (index: number) => void;
    }
}

type GitHubReference = {
    type: 'issue' | 'pull_request';
    number: number;
    url: string;
};

type Change = {
    title: string;
    description: string;
    references?: GitHubReference[];
};

type Release = {
    version: string;
    date: string;
    features?: Change[];
    improvements?: Change[];
    fixes?: Change[];
};

const sectionConfig: Record<
    keyof Omit<Release, 'version' | 'date'>,
    { label: string; color: string; icon: React.ComponentType<{ className?: string }> }
> = {
    features: { label: 'Features', color: 'text-green-700', icon: Sparkles },
    improvements: { label: 'Improvements', color: 'text-blue-700', icon: TrendingUp },
    fixes: { label: 'Fixes', color: 'text-red-700', icon: Bug },
};

const getReferenceLabel = (reference: GitHubReference): string => `${reference.type === 'pull_request' ? 'PR' : 'Issue'} #${reference.number}`;

const isSafeGitHubReference = (reference: GitHubReference): boolean => {
    if (!['issue', 'pull_request'].includes(reference.type) || !Number.isInteger(reference.number) || reference.number <= 0) {
        return false;
    }

    try {
        const url = new URL(reference.url);
        const pathSegments = url.pathname.split('/').filter(Boolean);
        const expectedReferenceType = reference.type === 'pull_request' ? 'pull' : 'issues';

        return (
            url.protocol === 'https:' &&
            url.hostname === 'github.com' &&
            url.port === '' &&
            url.username === '' &&
            url.password === '' &&
            url.search === '' &&
            url.hash === '' &&
            pathSegments.length === 4 &&
            pathSegments[2] === expectedReferenceType &&
            pathSegments[3] === String(reference.number)
        );
    } catch {
        return false;
    }
};

export const browserNavigation = {
    reload: () => window.location.reload(),
};

/** Without animation, a closed panel leaves in the same render. Scrolling to the opened release then uses the final layout. */
function PanelPresence({ animated, children }: { animated: boolean; children: React.ReactNode }) {
    return animated ? <AnimatePresence initial={false}>{children}</AnimatePresence> : children;
}

export default function Changelog() {
    const [releases, setReleases] = useState<Release[]>([]);
    const [openIndex, setOpenIndex] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
    const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
    const [announcement, setAnnouncement] = useState('');
    const releaseRefs = useRef<(HTMLLIElement | null)[]>([]);
    const pendingScrollRef = useRef<{ index: number; behavior: ScrollBehavior } | null>(null);
    const scrollFrameRef = useRef<number | null>(null);
    const hasRenderedReleasesRef = useRef(false);

    const getScrollBehavior = useCallback(
        (): ScrollBehavior => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'),
        [],
    );

    const shouldIgnoreGlobalShortcut = useCallback((event: KeyboardEvent) => {
        if (event.defaultPrevented) {
            return true;
        }

        const target = event.target;

        if (!(target instanceof HTMLElement)) {
            return false;
        }

        if (target.isContentEditable) {
            return true;
        }

        return target.closest('button, a[href], input, textarea, select, summary, [contenteditable="true"], [role="button"], [role="link"]') !== null;
    }, []);

    // Check for reduced motion preference
    useEffect(() => {
        const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
        setPrefersReducedMotion(mediaQuery.matches);

        const handleChange = (e: MediaQueryListEvent) => {
            setPrefersReducedMotion(e.matches);
        };

        mediaQuery.addEventListener('change', handleChange);
        return () => mediaQuery.removeEventListener('change', handleChange);
    }, []);

    const isNewRelease = (dateString: string, index: number) => {
        // Only show "New" badge for the first 3 releases
        if (index > 2) return false;

        // Only if less than 14 days old
        const releaseDate = new Date(dateString);
        const fourteenDaysAgo = new Date();
        fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
        return releaseDate >= fourteenDaysAgo;
    };

    const getReleaseIndexFromHash = useCallback((hash: string, sourceReleases: Release[]) => {
        const normalizedHash = hash.replace('#', '');

        if (!normalizedHash.startsWith('v')) {
            return null;
        }

        const version = normalizedHash.substring(1);
        const index = sourceReleases.findIndex((release) => release.version === version);

        return index === -1 ? null : index;
    }, []);

    // Fetch changelog data on mount
    useEffect(() => {
        fetch('/api/changelog', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
            .then((res) => {
                if (res.status === 401) {
                    throw new Error('Your session has expired. Reload to sign in again.');
                }
                if (!res.ok) {
                    throw new Error('Failed to fetch changelog');
                }
                return res.json();
            })
            .then((data: Release[]) => {
                setReleases(data);
                releaseRefs.current = new Array(data.length).fill(null);

                const hashIndex = getReleaseIndexFromHash(window.location.hash, data);

                if (hashIndex !== null) {
                    setOpenIndex(hashIndex);
                    setHighlightedIndex(hashIndex);
                    pendingScrollRef.current = {
                        index: hashIndex,
                        behavior: getScrollBehavior(),
                    };
                } else {
                    const defaultIndex = data.length > 0 ? 0 : null;

                    setOpenIndex(defaultIndex);
                    setHighlightedIndex(defaultIndex);
                }
            })
            .catch((reason: unknown) => {
                const message = reason instanceof Error ? reason.message : '';
                setError(message.startsWith('Your ') ? message : 'Unable to load changelog.');
            });
    }, [getReleaseIndexFromHash, getScrollBehavior]);

    const scrollPendingRelease = useCallback((index: number | null) => {
        const pendingScroll = pendingScrollRef.current;

        if (!pendingScroll || pendingScroll.index !== index) {
            return;
        }

        const element = releaseRefs.current[pendingScroll.index];

        if (!element) {
            pendingScrollRef.current = null;
            return;
        }

        element.scrollIntoView({ behavior: pendingScroll.behavior, block: 'center' });
        pendingScrollRef.current = null;
    }, []);

    const scrollAfterPanelAnimation = useCallback(
        (index: number) => {
            if (pendingScrollRef.current?.index !== index) return;

            if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current);

            // Let the completed height transition reach layout before centering.
            scrollFrameRef.current = requestAnimationFrame(() => {
                scrollFrameRef.current = null;
                scrollPendingRelease(index);
            });
        },
        [scrollPendingRelease],
    );

    useEffect(() => {
        // AnimatePresence skips the initial panel transition; reduced motion
        // also needs no animation callback before scrolling.
        if (!hasRenderedReleasesRef.current || pendingScrollRef.current?.behavior === 'auto') {
            scrollPendingRelease(openIndex);
        }
        hasRenderedReleasesRef.current = releases.length > 0;
    }, [releases, openIndex, scrollPendingRelease]);

    useEffect(
        () => () => {
            if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current);
        },
        [],
    );

    const navigateToRelease = useCallback(
        (
            index: number,
            options: {
                updateHash?: boolean;
                scrollBehavior?: ScrollBehavior;
            } = {},
        ) => {
            const targetRelease = releases[index];

            if (!targetRelease) {
                return;
            }

            const nextHash = `#v${targetRelease.version}`;

            if (options.updateHash !== false && window.location.hash !== nextHash) {
                window.history.pushState(null, '', nextHash);
            }

            setOpenIndex(index);
            setHighlightedIndex(index);
            pendingScrollRef.current = {
                index,
                behavior: options.scrollBehavior ?? getScrollBehavior(),
            };
        },
        [getScrollBehavior, releases],
    );

    // Handle external hash changes (for browser navigation or direct hash edits)
    useEffect(() => {
        if (releases.length === 0) return;

        const processHash = () => {
            const index = getReleaseIndexFromHash(window.location.hash, releases);

            if (index !== null) {
                navigateToRelease(index, { updateHash: false });
            }
        };

        // Listen for hash changes triggered outside navigateToRelease()
        window.addEventListener('hashchange', processHash);
        processHash();

        return () => {
            window.removeEventListener('hashchange', processHash);
        };
    }, [getReleaseIndexFromHash, navigateToRelease, releases]);

    // Helper function to find most visible release (extracted for reuse)
    const findMostVisibleRelease = useCallback(() => {
        let bestIndex = -1;
        let bestRatio = 0;

        const viewportHeight = window.innerHeight;
        const centerViewport = viewportHeight * 0.3; // Wider viewport window
        const centerViewportBottom = viewportHeight * 0.7;

        releaseRefs.current.forEach((ref, index) => {
            if (!ref) return;
            const rect = ref.getBoundingClientRect();

            // Element is in viewport center zone
            if (rect.top < centerViewportBottom && rect.bottom > centerViewport) {
                const visibleHeight = Math.min(rect.bottom, centerViewportBottom) - Math.max(rect.top, centerViewport);
                const ratio = visibleHeight / (centerViewportBottom - centerViewport);

                if (ratio > bestRatio) {
                    bestRatio = ratio;
                    bestIndex = index;
                }
            }
        });

        return bestIndex;
    }, []);

    // Update active release based on visibility (extracted for reuse)
    const updateActiveRelease = useCallback(() => {
        const mostVisibleIndex = findMostVisibleRelease();

        if (mostVisibleIndex !== -1) {
            setHighlightedIndex(mostVisibleIndex);
        }
    }, [findMostVisibleRelease]);

    // Test helpers are only exposed in explicit test contexts.
    useEffect(() => {
        if (typeof window === 'undefined') {
            return;
        }

        const shouldExposeTestHelpers = import.meta.env.MODE === 'test' || window.__enableChangelogTestHelpers === true;

        if (!shouldExposeTestHelpers) {
            delete window.__testHelper_updateActiveRelease;
            delete window.__testHelper_expandRelease;
            return;
        }

        window.__testHelper_updateActiveRelease = updateActiveRelease;
        window.__testHelper_expandRelease = (index: number) => {
            navigateToRelease(index);
        };

        return () => {
            delete window.__testHelper_updateActiveRelease;
            delete window.__testHelper_expandRelease;
        };
    }, [navigateToRelease, updateActiveRelease]);

    // Intersection Observer for scroll-based highlighting
    useEffect(() => {
        if (releases.length === 0) return;

        const observerOptions = {
            root: null,
            rootMargin: '-30% 0px -30% 0px', // Wider margin for better detection
            threshold: [0, 0.1, 0.25, 0.5, 0.75, 1.0],
        };

        let intersectionTimeout: ReturnType<typeof setTimeout>;

        const observerCallback = () => {
            // Debounce intersection updates to avoid rapid state changes during smooth scrolling
            clearTimeout(intersectionTimeout);
            intersectionTimeout = setTimeout(() => {
                updateActiveRelease();
            }, 100);
        };

        const observer = new IntersectionObserver(observerCallback, observerOptions);

        releaseRefs.current.forEach((ref) => {
            if (ref) observer.observe(ref);
        });

        // Additional scroll listener for better reliability
        let scrollTimeout: ReturnType<typeof setTimeout>;
        const handleScroll = () => {
            window.clearTimeout(scrollTimeout);
            scrollTimeout = setTimeout(updateActiveRelease, 50);
        };

        window.addEventListener('scroll', handleScroll, { passive: true });

        return () => {
            observer.disconnect();
            window.removeEventListener('scroll', handleScroll);
            window.clearTimeout(scrollTimeout);
            clearTimeout(intersectionTimeout); // Cleanup intersection debounce too
        };
    }, [releases, updateActiveRelease]);

    const handleNavigate = useCallback(
        (index: number) => {
            navigateToRelease(index);
        },
        [navigateToRelease],
    );

    // Keyboard navigation
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (releases.length === 0 || shouldIgnoreGlobalShortcut(event)) return;

            const currentIndex = highlightedIndex ?? openIndex ?? 0;

            switch (event.key) {
                case 'ArrowDown':
                case 'j':
                    event.preventDefault();
                    if (currentIndex < releases.length - 1) {
                        handleNavigate(currentIndex + 1);
                    }
                    break;
                case 'ArrowUp':
                case 'k':
                    event.preventDefault();
                    if (currentIndex > 0) {
                        handleNavigate(currentIndex - 1);
                    }
                    break;
                case 'Home':
                    event.preventDefault();
                    handleNavigate(0);
                    break;
                case 'End':
                    event.preventDefault();
                    handleNavigate(releases.length - 1);
                    break;
                case 'Enter':
                case ' ': {
                    event.preventDefault();
                    const currentRelease = releases[currentIndex];

                    if (!currentRelease) {
                        return;
                    }

                    const nextIsOpen = openIndex !== currentIndex;

                    if (nextIsOpen) {
                        setAnnouncement(`Version ${currentRelease.version} expanded`);
                        navigateToRelease(currentIndex);
                        break;
                    }

                    pendingScrollRef.current = null;
                    setHighlightedIndex(currentIndex);
                    setOpenIndex(null);
                    setAnnouncement(`Version ${currentRelease.version} collapsed`);
                    break;
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handleNavigate, highlightedIndex, navigateToRelease, openIndex, releases, shouldIgnoreGlobalShortcut]);

    const activeTimelineIndex = highlightedIndex ?? openIndex;

    return (
        <AppLayout breadcrumbs={[{ title: 'Changelog', href: '/changelog' }]}>
            <Head title="Changelog" />
            <div className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 md:px-6">
                <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_15rem]">
                    <div className="order-2 min-w-0 xl:order-1">
                        {/* Screen reader announcements */}
                        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                            {announcement}
                        </div>

                        <h1 className="mb-6 text-2xl font-semibold">Changelog</h1>
                        {error ? (
                            <div
                                role="alert"
                                aria-atomic="true"
                                className="rounded-lg border border-red-200 bg-red-50 p-6 dark:border-red-800 dark:bg-red-950/20"
                            >
                                <h2 className="mb-2 text-lg font-semibold text-red-800 dark:text-red-400">Failed to load changelog</h2>
                                <p className="mb-4 text-red-700 dark:text-red-300">{error}</p>
                                <Button onClick={() => browserNavigation.reload()} variant="destructive">
                                    Reload page
                                </Button>
                            </div>
                        ) : (
                            <ul className="relative space-y-4 border-l border-gray-300 pl-6" aria-label="Changelog Timeline">
                                {releases.map((release, index) => {
                                    const isOpen = openIndex === index;
                                    const buttonId = `release-trigger-${index}`;
                                    const panelId = `release-${index}`;
                                    const kind = getReleaseKind(releases, index);
                                    const ringColor = {
                                        major: 'ring-green-500',
                                        minor: 'ring-blue-500',
                                        patch: 'ring-red-500',
                                    }[kind];
                                    const gradientBg = {
                                        major: 'from-green-50 to-transparent dark:from-green-950/20',
                                        minor: 'from-blue-50 to-transparent dark:from-blue-950/20',
                                        patch: 'from-red-50 to-transparent dark:from-red-950/20',
                                    }[kind];

                                    return (
                                        <motion.li
                                            key={release.version}
                                            // Inertia scrolls to the top when a fragment has no matching element.
                                            id={`v${release.version}`}
                                            className="relative scroll-mt-20 md:scroll-mt-6"
                                            ref={(el) => {
                                                releaseRefs.current[index] = el;
                                            }}
                                            initial={prefersReducedMotion ? {} : { opacity: 0, x: -20 }}
                                            animate={prefersReducedMotion ? {} : { opacity: 1, x: 0 }}
                                            transition={
                                                prefersReducedMotion
                                                    ? {}
                                                    : {
                                                          duration: 0.2,
                                                          ease: 'easeOut',
                                                      }
                                            }
                                        >
                                            <div
                                                className={`rounded-lg bg-linear-to-r p-1 ${gradientBg} ${highlightedIndex === index ? 'ring-1 ring-slate-300/70 dark:ring-slate-700/70' : ''}`}
                                            >
                                                <span
                                                    aria-hidden="true"
                                                    data-testid="version-anchor"
                                                    className={`absolute top-3 -left-3 h-3 w-3 rounded-full bg-white ring-2 ${ringColor}`}
                                                ></span>
                                                <Button
                                                    onClick={() => {
                                                        const wasOpen = isOpen;
                                                        const nextIsOpen = !wasOpen;

                                                        // Announce for screen readers
                                                        setAnnouncement(
                                                            wasOpen ? `Version ${release.version} collapsed` : `Version ${release.version} expanded`,
                                                        );

                                                        if (nextIsOpen) {
                                                            navigateToRelease(index);
                                                            return;
                                                        }

                                                        pendingScrollRef.current = null;
                                                        setHighlightedIndex(index);
                                                        setOpenIndex(null);
                                                    }}
                                                    id={buttonId}
                                                    data-version={release.version}
                                                    aria-expanded={isOpen}
                                                    aria-controls={panelId}
                                                    type="button"
                                                    variant="ghost"
                                                    className="h-auto w-full justify-start rounded px-2 py-3 text-left whitespace-normal hover:bg-gray-50 focus-visible:ring-blue-500 dark:hover:bg-gray-800"
                                                >
                                                    <span className="flex flex-1 items-center gap-2">
                                                        <span className="font-medium">Version {release.version}</span>
                                                        {isNewRelease(release.date, index) && (
                                                            <span
                                                                className="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium text-white"
                                                                style={{ backgroundColor: '#000200' }}
                                                            >
                                                                New
                                                            </span>
                                                        )}
                                                    </span>
                                                    <span className="ml-4 text-sm text-gray-700 dark:text-gray-300">{release.date}</span>
                                                </Button>
                                                <PanelPresence animated={!prefersReducedMotion}>
                                                    {isOpen && (
                                                        <motion.div
                                                            id={panelId}
                                                            initial={prefersReducedMotion ? {} : { height: 0, opacity: 0 }}
                                                            animate={prefersReducedMotion ? {} : { height: 'auto', opacity: 1 }}
                                                            exit={prefersReducedMotion ? {} : { height: 0, opacity: 0 }}
                                                            transition={prefersReducedMotion ? {} : { duration: 0.2 }}
                                                            onAnimationComplete={() => scrollAfterPanelAnimation(index)}
                                                            className="mt-2 ml-5 border-l pl-4 text-sm text-gray-700"
                                                            role="region"
                                                            aria-labelledby={buttonId}
                                                        >
                                                            {!release.features?.length && !release.improvements?.length && !release.fixes?.length && (
                                                                <p className="py-2 text-gray-600 dark:text-gray-400">
                                                                    No changes have been recorded for this version yet.
                                                                </p>
                                                            )}
                                                            {(Object.keys(sectionConfig) as Array<keyof typeof sectionConfig>).map((key) => {
                                                                const items = release[key];
                                                                if (!items || items.length === 0) return null;
                                                                const Icon = sectionConfig[key].icon;
                                                                const iconTestId =
                                                                    key === 'features'
                                                                        ? 'sparkles-icon'
                                                                        : key === 'improvements'
                                                                          ? 'trending-up-icon'
                                                                          : 'bug-icon';
                                                                return (
                                                                    <section key={key} className="mb-4 last:mb-0">
                                                                        <h3
                                                                            className={`mb-1 flex items-center gap-1.5 font-semibold ${sectionConfig[key].color}`}
                                                                        >
                                                                            <Icon className="h-4 w-4" aria-hidden="true" data-testid={iconTestId} />
                                                                            {sectionConfig[key].label}
                                                                        </h3>
                                                                        <ul className="space-y-1">
                                                                            {items.map((item) => {
                                                                                const safeReferences = (item.references ?? []).filter(
                                                                                    isSafeGitHubReference,
                                                                                );

                                                                                return (
                                                                                    <li key={item.title}>
                                                                                        <p className="font-medium">{item.title}</p>
                                                                                        <p>{item.description}</p>
                                                                                        {safeReferences.length > 0 && (
                                                                                            <div
                                                                                                className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
                                                                                                role="group"
                                                                                                aria-label={`Related GitHub references for ${item.title}`}
                                                                                            >
                                                                                                <span className="font-medium text-gray-600 dark:text-gray-400">
                                                                                                    Related:
                                                                                                </span>
                                                                                                {safeReferences.map((reference) => {
                                                                                                    const label = getReferenceLabel(reference);

                                                                                                    return (
                                                                                                        <a
                                                                                                            key={`${reference.type}-${reference.number}-${reference.url}`}
                                                                                                            href={reference.url}
                                                                                                            target="_blank"
                                                                                                            rel="noopener noreferrer"
                                                                                                            aria-label={`Open ${label} on GitHub (opens in a new tab)`}
                                                                                                            className="inline-flex items-center gap-1 rounded-sm font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:outline-none dark:text-blue-300 dark:hover:text-blue-200 dark:focus-visible:ring-offset-gray-900"
                                                                                                        >
                                                                                                            {label}
                                                                                                            <ExternalLink
                                                                                                                className="h-3 w-3 shrink-0"
                                                                                                                aria-hidden="true"
                                                                                                            />
                                                                                                        </a>
                                                                                                    );
                                                                                                })}
                                                                                            </div>
                                                                                        )}
                                                                                    </li>
                                                                                );
                                                                            })}
                                                                        </ul>
                                                                    </section>
                                                                );
                                                            })}
                                                        </motion.div>
                                                    )}
                                                </PanelPresence>
                                            </div>
                                        </motion.li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                    <ChangelogTimelineNav releases={releases} activeIndex={activeTimelineIndex} onNavigate={handleNavigate} />
                </div>
            </div>
        </AppLayout>
    );
}
