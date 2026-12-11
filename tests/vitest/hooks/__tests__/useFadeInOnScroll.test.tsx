/**
 * @vitest-environment jsdom
 */

import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFadeInOnScroll } from '@/pages/LandingPages/hooks/useFadeInOnScroll';

// Mock use-reduced-motion hook
vi.mock('@/hooks/use-reduced-motion', () => ({
    useReducedMotion: vi.fn(() => false),
}));

import { useReducedMotion } from '@/hooks/use-reduced-motion';

/**
 * Test wrapper that attaches the callback ref to an actual DOM element.
 * The new API returns a callback ref (element => void) instead of { ref, isVisible }.
 */
function TestComponent({ threshold }: { threshold?: number } = {}) {
    const fadeRef = useFadeInOnScroll({ threshold });
    return (
        <div ref={fadeRef} data-testid="target" className="fade-in-on-scroll">
            content
        </div>
    );
}

describe('useFadeInOnScroll', () => {
    beforeEach(() => {
        vi.mocked(useReducedMotion).mockReturnValue(false);
        // Simulate the inline Blade script that runs before first paint
        document.documentElement.classList.add('js-fade-ready');
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.documentElement.classList.remove('js-fade-ready');
    });

    it('does not add is-visible class before observer triggers', () => {
        // Override the global mock so the observer does NOT auto-trigger
        const originalIO = globalThis.IntersectionObserver;
        globalThis.IntersectionObserver = class {
            observe() {}
            unobserve() {}
            disconnect() {}
        } as unknown as typeof IntersectionObserver;

        render(<TestComponent />);
        expect(screen.getByTestId('target')).not.toHaveClass('is-visible');

        globalThis.IntersectionObserver = originalIO;
    });

    it('adds is-visible class when IntersectionObserver triggers', () => {
        // The global mock IntersectionObserver in vitest.setup.ts immediately
        // triggers isIntersecting: true, so is-visible class should be added
        render(<TestComponent />);
        expect(screen.getByTestId('target')).toHaveClass('is-visible');
    });

    it('observes with a zero threshold by default so very tall cards can intersect', () => {
        let observerOptions: IntersectionObserverInit | undefined;

        class CapturingIntersectionObserver {
            constructor(_callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
                observerOptions = options;
            }

            observe() {}
            unobserve() {}
            disconnect() {}
            takeRecords(): IntersectionObserverEntry[] {
                return [];
            }

            readonly root = null;
            readonly rootMargin = '0px';
            readonly thresholds = [0];
        }

        vi.stubGlobal('IntersectionObserver', CapturingIntersectionObserver);
        render(<TestComponent />);

        expect(observerOptions).toEqual({ threshold: 0 });
    });

    it('respects reduced motion by adding is-visible immediately', () => {
        vi.mocked(useReducedMotion).mockReturnValue(true);

        render(<TestComponent />);
        expect(screen.getByTestId('target')).toHaveClass('is-visible');
    });

    it('accepts a custom threshold option', () => {
        render(<TestComponent threshold={0.5} />);
        expect(screen.getByTestId('target')).toHaveClass('is-visible');
    });

    it('mounts without an observer target when the ref is empty', () => {
        function NoRefComponent() {
            const fadeRef = useFadeInOnScroll();
            void fadeRef;
            return <span data-testid="no-ref">content</span>;
        }

        render(<NoRefComponent />);
        expect(screen.getByTestId('no-ref')).toBeInTheDocument();
    });

    it('expects js-fade-ready class set by Blade inline script', () => {
        // The inline <script> in app.blade.php adds js-fade-ready before first paint.
        // The hook itself does NOT manage this class.
        expect(document.documentElement).toHaveClass('js-fade-ready');
    });
});
