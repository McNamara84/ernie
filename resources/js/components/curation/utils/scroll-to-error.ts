/**
 * Default delay (ms) after an accordion section opens before scrolling/focusing.
 * It matches the AccordionContent open animation (currently ~200 ms). An
 * animation that is still running after the delay is awaited separately.
 */
const ACCORDION_ANIMATION_DELAY_MS = 200;

const ACCORDION_CONTENT_SELECTOR = '[data-slot="accordion-content"]';

/** How often (ms) to check whether the page is still scrolling. */
const SCROLL_CHECK_INTERVAL_MS = 100;

/** The scroll counts as settled after this many checks without scrolling (500 ms). */
const SCROLL_SETTLED_CHECKS = 5;

/** Scroll anchoring comes back after this many checks at the latest (3 s). */
const SCROLL_MAX_CHECKS = 30;

let scrollAnchoringPauses = 0;

/**
 * Turn scroll anchoring off until the returned function is called.
 *
 * While the editor scrolls to an error, sections open and other content above
 * the visible part can change size. Scroll anchoring answers every such change
 * with a scroll adjustment, and WebKit stops a smooth scroll at the first
 * adjustment, far away from its target. Without anchoring, the scroll runs to
 * its target.
 */
function pauseScrollAnchoring(): () => void {
    const root = document.documentElement;
    scrollAnchoringPauses += 1;
    root.style.setProperty('overflow-anchor', 'none');

    let resumed = false;

    return () => {
        if (resumed) {
            return;
        }

        resumed = true;
        scrollAnchoringPauses -= 1;
        if (scrollAnchoringPauses === 0) {
            root.style.removeProperty('overflow-anchor');
        }
    };
}

/** Run the callback once the page has stopped scrolling. The returned function ends the wait without it. */
function afterScrollSettles(callback: () => void): () => void {
    let scrolled = false;
    let quietChecks = 0;
    let checks = 0;
    const onScroll = () => {
        scrolled = true;
    };

    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    const timer = window.setInterval(() => {
        checks += 1;
        quietChecks = scrolled ? 0 : quietChecks + 1;
        scrolled = false;

        if (quietChecks >= SCROLL_SETTLED_CHECKS || checks >= SCROLL_MAX_CHECKS) {
            stop();
            callback();
        }
    }, SCROLL_CHECK_INTERVAL_MS);
    const stop = () => {
        window.clearInterval(timer);
        document.removeEventListener('scroll', onScroll, { capture: true });
    };

    return stop;
}

/**
 * Accordion sections that are still opening or closing. Their height changes
 * in every frame, so a scroll that starts before they have finished aims at a
 * position that is about to move.
 */
function runningAccordionAnimations(): Animation[] {
    if (typeof document.getAnimations !== 'function') {
        return [];
    }

    return document.getAnimations().filter((animation) => {
        const target = (animation.effect as KeyframeEffect | null)?.target;

        return animation.playState === 'running' && target instanceof Element && target.matches(ACCORDION_CONTENT_SELECTOR);
    });
}

/** Run the callback once no accordion section is opening or closing. */
function afterAccordionAnimations(callback: () => void): void {
    const running = runningAccordionAnimations();

    if (running.length === 0) {
        callback();
        return;
    }

    void Promise.allSettled(running.map((animation) => animation.finished)).then(() => afterAccordionAnimations(callback));
}

/** Scroll to the error target and focus it. Returns false when there is no target. */
function scrollToError(fieldSelector: string | null | undefined, sectionId: string): boolean {
    let target: Element | null = null;

    if (fieldSelector) {
        target = document.querySelector(fieldSelector);
    }
    if (!target) {
        const accordionItem = document.querySelector(`[data-accordion-value="${sectionId}"]`);
        target = accordionItem?.querySelector('[data-slot="accordion-trigger"]') ?? accordionItem;
    }

    if (!target) {
        return false;
    }

    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true });
    }

    return true;
}

/**
 * Schedule a scroll-and-focus to the first matching error target.
 *
 * Resolution order:
 *  1. `fieldSelector` — a CSS selector pointing directly at the invalid field.
 *  2. Accordion section trigger — the focusable `[data-slot="accordion-trigger"]`
 *     button inside the `[data-accordion-value]` section for the given `sectionId`.
 *  3. The form section element itself (for static sections or as a last resort).
 *
 * The scroll is deferred via `requestAnimationFrame` + a configurable timeout so
 * the target element is rendered in the DOM. If an accordion section is still
 * opening or closing after the timeout, the scroll waits until it has finished.
 * Scroll anchoring stays off from the call until the scroll has settled.
 *
 * Call the returned function when the form is left. It cancels a scroll that has
 * not started, stops the timers and turns scroll anchoring on again.
 */
export function scheduleScrollToError(
    fieldSelector: string | null | undefined,
    sectionId: string,
    delay: number = ACCORDION_ANIMATION_DELAY_MS,
): () => void {
    const resumeScrollAnchoring = pauseScrollAnchoring();
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let stopWaitingForScroll: (() => void) | undefined;

    const frame = requestAnimationFrame(() => {
        timeout = setTimeout(
            () =>
                afterAccordionAnimations(() => {
                    if (cancelled) {
                        return;
                    }

                    let scrolled = false;
                    try {
                        scrolled = scrollToError(fieldSelector, sectionId);
                    } finally {
                        if (scrolled) {
                            stopWaitingForScroll = afterScrollSettles(resumeScrollAnchoring);
                        } else {
                            resumeScrollAnchoring();
                        }
                    }
                }),
            delay,
        );
    });

    return () => {
        cancelled = true;
        cancelAnimationFrame(frame);
        clearTimeout(timeout);
        stopWaitingForScroll?.();
        resumeScrollAnchoring();
    };
}
