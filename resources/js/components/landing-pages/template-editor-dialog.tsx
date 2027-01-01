import type { DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/core';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { router } from '@inertiajs/react';
import { ArrowLeft, ArrowRight, EyeOff, GripVertical, LayoutTemplate, Lock, Pencil, RotateCcw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingButton } from '@/components/ui/loading-button';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiErrorBody, apiRequest } from '@/lib/api-client';
import { blockedDestination, DEFAULT_FIELD_LAYOUT, sameLayout } from '@/pages/LandingPages/lib/igsn-fields';
import {
    IGSN_SECTION_LABELS,
    normalizeIgsnColumnOrders,
    normalizeResourceColumnOrders,
    SECTION_LABELS,
} from '@/pages/LandingPages/lib/section-catalog';
import type {
    CardTitleKey,
    IgsnSection,
    LandingPageTemplateCommunity,
    LandingPageTemplateConfig,
    LandingPageTypeOption,
    ResourceSection,
} from '@/types/landing-page';

import { CardTitleEditor, normalizedTitles, type TitleDraft } from './card-title-editor';
import { type IgsnFieldDraft, IgsnFieldEditor } from './igsn-field-editor';

const DISPLAY_LIMIT_MIN = 1;
const DISPLAY_LIMIT_MAX = 500;
const DISPLAY_LIMIT_DEFAULT = 50;

// --- Sortable Section Item ---
function SortableSectionItem({ id, label, actions, children }: { id: string; label: string; actions?: React.ReactNode; children: React.ReactNode }) {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
    };

    return (
        <div
            ref={setNodeRef}
            data-template-dragging={isDragging}
            style={style}
            className="flex min-w-0 items-center gap-1 bg-background px-2 py-1.5 text-sm"
        >
            <Button
                variant="ghost"
                size="icon"
                type="button"
                aria-label={`Reorder ${label}`}
                className="size-6 shrink-0 cursor-grab touch-none text-muted-foreground hover:text-foreground"
                {...attributes}
                {...listeners}
            >
                <GripVertical className="size-4" />
            </Button>
            {children}
            {actions}
        </div>
    );
}

type LayoutScope = 'igsn' | 'resource';
type LayoutSection = IgsnSection | ResourceSection;
type TemplateColumnId = `${LayoutScope}-left-column` | `${LayoutScope}-right-column`;
type IgsnColumnId = TemplateColumnId | `${LayoutScope}-hidden-column`;

function columnIds(scope: LayoutScope): { left: TemplateColumnId; right: TemplateColumnId } {
    return {
        left: `${scope}-left-column`,
        right: `${scope}-right-column`,
    };
}

function findTemplateColumn<T extends LayoutSection>(
    scope: LayoutScope,
    id: string,
    left: readonly T[],
    right: readonly T[],
): TemplateColumnId | null {
    const columns = columnIds(scope);
    if (id === columns.left || left.includes(id as T)) return columns.left;
    if (id === columns.right || right.includes(id as T)) return columns.right;

    return null;
}

export function moveTemplateSection<T extends LayoutSection>(
    scope: LayoutScope,
    left: readonly T[],
    right: readonly T[],
    activeId: string,
    overId: string,
): { left: T[]; right: T[] } {
    const columns = columnIds(scope);
    const sourceColumn = findTemplateColumn(scope, activeId, left, right);
    const targetColumn = findTemplateColumn(scope, overId, left, right);
    if (sourceColumn === null || targetColumn === null || activeId === overId) return { left: [...left], right: [...right] };

    const next = { left: [...left], right: [...right] };
    const source = sourceColumn === columns.left ? next.left : next.right;
    const target = targetColumn === columns.left ? next.left : next.right;
    const oldIndex = source.indexOf(activeId as T);
    if (oldIndex === -1) return next;

    if (sourceColumn === targetColumn) {
        const overIndex = overId === targetColumn ? target.length - 1 : target.indexOf(overId as T);
        return overIndex < 0
            ? next
            : sourceColumn === columns.left
              ? { left: arrayMove(next.left, oldIndex, overIndex), right: next.right }
              : { left: next.left, right: arrayMove(next.right, oldIndex, overIndex) };
    }

    const [moved] = source.splice(oldIndex, 1);
    const overIndex = overId === targetColumn ? target.length : target.indexOf(overId as T);
    target.splice(overIndex < 0 ? target.length : overIndex, 0, moved);

    return next;
}

export function moveIgsnSection(
    left: readonly IgsnSection[],
    right: readonly IgsnSection[],
    hidden: readonly IgsnSection[],
    activeId: string,
    overId: string,
) {
    return moveZonedSection('igsn', left, right, hidden, activeId, overId);
}

function moveZonedSection(
    scope: LayoutScope,
    left: readonly LayoutSection[],
    right: readonly LayoutSection[],
    hidden: readonly LayoutSection[],
    activeId: string,
    overId: string,
): { left: LayoutSection[]; right: LayoutSection[]; hidden: LayoutSection[] } {
    const columns: Record<'left' | 'right' | 'hidden', IgsnColumnId> = {
        left: `${scope}-left-column`,
        right: `${scope}-right-column`,
        hidden: `${scope}-hidden-column`,
    };
    const findZone = (id: string): keyof typeof columns | null => {
        if (id === columns.left || left.includes(id as LayoutSection)) return 'left';
        if (id === columns.right || right.includes(id as LayoutSection)) return 'right';
        if (id === columns.hidden || hidden.includes(id as LayoutSection)) return 'hidden';
        return null;
    };
    const sourceZone = findZone(activeId);
    const targetZone = findZone(overId);
    const next = { left: [...left], right: [...right], hidden: [...hidden] };
    if (sourceZone === null || targetZone === null || activeId === overId || (activeId === 'version_notice' && targetZone === 'hidden')) {
        return next;
    }

    const source = next[sourceZone];
    const target = next[targetZone];
    const oldIndex = source.indexOf(activeId as LayoutSection);
    if (oldIndex === -1) return next;

    if (sourceZone === targetZone) {
        const overIndex = overId === columns[targetZone] ? target.length - 1 : target.indexOf(overId as LayoutSection);
        if (overIndex >= 0) next[sourceZone] = arrayMove(source, oldIndex, overIndex);
        return next;
    }

    const [moved] = source.splice(oldIndex, 1);
    const overIndex = overId === columns[targetZone] ? target.length : target.indexOf(overId as LayoutSection);
    target.splice(overIndex < 0 ? target.length : overIndex, 0, moved);
    return next;
}

export function moveResourceSection(
    left: readonly ResourceSection[],
    right: readonly ResourceSection[],
    activeId: string,
    overId: string,
): { left: ResourceSection[]; right: ResourceSection[] } {
    return moveTemplateSection('resource', left, right, activeId, overId);
}

type TitleControls = { draft: TitleDraft; onChange: (draft: TitleDraft) => void; igsn: boolean };

function TemplateColumn<T extends LayoutSection>({
    id,
    title,
    items,
    actions,
    titles,
    labelFor = (section) => SECTION_LABELS[section],
}: {
    id: TemplateColumnId | IgsnColumnId;
    title: string;
    items: T[];
    actions?: (section: T) => React.ReactNode;
    titles: TitleControls;
    labelFor?: (section: T) => string;
}) {
    const { setNodeRef, isOver } = useDroppable({ id });

    return (
        <div className="min-w-0 rounded-lg border">
            <div className="flex items-center gap-2 bg-muted/60 px-3 py-2">
                <Label className="text-sm font-medium">{title}</Label>
                <Badge variant="secondary">{items.length}</Badge>
            </div>
            <SortableContext items={items} strategy={verticalListSortingStrategy}>
                <div
                    ref={setNodeRef}
                    data-testid={id}
                    className={`min-h-20 divide-y border border-transparent ${isOver ? 'border-primary bg-primary/5' : ''}`}
                >
                    {items.map((key) => (
                        <div key={key}>
                            <SortableSectionItem id={key} label={labelFor(key)} actions={titles.draft.active === key ? null : actions?.(key)}>
                                {key === 'version_notice' ? (
                                    <>
                                        <span className="min-w-0 flex-1 break-words">{labelFor(key)}</span>
                                        <Lock className="mr-2 size-4 text-muted-foreground" aria-label="Always visible" />
                                    </>
                                ) : (
                                    <CardTitleEditor {...titles} id={key as CardTitleKey} />
                                )}
                            </SortableSectionItem>
                            {!titles.igsn &&
                                (key === 'licenses' || key === 'files') &&
                                (key === 'files' ? (['data_request'] as const) : (['key_publication', 'dataset_description'] as const)).map(
                                    (extra) => (
                                        <div key={extra} className="flex items-center gap-1 py-1 pr-2 pl-9 text-sm text-muted-foreground">
                                            <CardTitleEditor {...titles} id={extra} />
                                        </div>
                                    ),
                                )}
                        </div>
                    ))}
                    {items.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">Drop modules here</p>}
                </div>
            </SortableContext>
        </div>
    );
}

function ZonedSectionOrderEditor({
    titles,
    scope,
    left,
    right,
    hidden,
    onChange,
}: {
    titles: TitleControls;
    scope: LayoutScope;
    left: LayoutSection[];
    right: LayoutSection[];
    hidden: LayoutSection[];
    onChange: (orders: { left: LayoutSection[]; right: LayoutSection[]; hidden: LayoutSection[] }) => void;
}) {
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
        // A drop immediately after an arrow key must use the new row, even when the tab needs to scroll.
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, scrollBehavior: 'instant' }),
    );
    const snapshot = useRef<{ left: LayoutSection[]; right: LayoutSection[]; hidden: LayoutSection[] } | null>(null);
    const normalize = (orders: { left: LayoutSection[]; right: LayoutSection[]; hidden: LayoutSection[] }) =>
        scope === 'igsn'
            ? normalizeIgsnColumnOrders(orders.left, orders.right, orders.hidden)
            : normalizeResourceColumnOrders(orders.left, orders.right, orders.hidden);
    const move = (section: LayoutSection, target: IgsnColumnId) => onChange(normalize(moveZonedSection(scope, left, right, hidden, section, target)));
    const zoneFor = (id: string): IgsnColumnId | null => {
        if (id === `${scope}-left-column` || left.includes(id as LayoutSection)) return `${scope}-left-column`;
        if (id === `${scope}-right-column` || right.includes(id as LayoutSection)) return `${scope}-right-column`;
        if (id === `${scope}-hidden-column` || hidden.includes(id as LayoutSection)) return `${scope}-hidden-column`;
        return null;
    };
    const actionsFor = (zone: 'left' | 'right' | 'hidden') => (section: LayoutSection) =>
        zone === 'hidden' ? (
            <div className="flex shrink-0 gap-1">
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Show ${scope === 'igsn' ? IGSN_SECTION_LABELS[section as IgsnSection] : SECTION_LABELS[section]} in left column`}
                    onClick={() => move(section, `${scope}-left-column`)}
                >
                    <ArrowLeft className="size-4" />
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Show ${scope === 'igsn' ? IGSN_SECTION_LABELS[section as IgsnSection] : SECTION_LABELS[section]} in right column`}
                    onClick={() => move(section, `${scope}-right-column`)}
                >
                    <ArrowRight className="size-4" />
                </Button>
            </div>
        ) : section === 'version_notice' ? null : (
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                aria-label={`Hide ${scope === 'igsn' ? IGSN_SECTION_LABELS[section as IgsnSection] : SECTION_LABELS[section]}`}
                onClick={() => move(section, `${scope}-hidden-column`)}
            >
                <EyeOff className="size-4" />
            </Button>
        );

    const handleDragStart = (event: DragStartEvent) => {
        if (zoneFor(String(event.active.id))) snapshot.current = { left: [...left], right: [...right], hidden: [...hidden] };
    };
    const handleDragOver = (event: DragOverEvent) => {
        if (!event.over) return;
        const activeId = String(event.active.id);
        const overId = String(event.over.id);
        if (zoneFor(activeId) !== zoneFor(overId)) onChange(normalize(moveZonedSection(scope, left, right, hidden, activeId, overId)));
    };
    const handleDragEnd = (event: DragEndEvent) => {
        if (!event.over) {
            if (snapshot.current) onChange(snapshot.current);
            snapshot.current = null;
            return;
        }
        const initial = snapshot.current ?? { left, right, hidden };
        snapshot.current = null;
        onChange(normalize(moveZonedSection(scope, initial.left, initial.right, initial.hidden, String(event.active.id), String(event.over.id))));
    };

    return (
        <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
                Reorder modules, move them between columns, or hide and restore them. Use the pencil to edit a title.{' '}
                {scope === 'igsn'
                    ? 'The Version Notice always remains visible.'
                    : 'Visible metadata modules remain grouped. Key Publication and Dataset Description follow License & Rights.'}
            </p>
            <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragEnd={handleDragEnd}
                onDragCancel={() => {
                    if (snapshot.current) onChange(snapshot.current);
                    snapshot.current = null;
                }}
            >
                <div className="grid gap-4 lg:grid-cols-3">
                    <TemplateColumn
                        titles={titles}
                        id={`${scope}-left-column`}
                        title="Left Column (sidebar)"
                        items={left}
                        actions={actionsFor('left')}
                        labelFor={(section) => (scope === 'igsn' ? IGSN_SECTION_LABELS[section as IgsnSection] : SECTION_LABELS[section])}
                    />
                    <TemplateColumn
                        titles={titles}
                        id={`${scope}-right-column`}
                        title="Right Column (main content)"
                        items={right}
                        actions={actionsFor('right')}
                        labelFor={(section) => (scope === 'igsn' ? IGSN_SECTION_LABELS[section as IgsnSection] : SECTION_LABELS[section])}
                    />
                    <TemplateColumn
                        titles={titles}
                        id={`${scope}-hidden-column`}
                        title="Hidden cards"
                        items={hidden}
                        actions={actionsFor('hidden')}
                        labelFor={(section) => (scope === 'igsn' ? IGSN_SECTION_LABELS[section as IgsnSection] : SECTION_LABELS[section])}
                    />
                </div>
            </DndContext>
        </div>
    );
}

export function CommunityAssignmentField({
    options,
    selected,
    onChange,
    currentTemplateId,
    isCopyTemplate,
    templateType,
}: {
    options: LandingPageTemplateCommunity[];
    selected: number[];
    onChange: (ids: number[]) => void;
    currentTemplateId: number | null;
    isCopyTemplate: boolean;
    templateType: 'resource' | 'igsn';
}) {
    const [search, setSearch] = useState('');
    const visibleOptions = useMemo(
        () => options.filter((option) => option.name.toLowerCase().includes(search.trim().toLowerCase())),
        [options, search],
    );

    const toggle = (id: number) => {
        onChange(selected.includes(id) ? selected.filter((selectedId) => selectedId !== id) : [...selected, id]);
    };

    return (
        <div className="space-y-2">
            <Label htmlFor="community-template-search">Assigned communities</Label>
            <p className="text-xs text-muted-foreground">
                Saving moves selected communities within this template type. Resources without an explicit override inherit this assignment
                immediately. Removing a community from a custom template returns it to the matching copy template.
            </p>
            <Input
                id="community-template-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search communities..."
            />
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
                {visibleOptions.map((option) => {
                    const checkboxId = `community-template-${templateType}-${option.id}`;
                    const assignedTemplateId = templateType === 'igsn' ? option.igsn_landing_page_template_id : option.landing_page_template_id;
                    const assignedTemplateName = templateType === 'igsn' ? option.igsn_landing_page_template_name : option.landing_page_template_name;
                    const assignedElsewhere = assignedTemplateId !== null && assignedTemplateId !== currentTemplateId;
                    const isCurrentCopyTemplateAssignment = isCopyTemplate && assignedTemplateId === currentTemplateId;

                    return (
                        <div key={option.id} className="flex items-start gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted/50">
                            <Checkbox
                                id={checkboxId}
                                className="mt-0.5 size-4"
                                checked={selected.includes(option.id)}
                                disabled={isCurrentCopyTemplateAssignment}
                                onCheckedChange={() => toggle(option.id)}
                            />
                            <Label htmlFor={checkboxId} className="flex-1 cursor-pointer items-start font-normal">
                                <span>
                                    <span className="block">{option.name}</span>
                                    {isCurrentCopyTemplateAssignment && (
                                        <span className="block text-xs text-muted-foreground">
                                            Default assignment; select this community on another {templateType === 'igsn' ? 'IGSN' : 'Resource'}{' '}
                                            template to move it.
                                        </span>
                                    )}
                                    {assignedElsewhere && (
                                        <span className="block text-xs text-amber-700 dark:text-amber-400">
                                            Currently assigned to {assignedTemplateName}; saving will move it.
                                        </span>
                                    )}
                                </span>
                            </Label>
                        </div>
                    );
                })}
                {visibleOptions.length === 0 && <p className="p-2 text-sm text-muted-foreground">No communities found.</p>}
            </div>
        </div>
    );
}

function TypeVisibilityField({
    title,
    description,
    options,
    excludedIds,
    onChange,
    idPrefix,
}: {
    title: string;
    description: string;
    options: LandingPageTypeOption[];
    excludedIds: number[];
    onChange: (ids: number[]) => void;
    idPrefix: string;
}) {
    const excluded = useMemo(() => new Set(excludedIds), [excludedIds]);
    const visibleCount = options.length - options.filter((option) => excluded.has(option.id)).length;

    const setVisible = (id: number, visible: boolean) => {
        const next = new Set(excludedIds);
        if (visible) {
            next.delete(id);
        } else {
            next.add(id);
        }
        onChange(Array.from(next).sort((a, b) => a - b));
    };

    return (
        <fieldset className="space-y-3">
            <legend className="text-sm font-medium">{title}</legend>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <p className="text-xs text-muted-foreground">{description}</p>
                <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                        {visibleCount} of {options.length} shown
                    </span>
                    <Button type="button" variant="outline" size="sm" onClick={() => onChange([])} disabled={excludedIds.length === 0}>
                        Show all
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onChange(options.map((option) => option.id))}
                        disabled={options.length === 0 || visibleCount === 0}
                    >
                        Hide all
                    </Button>
                </div>
            </div>
            <div className="max-h-52 space-y-1 overflow-y-auto rounded-md border p-2">
                {options.map((option) => {
                    const checkboxId = `${idPrefix}-${option.id}`;
                    return (
                        <div key={option.id} className="flex items-start gap-2 rounded px-2 py-1.5 hover:bg-muted/50">
                            <Checkbox
                                id={checkboxId}
                                checked={!excluded.has(option.id)}
                                onCheckedChange={(checked) => setVisible(option.id, checked === true)}
                            />
                            <Label htmlFor={checkboxId} className="flex flex-1 cursor-pointer items-start justify-between gap-2 font-normal">
                                <span>
                                    <span className="block">{option.name}</span>
                                    <span className="block text-xs text-muted-foreground">{option.slug}</span>
                                </span>
                                {!option.is_active && (
                                    <Badge variant="outline" className="shrink-0 text-xs">
                                        Globally inactive
                                    </Badge>
                                )}
                            </Label>
                        </div>
                    );
                })}
                {options.length === 0 && <p className="p-2 text-sm text-muted-foreground">No types available.</p>}
            </div>
        </fieldset>
    );
}

type EditorProps = {
    template: LandingPageTemplateConfig;
    communities: LandingPageTemplateCommunity[];
    dateTypes: LandingPageTypeOption[];
    relationTypes: LandingPageTypeOption[];
    onClose: () => void;
};

function errorTab(key: string) {
    if (/^(igsn_field_layout|show_missing_values)/.test(key)) return 'fields';
    if (key.startsWith('excluded_')) return 'visibility';
    if (/^(card_titles|left_column_order|right_column_order|hidden_sections)/.test(key)) return 'cards';
    return 'settings';
}

export function TemplateEditorDialog({ template: editTemplate, communities, dateTypes, relationTypes, onClose }: EditorProps) {
    const igsn = editTemplate.template_type === 'igsn';
    const copy = editTemplate.is_default;
    const tabs = [
        ['settings', 'Settings'],
        ['cards', 'Cards & titles'],
        ...(igsn ? [['fields', 'Metadata fields']] : []),
        ['visibility', 'Visibility'],
    ];
    const [tab, setTab] = useState('settings');
    const [failure, setFailure] = useState('');
    const [saving, setSaving] = useState(false);
    const [editName, setEditName] = useState(editTemplate.name);
    const [orders, setOrders] = useState<{ left: LayoutSection[]; right: LayoutSection[]; hidden: LayoutSection[] }>(() =>
        (igsn ? normalizeIgsnColumnOrders : normalizeResourceColumnOrders)(
            editTemplate.left_column_order,
            editTemplate.right_column_order,
            editTemplate.hidden_sections,
        ),
    );
    const [editCreatorDisplayLimit, setEditCreatorDisplayLimit] = useState(String(editTemplate.creator_display_limit ?? DISPLAY_LIMIT_DEFAULT));
    const [editContributorDisplayLimit, setEditContributorDisplayLimit] = useState(
        String(editTemplate.contributor_display_limit ?? DISPLAY_LIMIT_DEFAULT),
    );
    const [editCitationAuthorDisplayLimit, setEditCitationAuthorDisplayLimit] = useState(
        String(editTemplate.citation_author_display_limit ?? DISPLAY_LIMIT_DEFAULT),
    );
    const [editCommunityIds, setEditCommunityIds] = useState(() => editTemplate.communities?.map((c) => c.id) ?? []);
    const [editExcludedDateTypeIds, setEditExcludedDateTypeIds] = useState(editTemplate.excluded_date_type_ids ?? []);
    const [editExcludedRelationTypeIds, setEditExcludedRelationTypeIds] = useState(editTemplate.excluded_relation_type_ids ?? []);
    const originalTitles = editTemplate.card_titles ?? {};
    const [draft, setDraft] = useState<TitleDraft>({ titles: originalTitles, active: null });
    const titles = normalizedTitles(draft.titles);
    const titlesChanged =
        Object.keys(titles).length !== Object.keys(originalTitles).length ||
        Object.entries(titles).some(([id, title]) => originalTitles[id as CardTitleKey] !== title);
    const invalidTitle = Object.entries(titles).find(([, title]) => [...title].length > 120)?.[0] as CardTitleKey | undefined;
    const originalFields = editTemplate.igsn_field_layout ?? DEFAULT_FIELD_LAYOUT;
    const [fieldDraft, setFieldDraft] = useState<IgsnFieldDraft>({ layout: originalFields });
    const { layout } = fieldDraft;
    const fieldsChanged = igsn && !sameLayout(originalFields, layout);
    const originalShowMissing = editTemplate.show_missing_values ?? true;
    const [showMissing, setShowMissing] = useState(originalShowMissing);
    const showMissingChanged = igsn && showMissing !== originalShowMissing;
    const blocked = fieldsChanged && blockedDestination(originalFields, layout, orders.hidden);
    const changeTab = (next: string) => {
        setDraft({ ...draft, active: null });
        setTab(next);
    };

    const isValidDisplayLimit = (value: string) => {
        if (!/^\d+$/.test(value)) return false;

        const parsed = Number.parseInt(value, 10);

        return parsed >= DISPLAY_LIMIT_MIN && parsed <= DISPLAY_LIMIT_MAX;
    };

    const areDisplayLimitsValid =
        isValidDisplayLimit(editCreatorDisplayLimit) &&
        isValidDisplayLimit(editContributorDisplayLimit) &&
        isValidDisplayLimit(editCitationAuthorDisplayLimit);

    const handleSave = async () => {
        setSaving(true);
        setFailure('');
        try {
            const payload = {
                creator_display_limit: Number.parseInt(editCreatorDisplayLimit, 10),
                contributor_display_limit: Number.parseInt(editContributorDisplayLimit, 10),
                citation_author_display_limit: Number.parseInt(editCitationAuthorDisplayLimit, 10),
                community_ids: editCommunityIds,
                ...(!copy && {
                    name: editName.trim(),
                    right_column_order: orders.right,
                    left_column_order: orders.left,
                    hidden_sections: orders.hidden,
                    excluded_date_type_ids: editExcludedDateTypeIds,
                    excluded_relation_type_ids: editExcludedRelationTypeIds,
                    ...(titlesChanged && { card_titles: Object.keys(titles).length ? titles : null }),
                    ...(fieldsChanged && { igsn_field_layout: sameLayout(layout, DEFAULT_FIELD_LAYOUT) ? null : layout }),
                    ...(showMissingChanged && { show_missing_values: showMissing }),
                }),
            };
            await apiRequest(`/landing-pages/${editTemplate.id}`, { method: 'PUT', body: payload });
            toast.success('Template updated successfully');
            onClose();
            router.reload({ only: ['templates', 'communities'] });
        } catch (error) {
            const errors = apiErrorBody<{ errors: Record<string, string[]> }>(error)?.errors;
            const key = Object.keys(errors ?? {})[0];
            const message = errors ? Object.values(errors).flat().join(', ') : 'Failed to update template';
            if (key) {
                setTab(errorTab(key));
                if (key.startsWith('card_titles.')) {
                    const active = key.split('.')[1] as CardTitleKey;
                    setDraft({ ...draft, active, previous: originalTitles[active] });
                }
            }
            setFailure(message);
            toast.error(message);
        } finally {
            setSaving(false);
        }
    };
    const settings = (
        <div className="space-y-6 py-2">
            {!editTemplate.is_default && (
                <>
                    <div className="space-y-2">
                        <Label htmlFor="edit-name">Template Name</Label>
                        <Input id="edit-name" value={editName} onChange={(e) => setEditName(e.target.value)} />
                    </div>

                    <Separator />
                </>
            )}

            <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-2">
                    <Label htmlFor="edit-creator-display-limit">Creators shown initially</Label>
                    <Input
                        id="edit-creator-display-limit"
                        type="number"
                        inputMode="numeric"
                        min={DISPLAY_LIMIT_MIN}
                        max={DISPLAY_LIMIT_MAX}
                        step={1}
                        value={editCreatorDisplayLimit}
                        onChange={(e) => setEditCreatorDisplayLimit(e.target.value)}
                    />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="edit-contributor-display-limit">Contributors shown initially</Label>
                    <Input
                        id="edit-contributor-display-limit"
                        type="number"
                        inputMode="numeric"
                        min={DISPLAY_LIMIT_MIN}
                        max={DISPLAY_LIMIT_MAX}
                        step={1}
                        value={editContributorDisplayLimit}
                        onChange={(e) => setEditContributorDisplayLimit(e.target.value)}
                    />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="edit-citation-author-display-limit">Citation authors before et al.</Label>
                    <Input
                        id="edit-citation-author-display-limit"
                        type="number"
                        inputMode="numeric"
                        min={DISPLAY_LIMIT_MIN}
                        max={DISPLAY_LIMIT_MAX}
                        step={1}
                        value={editCitationAuthorDisplayLimit}
                        onChange={(e) => setEditCitationAuthorDisplayLimit(e.target.value)}
                    />
                </div>
            </div>

            <Separator />
            <CommunityAssignmentField
                options={communities}
                selected={editCommunityIds}
                onChange={setEditCommunityIds}
                currentTemplateId={editTemplate.id}
                isCopyTemplate={editTemplate.is_default}
                templateType={editTemplate.template_type}
            />
        </div>
    );
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !saving) onClose();
            }}
        >
            <DialogContent
                className={
                    copy
                        ? 'max-h-[90vh] overflow-y-auto sm:max-w-[min(64rem,calc(100%-2rem))]'
                        : 'flex h-[min(90dvh,49rem)] min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(64rem,calc(100%-2rem))]'
                }
                onEscapeKeyDown={(event) => {
                    if (document.querySelector('[data-template-dragging=true]')) {
                        event.preventDefault();
                    } else if (draft.active) {
                        event.preventDefault();
                        const restored = { ...draft.titles };
                        if (draft.previous !== undefined) restored[draft.active] = draft.previous;
                        else delete restored[draft.active];
                        setDraft({ titles: restored, active: null });
                    }
                }}
            >
                <DialogHeader className={copy ? '' : 'min-w-0 shrink-0 px-4 pt-4 pr-12 text-left sm:px-6 sm:pt-5'}>
                    <DialogTitle className="flex items-center gap-2">
                        {copy ? <Pencil className="size-5" /> : <LayoutTemplate className="size-5" />}
                        {copy ? 'Edit Display Limits' : 'Edit Template'}
                        {!copy && (
                            <Badge aria-hidden variant="secondary">
                                {igsn ? 'IGSN' : 'Resource'} clone
                            </Badge>
                        )}
                    </DialogTitle>
                    <DialogDescription className="truncate">
                        {copy ? 'Customize display settings and community assignments for this built-in copy template.' : editTemplate.name}
                    </DialogDescription>
                </DialogHeader>
                {copy ? (
                    settings
                ) : (
                    <Tabs className="mt-3 min-h-0 flex-1 gap-0" value={tab} onValueChange={changeTab}>
                        <div className="shrink-0 border-b px-4 pb-2 sm:px-6 md:pb-0.5">
                            <select
                                className="h-9 w-full rounded-md border bg-background px-2 text-sm md:hidden"
                                aria-label="Editor section"
                                value={tab}
                                onChange={(event) => changeTab(event.target.value)}
                            >
                                {tabs.map(([id, label]) => (
                                    <option key={id} value={id}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                            <TabsList aria-label="Edit template" variant="line" className="hidden gap-4 md:inline-flex">
                                {tabs.map(([id, label]) => (
                                    <TabsTrigger key={id} value={id}>
                                        {label}
                                    </TabsTrigger>
                                ))}
                            </TabsList>
                        </div>
                        <TabsContent value="settings" className="min-h-0 overflow-y-auto p-4 sm:px-6">
                            {settings}
                        </TabsContent>
                        <TabsContent value="cards" className="min-h-0 space-y-3 overflow-y-auto p-4 sm:px-6">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="font-semibold">Card layout</h3>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={Object.keys(draft.titles).length === 0}
                                    onClick={() => setDraft({ titles: {}, active: null })}
                                >
                                    <RotateCcw />
                                    Reset titles
                                </Button>
                            </div>
                            <ZonedSectionOrderEditor
                                scope={editTemplate.template_type}
                                {...orders}
                                titles={{ draft, onChange: setDraft, igsn }}
                                onChange={setOrders}
                            />
                        </TabsContent>
                        {igsn && (
                            <TabsContent value="fields" className="min-h-0 space-y-4 overflow-y-auto p-4 sm:px-6">
                                <div className="flex items-start gap-3 rounded-lg border p-3">
                                    <Switch
                                        id="show-missing-values"
                                        className="mt-0.5"
                                        aria-describedby="show-missing-values-help"
                                        checked={showMissing}
                                        onCheckedChange={setShowMissing}
                                    />
                                    <div className="min-w-0 space-y-1">
                                        <Label htmlFor="show-missing-values">Show N/A for missing values</Label>
                                        <p id="show-missing-values-help" className="text-xs text-muted-foreground">
                                            Turn this off to leave out fields without a value. Cards without any value disappear too.
                                        </p>
                                    </div>
                                </div>
                                <IgsnFieldEditor
                                    draft={fieldDraft}
                                    hidden={orders.hidden}
                                    left={orders.left}
                                    titles={titles}
                                    onChange={setFieldDraft}
                                    onCards={() => changeTab('cards')}
                                />
                            </TabsContent>
                        )}
                        <TabsContent value="visibility" className="min-h-0 overflow-y-auto p-4 sm:px-6">
                            <div className="grid gap-6 md:grid-cols-2">
                                <TypeVisibilityField
                                    title="Dates visibility"
                                    description="Choose the date types displayed in the Dates module. Other IGSN modules remain unchanged."
                                    options={dateTypes}
                                    excludedIds={editExcludedDateTypeIds}
                                    onChange={setEditExcludedDateTypeIds}
                                    idPrefix="edit-date-type"
                                />
                                <TypeVisibilityField
                                    title="Related Work visibility"
                                    description="Choose the relation types displayed in Related Work, including citations and the Relation Browser."
                                    options={relationTypes}
                                    excludedIds={editExcludedRelationTypeIds}
                                    onChange={setEditExcludedRelationTypeIds}
                                    idPrefix="edit-relation-type"
                                />
                            </div>
                        </TabsContent>
                    </Tabs>
                )}
                {invalidTitle && draft.active !== invalidTitle && (
                    <p role="alert" className="px-4 py-2 text-sm text-destructive">
                        <button
                            className="underline"
                            onClick={() => {
                                setTab('cards');
                                setDraft({ ...draft, active: invalidTitle, previous: originalTitles[invalidTitle] });
                            }}
                        >
                            Shorten the title
                        </button>{' '}
                        to 120 characters or fewer.
                    </p>
                )}
                {!copy && tab !== 'settings' && (!areDisplayLimitsValid || !editName.trim()) && (
                    <p role="alert" className="px-4 py-2 text-sm text-destructive">
                        Check the template name and display limits in{' '}
                        <button className="underline" onClick={() => changeTab('settings')}>
                            Settings
                        </button>
                        .
                    </p>
                )}
                {failure && (
                    <p role="alert" className="px-4 text-sm text-destructive">
                        {failure}
                    </p>
                )}
                {blocked && (
                    <p role="alert" className="px-4 py-2 text-sm text-destructive">
                        Show {IGSN_SECTION_LABELS[blocked]} in{' '}
                        <button className="underline" onClick={() => changeTab('cards')}>
                            Cards &amp; titles
                        </button>{' '}
                        before adding or reordering fields there.
                    </p>
                )}
                <DialogFooter className={copy ? 'gap-2' : 'shrink-0 flex-row items-center justify-end gap-2 border-t p-3 sm:px-6'}>
                    {!copy && (
                        <span className="mr-auto hidden text-xs text-muted-foreground sm:block">
                            {titlesChanged || fieldsChanged || showMissingChanged ? 'Unsaved changes' : 'Changes apply to this template only.'}
                        </span>
                    )}
                    <Button variant="outline" disabled={saving} onClick={onClose}>
                        Cancel
                    </Button>
                    <LoadingButton
                        loading={saving}
                        disabled={!areDisplayLimitsValid || (!copy && (!editName.trim() || !!invalidTitle || !!blocked))}
                        onClick={handleSave}
                    >
                        Save Changes
                    </LoadingButton>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
