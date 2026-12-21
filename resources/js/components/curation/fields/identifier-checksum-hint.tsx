import { AlertTriangle } from 'lucide-react';

import { checksumWarningText, type IdentifierChecksumState } from '@/hooks/use-identifier-checksum';
import { cn } from '@/lib/utils';

interface IdentifierChecksumHintProps {
    id: string;
    state: IdentifierChecksumState;
    /** Add the note that drafts may keep the value (editor sections that are saved with the resource). */
    draftHint?: boolean;
    /** Names the checked value when it is not visible in an input next to the hint. */
    label?: string;
    className?: string;
    'data-testid'?: string;
}

/** Yellow, non-blocking warning for a wrong check digit or a failed check. Renders nothing otherwise. */
export function IdentifierChecksumHint({ id, state, draftHint = false, label, className, 'data-testid': testId }: IdentifierChecksumHintProps) {
    const text = checksumWarningText(state, { draftHint });
    if (text === null) return null;

    return (
        <p id={id} role="status" data-testid={testId} className={cn('flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400', className)}>
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{label ? `${label}: ${text}` : text}</span>
        </p>
    );
}
