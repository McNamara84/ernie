import '@testing-library/jest-dom/vitest';

import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorActionBarSpace } from '@/hooks/use-editor-action-bar-space';

function Form({ withBar = true }: { withBar?: boolean }) {
    const barRef = useRef<HTMLDivElement | null>(null);
    useEditorActionBarSpace(barRef);

    return (
        <>
            <form>
                <input aria-label="Field" />
                {withBar && (
                    <div ref={barRef}>
                        <button type="button">Save Draft</button>
                    </div>
                )}
            </form>
            <input aria-label="Search outside the form" />
        </>
    );
}

const space = () => document.documentElement.style.getPropertyValue('--editor-action-bar-space');

describe('useEditorActionBarSpace', () => {
    const scrollIntoView = vi.fn();
    let resize: () => void;

    beforeEach(() => {
        scrollIntoView.mockClear();
        Element.prototype.scrollIntoView = scrollIntoView;
        vi.stubGlobal(
            'ResizeObserver',
            class {
                constructor(callback: () => void) {
                    resize = callback;
                }
                observe() {}
                disconnect() {}
            },
        );
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('follows the height of the bar and frees the space on unmount', () => {
        const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(60);
        const { unmount } = render(<Form />);

        resize();
        expect(space()).toBe('68px');

        // For example, the autosave status adds a line.
        height.mockReturnValue(84);
        resize();
        expect(space()).toBe('92px');

        unmount();
        expect(space()).toBe('');
    });

    it('changes nothing on a page without the bar', () => {
        render(<Form withBar={false} />);
        const field = screen.getByLabelText('Field');

        field.focus();
        fireEvent.keyUp(field, { key: 'Tab' });
        expect(space()).toBe('');
        expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('reveals a field that is reached with the Tab key', () => {
        const { unmount } = render(<Form />);
        const field = screen.getByLabelText('Field');

        field.focus();
        expect(scrollIntoView).not.toHaveBeenCalled();
        fireEvent.keyUp(field, { key: 'Tab' });
        expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({
            block: 'nearest',
        });
        expect(scrollIntoView.mock.instances[0]).toBe(field);

        unmount();
        fireEvent.keyUp(document.body, { key: 'Tab' });
        expect(scrollIntoView).toHaveBeenCalledOnce();
    });

    it.each([
        ['another key', 'Field', 'a'],
        ['an action of the bar', 'Save Draft', 'Tab'],
        ['a field outside the form', 'Search outside the form', 'Tab'],
    ])('does not scroll for %s', (_, name, key) => {
        render(<Form />);
        const element = screen.queryByLabelText(name) ?? screen.getByRole('button', { name });

        element.focus();
        fireEvent.keyUp(element, { key });
        expect(scrollIntoView).not.toHaveBeenCalled();
    });
});
