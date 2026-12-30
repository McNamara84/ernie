import { AlertTriangle } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/** Tells the curator that an uploaded file has no main title. */
export function MissingTitleNotice() {
    return (
        <Alert data-testid="missing-title-notice" className="max-w-2xl border-amber-500 text-left">
            <AlertTriangle className="text-amber-600" aria-hidden="true" />
            <AlertTitle>The main title is missing</AlertTitle>
            <AlertDescription>The file has no main title. Enter it in the Data Editor.</AlertDescription>
        </Alert>
    );
}
