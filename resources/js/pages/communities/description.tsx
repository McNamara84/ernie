import { Head, Link, router } from '@inertiajs/react';
import { useEffect, useState } from 'react';

import { CommunitiesEmpty } from '@/components/communities/CommunitiesEmpty';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import HomeLayout from '@/layouts/home-layout';
import { buildCommunitySearchUrl } from '@/lib/portal-filter-url';
import type { CommunitiesPageProps } from '@/types/communities';

export default function CommunityDescription({ communities }: CommunitiesPageProps) {
    const [openCommunities, setOpenCommunities] = useState<string[]>([]);

    useEffect(() => {
        let frame: number | undefined;
        let revealed: HTMLButtonElement | null | undefined;
        const revealFragment = () => {
            if (frame !== undefined) cancelAnimationFrame(frame);
            let slug: string;
            try {
                slug = decodeURIComponent(window.location.hash.slice(1));
            } catch {
                return;
            }
            slug = slug.replace(/^datacenter-([a-f0-9]{64})$/, 'community-$1');
            if (!communities.some((community) => community.slug === slug)) return;

            setOpenCommunities((current) => (current.includes(slug) ? current : [...current, slug]));
            // Wait until the controlled panel has opened before scrolling/focusing.
            frame = requestAnimationFrame(() => {
                const item = document.getElementById(slug);
                item?.scrollIntoView({ block: 'start', behavior: 'instant' });
                revealed = item?.querySelector<HTMLButtonElement>('[data-slot="accordion-trigger"]');
                revealed?.focus({ preventScroll: true });
            });
        };
        // WebKit repeats its own fragment navigation when a stylesheet arrives late. The panel
        // with the fragment id cannot take focus, so that navigation clears it. Return the focus
        // to the heading until the visitor takes over.
        const restoreFocus = (event: FocusEvent) => {
            const heading = revealed;
            if (!heading || event.target !== heading || event.relatedTarget) return;
            requestAnimationFrame(() => {
                if (revealed === heading && document.activeElement === document.body) heading.focus({ preventScroll: true });
            });
        };
        const releaseFocus = () => {
            revealed = null;
        };

        revealFragment();
        window.addEventListener('hashchange', revealFragment);
        window.addEventListener('popstate', revealFragment);
        // Firefox restores native focus after a reload; reveal once more after
        // page presentation, including restoration from the back/forward cache.
        window.addEventListener('pageshow', revealFragment);
        document.addEventListener('focusout', restoreFocus);
        document.addEventListener('pointerdown', releaseFocus, true);
        document.addEventListener('keydown', releaseFocus, true);
        const removeNavigate = router.on('navigate', revealFragment);
        return () => {
            if (frame !== undefined) cancelAnimationFrame(frame);
            window.removeEventListener('hashchange', revealFragment);
            window.removeEventListener('popstate', revealFragment);
            window.removeEventListener('pageshow', revealFragment);
            document.removeEventListener('focusout', restoreFocus);
            document.removeEventListener('pointerdown', releaseFocus, true);
            document.removeEventListener('keydown', releaseFocus, true);
            releaseFocus();
            removeNavigate();
        };
    }, [communities]);

    return (
        <HomeLayout page="communities-description">
            <Head title="Community Descriptions">
                <meta
                    name="description"
                    content="Learn about the communities represented in GFZ Data Services and explore publications from their projects, networks and international services."
                />
                <link rel="canonical" href="https://dataservices.gfz.de/communities/description" />
            </Head>
            <div className="border-b bg-muted/40 px-5 py-9 [overflow-wrap:anywhere] sm:px-8 sm:py-12">
                <div className="mx-auto max-w-6xl space-y-5">
                    <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Community Descriptions</h1>
                    <p className="max-w-4xl text-base leading-8 text-muted-foreground">
                        Discover the communities behind our data publications. Open a community to learn more about its work and find its
                        publications.
                    </p>
                    <Link href="/communities" className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">
                        Back to communities
                    </Link>
                </div>
            </div>
            <div className="mx-auto max-w-6xl px-5 py-9 [overflow-wrap:anywhere] sm:px-8 sm:py-12">
                {communities.length === 0 ? (
                    <CommunitiesEmpty />
                ) : (
                    <Accordion type="multiple" value={openCommunities} onValueChange={setOpenCommunities}>
                        {communities.map((community) => (
                            <AccordionItem key={community.slug} value={community.slug} id={community.slug} className="scroll-mt-6">
                                <AccordionTrigger headingLevel={2} className="min-h-14 min-w-0 text-base sm:text-lg">
                                    {community.displayName}
                                </AccordionTrigger>
                                <AccordionContent className="space-y-5 text-base leading-8 motion-reduce:animate-none">
                                    {community.logo && (
                                        <img
                                            src={community.logo.src}
                                            width={community.logo.width}
                                            height={community.logo.height}
                                            alt=""
                                            loading="lazy"
                                            decoding="async"
                                            className="h-28 w-48 rounded bg-white object-contain p-2"
                                        />
                                    )}
                                    {community.description.map((paragraph, index) => (
                                        <p key={index} className="max-w-4xl text-muted-foreground">
                                            {paragraph}
                                        </p>
                                    ))}
                                    <div className="flex flex-wrap items-center gap-x-7 gap-y-3">
                                        <Link
                                            href={buildCommunitySearchUrl(community.communityName)}
                                            className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
                                            aria-label={`View publications: ${community.displayName}`}
                                        >
                                            View publications
                                        </Link>
                                        {community.links.map((link) => (
                                            <a
                                                key={link.href}
                                                href={link.href}
                                                className="inline-flex min-h-11 items-center underline underline-offset-4"
                                            >
                                                {link.label}
                                            </a>
                                        ))}
                                        <a
                                            href={`#${community.slug}`}
                                            className="inline-flex min-h-11 items-center underline underline-offset-4"
                                            aria-label={`Direct link: ${community.displayName}`}
                                        >
                                            Direct link
                                        </a>
                                    </div>
                                </AccordionContent>
                            </AccordionItem>
                        ))}
                    </Accordion>
                )}
            </div>
        </HomeLayout>
    );
}
