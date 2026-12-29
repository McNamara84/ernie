import { AlertTriangle } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/** Shows the original titles of an uploaded file that were too long to be stored completely. */
export function ShortenedTitlesNotice({ titles }: { titles: string[] }) {
    return (
        <Alert data-testid="shortened-titles-notice" className="max-w-2xl border-amber-500 text-left">
            <AlertTriangle className="text-amber-600" aria-hidden="true" />
            <AlertTitle className="line-clamp-none">
                {titles.length === 1 ? '1 title was shortened' : `${titles.length} titles were shortened`}
            </AlertTitle>
            <AlertDescription className="min-w-0">
                <p>ERNIE stores up to 1,000 characters per title. The end is missing in the draft. This is the original text:</p>
                <ul className="max-h-60 w-full list-disc space-y-1 overflow-y-auto pl-4" aria-label="Original titles">
                    {titles.map((title, index) => (
                        <li key={index} className="break-words">
                            {title}
                        </li>
                    ))}
                </ul>
            </AlertDescription>
        </Alert>
    );
}
