import { AlertCircle } from 'lucide-react';

import type { ThesaurusData } from '@/components/settings/thesaurus-card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/** Names the vocabularies that are active in an editor although their data was never downloaded. */
export function MissingThesauriAlert({ thesauri }: { thesauri: ThesaurusData[] }) {
    const missing = thesauri
        .filter((thesaurus) => !thesaurus.exists)
        .map((thesaurus) => ({
            type: thesaurus.type,
            displayName: thesaurus.displayName,
            editors: [thesaurus.isActive && 'ERNIE', thesaurus.isElmoActive && 'ELMO', thesaurus.isElmoMslActive && 'ELMO-MSL'].filter(Boolean),
        }))
        .filter(({ editors }) => editors.length > 0);

    if (missing.length === 0) return null;

    return (
        <Alert className="border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40">
            <AlertCircle aria-hidden="true" />
            <AlertTitle>Active vocabularies without data</AlertTitle>
            <AlertDescription>
                <p>These vocabularies are active but have not been downloaded, so the editors cannot offer their entries:</p>
                <ul className="list-disc pl-4">
                    {missing.map(({ type, displayName, editors }) => (
                        <li key={type}>
                            {displayName} ({editors.join(', ')})
                        </li>
                    ))}
                </ul>
                <p>To download them, open Thesauri below and use Check for Updates and then Update Now.</p>
            </AlertDescription>
        </Alert>
    );
}
