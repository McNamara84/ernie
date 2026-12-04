import { FileCode } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import type { LandingPageMetadataLink } from '@/types/landing-page';

const fieldMessages: Record<string, string> = {
    identifier: 'A DOI must be assigned first.',
    publication_year: 'Add a valid publication year.',
    collector_type: 'The collector type requires review.',
    name: 'Add a sample name.',
    publisher: 'Check the publisher metadata.',
    creators: 'Check the creator metadata.',
};

const incompleteMessage = 'This sample cannot be exported as IGSN Core yet. Required metadata is missing or unsupported.';
const failureMessage = 'A valid IGSN Core metadata file could not be generated. Please try again later.';

export function igsnCoreUnavailableMessage(fields: string[]): string {
    if (fields.includes('export')) return failureMessage;
    return (
        fields
            .map((field) => fieldMessages[field])
            .filter(Boolean)
            .join(' ') || incompleteMessage
    );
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
                const body = response.status === 422 ? await response.json().catch(() => undefined) : undefined;
                const message =
                    response.status === 422
                        ? igsnCoreUnavailableMessage(Array.isArray(body?.fields) ? body.fields : [])
                        : response.status === 409
                          ? 'The sample metadata has changed. Start a new registration preview.'
                          : failureMessage;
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
