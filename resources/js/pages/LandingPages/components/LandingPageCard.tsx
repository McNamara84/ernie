import type { ComponentPropsWithoutRef, ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { useFadeInOnScroll } from '../hooks/useFadeInOnScroll';

/**
 * Extends `<section>` props but intentionally omits `ref` so consumers
 * cannot accidentally override the internal `fadeRef` used for scroll-
 * triggered fade-in.
 */
interface LandingPageCardProps extends ComponentPropsWithoutRef<'section'> {
    children: ReactNode;
    /** When true, the card is immediately visible without scroll-triggered fade-in. */
    disableFadeIn?: boolean;
}

/**
 * Shared card wrapper for landing page sections.
 *
 * Provides consistent visual styling (border, shadow, dark mode) and
 * integrates the scroll-triggered fade-in animation via CSS class.
 */
export function LandingPageCard({ className, children, disableFadeIn = false, ...props }: LandingPageCardProps) {
    const fadeRef = useFadeInOnScroll();

    return (
        <section
            ref={disableFadeIn ? undefined : fadeRef}
            data-slot="landing-page-card"
            className={cn(
                'max-w-full min-w-0 overflow-hidden rounded-lg border border-gray-200 bg-white p-4 shadow-sm hover:shadow-md sm:p-6 dark:border-gray-700 dark:bg-gray-800 [&_h2]:wrap-anywhere [&_h3]:wrap-anywhere',
                !disableFadeIn && 'fade-in-on-scroll',
                className,
            )}
            {...props}
        >
            {children}
        </section>
    );
}
