import { isHttpUrl } from '@/components/curation/utils/form-helpers';
import { apiErrorBody, apiErrorMessage, isApiStatus } from '@/lib/api-client';
import {
    getDefaultIgsnTemplate,
    getDefaultTemplate,
    getIgsnTemplateOptions,
    getTemplateOptions,
    isIgsnLandingPageResourceType,
    type LandingPageConfig,
    type LandingPageDomain,
    type LandingPageLink,
} from '@/types/landing-page';

type BuiltInTemplateType = 'resource' | 'igsn';

const IGSN_TEMPLATE_KEYS = new Set(getIgsnTemplateOptions().map((option) => option.value));

function getBuiltInTemplateType(template: string): BuiltInTemplateType | null {
    if (template === getDefaultIgsnTemplate()) {
        return 'igsn';
    }

    if (template === getDefaultTemplate()) {
        return 'resource';
    }

    return null;
}

export function getPreferredTemplateForResource(resourceType?: string, template?: string | null): string {
    const defaultTemplate = isIgsnLandingPageResourceType(resourceType) ? getDefaultIgsnTemplate() : getDefaultTemplate();
    const validTemplates = new Set(getTemplateOptions(resourceType).map((option) => option.value));

    if (template && validTemplates.has(template)) {
        return template;
    }

    return defaultTemplate;
}

export function getPreferredIgsnTemplate(template?: string | null): string {
    if (template && IGSN_TEMPLATE_KEYS.has(template)) {
        return template;
    }

    return getDefaultIgsnTemplate();
}

export function templateSupportsCustomTemplateId(template: string): boolean {
    return getBuiltInTemplateType(template) !== null;
}

export function getHydratedLandingPageTemplateId(template: string, config?: LandingPageConfig | null): number | null {
    if (!config || !templateSupportsCustomTemplateId(template)) {
        return null;
    }

    if (config.landing_page_template?.is_default) {
        return null;
    }

    const expectedTemplateType = getBuiltInTemplateType(template);
    const templateType = config.landing_page_template?.template_type;

    if (expectedTemplateType !== null && templateType && templateType !== expectedTemplateType) {
        return null;
    }

    return config.landing_page_template_id ?? null;
}

export function getPayloadLandingPageTemplateId(template: string, landingPageTemplateId?: number | null): number | null {
    return templateSupportsCustomTemplateId(template) ? (landingPageTemplateId ?? null) : null;
}

export function normalizeExternalPath(externalPath?: string | null): string | null {
    const normalizedExternalPath = externalPath?.trim() ?? '';

    return normalizedExternalPath === '' ? null : normalizedExternalPath;
}

export function getPreviewableExternalUrl({
    availableDomains,
    externalDomainId,
    externalPath,
    isExternal,
}: {
    availableDomains: LandingPageDomain[];
    externalDomainId: string;
    externalPath: string;
    isExternal: boolean;
}): string | null {
    if (!isExternal || !externalDomainId) {
        return null;
    }

    const normalizedExternalPath = normalizeExternalPath(externalPath);

    if (!normalizedExternalPath) {
        return null;
    }

    const domain = availableDomains.find((availableDomain) => availableDomain.id === Number(externalDomainId));

    if (!domain) {
        return null;
    }

    return domain.domain + normalizedExternalPath.replace(/^\/+/, '');
}

interface BuildLandingPagePayloadOptions {
    template: string;
    landingPageTemplateId?: number | null;
    isPublished?: boolean;
    supportsFtpUrl: boolean;
    ftpUrl?: string;
    primaryDownloadLabel?: string;
    supportsDownloadActivation?: boolean;
    activateDownloads?: boolean;
    supportsLinks: boolean;
    links?: LandingPageLink[];
    files?: Array<{ id: number; label?: string | null }>;
    isExternal: boolean;
    externalDomainId?: string;
    externalPath?: string;
    includeStatus: boolean;
    includeEmptyLinks: boolean;
}

function isCompleteLandingPageLink(link: LandingPageLink): boolean {
    return link.url.trim() !== '' && link.label.trim() !== '';
}

function getCompleteLandingPageLinks(links: LandingPageLink[] = []) {
    return links.filter(isCompleteLandingPageLink).map((link, index) => ({
        ...(link.id !== undefined ? { id: link.id } : {}),
        url: link.url,
        label: link.label,
        kind: link.kind ?? 'related',
        position: index,
    }));
}

/** Adds the messages of a rejected request to its links. Incomplete links are not sent, so the server does not count them. */
export function assignLinkUrlErrors(links: LandingPageLink[], errors: Record<string, string[]>): LandingPageLink[] {
    let sentIndex = 0;

    return links.map((link) => ({
        ...link,
        _urlError: isCompleteLandingPageLink(link) ? errors[`links.${sentIndex++}.url`]?.[0] : undefined,
    }));
}

/** Keeps the message for a rejected URL until the edited URL is empty or uses http(s). */
export function getRemainingUrlError(urlError: string | undefined, url: string): string | undefined {
    return url.trim() === '' || isHttpUrl(url) ? undefined : urlError;
}

function buildLandingPagePayload(options: BuildLandingPagePayloadOptions): Record<string, unknown> {
    const payload: Record<string, unknown> = {
        template: options.template,
        landing_page_template_id: getPayloadLandingPageTemplateId(options.template, options.landingPageTemplateId),
    };

    if (options.includeStatus) {
        payload.status = options.isPublished ? 'published' : 'draft';
    }

    if (options.supportsFtpUrl) {
        payload.ftp_url = options.ftpUrl || null;
        payload.primary_download_label = options.ftpUrl ? options.primaryDownloadLabel?.trim() || null : null;
    }

    if (options.supportsDownloadActivation) {
        payload.activate_downloads = options.activateDownloads === true;
    }

    if (options.isExternal) {
        payload.external_domain_id = options.externalDomainId ? Number(options.externalDomainId) : null;
        payload.external_path = normalizeExternalPath(options.externalPath);
    }

    if (options.supportsLinks) {
        const completeLinks = getCompleteLandingPageLinks(options.links);

        if (options.includeEmptyLinks || completeLinks.length > 0) {
            payload.links = completeLinks;
        }
    }

    if (options.files) {
        payload.files = options.files.map((file) => ({
            id: file.id,
            label: file.label?.trim() || null,
        }));
    }

    return payload;
}

export function buildLandingPageSetupPayload(
    options: Omit<BuildLandingPagePayloadOptions, 'includeStatus' | 'includeEmptyLinks'>,
): Record<string, unknown> {
    return buildLandingPagePayload({
        ...options,
        includeStatus: true,
        includeEmptyLinks: true,
    });
}

export function buildLandingPagePreviewPayload(
    options: Omit<BuildLandingPagePayloadOptions, 'includeStatus' | 'includeEmptyLinks' | 'isPublished'>,
): Record<string, unknown> {
    return buildLandingPagePayload({
        ...options,
        includeStatus: false,
        includeEmptyLinks: false,
    });
}

export function isLandingPageNotFoundError(error: unknown): boolean {
    return isApiStatus(error, 404);
}

export function getLandingPageRequestErrorMessage(error: unknown, fallback: string): string {
    const errors = Object.values(apiErrorBody<{ errors: Record<string, string | string[]> }>(error)?.errors ?? {});

    return apiErrorMessage(error, errors.flat().join(', ') || fallback);
}
