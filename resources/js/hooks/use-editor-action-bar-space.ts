import { type RefObject, useEffect } from 'react';

const SPACE_PROPERTY = '--editor-action-bar-space';

/** Room (px) between a focused field and the bar, so that the focus ring stays visible. */
const FOCUS_RING_GAP = 8;

/**
 * Tell the page how much of the window the editor action bar takes.
 *
 * app.css turns the value into the scroll padding of the page, so the browser
 * scrolls a focused field above the bar instead of leaving it behind the bar.
 * The height depends on the window, the actions and the autosave status. It is
 * therefore measured, not assumed.
 */
export function useEditorActionBarSpace(barRef: RefObject<HTMLElement | null>): void {
    useEffect(() => {
        const bar = barRef.current;
        if (!bar || typeof ResizeObserver === 'undefined') return;

        const root = document.documentElement;
        const observer = new ResizeObserver(() => root.style.setProperty(SPACE_PROPERTY, `${bar.offsetHeight + FOCUS_RING_GAP}px`));
        observer.observe(bar);

        // Safari ignores the scroll padding when a text field gets the focus. Only the
        // keyboard needs this: a page that moves during a click would disturb the click.
        const revealFocusedField = ({ key }: KeyboardEvent) => {
            const field = document.activeElement;
            if (key === 'Tab' && field && bar.closest('form')?.contains(field) && !bar.contains(field)) field.scrollIntoView?.({ block: 'nearest' });
        };
        document.addEventListener('keyup', revealFocusedField);

        return () => {
            document.removeEventListener('keyup', revealFocusedField);
            observer.disconnect();
            root.style.removeProperty(SPACE_PROPERTY);
        };
    }, [barRef]);
}
