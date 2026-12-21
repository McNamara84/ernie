import { createContext } from 'react';

import { Button } from '@/components/ui/button';
import { useIdentifierChecksum } from '@/hooks/use-identifier-checksum';
import { parseRorInput, resolveRorInput } from '@/lib/ror-input';
import type { AffiliationSuggestion, AffiliationTag } from '@/types/affiliations';

import { IdentifierChecksumHint } from './identifier-checksum-hint';

export interface RorCatalogState {
    isLoading?: boolean;
    error?: Error | null;
    retry?: () => void;
}

export const RorCatalogContext = createContext<
    (RorCatalogState & { index: ReadonlyMap<string, AffiliationSuggestion>; suggestions: AffiliationSuggestion[] }) | null
>(null);

interface Props extends RorCatalogState {
    id: string;
    text: string;
    index: ReadonlyMap<string, AffiliationSuggestion>;
    open: boolean;
    onSelect: (value: AffiliationTag) => void;
    onDiscard: () => void;
}

export function RorInputFeedback({ id, text, index, open, isLoading, error, retry, onSelect, onDiscard }: Props) {
    const input = parseRorInput(text);
    const match = resolveRorInput(input, index);
    // A typed ROR ID that is not in the local directory may have a wrong check digit.
    const manualRorId = input.kind === 'ror' && !match ? input.rorId : null;
    const checksum = useIdentifierChecksum('ROR', manualRorId, { enabled: manualRorId !== null && !isLoading });
    if (input.kind === 'name') return null;
    const message =
        input.kind === 'invalid'
            ? 'Enter a valid ROR ID or ROR URL.'
            : isLoading
              ? 'Loading ROR data…'
              : error || index.size === 0
                ? 'The local ROR directory is unavailable.'
                : !match
                  ? 'ROR ID not found in the local directory.'
                  : 'Select the organization to confirm its ROR ID.';

    return (
        <div className="mt-2 space-y-2 text-sm" id={`${id}-ror-feedback`}>
            <p role="status" className="text-muted-foreground">
                {message}
            </p>
            <IdentifierChecksumHint id={`${id}-ror-checksum`} state={checksum} data-testid={`${id}-ror-checksum-warning`} />
            {open && match && !isLoading && !error && (
                <div id={`${id}-ror-options`} role="listbox" aria-label="ROR organization">
                    <Button
                        type="button"
                        variant="outline"
                        role="option"
                        aria-selected="true"
                        id={`${id}-ror-option`}
                        className="h-auto w-full flex-col items-start gap-1 bg-popover p-3 text-left whitespace-normal"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => onSelect(match)}
                    >
                        <span>Use name: {match.value}</span>
                        <span className="text-muted-foreground">ROR record: {input.kind === 'ror' && index.get(input.rorId)?.value}</span>
                        <span className="font-mono text-xs">{match.rorId}</span>
                    </Button>
                </div>
            )}
            {!isLoading && (!match || error) && input.name && (
                <Button type="button" variant="outline" size="sm" onClick={() => onSelect({ value: input.name, rorId: null })}>
                    Use name without ROR ID
                </Button>
            )}
            {!isLoading && (error || index.size === 0) && retry && (
                <Button type="button" variant="outline" size="sm" onClick={retry}>
                    Reload ROR directory
                </Button>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={onDiscard}>
                Discard ROR input
            </Button>
        </div>
    );
}
