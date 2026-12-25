import { AlertCircle, CheckCircle2, ExternalLink, Trash2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { checksumWarningText, type IdentifierChecksumState } from '@/hooks/use-identifier-checksum';
import { detectIdentifierType } from '@/lib/identifier-type-detection';
import { isRepositoryCurationRelatedIdentifier } from '@/lib/related-identifier-provenance';
import { formatRelationTypeLabel, getAllRelationTypes, MOST_USED_RELATION_TYPES, RELATION_TYPE_DESCRIPTIONS } from '@/lib/related-identifiers';
import { cn } from '@/lib/utils';
import { resolveIdentifierUrl } from '@/pages/LandingPages/lib/resolveIdentifierUrl';
import { identifierTypes } from '@/schemas/related-work.schema';
import type { RelatedIdentifier, RelationType } from '@/types';

import { IdentifierChecksumHint } from '../identifier-checksum-hint';

const linkableIdentifierTypes = new Set(['DOI', 'URL', 'Handle', 'SWHID']);

function relationTypeSummary(type: string) {
    return (
        <span className="flex flex-col items-start">
            <span className="font-medium">{formatRelationTypeLabel(type)}</span>
            <span className="text-xs text-muted-foreground">{RELATION_TYPE_DESCRIPTIONS[type as RelationType]}</span>
        </span>
    );
}

interface RelatedWorkItemProps {
    item: RelatedIdentifier;
    index: number;
    onChange: (item: RelatedIdentifier) => void;
    onIdentifierBlur?: () => void;
    onRemove: (index: number) => void;
    activeRelationTypes?: string[];
    activeIdentifierTypes?: string[];
    validationStatus?: 'validating' | 'valid' | 'invalid' | 'warning';
    validationMessage?: string;
    citationResolutionStatus?: 'resolving' | 'resolved' | 'unavailable';
    citationResolutionMessage?: string;
    /** Server check digit result for this identifier; a wrong digit is shown as a non-blocking warning. */
    checksumState?: IdentifierChecksumState;
}

export default function RelatedWorkItem({
    item,
    index,
    onChange,
    onIdentifierBlur,
    onRemove,
    activeRelationTypes,
    activeIdentifierTypes,
    validationStatus,
    validationMessage,
    citationResolutionStatus,
    citationResolutionMessage,
    checksumState,
}: RelatedWorkItemProps) {
    const filteredRelationTypes = activeRelationTypes
        ? getAllRelationTypes().filter((type) => activeRelationTypes.includes(type))
        : getAllRelationTypes();
    const filteredMostUsedRelationTypes = MOST_USED_RELATION_TYPES.filter((type) => filteredRelationTypes.includes(type));
    const additionalRelationTypes = filteredRelationTypes.filter((type) => !filteredMostUsedRelationTypes.includes(type));
    const filteredIdentifierTypes = activeIdentifierTypes
        ? identifierTypes.filter((type) => activeIdentifierTypes.includes(type))
        : [...identifierTypes];

    const linkUrl = linkableIdentifierTypes.has(item.identifier_type) ? resolveIdentifierUrl(item.identifier, item.identifier_type) : null;
    const isRepositoryCuration = isRepositoryCurationRelatedIdentifier(item);
    const checksumWarningId = `related-work-${index}-checksum-warning`;
    const hasChecksumWarning = checksumState !== undefined && checksumWarningText(checksumState) !== null;

    const isTypeMissing = item.identifier_type === '' && item.identifier.trim() !== '';
    const typeHintId = `related-work-${index}-identifier-type-hint`;

    const updateItem = (patch: Partial<RelatedIdentifier>) => {
        onChange({
            ...item,
            ...patch,
        });
    };
    const identifierTypeWasManuallySelected = item.identifier_type_manually_selected === true;

    const handleIdentifierChange = (value: string) => {
        const isEmpty = value.trim() === '';
        let nextIdentifierType = item.identifier_type;

        if (!isEmpty && !identifierTypeWasManuallySelected) {
            const detectedIdentifierType = detectIdentifierType(value);

            if (!activeIdentifierTypes || activeIdentifierTypes.includes(detectedIdentifierType)) {
                nextIdentifierType = detectedIdentifierType;
            } else {
                nextIdentifierType = filteredIdentifierTypes[0] ?? item.identifier_type;
            }
        }

        updateItem({
            identifier: value,
            identifier_type: nextIdentifierType,
            identifier_type_manually_selected: isEmpty ? false : identifierTypeWasManuallySelected,
        });
    };

    // Validation icon
    const ValidationIcon = () => {
        if (!validationStatus || validationStatus === 'validating') return null;

        if (validationStatus === 'valid') {
            return (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <CheckCircle2 className="h-4 w-4 text-green-600" aria-label="Valid" />
                    </TooltipTrigger>
                    <TooltipContent>
                        <p className="text-sm">Identifier validated successfully</p>
                    </TooltipContent>
                </Tooltip>
            );
        }

        if (validationStatus === 'warning') {
            return (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <AlertCircle className="h-4 w-4 text-yellow-600" aria-label="Warning" />
                    </TooltipTrigger>
                    <TooltipContent>
                        <p className="text-sm">{validationMessage || 'Validation warning'}</p>
                    </TooltipContent>
                </Tooltip>
            );
        }

        return (
            <Tooltip>
                <TooltipTrigger asChild>
                    <AlertCircle className="h-4 w-4 text-red-600" aria-label="Invalid" />
                </TooltipTrigger>
                <TooltipContent>
                    <p className="text-sm">{validationMessage || 'Validation failed'}</p>
                </TooltipContent>
            </Tooltip>
        );
    };

    return (
        <div role="listitem" className="@container">
            <Card className={cn('gap-2 p-2.5', isRepositoryCuration && 'border-cyan-200 bg-cyan-50/70 dark:border-cyan-800 dark:bg-cyan-950/20')}>
                <div className="flex items-start justify-between gap-2">
                    <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
                        <h4 className="text-sm font-semibold">Related Work {index + 1}</h4>
                        <Badge variant="outline">{formatRelationTypeLabel(item.relation_type)}</Badge>
                        {isTypeMissing ? (
                            <Badge
                                variant="outline"
                                className="border-amber-500 text-amber-700 dark:text-amber-400"
                                data-testid="identifier-type-badge"
                            >
                                Incomplete: type missing
                            </Badge>
                        ) : (
                            <Badge variant="secondary" data-testid="identifier-type-badge">
                                {item.identifier_type}
                            </Badge>
                        )}
                        <ValidationIcon />
                        {isRepositoryCuration && (
                            <span className="text-xs font-medium text-cyan-900 dark:text-cyan-100">
                                Related identifier added via the assistance tool.
                            </span>
                        )}
                    </div>

                    <Button type="button" variant="ghost" size="icon-sm" onClick={() => onRemove(index)} aria-label="Remove related work">
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>

                <div>
                    <Label className="mb-1" htmlFor={`related-work-${index}-citation-label`}>
                        Citation label
                    </Label>
                    {/* An explicit scrollbar width makes WebKit's native resize grip available. */}
                    <Textarea
                        id={`related-work-${index}-citation-label`}
                        aria-describedby={`related-work-${index}-citation-status`}
                        value={item.citation_label ?? ''}
                        onChange={(event) => updateItem({ citation_label: event.target.value, citation_proof: undefined })}
                        rows={2}
                        className="field-sizing-fixed min-h-12 resize-y overflow-y-auto py-1 leading-5 [&::-webkit-scrollbar]:w-3 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground"
                        placeholder="Optional formatted citation shown on landing pages"
                    />
                    <div id={`related-work-${index}-citation-status`} className="text-xs text-muted-foreground" aria-live="polite">
                        {citationResolutionStatus === 'resolving' && (
                            <span className="inline-flex items-center gap-1.5">
                                <Spinner size="xs" aria-hidden="true" />
                                Resolving citation label…
                            </span>
                        )}
                        {citationResolutionStatus === 'resolved' && item.citation_label?.trim() && (
                            <span>Citation label resolved automatically.</span>
                        )}
                        {citationResolutionStatus === 'unavailable' && (
                            <span>{citationResolutionMessage ?? 'No automatic citation label found.'}</span>
                        )}
                    </div>
                </div>

                <div className="grid items-start gap-2 @lg:grid-cols-[minmax(0,5fr)_minmax(6rem,2fr)_minmax(0,5fr)]">
                    <div className="min-w-0 space-y-1">
                        <Label htmlFor={`related-work-${index}-identifier`}>Identifier</Label>
                        <div className="flex items-center gap-1">
                            <Input
                                id={`related-work-${index}-identifier`}
                                data-testid={`related-work-${index}-identifier-input`}
                                type="text"
                                value={item.identifier}
                                onChange={(event) => handleIdentifierChange(event.target.value)}
                                onBlur={onIdentifierBlur}
                                placeholder="e.g., 10.5194/nhess-15-1463-2015"
                                aria-describedby={hasChecksumWarning ? checksumWarningId : undefined}
                                className={cn('flex-1 font-mono text-sm', hasChecksumWarning && 'border-amber-500 focus-visible:ring-amber-500')}
                            />
                            {linkUrl && (
                                <Button asChild variant="ghost" size="icon-sm">
                                    <a
                                        href={linkUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        tabIndex={0}
                                        aria-label={`Open ${item.identifier} in a new tab`}
                                    >
                                        <ExternalLink aria-hidden="true" />
                                    </a>
                                </Button>
                            )}
                        </div>
                        {checksumState && (
                            <IdentifierChecksumHint
                                id={checksumWarningId}
                                state={checksumState}
                                draftHint
                                data-testid={`related-work-checksum-warning-${index}`}
                            />
                        )}
                    </div>

                    <div className="min-w-0 space-y-1">
                        <Label htmlFor={`related-work-${index}-identifier-type`}>Type</Label>
                        <Select
                            value={item.identifier_type}
                            onValueChange={(value) =>
                                updateItem({
                                    identifier_type: value,
                                    identifier_type_manually_selected: true,
                                })
                            }
                        >
                            <SelectTrigger
                                id={`related-work-${index}-identifier-type`}
                                aria-invalid={isTypeMissing || undefined}
                                aria-describedby={isTypeMissing ? typeHintId : undefined}
                            >
                                <SelectValue placeholder="Choose type">{item.identifier_type}</SelectValue>
                            </SelectTrigger>
                            <SelectContent position="popper" className="max-h-[min(24rem,var(--radix-select-content-available-height))]">
                                {filteredIdentifierTypes.map((type) => (
                                    <SelectItem key={type} value={type}>
                                        {type}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {isTypeMissing && (
                            <p id={typeHintId} className="text-xs text-amber-700 dark:text-amber-400">
                                Choose the type of this identifier. Until then, it is left out of exports and the landing page.
                            </p>
                        )}
                    </div>

                    <div className="min-w-0 space-y-1">
                        <Label htmlFor={`related-work-${index}-relation-type`}>Relation type</Label>
                        <Select
                            value={item.relation_type}
                            onValueChange={(value) =>
                                updateItem({
                                    relation_type: value,
                                    relation_type_information: value === 'Other' ? (item.relation_type_information ?? '') : null,
                                })
                            }
                        >
                            <SelectTrigger
                                id={`related-work-${index}-relation-type`}
                                className="py-1 text-left whitespace-normal data-[size=default]:h-auto"
                            >
                                <SelectValue>{relationTypeSummary(item.relation_type)}</SelectValue>
                            </SelectTrigger>
                            <SelectContent position="popper" className="max-h-[min(24rem,var(--radix-select-content-available-height))]">
                                {filteredMostUsedRelationTypes.length > 0 && (
                                    <SelectGroup>
                                        <SelectLabel className="font-semibold">Most Used</SelectLabel>
                                        {filteredMostUsedRelationTypes.map((type) => (
                                            <SelectItem key={type} value={type}>
                                                {relationTypeSummary(type)}
                                            </SelectItem>
                                        ))}
                                    </SelectGroup>
                                )}
                                {additionalRelationTypes.length > 0 && (
                                    <SelectGroup>
                                        <SelectLabel className="pt-3 font-semibold">All relation types</SelectLabel>
                                        {additionalRelationTypes.map((type) => (
                                            <SelectItem key={type} value={type}>
                                                {relationTypeSummary(type)}
                                            </SelectItem>
                                        ))}
                                    </SelectGroup>
                                )}
                            </SelectContent>
                        </Select>
                        {item.relation_type === 'Other' && (
                            <div className="mt-2 space-y-1">
                                <Label htmlFor={`related-work-${index}-relation-type-information`}>Relation type information</Label>
                                <Input
                                    id={`related-work-${index}-relation-type-information`}
                                    type="text"
                                    value={item.relation_type_information ?? ''}
                                    onChange={(event) => updateItem({ relation_type_information: event.target.value })}
                                    placeholder="Describe the custom relationship"
                                />
                            </div>
                        )}
                    </div>
                </div>
            </Card>
        </div>
    );
}
