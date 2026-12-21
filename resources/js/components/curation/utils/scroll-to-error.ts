/**
 * Default delay (ms) after an accordion section opens before scrolling/focusing.
 * It matches the AccordionContent open animation (currently ~200 ms). An
 * animation that is still running after the delay is awaited separately.
 */
const ACCORDION_ANIMATION_DELAY_MS = 200;

const ACCORDION_CONTENT_SELECTOR = '[data-slot="accordion-content"]';

/**
 * Accordion sections that are still opening or closing.
 *
 * Their height changes in every frame, and the browser adjusts the scroll
 * position to keep the visible content in place (scroll anchoring). WebKit
 * stops a smooth scroll at the first such adjustment, so a scroll that starts
 * while a section is still opening can end far away from its target.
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

function scrollToError(fieldSelector: string | null | undefined, sectionId: string): void {
    let target: Element | null = null;

    if (fieldSelector) {
        target = document.querySelector(fieldSelector);
    }
    if (!target) {
        const accordionItem = document.querySelector(`[data-accordion-value="${sectionId}"]`);
        target = accordionItem?.querySelector('[data-slot="accordion-trigger"]') ?? accordionItem;
    }

    if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (target instanceof HTMLElement) {
            target.focus({ preventScroll: true });
        }
    }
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
 */
export function scheduleScrollToError(
    fieldSelector: string | null | undefined,
    sectionId: string,
    delay: number = ACCORDION_ANIMATION_DELAY_MS,
): void {
    requestAnimationFrame(() => {
        setTimeout(() => afterAccordionAnimations(() => scrollToError(fieldSelector, sectionId)), delay);
    });
}
