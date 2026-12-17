/**
 * AuthorList Component
 *
 * Displays a list of author entries with drag & drop reordering support.
 * Shows an empty state when no authors are present.
 */

import { closestCenter, DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Plus, Upload, Users } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import type { AffiliationSuggestion, AffiliationTag } from '@/types/affiliations';

import type { ParsedAuthor } from '../author-csv-import';
import AuthorCsvImport from '../author-csv-import';
import AuthorItem from './author-item';
import type { AuthorEntry, AuthorType } from './types';

interface AuthorListProps {
    authors: AuthorEntry[];
    onAdd: () => void;
    onRemove: (index: number) => void;
    onAuthorChange: (index: number, author: AuthorEntry) => void;
    onReorder: (authors: AuthorEntry[]) => void;
    onBulkAdd?: (authors: AuthorEntry[]) => void;
    affiliationSuggestions: AffiliationSuggestion[];
}

/**
 * AuthorList - Manages the list of authors with empty state and drag & drop reordering
 */
export default function AuthorList({ authors, onAdd, onRemove, onAuthorChange, onReorder, onBulkAdd, affiliationSuggestions }: AuthorListProps) {
    // State for CSV import dialog
    const [csvDialogOpen, setCsvDialogOpen] = useState(false);

    // Drag & Drop sensors
    const sensors = useSensors(
        useSensor(PointerSensor),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        }),
    );

    // Helper: Convert CSV row to AuthorEntry
    const convertParsedAuthorToEntry = (parsed: ParsedAuthor): AuthorEntry => {
        const id = `author-${crypto.randomUUID()}`;

        if (parsed.type === 'institution') {
            return {
                id,
                type: 'institution',
                institutionName: parsed.institutionName || '',
                affiliations: parsed.affiliations.map((name: string) => ({
                    id: `aff-${crypto.randomUUID()}`,
                    value: name,
                    rorId: null,
                })),
                affiliationsInput: parsed.affiliations.join(', '),
            };
        }

        // Person type
        return {
            id,
            type: 'person',
            orcid: parsed.orcid || '',
            firstName: parsed.firstName || '',
            lastName: parsed.lastName || '',
            email: parsed.email || '',
            website: '',
            isContact: parsed.isContact || false,
            orcidVerified: false,
            affiliations: parsed.affiliations.map((name: string) => ({
                id: `aff-${crypto.randomUUID()}`,
                value: name,
                rorId: null,
            })),
            affiliationsInput: parsed.affiliations.join(', '),
        };
    };

    // Helper: Handle CSV import
    const handleCsvImport = (parsedAuthors: ParsedAuthor[]) => {
        const newAuthors = parsedAuthors.map(convertParsedAuthorToEntry);
        if (onBulkAdd) {
            onBulkAdd(newAuthors);
        }
        // Close dialog immediately after import
        setCsvDialogOpen(false);
    };

    // Drag & Drop handler
    const handleDragEnd = (event: DragEndEvent) => {
        const { active, over } = event;

        if (!over || active.id === over.id) {
            return;
        }

        const oldIndex = authors.findIndex((author) => author.id === active.id);
        const newIndex = authors.findIndex((author) => author.id === over.id);

        if (oldIndex === -1 || newIndex === -1) {
            return;
        }

        onReorder(arrayMove(authors, oldIndex, newIndex));
    };

    // Helper: Handle type change
    const handleTypeChange = (index: number, type: AuthorType) => {
        const author = authors[index];

        if (type === author.type) return;

        // Create new author entry with correct type
        const newAuthor: AuthorEntry =
            type === 'person'
                ? {
                      id: author.id,
                      type: 'person',
                      orcid: '',
                      firstName: '',
                      lastName: '',
                      email: '',
                      website: '',
                      isContact: false,
                      affiliations: author.affiliations,
                      affiliationsInput: author.affiliationsInput,
                  }
                : {
                      id: author.id,
                      type: 'institution',
                      institutionName: '',
                      affiliations: author.affiliations,
                      affiliationsInput: author.affiliationsInput,
                  };

        onAuthorChange(index, { ...newAuthor, keepSeparateInEditor: author.keepSeparateInEditor });
    };

    // Apply bulk person updates (including ORCID autofill and accepted pending
    // corrections) through the same snapshot invalidation used by text inputs.
    const handlePersonAuthorChange = (index: number, updatedAuthor: AuthorEntry) => {
        const currentAuthor = authors[index];
        if (currentAuthor.type !== 'person' || updatedAuthor.type !== 'person') {
            onAuthorChange(index, updatedAuthor);
            return;
        }

        const structuredNameChanged = currentAuthor.firstName !== updatedAuthor.firstName || currentAuthor.lastName !== updatedAuthor.lastName;

        onAuthorChange(index, {
            ...updatedAuthor,
            ...(structuredNameChanged ? { nameSnapshot: undefined } : {}),
        });
    };

    // Helper: Handle person field change
    const handlePersonFieldChange = (index: number, field: 'orcid' | 'firstName' | 'lastName' | 'email' | 'website', value: string) => {
        const author = authors[index];
        if (author.type !== 'person') return;

        handlePersonAuthorChange(index, {
            ...author,
            [field]: value,
        });
    };

    // Helper: Handle institution name change
    const handleInstitutionNameChange = (index: number, value: string) => {
        const author = authors[index];
        if (author.type !== 'institution') return;

        onAuthorChange(index, {
            ...author,
            institutionName: value,
        });
    };

    // Helper: Handle contact change
    const handleContactChange = (index: number, checked: boolean) => {
        const author = authors[index];
        if (author.type !== 'person') return;

        onAuthorChange(index, {
            ...author,
            isContact: checked,
        });
    };

    // Helper: Handle affiliations change
    const handleAffiliationsChange = (index: number, value: { raw: string; tags: AffiliationTag[] }) => {
        const author = authors[index];

        onAuthorChange(index, {
            ...author,
            affiliations: value.tags,
            affiliationsInput: value.raw,
        });
    };

    // Empty state
    if (authors.length === 0) {
        return (
            <EmptyState
                icon={<Users className="h-8 w-8" />}
                title="No authors yet"
                description="Add the researchers or institutions who created this dataset."
                data-testid="authors-empty-state"
            >
                <Button type="button" variant="outline" onClick={onAdd} aria-label="Add first author">
                    <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                    Add First Author
                </Button>
                <Dialog open={csvDialogOpen} onOpenChange={setCsvDialogOpen}>
                    <DialogTrigger asChild>
                        <Button type="button" variant="ghost" aria-label="Import authors from CSV file">
                            <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
                            Import CSV
                        </Button>
                    </DialogTrigger>
                    <DialogContent className="max-h-[90vh] max-w-2xl">
                        <DialogHeader>
                            <DialogTitle>Import Authors from CSV</DialogTitle>
                            <DialogDescription>Upload a CSV file to add multiple authors at once</DialogDescription>
                        </DialogHeader>
                        <AuthorCsvImport onImport={handleCsvImport} onClose={() => setCsvDialogOpen(false)} />
                    </DialogContent>
                </Dialog>
            </EmptyState>
        );
    }

    // List with authors
    return (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <div className="space-y-4">
                {/* Author items */}
                <SortableContext items={authors.map((author) => author.id)} strategy={verticalListSortingStrategy}>
                    <div
                        className="space-y-4"
                        role="list"
                        aria-label="Authors"
                        aria-describedby="author-roles-description"
                        data-testid="author-entries-group"
                    >
                        {authors.map((author, index) => (
                            <AuthorItem
                                key={author.id}
                                author={author}
                                index={index}
                                onTypeChange={(type) => handleTypeChange(index, type)}
                                onPersonFieldChange={(field, value) => handlePersonFieldChange(index, field, value)}
                                onInstitutionNameChange={(value) => handleInstitutionNameChange(index, value)}
                                onContactChange={(checked) => handleContactChange(index, checked)}
                                onAffiliationsChange={(value) => handleAffiliationsChange(index, value)}
                                onAuthorChange={(updatedAuthor) => handlePersonAuthorChange(index, updatedAuthor)}
                                onRemove={() => onRemove(index)}
                                canRemove={authors.length > 1}
                                affiliationSuggestions={affiliationSuggestions}
                            />
                        ))}
                    </div>
                </SortableContext>

                {/* Add button */}
                <div className="flex justify-center gap-2">
                    <Button type="button" variant="outline" onClick={onAdd} aria-label="Add another author">
                        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                        Add Author
                    </Button>
                    <Dialog open={csvDialogOpen} onOpenChange={setCsvDialogOpen}>
                        <DialogTrigger asChild>
                            <Button type="button" variant="outline" aria-label="Import authors from CSV file">
                                <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
                                Import CSV
                            </Button>
                        </DialogTrigger>
                        <DialogContent className="max-h-[90vh] max-w-2xl">
                            <DialogHeader>
                                <DialogTitle>Import Authors from CSV</DialogTitle>
                                <DialogDescription>Upload a CSV file to add multiple authors at once</DialogDescription>
                            </DialogHeader>
                            <AuthorCsvImport onImport={handleCsvImport} onClose={() => setCsvDialogOpen(false)} />
                        </DialogContent>
                    </Dialog>
                </div>
            </div>
        </DndContext>
    );
}
