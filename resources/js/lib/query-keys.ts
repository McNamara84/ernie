import { validate as doiValidate } from '@/routes/api/doi/index';

/**
 * Centralised QueryKey factory for TanStack Query.
 *
 * Whenever possible, the backend route is derived from Wayfinder so that a
 * URL change automatically invalidates the matching cache entry.
 *
 * For routes not (yet) exposed via Wayfinder (e.g. `/api/v1/ror-affiliations`,
 * `/vocabularies/*`), a stable string literal is used.
 */
export const queryKeys = {
    ror: {
        all: () => ['ror', 'affiliations'] as const,
        resolve: (batch: readonly string[]) => ['ror', 'resolve', [...batch].sort()] as const,
    },
    doi: {
        validate: (doi: string, excludeResourceId?: number) => [doiValidate.url(), doi, excludeResourceId ?? null] as const,
        // Below `validate`, so that invalidating a DOI covers both checks.
        checkBeforeSave: (doi: string, excludeResourceId?: number) => [...queryKeys.doi.validate(doi, excludeResourceId), 'before-save'] as const,
    },
    pid4inst: {
        instruments: () => ['pid4inst', 'instruments'] as const,
    },
    msl: {
        laboratories: () => [apiEndpoints.mslLaboratories] as const,
    },
    portal: {
        count: (basePath: string, fingerprint: string, perPage: number) => ['portal', 'count', basePath, fingerprint, perPage] as const,
        map: (url: string) => ['portal', 'map', url] as const,
        mapClusterMembers: (url: string) => ['portal', 'map-cluster-members', url] as const,
        keywordSuggestions: (basePath: string, query: string) => ['portal', 'keyword-suggestions', basePath, query] as const,
        resourcePreview: (basePath: string, resourceId: number) => ['portal', 'resource-preview', basePath, resourceId] as const,
    },
    licenses: {
        forResourceType: (resourceTypeId: string) => ['licenses', 'ernie', resourceTypeId] as const,
    },
    relatedItems: {
        list: (resourceId: number | null) => ['related-items', 'list', resourceId] as const,
        vocabularies: () => ['related-items', 'vocabularies'] as const,
    },
    logs: {
        systemMetrics: (period: string, refreshKey: number) => ['logs', 'system-metrics', period, refreshKey] as const,
        publicTraffic: (period: string, refreshKey: number) => ['logs', 'public-traffic', period, refreshKey] as const,
        backgroundJobs: (status: string, type: string, page: number) => ['logs', 'background-jobs', status, type, page] as const,
    },
    jobs: {
        status: (url: string) => ['jobs', 'status', url] as const,
    },
    vocabularyUpdate: {
        status: (base: string, jobId: string | undefined) => ['vocabulary-update', base, jobId] as const,
    },
    databaseDumps: {
        status: (targetKey: string, exportId: string | undefined) => ['database-dumps', targetKey, exportId] as const,
    },
    dataciteUrlUpdate: {
        preview: (scope: string) => ['datacite-url-update', 'preview', scope] as const,
        run: (runId: string | null) => ['datacite-url-update', 'run', runId] as const,
        issues: (runId: string | null) => ['datacite-url-update', 'issues', runId] as const,
    },
    datacite: {
        action: (resourceId: number | null) => ['datacite', 'action', resourceId] as const,
    },
    communities: {
        list: () => ['communities', 'list'] as const,
    },
    landingPages: {
        domains: () => ['landing-pages', 'domains'] as const,
        templates: () => ['landing-pages', 'templates'] as const,
        templateOptions: (resourceId: number | null) => ['landing-pages', 'template-options', resourceId] as const,
        downloadUrlSuggestions: () => ['landing-pages', 'download-url-suggestions'] as const,
    },
    igsnLandingPageSetup: {
        preview: (ids: readonly number[], publish: boolean, template: string) =>
            ['igsn-landing-page-setup', 'preview', ids, publish, template] as const,
        run: (runId: string, page: number) => ['igsn-landing-page-setup', 'run', runId, page] as const,
    },
    curation: {
        panel: (resourceId: number) => ['curation', 'panel', resourceId] as const,
        history: (resourceId: number) => ['curation', 'history', resourceId] as const,
        events: (resourceId: number, notesOnly: boolean) => [...queryKeys.curation.history(resourceId), notesOnly] as const,
        users: (mentions: boolean, search: string) => ['curation', 'users', mentions, search] as const,
    },
    igsnRegistration: {
        run: (runId: string | null) => ['igsn-registration', 'run', runId] as const,
        issues: (runId: string | null, page: number) => ['igsn-registration', 'issues', runId, page] as const,
    },
    assistance: {
        root: () => ['assistance', 'review'] as const,
        summary: (doi: string | null, communityId: number | null) => [...queryKeys.assistance.root(), 'summary', doi, communityId] as const,
        review: (scope: string, doi: string | null, communityId: number | null, page: number, perPage: number) =>
            [...queryKeys.assistance.root(), scope, doi, communityId, page, perPage] as const,
    },
} as const;

/**
 * Endpoint URLs used by the migrated hooks. Keeping them in a single module
 * simplifies testing (MSW handlers) and avoids magic strings scattered across
 * hook implementations.
 */
export const apiEndpoints = {
    rorAffiliations: '/api/v1/ror-affiliations',
    rorResolve: '/api/v1/ror-resolve',
    doiValidate: doiValidate.url(),
    pid4instInstruments: '/vocabularies/pid4inst-instruments',
    resolveInstrumentNames: '/editor/instruments/resolve',
    mslLaboratories: '/vocabularies/msl-laboratories',
} as const;
