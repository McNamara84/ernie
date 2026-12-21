import { useState } from 'react';
import { toast } from 'sonner';

import { CitationCard } from '@/components/citations/CitationCard';
import { RelatedItemForm, type RelatedItemFormOption, type RelationTypeOption } from '@/components/citations/RelatedItemForm';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Spinner } from '@/components/ui/spinner';
import { ResourceFeedbackButton } from '@/components/user-feedback-dialog';
import { useRelatedItems } from '@/hooks/use-related-items';
import { ApiError } from '@/lib/api-client';
import type { RelatedItem } from '@/types/related-item';

interface CitationManagerModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    resourceId: number;
    resourceTypes: RelatedItemFormOption[];
    relationTypes: RelationTypeOption[];
    contributorTypes: RelatedItemFormOption[];
}

type Mode = { type: 'list' } | { type: 'create'; preset?: 'forthcoming' } | { type: 'edit'; item: RelatedItem };

/** Field errors of a Laravel 422 response, e.g. a wrong check digit in `identifier` or `creators.0.name_identifier`. */
function validationErrorsOf(error: unknown): Record<string, string[]> | null {
    if (!(error instanceof ApiError) || error.status !== 422) return null;

    const errors = (error.body as { errors?: unknown } | null)?.errors;
    if (typeof errors !== 'object' || errors === null || Array.isArray(errors)) return null;

    const fieldErrors = Object.fromEntries(
        Object.entries(errors).flatMap(([key, messages]) => {
            const texts = (Array.isArray(messages) ? messages : [messages]).filter((message): message is string => typeof message === 'string');
            return texts.length > 0 ? [[key, texts]] : [];
        }),
    );

    return Object.keys(fieldErrors).length > 0 ? fieldErrors : null;
}

/**
 * Modal wrapper that manages the list of related items for a resource.
 *
 * Shows a list of {@link CitationCard}s for existing items and a
 * {@link RelatedItemForm} for creating or editing entries.
 */
export function CitationManagerModal({ open, onOpenChange, resourceId, resourceTypes, relationTypes, contributorTypes }: CitationManagerModalProps) {
    const { items, isLoading, error, create, update, remove } = useRelatedItems(resourceId);
    const [mode, setModeState] = useState<Mode>({ type: 'list' });
    const [serverErrors, setServerErrors] = useState<Record<string, string[]> | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [pendingDelete, setPendingDelete] = useState<RelatedItem | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);
    const forthcomingRelation = relationTypes.find((relation) => relation.slug === 'IsSupplementTo');
    const hasJournalArticleType = resourceTypes.some((resourceType) => resourceType.value === 'JournalArticle');
    const canCreateForthcoming = forthcomingRelation !== undefined && hasJournalArticleType;

    const relationLabelOf = (item: RelatedItem): string | undefined => relationTypes.find((r) => r.id === item.relation_type_id)?.label;

    const setMode = (next: Mode) => {
        setServerErrors(null);
        setModeState(next);
    };

    const handleCreate = async (values: Parameters<typeof create>[0]) => {
        setSubmitting(true);
        setServerErrors(null);
        try {
            await create(values);
            toast.success('Related item created');
            setMode({ type: 'list' });
        } catch (err) {
            setServerErrors(validationErrorsOf(err));
            toast.error(err instanceof Error ? err.message : 'Failed to create related item');
        } finally {
            setSubmitting(false);
        }
    };

    const handleUpdate = async (id: number, values: Parameters<typeof update>[1]) => {
        setSubmitting(true);
        setServerErrors(null);
        try {
            await update(id, values);
            toast.success('Related item updated');
            setMode({ type: 'list' });
        } catch (err) {
            setServerErrors(validationErrorsOf(err));
            toast.error(err instanceof Error ? err.message : 'Failed to update related item');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = (item: RelatedItem) => {
        if (!item.id) return;
        setPendingDelete(item);
    };

    const confirmDelete = async () => {
        const item = pendingDelete;
        if (!item?.id) return;
        setIsDeleting(true);
        try {
            await remove(item.id);
            toast.success('Related item deleted');
            setPendingDelete(null);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to delete');
        } finally {
            setIsDeleting(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-3xl flex-col overflow-hidden">
                <DialogHeader className="shrink-0">
                    <DialogTitle>Related Item Manager</DialogTitle>
                    <DialogDescription>Manage DataCite related items for this resource.</DialogDescription>
                </DialogHeader>
                <div className="flex shrink-0">
                    <ResourceFeedbackButton resourceId={resourceId} />
                </div>

                <div
                    key={mode.type}
                    data-slot={`citation-manager-${mode.type}`}
                    className="relative -m-1 min-h-0 overflow-y-auto overscroll-y-contain p-1"
                >
                    {mode.type === 'list' ? (
                        <div className="space-y-3">
                            {isLoading ? (
                                <div className="flex items-center justify-center p-8">
                                    <Spinner />
                                </div>
                            ) : error ? (
                                <p className="text-sm text-destructive">{error}</p>
                            ) : items.length === 0 ? (
                                <EmptyState title="No related items yet" description="Add related resources with full metadata." />
                            ) : (
                                items.map((item) => (
                                    <CitationCard
                                        key={item.id}
                                        item={item}
                                        relationLabel={relationLabelOf(item)}
                                        editable
                                        onEdit={(it) => setMode({ type: 'edit', item: it })}
                                        onDelete={handleDelete}
                                    />
                                ))
                            )}

                            <DialogFooter className="gap-2 sm:justify-between">
                                <Button variant="outline" onClick={() => onOpenChange(false)}>
                                    Close
                                </Button>
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <Button
                                        variant="outline"
                                        disabled={!canCreateForthcoming}
                                        aria-describedby={!canCreateForthcoming ? 'forthcoming-preset-unavailable' : undefined}
                                        onClick={() => setMode({ type: 'create', preset: 'forthcoming' })}
                                    >
                                        Add forthcoming publication
                                    </Button>
                                    <Button onClick={() => setMode({ type: 'create' })}>Add related item</Button>
                                </div>
                                {!canCreateForthcoming ? (
                                    <p id="forthcoming-preset-unavailable" className="sr-only">
                                        The forthcoming publication preset is unavailable because its required vocabularies are missing.
                                    </p>
                                ) : null}
                            </DialogFooter>
                        </div>
                    ) : mode.type === 'create' ? (
                        <>
                            {mode.preset === 'forthcoming' ? (
                                <p className="mb-4 text-sm text-muted-foreground" data-slot="forthcoming-publication-help">
                                    Add the publication title now. The identifier is optional and can be added to this item later.
                                </p>
                            ) : null}
                            <RelatedItemForm
                                initialValue={
                                    mode.preset === 'forthcoming' && forthcomingRelation
                                        ? {
                                              related_item_type: 'JournalArticle',
                                              relation_type_id: forthcomingRelation.id,
                                          }
                                        : undefined
                                }
                                resourceTypes={resourceTypes}
                                relationTypes={relationTypes}
                                contributorTypes={contributorTypes}
                                submitting={submitting}
                                serverErrors={serverErrors}
                                onCancel={() => setMode({ type: 'list' })}
                                onSubmit={handleCreate}
                            />
                        </>
                    ) : (
                        <RelatedItemForm
                            initialValue={mode.item}
                            resourceTypes={resourceTypes}
                            relationTypes={relationTypes}
                            contributorTypes={contributorTypes}
                            submitting={submitting}
                            serverErrors={serverErrors}
                            onCancel={() => setMode({ type: 'list' })}
                            onSubmit={(values) => {
                                if (mode.item.id) return handleUpdate(mode.item.id, values);
                            }}
                        />
                    )}
                </div>
            </DialogContent>

            <AlertDialog
                open={pendingDelete !== null}
                onOpenChange={(open) => {
                    if (!open && !isDeleting) setPendingDelete(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete related item</AlertDialogTitle>
                        <AlertDialogDescription>
                            Are you sure you want to delete this related item? This action cannot be undone.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <ResourceFeedbackButton resourceId={resourceId} disabled={isDeleting} />
                        <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={confirmDelete}
                            disabled={isDeleting}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                            {isDeleting ? 'Deleting…' : 'Delete'}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Dialog>
    );
}
