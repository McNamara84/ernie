import { AlertTriangle } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { notImportedEntryText, notImportedTitle, type RelatedIdentifierReport, withoutTypeMessage } from '@/lib/related-identifier-import-report';

/** Names the related identifiers of an uploaded file that are incomplete or missing in the draft. */
export function RelatedIdentifierImportNotice({ report }: { report: RelatedIdentifierReport }) {
    const { withoutType, notImported } = report;

    return (
        <Alert data-testid="related-identifier-import-notice" className="max-w-2xl border-amber-500 text-left">
            <AlertTriangle className="text-amber-600" aria-hidden="true" />
            <AlertTitle className="line-clamp-none">
                {notImported.length > 0 ? notImportedTitle(notImported.length) : 'Related Work is incomplete'}
            </AlertTitle>
            <AlertDescription className="min-w-0">
                {notImported.length > 0 && (
                    <ul className="max-h-60 w-full list-disc space-y-1 overflow-y-auto pl-4" aria-label="Related identifiers that were not imported">
                        {notImported.map((item) => (
                            <li key={item.entry} className="break-words">
                                {notImportedEntryText(item)}
                            </li>
                        ))}
                    </ul>
                )}
                {withoutType > 0 && <p>{withoutTypeMessage(withoutType)}</p>}
            </AlertDescription>
        </Alert>
    );
}
