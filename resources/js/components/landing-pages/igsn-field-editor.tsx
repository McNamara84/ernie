import {
    DndContext,
    type DragEndEvent,
    type DragOverEvent,
    DragOverlay,
    PointerSensor,
    pointerWithin,
    useDraggable,
    useDroppable,
    useSensor,
    useSensors,
} from '@dnd-kit/core';
import { ArrowRightLeft, Check, GripVertical, ListPlus, RotateCcw, Undo2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { DEFAULT_FIELD_LAYOUT, FIELD_CARDS, FIELD_LABELS, moveField, sameLayout } from '@/pages/LandingPages/lib/igsn-fields';
import { IGSN_SECTION_LABELS } from '@/pages/LandingPages/lib/section-catalog';
import type { CardTitles, IgsnField, IgsnFieldCard, IgsnFieldLayout, TemplateSection } from '@/types/landing-page';

type Card = IgsnFieldCard;
type Drop = { card: Card; position: number };
type Selection = { field: IgsnField; source: Card };
const selectClass =
    'h-9 w-full min-w-0 truncate rounded-md border border-input bg-background px-2 text-sm text-foreground shadow-xs focus-visible:ring-[3px] focus-visible:ring-ring/50';

function fieldLabel(id: IgsnField) {
    return id === 'classification' ? 'Classification (e.g. Rock Classification)' : FIELD_LABELS[id];
}

function PositionDialog({
    selection,
    initial,
    layout,
    visible,
    label,
    onMove,
    onClose,
}: {
    selection: Selection;
    initial: Card;
    layout: IgsnFieldLayout;
    visible: Card[];
    label: (card: Card) => string;
    onMove: (target: Drop) => void;
    onClose: () => void;
}) {
    const { source, field } = selection;
    const [target, setTarget] = useState(initial);
    const entries = layout[target].filter((id) => id !== field);
    const [position, setPosition] = useState(initial === source ? layout[source].indexOf(field) : entries.length);
    const current = layout[source].indexOf(field);
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
        >
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-sm" onCloseAutoFocus={(event) => event.preventDefault()}>
                <DialogHeader>
                    <DialogTitle>Move {FIELD_LABELS[field]}</DialogTitle>
                    <DialogDescription className="wrap-anywhere">
                        {label(source)} · Position {current + 1} of {layout[source].length}
                    </DialogDescription>
                </DialogHeader>
                <label className="grid min-w-0 gap-2 text-sm font-medium">
                    Destination card
                    <select
                        className={selectClass}
                        value={target}
                        onChange={(event) => {
                            const next = event.target.value as Card;
                            setTarget(next);
                            setPosition(next === source ? current : layout[next].length);
                        }}
                    >
                        {visible.map((card) => (
                            <option key={card} value={card}>
                                {label(card)}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="grid min-w-0 gap-2 text-sm font-medium">
                    Position
                    <select className={selectClass} value={position} onChange={(event) => setPosition(Number(event.target.value))}>
                        <option value="0">1 · First</option>
                        {entries.map((id, i) => (
                            <option key={id} value={i + 1}>
                                {i + 2} · After {FIELD_LABELS[id]}
                            </option>
                        ))}
                    </select>
                </label>
                <div className="space-y-1 rounded-md border p-2 text-sm" aria-label="New order">
                    {position > 0 && (
                        <div className="px-2 text-muted-foreground">
                            {position} · {fieldLabel(entries[position - 1])}
                        </div>
                    )}
                    <div className="rounded bg-muted px-2 py-1 font-semibold">
                        {position + 1} · {FIELD_LABELS[field]}
                    </div>
                    {entries[position] && (
                        <div className="px-2 text-muted-foreground">
                            {position + 2} · {fieldLabel(entries[position])}
                        </div>
                    )}
                </div>
                <p className="text-xs text-muted-foreground">Only visible cards can receive fields.</p>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button disabled={source === target && current === position} onClick={() => onMove({ card: target, position })}>
                        Move field
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function FieldRow({
    field,
    card,
    position,
    hidden,
    mark,
    moved,
    open,
    register,
}: {
    field: IgsnField;
    card: Card;
    position: number;
    hidden: boolean;
    mark?: number;
    moved: boolean;
    open: () => void;
    register: (node: HTMLButtonElement | null) => void;
}) {
    const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: 'field-' + field, data: { field, source: card } });
    const { setNodeRef: dropRef } = useDroppable({ id: 'row-' + field, disabled: hidden, data: { card, position } });
    return (
        <li
            ref={dropRef}
            data-template-dragging={isDragging}
            className={cn(
                'relative flex min-h-10 items-center gap-2 border-b px-2 py-1 text-sm last:border-b-0',
                moved && 'bg-muted font-medium',
                isDragging && 'opacity-40',
            )}
        >
            <button
                type="button"
                ref={setNodeRef}
                {...attributes}
                {...listeners}
                aria-label={`Drag ${FIELD_LABELS[field]}`}
                tabIndex={-1}
                className="hidden size-6 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground md:flex"
            >
                <GripVertical className="size-4" />
            </button>
            <span className="w-5 shrink-0 text-right text-xs text-muted-foreground">{position + 1}</span>
            <span className="min-w-0 flex-1 wrap-anywhere">
                {FIELD_LABELS[field]}
                {field === 'classification' && <span className="ml-2 text-xs text-muted-foreground">e.g. Rock Classification</span>}
            </span>
            {moved && (
                <span className="flex items-center gap-1 text-xs">
                    <Check className="size-3" />
                    Moved
                </span>
            )}
            <Button
                type="button"
                ref={register}
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                aria-label={`Move ${FIELD_LABELS[field]} from ${IGSN_SECTION_LABELS[card]}`}
                onClick={open}
            >
                <ArrowRightLeft />
            </Button>
            {mark === position && <div data-slot="insertion-mark" className="pointer-events-none absolute inset-x-1 top-0 h-0.5 bg-primary" />}
        </li>
    );
}

export interface IgsnFieldDraft {
    layout: IgsnFieldLayout;
    last?: { before: IgsnFieldLayout; field?: IgsnField };
    announcement?: string;
}

interface Props {
    draft: IgsnFieldDraft;
    hidden: TemplateSection[];
    left: TemplateSection[];
    titles: CardTitles;
    onChange: (draft: IgsnFieldDraft) => void;
    onCards: () => void;
}

export function IgsnFieldEditor({ draft, hidden, left, titles, onChange, onCards }: Props) {
    const { layout, last, announcement } = draft;
    const visible = FIELD_CARDS.filter((card) => !hidden.includes(card));
    const [first, setFirst] = useState<Card>('general');
    const [second, setSecond] = useState<Card>(() => visible.find((card) => card !== 'general') ?? 'acquisition');
    const [selection, setSelection] = useState<Selection | null>(null);
    const [drag, setDrag] = useState<Selection | null>(null);
    const [drop, setDrop] = useState<Drop | null>(null);
    const buttons = useRef(new Map<IgsnField, HTMLButtonElement>());
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
    const label = (card: Card) => (titles[card]?.trim() ? `${titles[card]?.trim()} (${IGSN_SECTION_LABELS[card]})` : IGSN_SECTION_LABELS[card]);

    function focus(field: IgsnField) {
        requestAnimationFrame(() => {
            const node = buttons.current.get(field);
            node?.focus({ preventScroll: true });
            node?.scrollIntoView?.({ block: 'nearest' });
        });
    }
    function choose(card: Card, side: 0 | 1) {
        if (side === 0) {
            if (card === second) setSecond(first);
            setFirst(card);
        } else {
            if (card === first) setFirst(second);
            setSecond(card);
        }
    }
    function move({ field, source }: Selection, { card, position }: Drop) {
        const next = moveField(layout, field, card, position, hidden);
        if (next === layout) return;
        onChange({
            layout: next,
            last: { before: layout, field },
            announcement: `${FIELD_LABELS[field]} moved to ${label(card)}, position ${position + 1}.`,
        });
        setSelection(null);
        if (!window.matchMedia('(min-width: 768px)').matches) choose(card, 0);
        else if (card !== first && card !== second) choose(card, source === first ? 1 : 0);
        focus(field);
    }
    function undo() {
        if (!last) return;
        onChange({ layout: last.before, announcement: 'Last change undone.' });
        if (last.field) {
            const field = last.field;
            const source = FIELD_CARDS.find((card) => last.before[card].includes(field));
            if (source) choose(source, 0);
            focus(field);
        }
    }
    // Do not mutate the draft during drag. Cancelling or dropping outside keeps it intact.
    const dropPosition = (event: DragOverEvent | DragEndEvent): Drop | null => {
        const over = event.over;
        if (!over) return null;
        const { card, position } = over.data.current as Drop;
        if (hidden.includes(card)) return null;
        const rect = event.active.rect.current.translated;
        const below = rect && rect.top + rect.height / 2 > over.rect.top + over.rect.height / 2;
        return { card, position: position + (below && position < layout[card].length ? 1 : 0) };
    };
    const clearDrag = () => {
        setDrop(null);
        setDrag(null);
    };
    // dnd-kit can still report the last pointer position after the drop. Only an active drag has an insertion mark.
    const mark = drag ? drop : null;
    const handleDragEnd = (event: DragEndEvent) => {
        const target = dropPosition(event);
        const item = event.active.data.current as Selection;
        clearDrag();
        if (!target) return;
        const removeBefore = item.source === target.card && layout[item.source].indexOf(item.field) < target.position;
        move(item, { ...target, position: target.position - Number(removeBefore) });
    };
    if (!visible.length) {
        return (
            <div className="space-y-3">
                <p>Show a metadata card to arrange fields.</p>
                <Button variant="outline" onClick={onCards}>
                    Cards &amp; titles
                </Button>
            </div>
        );
    }
    const other = selection?.source === first ? second : first;
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Arrange metadata fields</h3>
                <Button
                    size="sm"
                    variant="ghost"
                    disabled={sameLayout(layout, DEFAULT_FIELD_LAYOUT)}
                    onClick={() => {
                        onChange({ layout: DEFAULT_FIELD_LAYOUT, last: { before: layout }, announcement: 'Default field layout restored.' });
                    }}
                >
                    <RotateCcw />
                    Reset field layout
                </Button>
            </div>
            <p className="text-sm text-muted-foreground">
                Drag fields within or between cards, or use the arrows to choose an exact position. Hidden cards are sources only.
            </p>
            <DndContext
                sensors={sensors}
                collisionDetection={(args) => {
                    const hits = pointerWithin(args);
                    // Scrolled-out rows still have bounding boxes outside their list.
                    const list = hits.find((hit) => String(hit.id).startsWith('list-'));
                    if (!list) return [];
                    const row = hits.find((hit) => String(hit.id).startsWith('row-'));
                    return [row ?? list];
                }}
                onDragStart={(event) => {
                    setDrop(null);
                    setDrag(event.active.data.current as Selection);
                }}
                onDragMove={(event) => setDrop(dropPosition(event))}
                onDragOver={(event) => setDrop(dropPosition(event))}
                onDragCancel={clearDrag}
                onDragEnd={handleDragEnd}
            >
                <div className="grid min-w-0 gap-4 md:grid-cols-2">
                    {([first, second] as const).map((card, i) => (
                        <FieldList
                            key={card}
                            card={card}
                            className={i === 1 ? 'hidden md:block' : ''}
                            fields={layout[card]}
                            left={left.includes(card)}
                            hidden={hidden}
                            mark={mark?.card === card ? mark.position : undefined}
                            label={label}
                            selectLabel={i === 0 ? 'First card' : 'Second card'}
                            onSelect={(next) => choose(next, i === 0 ? 0 : 1)}
                        >
                            {layout[card].map((field, index) => (
                                <FieldRow
                                    key={field}
                                    field={field}
                                    card={card}
                                    position={index}
                                    hidden={hidden.includes(card)}
                                    mark={mark?.card === card ? mark.position : undefined}
                                    moved={last?.field === field}
                                    open={() => setSelection({ source: card, field })}
                                    register={(node) => {
                                        if (node) buttons.current.set(field, node);
                                        else buttons.current.delete(field);
                                    }}
                                />
                            ))}
                        </FieldList>
                    ))}
                </div>
                {createPortal(
                    <DragOverlay dropAnimation={null} style={{ width: 'max-content', zIndex: 100 }}>
                        {drag && (
                            <div className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground shadow-lg">
                                {FIELD_LABELS[drag.field]}
                            </div>
                        )}
                    </DragOverlay>,
                    document.body,
                )}
            </DndContext>
            <div role="status" aria-label="Field changes" aria-live="polite" className="flex min-h-9 items-center justify-between gap-2 text-sm">
                <span className="wrap-anywhere">{announcement}</span>
                {last && (
                    <Button size="sm" variant="ghost" onClick={undo}>
                        <Undo2 />
                        Undo
                    </Button>
                )}
            </div>
            {selection && (
                <PositionDialog
                    selection={selection}
                    initial={visible.includes(other) ? other : visible[0]}
                    layout={layout}
                    visible={visible}
                    label={label}
                    onMove={(target) => move(selection, target)}
                    onClose={() => {
                        focus(selection.field);
                        setSelection(null);
                    }}
                />
            )}
        </div>
    );
}

function FieldList({
    card,
    fields,
    left,
    hidden,
    mark,
    label,
    selectLabel,
    onSelect,
    children,
    className,
}: {
    card: Card;
    fields: IgsnField[];
    left: boolean;
    hidden: TemplateSection[];
    mark?: number;
    label: (card: Card) => string;
    selectLabel: string;
    onSelect: (card: Card) => void;
    children: React.ReactNode;
    className: string;
}) {
    const sourceOnly = hidden.includes(card);
    const { setNodeRef, isOver } = useDroppable({ id: 'list-' + card, disabled: sourceOnly, data: { card, position: fields.length } });
    return (
        <section aria-label={label(card)} className={cn('min-w-0 overflow-hidden rounded-lg border', className)}>
            <div className="flex flex-wrap items-center gap-2 border-b bg-muted/60 p-2">
                <select
                    className={cn(selectClass, 'flex-1 basis-32')}
                    aria-label={selectLabel}
                    value={card}
                    onChange={(event) => onSelect(event.target.value as Card)}
                >
                    {FIELD_CARDS.map((key) => (
                        <option key={key} value={key}>
                            {label(key)}
                            {hidden.includes(key) ? ' · Source only' : ''}
                        </option>
                    ))}
                </select>
                <span className="text-xs text-muted-foreground">
                    {sourceOnly ? 'Hidden · Source only' : left ? 'Left column' : 'Right column'} · {fields.length}{' '}
                    {fields.length === 1 ? 'field' : 'fields'}
                </span>
            </div>
            <ol
                ref={setNodeRef}
                aria-label={`Fields in ${label(card)}`}
                className={cn('h-[clamp(12rem,44dvh,28rem)] overflow-y-auto overscroll-contain', isOver && 'bg-muted/40')}
            >
                {children}
                {fields.length === 0 && (
                    <li className="m-3 flex h-[85%] flex-col items-center justify-center gap-2 rounded-md border border-dashed p-4 text-center text-sm">
                        <ListPlus />
                        {sourceOnly ? 'Show this card to add fields.' : 'Drop a field here'}
                        <span className="text-xs text-muted-foreground">Empty cards stay off the landing page.</span>
                    </li>
                )}
                {mark === fields.length && <li aria-hidden data-slot="insertion-mark" className="mx-1 h-0.5 bg-primary" />}
            </ol>
        </section>
    );
}
