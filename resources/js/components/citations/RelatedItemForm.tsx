import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, Plus, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { type FieldPath, type Resolver, useFieldArray, useForm, useFormContext, useWatch } from 'react-hook-form';

import { IdentifierChecksumHint } from '@/components/curation/fields/identifier-checksum-hint';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { LoadingButton } from '@/components/ui/loading-button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useCitationLookup } from '@/hooks/use-citation-lookup';
import {
    checksumWarningText,
    type IdentifierChecksumLookup,
    type IdentifierChecksumState,
    useIdentifierChecksum,
    useIdentifierChecksumBatch,
} from '@/hooks/use-identifier-checksum';
import { canonicalChecksumType } from '@/lib/identifier-checksum';
import { type RelatedItemInput, relatedItemSchema } from '@/lib/validations/related-item';
import type { RelatedItem, RelatedItemAffiliation } from '@/types/related-item';

export interface RelatedItemFormOption {
    value: string;
    label: string;
}
export interface RelationTypeOption {
    id: number;
    slug: string;
    label: string;
}

interface RelatedItemFormProps {
    initialValue?: Partial<RelatedItem>;
    resourceTypes: RelatedItemFormOption[];
    relationTypes: RelationTypeOption[];
    contributorTypes: RelatedItemFormOption[];
    onSubmit: (values: RelatedItemInput) => Promise<void> | void;
    onCancel?: () => void;
    submitting?: boolean;
    /** Whether the DOI autofill feature is enabled. Defaults to true. */
    enableLookup?: boolean;
    /** Laravel validation errors (`errors` of a 422 response), keyed by field path. */
    serverErrors?: Record<string, string[]> | null;
}

type PersonSection = 'creators' | 'contributors';

interface PersonIdentifiers {
    name?: string | null;
    name_identifier?: string | null;
    name_identifier_scheme?: string | null;
    affiliations?: RelatedItemAffiliation[];
}

interface PersonIdentifierEntry {
    key: string;
    path: FieldPath<RelatedItemInput>;
    state: IdentifierChecksumState;
    label: string;
}

function schemeLabel(scheme: string | null | undefined, fallback: string): string {
    return canonicalChecksumType(scheme) ?? (scheme?.trim() || fallback);
}

/** The name identifier and the affiliation identifiers of one creator or contributor. */
function personIdentifierEntries(
    section: PersonSection,
    index: number,
    person: PersonIdentifiers | undefined,
    checksumOf: IdentifierChecksumLookup,
): PersonIdentifierEntry[] {
    const prefix = `${section}.${index}`;
    const personName = person?.name?.trim() || `${section === 'creators' ? 'creator' : 'contributor'} ${index + 1}`;

    return [
        {
            key: 'name-identifier',
            path: `${prefix}.name_identifier` as FieldPath<RelatedItemInput>,
            state: checksumOf(person?.name_identifier_scheme, person?.name_identifier),
            label: `${schemeLabel(person?.name_identifier_scheme, 'Name identifier')} of ${personName}`,
        },
        ...(person?.affiliations ?? []).map((affiliation, affiliationIndex) => ({
            key: `affiliation-${affiliationIndex}`,
            path: `${prefix}.affiliations.${affiliationIndex}.affiliation_identifier` as FieldPath<RelatedItemInput>,
            state: checksumOf(affiliation.scheme, affiliation.affiliation_identifier),
            label: `${schemeLabel(affiliation.scheme, 'Identifier')} of affiliation ${affiliation.name}`,
        })),
    ];
}

/**
 * Check digit warnings and server errors for the identifiers of one creator or
 * contributor. These values come from the DOI lookup or the stored item and have
 * no input of their own, and a wrong check digit blocks the save. A flagged
 * identifier therefore gets an input to correct it and a button to remove it.
 *
 * Errors are read from the form state, which moves them along when a row above is
 * removed. Once shown, an input stays for as long as its row exists (the row key
 * keeps this state with the person), so it does not vanish while the curator is
 * still typing or after removing the value.
 */
function PersonIdentifierFeedback({
    section,
    index,
    person,
    checksumOf,
}: {
    section: PersonSection;
    index: number;
    person: PersonIdentifiers | undefined;
    checksumOf: IdentifierChecksumLookup;
}) {
    const { control, formState, getFieldState, setValue, clearErrors } = useFormContext<RelatedItemInput>();
    const [editable, setEditable] = useState<ReadonlySet<string>>(() => new Set());
    const testPrefix = `related-item-${section}-${index}`;
    const entries = personIdentifierEntries(section, index, person, checksumOf).map((entry) => {
        const error = getFieldState(entry.path, formState).error?.message;

        return { ...entry, error, flagged: error !== undefined || checksumWarningText(entry.state) !== null };
    });
    const flaggedKeys = entries
        .filter((entry) => entry.flagged)
        .map((entry) => entry.key)
        .join('|');

    useEffect(() => {
        if (flaggedKeys === '') return;

        setEditable((current) => {
            const added = flaggedKeys.split('|').filter((key) => !current.has(key));
            return added.length === 0 ? current : new Set([...current, ...added]);
        });
    }, [flaggedKeys]);

    const visible = entries.filter((entry) => entry.flagged || editable.has(entry.key));
    if (visible.length === 0) return null;

    return (
        <div className="space-y-2 sm:col-span-full">
            {visible.map((entry) => {
                const inputId = `${testPrefix}-${entry.key}`;
                const messageId = `${inputId}-message`;

                return (
                    <FormField
                        key={entry.key}
                        control={control}
                        name={entry.path}
                        render={({ field }) => {
                            const value = typeof field.value === 'string' ? field.value : '';

                            return (
                                <div className="space-y-1">
                                    <div className="flex items-center gap-2">
                                        <Input
                                            id={inputId}
                                            name={field.name}
                                            ref={field.ref}
                                            value={value}
                                            onBlur={field.onBlur}
                                            onChange={(event) => {
                                                field.onChange(event.target.value);
                                                if (entry.error !== undefined) clearErrors(entry.path);
                                            }}
                                            aria-label={entry.label}
                                            aria-invalid={entry.error !== undefined}
                                            aria-describedby={entry.flagged ? messageId : undefined}
                                            className="h-8 font-mono text-xs"
                                            data-testid={`${inputId}-input`}
                                        />
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            disabled={value.trim() === ''}
                                            onClick={() => {
                                                setValue(entry.path, null, { shouldDirty: true });
                                                clearErrors(entry.path);
                                            }}
                                            aria-label={`Remove ${entry.label}`}
                                        >
                                            <Trash2 className="mr-1 h-3 w-3" aria-hidden="true" /> Remove
                                        </Button>
                                    </div>
                                    {entry.error !== undefined ? (
                                        <p id={messageId} role="alert" className="text-sm text-destructive" data-testid={`${inputId}-error`}>
                                            {entry.error}
                                        </p>
                                    ) : (
                                        <IdentifierChecksumHint id={messageId} state={entry.state} data-testid={`${inputId}-checksum-warning`} />
                                    )}
                                </div>
                            );
                        }}
                    />
                );
            })}
        </div>
    );
}

function personNeedsAttention(
    section: PersonSection,
    people: PersonIdentifiers[] | undefined,
    checksumOf: IdentifierChecksumLookup,
    hasError: (path: FieldPath<RelatedItemInput>) => boolean,
): boolean {
    return (people ?? []).some((person, index) =>
        personIdentifierEntries(section, index, person, checksumOf).some(
            (entry) => hasError(entry.path) || checksumWarningText(entry.state) !== null,
        ),
    );
}

function emptyDefaults(): RelatedItemInput {
    return {
        related_item_type: '',
        relation_type_id: 0,
        relation_type_information: null,
        publication_year: null,
        volume: null,
        issue: null,
        number: null,
        number_type: null,
        first_page: null,
        last_page: null,
        publisher: null,
        edition: null,
        identifier: null,
        identifier_type: null,
        related_metadata_scheme: null,
        scheme_uri: null,
        scheme_type: null,
        position: 0,
        titles: [{ title: '', title_type: 'MainTitle', position: 0 }],
        creators: [],
        contributors: [],
    };
}

/**
 * Form for creating or editing a DataCite relatedItem.
 *
 * Organised into accordion sections; Identifier → optional DOI lookup → Titles
 * → Creators → Contributors → Publication details → Numbering.
 */
export function RelatedItemForm({
    initialValue,
    resourceTypes,
    relationTypes,
    contributorTypes,
    onSubmit,
    onCancel,
    submitting = false,
    enableLookup = true,
    serverErrors,
}: RelatedItemFormProps) {
    const form = useForm<RelatedItemInput>({
        resolver: zodResolver(relatedItemSchema) as Resolver<RelatedItemInput>,
        defaultValues: { ...emptyDefaults(), ...initialValue } as RelatedItemInput,
    });

    const titles = useFieldArray({ control: form.control, name: 'titles' });
    const creators = useFieldArray({ control: form.control, name: 'creators' });
    const contributors = useFieldArray({ control: form.control, name: 'contributors' });

    const lookup = useCitationLookup();
    const [openSections, setOpenSections] = useState<string[]>(['identifier', 'titles']);

    // Live check digit verification. Invalid values are rejected when the item is saved,
    // so the plain server message is shown (there is no draft for related items).
    const [identifierValue, identifierTypeValue, creatorValues, contributorValues] = useWatch({
        control: form.control,
        name: ['identifier', 'identifier_type', 'creators', 'contributors'],
    });
    const identifierChecksum = useIdentifierChecksum(identifierTypeValue, identifierValue);
    const personChecksumItems = useMemo(
        () =>
            [...(creatorValues ?? []), ...(contributorValues ?? [])].flatMap((person) => [
                { type: person.name_identifier_scheme, value: person.name_identifier },
                ...(person.affiliations ?? []).map((affiliation) => ({ type: affiliation.scheme, value: affiliation.affiliation_identifier })),
            ]),
        [creatorValues, contributorValues],
    );
    const personChecksumOf = useIdentifierChecksumBatch(personChecksumItems);
    const hasFieldError = (path: FieldPath<RelatedItemInput>) => form.getFieldState(path, form.formState).error !== undefined;
    const creatorsNeedAttention = personNeedsAttention('creators', creatorValues, personChecksumOf, hasFieldError);
    const contributorsNeedAttention = personNeedsAttention('contributors', contributorValues, personChecksumOf, hasFieldError);

    // Show server validation errors (422) on the affected fields and open their sections.
    useEffect(() => {
        if (!serverErrors) return;

        const sections = new Set<string>();
        for (const [key, messages] of Object.entries(serverErrors)) {
            if (messages[0]) form.setError(key as FieldPath<RelatedItemInput>, { type: 'server', message: messages[0] });
            const section = key.split('.')[0];
            if (section === 'identifier' || section === 'identifier_type') sections.add('identifier');
            if (section === 'titles' || section === 'creators' || section === 'contributors') sections.add(section);
        }
        if (sections.size > 0) setOpenSections((current) => [...new Set([...current, ...sections])]);
    }, [serverErrors, form]);

    // Apply lookup result to form when it arrives.
    useEffect(() => {
        if (!lookup.result || lookup.result.source === 'not_found') return;
        const r = lookup.result;

        if (r.related_item_type) form.setValue('related_item_type', r.related_item_type);
        if (r.publication_year) form.setValue('publication_year', r.publication_year);
        if (r.publisher) form.setValue('publisher', r.publisher);
        if (r.volume) form.setValue('volume', r.volume);
        if (r.issue) form.setValue('issue', r.issue);
        if (r.first_page) form.setValue('first_page', r.first_page);
        if (r.last_page) form.setValue('last_page', r.last_page);
        if (r.title) {
            form.setValue('titles', [
                { title: r.title, title_type: 'MainTitle', position: 0 },
                ...(r.subtitle ? [{ title: r.subtitle, title_type: 'Subtitle' as const, position: 1 }] : []),
            ]);
        }
        if (r.creators && r.creators.length > 0) {
            // Errors of the replaced creators would otherwise stick to the new ones.
            form.clearErrors('creators');
            form.setValue(
                'creators',
                r.creators.map((c, idx) => ({
                    name: c.name,
                    name_type: (c.name_type === 'Organizational' ? 'Organizational' : 'Personal') as 'Personal' | 'Organizational',
                    given_name: c.given_name ?? null,
                    family_name: c.family_name ?? null,
                    name_identifier: c.name_identifier ?? null,
                    name_identifier_scheme: c.name_identifier_scheme ?? null,
                    position: idx,
                    affiliations: [],
                })),
            );
        }
    }, [lookup.result, form]);

    const handleLookup = () => {
        const doi = form.getValues('identifier');
        if (doi) {
            form.setValue('identifier_type', 'DOI');
            lookup.lookup(doi);
        }
    };

    const handleSubmit = form.handleSubmit(async (values) => {
        await onSubmit(values);
    });

    return (
        <Form {...form}>
            {/* Keyboard focus scrolls to a field using the panel's final height. */}
            <form onSubmit={handleSubmit} className="space-y-4 [&:has(:focus-visible)_[data-slot=accordion-content]]:animation-duration-0">
                {/* Required */}
                <div className="grid gap-4 sm:grid-cols-2">
                    <FormField
                        control={form.control}
                        name="related_item_type"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>Type *</FormLabel>
                                <Select value={field.value || ''} onValueChange={(v) => field.onChange(v)}>
                                    <FormControl>
                                        <SelectTrigger>
                                            <SelectValue placeholder="Select type" />
                                        </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                        {resourceTypes.map((opt) => (
                                            <SelectItem key={opt.value} value={opt.value}>
                                                {opt.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    <FormField
                        control={form.control}
                        name="relation_type_id"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>Relation type *</FormLabel>
                                <Select value={field.value ? String(field.value) : ''} onValueChange={(v) => field.onChange(Number(v))}>
                                    <FormControl>
                                        <SelectTrigger>
                                            <SelectValue placeholder="Select relation" />
                                        </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                        {relationTypes.map((opt) => (
                                            <SelectItem key={opt.id} value={String(opt.id)}>
                                                {opt.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                </div>

                <FormField
                    control={form.control}
                    name="relation_type_information"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>Relation type information (optional)</FormLabel>
                            <FormControl>
                                <Textarea
                                    {...field}
                                    value={field.value ?? ''}
                                    onChange={(event) => field.onChange(event.target.value === '' ? null : event.target.value)}
                                />
                            </FormControl>
                            <FormDescription>Additional information about this relationship, especially for the Other relation type.</FormDescription>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <Accordion type="multiple" value={openSections} onValueChange={setOpenSections} className="w-full">
                    {/* Identifier + Lookup */}
                    <AccordionItem value="identifier">
                        <AccordionTrigger>Identifier (optional)</AccordionTrigger>
                        <AccordionContent>
                            <div className="grid gap-3 sm:grid-cols-[1fr_160px_auto]">
                                <FormField
                                    control={form.control}
                                    name="identifier"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Identifier</FormLabel>
                                            <FormControl>
                                                <Input {...field} value={field.value ?? ''} placeholder="e.g. 10.1234/abcd" />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="identifier_type"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Type</FormLabel>
                                            <FormControl>
                                                <Input {...field} value={field.value ?? ''} placeholder="DOI" />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                {enableLookup ? (
                                    <div className="flex items-end">
                                        <LoadingButton
                                            type="button"
                                            variant="outline"
                                            onClick={handleLookup}
                                            loading={lookup.isLoading}
                                            aria-label="Look up DOI metadata"
                                        >
                                            <Search className="mr-1 h-4 w-4" />
                                            Lookup
                                        </LoadingButton>
                                    </div>
                                ) : null}
                            </div>
                            {form.formState.errors.identifier?.type === 'server' ? null : (
                                <IdentifierChecksumHint
                                    id="related-item-identifier-checksum"
                                    state={identifierChecksum}
                                    className="mt-2"
                                    data-testid="related-item-identifier-checksum-warning"
                                />
                            )}
                            {lookup.error ? <p className="mt-2 text-sm text-destructive">{lookup.error}</p> : null}
                            {lookup.result?.source === 'not_found' ? (
                                <p className="mt-2 text-sm text-muted-foreground">No metadata found for this identifier.</p>
                            ) : null}
                            {lookup.result && lookup.result.source !== 'not_found' ? (
                                <p className="mt-2 text-sm text-muted-foreground">Metadata autofilled from {lookup.result.source}.</p>
                            ) : null}
                        </AccordionContent>
                    </AccordionItem>

                    {/* Titles */}
                    <AccordionItem value="titles">
                        <AccordionTrigger>Titles *</AccordionTrigger>
                        <AccordionContent>
                            <div className="space-y-3">
                                {titles.fields.map((fieldItem, idx) => (
                                    <div key={fieldItem.id} className="grid gap-2 sm:grid-cols-[1fr_180px_auto]">
                                        <FormField
                                            control={form.control}
                                            name={`titles.${idx}.title`}
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormControl>
                                                        <Input {...field} placeholder="Title" />
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name={`titles.${idx}.title_type`}
                                            render={({ field }) => (
                                                <FormItem>
                                                    <Select value={field.value} onValueChange={field.onChange}>
                                                        <FormControl>
                                                            <SelectTrigger>
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                        </FormControl>
                                                        <SelectContent>
                                                            <SelectItem value="MainTitle">MainTitle</SelectItem>
                                                            <SelectItem value="Subtitle">Subtitle</SelectItem>
                                                            <SelectItem value="TranslatedTitle">TranslatedTitle</SelectItem>
                                                            <SelectItem value="AlternativeTitle">AlternativeTitle</SelectItem>
                                                        </SelectContent>
                                                    </Select>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            onClick={() => titles.remove(idx)}
                                            aria-label={`Remove title ${idx + 1}`}
                                            disabled={titles.fields.length <= 1}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </div>
                                ))}
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                        titles.append({
                                            title: '',
                                            title_type: 'Subtitle',
                                            position: titles.fields.length,
                                        })
                                    }
                                >
                                    <Plus className="mr-1 h-4 w-4" /> Add title
                                </Button>
                                {form.formState.errors.titles?.root?.message ? (
                                    <p className="text-sm text-destructive">{form.formState.errors.titles.root.message}</p>
                                ) : null}
                            </div>
                        </AccordionContent>
                    </AccordionItem>

                    {/* Creators */}
                    <AccordionItem value="creators">
                        <AccordionTrigger>
                            <span className="inline-flex items-center gap-2">
                                Creators ({creators.fields.length}){creatorsNeedAttention ? <IdentifierAttentionMarker /> : null}
                            </span>
                        </AccordionTrigger>
                        <AccordionContent>
                            <div className="space-y-3">
                                {creators.fields.map((fieldItem, idx) => (
                                    <div key={fieldItem.id} className="grid gap-2 sm:grid-cols-[1fr_160px_auto]">
                                        <FormField
                                            control={form.control}
                                            name={`creators.${idx}.name`}
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormControl>
                                                        <Input {...field} placeholder="Family, Given" />
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name={`creators.${idx}.name_type`}
                                            render={({ field }) => (
                                                <FormItem>
                                                    <Select value={field.value} onValueChange={field.onChange}>
                                                        <FormControl>
                                                            <SelectTrigger>
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                        </FormControl>
                                                        <SelectContent>
                                                            <SelectItem value="Personal">Personal</SelectItem>
                                                            <SelectItem value="Organizational">Organizational</SelectItem>
                                                        </SelectContent>
                                                    </Select>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            onClick={() => creators.remove(idx)}
                                            aria-label={`Remove creator ${idx + 1}`}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                        <PersonIdentifierFeedback
                                            section="creators"
                                            index={idx}
                                            person={creatorValues?.[idx]}
                                            checksumOf={personChecksumOf}
                                        />
                                    </div>
                                ))}
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                        creators.append({
                                            name: '',
                                            name_type: 'Personal',
                                            given_name: null,
                                            family_name: null,
                                            name_identifier: null,
                                            name_identifier_scheme: null,
                                            position: creators.fields.length,
                                            affiliations: [],
                                        })
                                    }
                                >
                                    <Plus className="mr-1 h-4 w-4" /> Add creator
                                </Button>
                            </div>
                        </AccordionContent>
                    </AccordionItem>

                    {/* Contributors */}
                    <AccordionItem value="contributors">
                        <AccordionTrigger>
                            <span className="inline-flex items-center gap-2">
                                Contributors ({contributors.fields.length}){contributorsNeedAttention ? <IdentifierAttentionMarker /> : null}
                            </span>
                        </AccordionTrigger>
                        <AccordionContent>
                            <div className="space-y-3">
                                {contributors.fields.map((fieldItem, idx) => (
                                    <div key={fieldItem.id} className="grid gap-2 sm:grid-cols-[1fr_160px_160px_auto]">
                                        <FormField
                                            control={form.control}
                                            name={`contributors.${idx}.name`}
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormControl>
                                                        <Input {...field} placeholder="Name" />
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name={`contributors.${idx}.name_type`}
                                            render={({ field }) => (
                                                <FormItem>
                                                    <Select value={field.value} onValueChange={field.onChange}>
                                                        <FormControl>
                                                            <SelectTrigger>
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                        </FormControl>
                                                        <SelectContent>
                                                            <SelectItem value="Personal">Personal</SelectItem>
                                                            <SelectItem value="Organizational">Organizational</SelectItem>
                                                        </SelectContent>
                                                    </Select>
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name={`contributors.${idx}.contributor_type`}
                                            render={({ field }) => (
                                                <FormItem>
                                                    <Select value={field.value || ''} onValueChange={field.onChange}>
                                                        <FormControl>
                                                            <SelectTrigger>
                                                                <SelectValue placeholder="Role" />
                                                            </SelectTrigger>
                                                        </FormControl>
                                                        <SelectContent>
                                                            {contributorTypes.map((opt) => (
                                                                <SelectItem key={opt.value} value={opt.value}>
                                                                    {opt.label}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            onClick={() => contributors.remove(idx)}
                                            aria-label={`Remove contributor ${idx + 1}`}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                        <PersonIdentifierFeedback
                                            section="contributors"
                                            index={idx}
                                            person={contributorValues?.[idx]}
                                            checksumOf={personChecksumOf}
                                        />
                                    </div>
                                ))}
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                        contributors.append({
                                            name: '',
                                            name_type: 'Personal',
                                            given_name: null,
                                            family_name: null,
                                            name_identifier: null,
                                            name_identifier_scheme: null,
                                            contributor_type: '',
                                            position: contributors.fields.length,
                                            affiliations: [],
                                        })
                                    }
                                >
                                    <Plus className="mr-1 h-4 w-4" /> Add contributor
                                </Button>
                            </div>
                        </AccordionContent>
                    </AccordionItem>

                    {/* Publication details */}
                    <AccordionItem value="publication">
                        <AccordionTrigger>Publication details</AccordionTrigger>
                        <AccordionContent>
                            <div className="grid gap-3 sm:grid-cols-3">
                                <FormField
                                    control={form.control}
                                    name="publication_year"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Year</FormLabel>
                                            <FormControl>
                                                <Input
                                                    type="number"
                                                    value={field.value ?? ''}
                                                    onChange={(e) => field.onChange(e.target.value === '' ? null : Number(e.target.value))}
                                                />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="publisher"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Publisher</FormLabel>
                                            <FormControl>
                                                <Input {...field} value={field.value ?? ''} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="edition"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Edition</FormLabel>
                                            <FormControl>
                                                <Input {...field} value={field.value ?? ''} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                            </div>
                        </AccordionContent>
                    </AccordionItem>

                    {/* Numbering */}
                    <AccordionItem value="numbering">
                        <AccordionTrigger>Numbering</AccordionTrigger>
                        <AccordionContent>
                            <div className="grid gap-3 sm:grid-cols-3">
                                <FormField
                                    control={form.control}
                                    name="volume"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Volume</FormLabel>
                                            <FormControl>
                                                <Input {...field} value={field.value ?? ''} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="issue"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Issue</FormLabel>
                                            <FormControl>
                                                <Input {...field} value={field.value ?? ''} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="number"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Number</FormLabel>
                                            <FormControl>
                                                <Input {...field} value={field.value ?? ''} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="number_type"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Number type</FormLabel>
                                            <Select value={field.value ?? ''} onValueChange={(v) => field.onChange(v === '' ? null : v)}>
                                                <FormControl>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="—" />
                                                    </SelectTrigger>
                                                </FormControl>
                                                <SelectContent>
                                                    <SelectItem value="Article">Article</SelectItem>
                                                    <SelectItem value="Chapter">Chapter</SelectItem>
                                                    <SelectItem value="Report">Report</SelectItem>
                                                    <SelectItem value="Other">Other</SelectItem>
                                                </SelectContent>
                                            </Select>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="first_page"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>First page</FormLabel>
                                            <FormControl>
                                                <Input {...field} value={field.value ?? ''} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="last_page"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Last page</FormLabel>
                                            <FormControl>
                                                <Input {...field} value={field.value ?? ''} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                            </div>
                        </AccordionContent>
                    </AccordionItem>
                </Accordion>

                <div className="flex justify-end gap-2 pt-4">
                    {onCancel ? (
                        <Button type="button" variant="outline" onClick={onCancel}>
                            Cancel
                        </Button>
                    ) : null}
                    <LoadingButton type="submit" loading={submitting}>
                        Save
                    </LoadingButton>
                </div>
            </form>
        </Form>
    );
}

function IdentifierAttentionMarker() {
    return (
        <span className="inline-flex items-center gap-1 text-xs font-normal text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            Check identifiers
        </span>
    );
}
