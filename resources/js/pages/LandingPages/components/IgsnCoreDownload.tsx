import { FileCode } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import type { LandingPageMetadataLink } from '@/types/landing-page';

const schemaUnavailableMessage = 'The IGSN Core 2.0 schema is unavailable for this export.';

const fieldMessages: Record<string, string> = {
    identifier: 'A DOI must be assigned first.',
    publication_year: 'Add a valid publication year.',
    collector_type: 'The collector type requires review.',
    name: 'Add a sample name.',
    publisher: 'Check the publisher metadata.',
    creators: 'Check the creator metadata.',
    schema_unavailable: schemaUnavailableMessage,
};

const incompleteMessage = 'This sample cannot be exported as IGSN Core yet. Required metadata is missing or unsupported.';
const failureMessage = 'A valid IGSN Core metadata file could not be generated. Please try again later.';
const exportFailureMessages = new Map([
    ['xml_generation', 'The server could not generate IGSN Core XML from the sample metadata.'],
    ['schema_unavailable', schemaUnavailableMessage],
    ['schema_mismatch', 'The generated XML failed IGSN Core 2.0 schema validation.'],
]);
const downloadStatusMessages = new Map([
    [401, 'Sign in to download this IGSN Core file.'],
    [403, 'You do not have permission to download this IGSN Core file.'],
    [404, 'The sample or its IGSN Core download is no longer available.'],
    [409, 'The sample metadata has changed. Start a new registration preview.'],
    [429, 'Too many download requests. Wait a moment and try again.'],
]);

export function igsnCoreUnavailableMessage(fields: string[]): string {
    if (fields.includes('export')) return 'The server could not check the metadata required for IGSN Core.';
    return (
        fields
            .map((field) => fieldMessages[field])
            .filter(Boolean)
            .join(' ') || incompleteMessage
    );
}

async function downloadErrorMessage(response: Response): Promise<string> {
    if (response.ok) return 'The server returned an unexpected content type for IGSN Core XML.';

    if (response.status === 422) {
        const body = await response.json().catch(() => undefined);
        return igsnCoreUnavailableMessage(Array.isArray(body?.fields) ? body.fields : []);
    }
    if (response.status === 500) {
        const body = await response.json().catch(() => undefined);
        return exportFailureMessages.get(body?.reason) ?? failureMessage;
    }

    return downloadStatusMessages.get(response.status) ?? failureMessage;
}

export function IgsnCoreDownload({ link, preview = false }: { link: Pick<LandingPageMetadataLink, 'url' | 'profile'>; preview?: boolean }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const request = useRef<AbortController | null>(null);
    useEffect(() => () => request.current?.abort(), []);

    const download = async () => {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy(true);
        setError(undefined);
        try {
            const response = await fetch(link.url, { headers: { Accept: 'application/xml' }, signal: controller.signal });
            if (!response.ok || !response.headers.get('content-type')?.startsWith('application/xml')) {
                const message = await downloadErrorMessage(response);
                if (!controller.signal.aborted) setError(message);
                return;
            }
            const blob = await response.blob();
            if (controller.signal.aborted) return;
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = preview ? 'igsn-core-preview.xml' : 'igsn-core-2.0.xml';
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            // Allow browsers to start reading the blob before releasing it.
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch {
            if (!controller.signal.aborted) setError('The metadata download failed. Please check your connection and try again.');
        } finally {
            request.current = null;
            if (!controller.signal.aborted) setBusy(false);
        }
    };

    return (
        <>
            <Button
                type="button"
                variant="outline"
                onClick={() => void download()}
                disabled={busy}
                aria-busy={busy}
                title="Download as IGSN Core 2.0 XML"
                aria-label={preview ? 'Download IGSN Core XML preview' : 'Download IGSN Core 2.0 metadata as XML'}
            >
                <FileCode className="h-5 w-5" aria-hidden="true" />
                {busy ? 'Preparing XML…' : preview ? 'Core XML preview' : 'XML'}
            </Button>
            {link.profile && (
                <span className="inline-flex flex-wrap gap-x-3 gap-y-1 text-sm">
                    <a href={link.profile} className="underline">
                        IGSN Core schema
                    </a>
                    <a href={link.profile.replace(/core\.xsd$/, 'docs')} className="underline">
                        Schema guide
                    </a>
                </span>
            )}
            {error && (
                <p role="alert" className="w-full text-sm text-red-700 dark:text-red-300">
                    {error}
                </p>
            )}
        </>
    );
}
