import '@testing-library/jest-dom/vitest';

import type { DragEndEvent, DragMoveEvent, DragStartEvent } from '@dnd-kit/core';
import { act, render, screen, within } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IgsnFieldEditor } from '@/components/landing-pages/igsn-field-editor';
import { DEFAULT_FIELD_LAYOUT } from '@/pages/LandingPages/lib/igsn-fields';

const dnd = vi.hoisted(() => ({
    handlers: {} as {
        onDragStart: (event: DragStartEvent) => void;
        onDragMove: (event: DragMoveEvent) => void;
        onDragEnd: (event: DragEndEvent) => void;
        onDragCancel: () => void;
    },
}));
vi.mock('@dnd-kit/core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@dnd-kit/core')>()),
    DndContext: ({ children, ...handlers }: { children: React.ReactNode } & typeof dnd.handlers) => {
        dnd.handlers = handlers;
        return children;
    },
    DragOverlay: () => null,
}));

/** Purpose, dragged over the upper half of the third Acquisition field. */
const event = {
    active: { data: { current: { field: 'purpose', source: 'general' } }, rect: { current: { translated: { top: 80, height: 40 } } } },
    over: { data: { current: { card: 'acquisition', position: 2 } }, rect: { top: 90, height: 40 } },
} as unknown as DragMoveEvent & DragEndEvent & DragStartEvent;
const marks = () => document.querySelectorAll('[data-slot="insertion-mark"]');

describe('IgsnFieldEditor insertion mark', () => {
    const onChange = vi.fn();

    beforeEach(() => {
        onChange.mockClear();
        window.matchMedia = vi.fn().mockReturnValue({ matches: true });
        render(
            <IgsnFieldEditor
                draft={{ layout: DEFAULT_FIELD_LAYOUT }}
                hidden={[]}
                left={['general']}
                titles={{}}
                onChange={onChange}
                onCards={vi.fn()}
            />,
        );
        act(() => dnd.handlers.onDragStart(event));
        act(() => dnd.handlers.onDragMove(event));
    });

    it('marks the row where the dragged field will be inserted', () => {
        const third = within(screen.getByRole('list', { name: 'Fields in Acquisition' })).getAllByRole('listitem')[2];
        expect(marks()).toHaveLength(1);
        expect(third).toContainElement(marks()[0] as HTMLElement);
    });

    it('marks the end of the list below the last field', () => {
        const position = DEFAULT_FIELD_LAYOUT.acquisition.length - 1;
        const belowLast = {
            active: { ...event.active, rect: { current: { translated: { top: 100, height: 40 } } } },
            over: { ...event.over, data: { current: { card: 'acquisition', position } } },
        } as unknown as DragMoveEvent;
        act(() => dnd.handlers.onDragMove(belowLast));

        expect(marks()).toHaveLength(1);
        expect(screen.getByRole('list', { name: 'Fields in Acquisition' }).lastElementChild).toBe(marks()[0]);
    });

    it.each(['drop', 'cancel'])('stays hidden when dnd-kit reports a last position after the %s', (end) => {
        act(() => (end === 'drop' ? dnd.handlers.onDragEnd(event) : dnd.handlers.onDragCancel()));
        act(() => dnd.handlers.onDragMove(event));

        expect(marks()).toHaveLength(0);
        expect(onChange).toHaveBeenCalledTimes(end === 'drop' ? 1 : 0);
    });
});
