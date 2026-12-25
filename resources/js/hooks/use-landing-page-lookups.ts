import { useQuery } from '@tanstack/react-query';

import { isLandingPageNotFoundError } from '@/components/landing-pages/modals/landing-page-modal-helpers';
import { apiRequest } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import type { LandingPageDomain, LandingPageDownloadUrlSuggestions, LandingPageTemplateSummary } from '@/types/landing-page';

interface TemplateReference {
    id: number;
    name: string;
    slug: string;
}

interface LandingPageTemplateOptions {
    templates?: LandingPageTemplateSummary[];
    community: { id: number; name: string } | null;
    community_template: TemplateReference | null;
    system_default: TemplateReference;
    automatic_template: TemplateReference;
    automatic_source: 'community' | 'default';
    supports_community_inheritance: boolean;
}

/** The dialogs stay usable without these lists, so a failure is only reported to the console. */
async function loadLookup<T>(url: string, label: string): Promise<T | null> {
    try {
        return await apiRequest<T>(url);
    } catch (error) {
        if (isLandingPageNotFoundError(error)) return null;

        console.error(`Failed to load ${label}:`, error);
        throw error;
    }
}

// These lists change elsewhere in ERNIE, so opening a dialog always checks for changes.
// The previous list stays selectable in the meantime.
const CHECK_ON_OPEN = { staleTime: 0 } as const;

export function useLandingPageDomains(enabled: boolean) {
    return useQuery({
        ...CHECK_ON_OPEN,
        queryKey: queryKeys.landingPages.domains(),
        queryFn: async () =>
            (await loadLookup<{ domains?: LandingPageDomain[] }>('/api/landing-page-domains/list', 'landing page domains'))?.domains ?? [],
        enabled,
    });
}

export function useLandingPageTemplates(enabled: boolean) {
    return useQuery({
        ...CHECK_ON_OPEN,
        queryKey: queryKeys.landingPages.templates(),
        queryFn: async () =>
            (await loadLookup<{ templates?: LandingPageTemplateSummary[] }>('/api/landing-page-templates', 'custom templates'))?.templates ?? [],
        enabled,
    });
}

/** Which template a resource gets automatically, and which custom templates it may use instead. */
export function useLandingPageTemplateOptions(resourceId: number | null | undefined, enabled: boolean) {
    return useQuery({
        ...CHECK_ON_OPEN,
        queryKey: queryKeys.landingPages.templateOptions(resourceId ?? null),
        queryFn: () =>
            loadLookup<LandingPageTemplateOptions>(`/resources/${resourceId}/landing-page/template-options`, 'landing page template options'),
        enabled: enabled && Boolean(resourceId),
    });
}

export function useDownloadUrlSuggestions(enabled: boolean) {
    return useQuery({
        ...CHECK_ON_OPEN,
        queryKey: queryKeys.landingPages.downloadUrlSuggestions(),
        queryFn: async () =>
            (
                await loadLookup<{ suggestions?: LandingPageDownloadUrlSuggestions }>(
                    '/api/landing-page-download-url-suggestions',
                    'landing page download URL suggestions',
                )
            )?.suggestions ?? null,
        enabled,
    });
}
