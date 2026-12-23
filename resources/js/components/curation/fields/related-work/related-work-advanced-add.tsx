import { Info } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useIdentifierValidation } from '@/hooks/use-identifier-validation';
import { validateIdentifierFormat } from '@/lib/doi-validation';
import { getAllRelationTypes, RELATION_TYPE_DESCRIPTIONS } from '@/lib/related-identifiers';
import { normalizeSwhid } from '@/lib/swhid';
import { identifierTypes } from '@/schemas/related-work.schema';
import type { IdentifierType, RelatedIdentifierFormData, RelationType } from '@/types';

interface RelatedWorkAdvancedAddProps {
    onAdd: (data: RelatedIdentifierFormData) => void;
    identifier: string;
    onIdentifierChange: (value: string) => void;
    identifierType: IdentifierType;
    onIdentifierTypeChange: (value: IdentifierType) => void;
    relationType: RelationType;
    onRelationTypeChange: (value: RelationType) => void;
    relationTypeInformation?: string;
    onRelationTypeInformationChange?: (value: string) => void;
    activeRelationTypes?: string[];
    activeIdentifierTypes?: string[];
}

/**
 * RelatedWorkAdvancedAdd Component
 *
 * Advanced mode showing all DataCite 4.7 relation types
 * grouped by category for better navigation.
 */
export default function RelatedWorkAdvancedAdd({
    onAdd,
    identifier,
    onIdentifierChange,
    identifierType,
    onIdentifierTypeChange,
    relationType,
    onRelationTypeChange,
    relationTypeInformation: externalRelationTypeInformation,
    onRelationTypeInformationChange,
    activeRelationTypes,
    activeIdentifierTypes,
}: RelatedWorkAdvancedAddProps) {
    const [internalRelationTypeInfo, setInternalRelationTypeInfo] = useState('');
    const relationTypeInformation = externalRelationTypeInformation ?? internalRelationTypeInfo;
    const setRelationTypeInformation = onRelationTypeInformationChange ?? setInternalRelationTypeInfo;

    // Filter types to only show active ones from backend
    const filteredRelationTypes = useMemo(
        () => (activeRelationTypes ? getAllRelationTypes().filter((t) => activeRelationTypes.includes(t)) : getAllRelationTypes()),
        [activeRelationTypes],
    );

    const filteredIdentifierTypes = useMemo(
        () => (activeIdentifierTypes ? identifierTypes.filter((t) => activeIdentifierTypes.includes(t)) : [...identifierTypes]),
        [activeIdentifierTypes],
    );

    // Validate identifier with API
    const validation = useIdentifierValidation({
        identifier,
        identifierType,
        enabled: identifier.trim().length > 0,
        debounceMs: 800,
    });

    const handleAdd = () => {
        if (
            !identifier.trim() ||
            validation.status === 'invalid' ||
            (identifierType === 'SWHID' && !validateIdentifierFormat(identifier, identifierType).isValid)
        ) {
            return;
        }

        onAdd({
            identifier: identifierType === 'SWHID' ? normalizeSwhid(identifier) : identifier.trim(),
            identifierType,
            relationType,
            ...(relationType === 'Other' && relationTypeInformation.trim() ? { relationTypeInformation: relationTypeInformation.trim() } : {}),
        });

        setRelationTypeInformation('');

        // Form reset is handled by parent component
    };

    const handleKeyPress = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleAdd();
        }
    };

    return (
        <div className="space-y-4">
            {/* Header */}
            <div className="space-y-2">
                <Label className="text-base font-semibold">Advanced Mode</Label>
                <div className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Info className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                    <p>
                        Browse {filteredRelationTypes.length}
                        {activeRelationTypes ? ' active' : ''} DataCite relation types organized by category. Select the precise relationship that
                        matches your needs.
                    </p>
                </div>
            </div>

            {/* Advanced Form */}
            <div className="grid gap-4 md:grid-cols-12">
                {/* Identifier Input */}
                <div className="md:col-span-5">
                    <Label htmlFor="advanced-identifier">Identifier</Label>
                    <div className="relative">
                        <Input
                            id="advanced-identifier"
                            type="text"
                            value={identifier}
                            onChange={(e) => onIdentifierChange(e.target.value)}
                            onKeyPress={handleKeyPress}
                            placeholder="e.g., 10.5194/nhess-15-1463-2015"
                            aria-describedby={validation.checksum ? 'advanced-identifier-checksum' : undefined}
                            className={`font-mono text-sm ${
                                validation.status === 'invalid'
                                    ? 'border-red-500 focus-visible:ring-red-500'
                                    : validation.status === 'valid'
                                      ? 'border-green-500 focus-visible:ring-green-500'
                                      : validation.status === 'warning'
                                        ? 'border-yellow-500 focus-visible:ring-yellow-500'
                                        : ''
                            }`}
                        />
                        {validation.status === 'validating' && (
                            <div className="absolute top-1/2 right-3 -translate-y-1/2">
                                <Spinner size="sm" />
                            </div>
                        )}
                    </div>
                    {validation.status === 'invalid' && (
                        <p className="mt-1 text-xs text-red-600">{validation.message || `Invalid ${identifierType} format`}</p>
                    )}
                    {validation.status === 'warning' &&
                        (validation.checksum ? (
                            <p id="advanced-identifier-checksum" role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                                <Info className="mr-1 inline h-3 w-3" aria-hidden="true" />
                                {validation.message}
                            </p>
                        ) : (
                            <p className="mt-1 text-xs text-yellow-600">
                                <Info className="mr-1 inline h-3 w-3" />
                                Could not verify via API, but format is valid
                            </p>
                        ))}
                    {validation.status === 'valid' && validation.metadata?.title && (
                        <p className="mt-1 text-xs text-green-600">✓ {validation.metadata.title}</p>
                    )}
                    {validation.status === 'valid' && validation.checksum === 'valid' && (
                        <p id="advanced-identifier-checksum" role="status" className="mt-1 text-xs text-green-600">
                            ✓ {validation.message}
                        </p>
                    )}
                </div>

                {/* Identifier Type Select */}
                <div className="md:col-span-2">
                    <Label htmlFor="advanced-identifier-type">Type</Label>
                    <Select value={identifierType} onValueChange={(value) => onIdentifierTypeChange(value as IdentifierType)}>
                        <SelectTrigger id="advanced-identifier-type">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper" className="max-h-[min(24rem,var(--radix-select-content-available-height))]">
                            {filteredIdentifierTypes.map((type) => (
                                <SelectItem key={type} value={type}>
                                    {type}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                {/* Relation Type Select - Grouped */}
                <div className="md:col-span-4">
                    <Label htmlFor="advanced-relation-type">Relation Type</Label>
                    <Select value={relationType} onValueChange={(value) => onRelationTypeChange(value as RelationType)}>
                        <SelectTrigger id="advanced-relation-type">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper" className="max-h-[min(24rem,var(--radix-select-content-available-height))]">
                            {filteredRelationTypes.map((type) => (
                                <SelectItem key={type} value={type}>
                                    <div className="flex flex-col items-start">
                                        <span className="font-medium">{type}</span>
                                        <span className="text-xs text-muted-foreground">{RELATION_TYPE_DESCRIPTIONS[type]}</span>
                                    </div>
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                {/* Add Button */}
                <div className="flex items-end md:col-span-1">
                    <Button
                        type="button"
                        onClick={handleAdd}
                        disabled={!identifier.trim() || validation.status === 'invalid' || validation.status === 'validating'}
                        className="w-full"
                    >
                        Add
                    </Button>
                </div>
            </div>

            {/* Relation Type Information (only for "Other") */}
            {relationType === 'Other' && (
                <div className="space-y-1">
                    <Label htmlFor="relation-type-information">Relation Type Information</Label>
                    <Input
                        id="relation-type-information"
                        type="text"
                        value={relationTypeInformation}
                        onChange={(e) => setRelationTypeInformation(e.target.value)}
                        onKeyPress={handleKeyPress}
                        placeholder="Describe the relationship type"
                    />
                    <p className="text-xs text-muted-foreground">Provide additional information about the non-standard relationship type.</p>
                </div>
            )}

            {/* Selected Relation Description */}
            {relationType && relationType !== 'Other' && (
                <div className="rounded-lg bg-muted/50 p-3">
                    <p className="text-sm">
                        <span className="font-semibold">{relationType}:</span>{' '}
                        <span className="text-muted-foreground">{RELATION_TYPE_DESCRIPTIONS[relationType]}</span>
                    </p>
                </div>
            )}
        </div>
    );
}
