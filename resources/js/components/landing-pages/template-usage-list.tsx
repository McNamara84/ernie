import { Link } from '@inertiajs/react';
import axios, { isAxiosError } from 'axios';
import { Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { LandingPageTemplateConfig, LandingPageTemplateUsage, LandingPageTemplateUsageEntry } from '@/types/landing-page';

interface TemplateUsageListProps {
    template: Pick<LandingPageTemplateConfig, 'id' | 'template_type' | 'landing_pages_count' | 'communities' | 'communities_count'>;

    /** Usage already loaded by the caller, e.g. after the server rejected a deletion; skips the request */
    initialUsage?: LandingPageTemplateUsage | null;

    /** Called with the usage loaded from the server, so the caller can refresh stale counts */
    onUsageLoaded?: (usage: LandingPageTemplateUsage) => void;
}

type UsageState = { status: 'loading' } | { status: 'error' } | { status: 'loaded'; usage: LandingPageTemplateUsage };

/**
 * The text that identifies a landing page in the list and in the copied text:
 * the IGSN or DOI, otherwise the draft's resource ID.
 */
export function usageEntryLabel(entry: LandingPageTemplateUsageEntry): string {
    return entry.identifier ?? `Draft #${entry.resource_id}`;
}

export function templateIsInUse(template: TemplateUsageListProps['template']): boolean {
    return (template.landing_pages_count ?? 0) > 0 || (template.communities_count ?? 0) > 0;
}

/**
 * Lists the landing pages and communities that still use a template, so the
 * curator can open each one and switch its template before deleting this one.
 */
export function TemplateUsageList({ template, initialUsage = null, onUsageLoaded }: TemplateUsageListProps) {
    const inUse = templateIsInUse(template);
    const [state, setState] = useState<UsageState>(initialUsage ? { status: 'loaded', usage: initialUsage } : { status: 'loading' });
    const hasInitialUsage = initialUsage !== null;
    // Kept in a ref so a new callback on every render does not refetch the usage.
    const onUsageLoadedRef = useRef(onUsageLoaded);
    useEffect(() => {
        onUsageLoadedRef.current = onUsageLoaded;
    }, [onUsageLoaded]);

    useEffect(() => {
        if (!inUse || hasInitialUsage) {
            return;
        }

        const controller = new AbortController();
        setState({ status: 'loading' });

        axios
            .get<LandingPageTemplateUsage>(`/landing-pages/${template.id}/usage`, { signal: controller.signal })
            .then((response) => {
                setState({ status: 'loaded', usage: response.data });
                onUsageLoadedRef.current?.(response.data);
            })
            .catch((error: unknown) => {
                if (axios.isCancel(error) || (isAxiosError(error) && error.code === 'ERR_CANCELED')) {
                    return;
                }

                setState({ status: 'error' });
            });

        return () => controller.abort();
    }, [hasInitialUsage, inUse, template.id]);

    if (!inUse) {
        return null;
    }

    const usageNoun = template.template_type === 'igsn' ? 'IGSNs' : 'DOIs';
    const communities = state.status === 'loaded' ? state.usage.communities : (template.communities ?? []);

    return (
        <div className="space-y-3 text-sm" data-testid="template-usage">
            {(template.landing_pages_count ?? 0) > 0 && (
                <section aria-labelledby={`template-usage-pages-${template.id}`} className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                        <h3 id={`template-usage-pages-${template.id}`} className="font-medium">
                            {usageNoun} using this template
                        </h3>
                        {state.status === 'loaded' && state.usage.landing_pages.length > 0 && (
                            <CopyIdentifiersButton entries={state.usage.landing_pages} />
                        )}
                    </div>

                    {state.status === 'loading' && (
                        <p role="status" className="text-muted-foreground">
                            Loading the landing pages that use this template…
                        </p>
                    )}

                    {state.status === 'error' && (
                        <p role="alert" className="text-destructive">
                            Could not load the landing pages that use this template.
                        </p>
                    )}

                    {state.status === 'loaded' && (
                        <>
                            <ul
                                aria-label="Landing pages using this template"
                                className="max-h-60 space-y-1 overflow-y-auto rounded-md border p-2"
                                data-testid="template-usage-pages"
                            >
                                {state.usage.landing_pages.map((entry) => (
                                    <li key={entry.landing_page_id} className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            {entry.list_url ? (
                                                <Link
                                                    href={entry.list_url}
                                                    className="font-mono text-xs break-all text-primary underline-offset-2 hover:underline"
                                                >
                                                    {usageEntryLabel(entry)}
                                                </Link>
                                            ) : (
                                                <span className="font-mono text-xs break-all">{usageEntryLabel(entry)}</span>
                                            )}
                                            {entry.title && <p className="truncate text-xs text-muted-foreground">{entry.title}</p>}
                                        </div>
                                        <Badge variant={entry.is_published ? 'default' : 'secondary'} className="shrink-0 text-[10px]">
                                            {entry.is_published ? 'Published' : 'Draft'}
                                        </Badge>
                                    </li>
                                ))}
                            </ul>
                            {state.usage.total > state.usage.landing_pages.length && (
                                <p className="text-xs text-muted-foreground" data-testid="template-usage-more">
                                    … and {state.usage.total - state.usage.landing_pages.length} more
                                </p>
                            )}
                        </>
                    )}
                </section>
            )}

            {(template.communities_count ?? 0) > 0 && (
                <p className="text-destructive" data-testid="template-usage-communities">
                    {communities.length > 0 ? (
                        <>
                            Assigned to {communities.length === 1 ? 'community' : 'communities'}:{' '}
                            <span className="font-medium">{communities.map((community) => community.name).join(', ')}</span>.
                        </>
                    ) : (
                        <>
                            Assigned to {template.communities_count} {template.communities_count === 1 ? 'community' : 'communities'}.
                        </>
                    )}{' '}
                    Remove the assignment in the template editor first.
                </p>
            )}
        </div>
    );
}

function CopyIdentifiersButton({ entries }: { entries: LandingPageTemplateUsageEntry[] }) {
    const copy = async () => {
        if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
            toast.error('Could not copy the identifiers to the clipboard');

            return;
        }

        try {
            await navigator.clipboard.writeText(entries.map(usageEntryLabel).join('\n'));
            toast.success(`Copied ${entries.length} ${entries.length === 1 ? 'identifier' : 'identifiers'}`);
        } catch {
            toast.error('Could not copy the identifiers to the clipboard');
        }
    };

    return (
        <Button type="button" variant="outline" size="sm" onClick={copy}>
            <Copy className="mr-1.5 size-3.5" aria-hidden="true" />
            Copy IDs
        </Button>
    );
}
