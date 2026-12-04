import type { DragEndEvent } from '@dnd-kit/core';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { usePage } from '@inertiajs/react';
import axios from 'axios';
import { Copy, Eye, Globe, GripVertical, Plus, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { LANDING_PAGE_POPUP_BLOCKED_MESSAGE, openLandingPagePreviewPlaceholder } from '@/components/landing-pages/landing-page-preview-window';
import { ExternalLandingPageFields } from '@/components/landing-pages/modals/ExternalLandingPageFields';
import {
    buildLandingPagePreviewPayload,
    buildLandingPageSetupPayload,
    getHydratedLandingPageTemplateId,
    getLandingPageRequestErrorMessage,
    getPreferredTemplateForResource,
    getPreviewableExternalUrl,
    isLandingPageNotFoundError,
} from '@/components/landing-pages/modals/landing-page-modal-helpers';
import TombstoneLandingPageControls from '@/components/landing-pages/modals/TombstoneLandingPageControls';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { ResourceFeedbackButton } from '@/components/user-feedback-dialog';
import { cn } from '@/lib/utils';
import type { User as AuthUser } from '@/types';
import {
    getTemplateOptions,
    isIgsnLandingPageResourceType,
    type LandingPageConfig,
    type LandingPageDomain,
    type LandingPageDownloadUrlSuggestionItem,
    type LandingPageDownloadUrlSuggestions,
    type LandingPageFile,
    type LandingPageLink,
    type LandingPageReviewStatus,
    type LandingPageTemplateSummary,
} from '@/types/landing-page';

interface Resource {
    id: number;
    doi?: string | null;
    title?: string;
    resourcetypegeneral?: string;
    [key: string]: unknown;
}

interface SetupLandingPageModalProps {
    context: 'resource-list' | 'editor-preview' | 'editor-registration';
    resource: Resource;
    isOpen: boolean;
    onClose: () => void;
    onSuccess?: (landingPage?: LandingPageConfig | null, preopenedPreviewWindow?: Window | null) => void;
    onReviewStatusChanged?: (status: LandingPageReviewStatus['public_status']) => void;
    existingConfig?: LandingPageConfig | null;
    openPreviewOnSuccess?: boolean;
    onDirtyChange?: (dirty: boolean) => void;
}

const EMPTY_DOWNLOAD_URL_SUGGESTIONS: LandingPageDownloadUrlSuggestions = {
    domains: [],
    urls: [],
};

const LANDING_PAGE_DRAFT_STORAGE_PREFIX = 'setup-landing-page-modal:draft';

export function hasStoredLandingPageDraft(resourceId: number): boolean {
    return readSessionStorageItem(`${LANDING_PAGE_DRAFT_STORAGE_PREFIX}:${resourceId}`) !== null;
}

type DownloadUrlSuggestionEntry = {
    id: string;
    value: string;
    usageCount: number;
};

type PersistedLandingPageDraftState = {
    downloadWorkflowVersion?: number;
    tombstoneRevision?: number;
    template: string;
    ftpUrl: string;
    primaryDownloadLabel: string;
    activateDownloads: boolean;
    isPublished: boolean;
    externalDomainId: string;
    externalPath: string;
    landingPageTemplateId: number | null;
    links: LandingPageLink[];
    files: LandingPageFile[];
};

type ResourceTemplateOptions = {
    templates: LandingPageTemplateSummary[];
    datacenter: { id: number; name: string } | null;
    datacenter_template: { id: number; name: string; slug: string } | null;
    system_default: { id: number; name: string; slug: string };
    automatic_template: { id: number; name: string; slug: string };
    automatic_source: 'datacenter' | 'default';
    supports_datacenter_inheritance: boolean;
};

function isLandingPageLinkKind(value: unknown): value is NonNullable<LandingPageLink['kind']> {
    return value === 'related' || value === 'download' || value === 'repository';
}

function cloneLandingPageLinks(links: LandingPageLink[] = []): LandingPageLink[] {
    return links.map((link, index) => ({
        id: link.id,
        _clientId: link._clientId,
        url: link.url,
        label: link.label,
        kind: isLandingPageLinkKind(link.kind) ? link.kind : 'related',
        position: typeof link.position === 'number' ? link.position : index,
    }));
}

function cloneLandingPageFiles(files: LandingPageFile[] = []): LandingPageFile[] {
    return files.map((file, index) => ({
        id: file.id,
        url: file.url,
        label: file.label ?? null,
        tracked_url: file.tracked_url ?? null,
        position: typeof file.position === 'number' ? file.position : index,
    }));
}

function normalizePersistedLandingPageDraftState(draftState: PersistedLandingPageDraftState) {
    return {
        tombstoneRevision: draftState.tombstoneRevision ?? 0,
        template: draftState.template,
        ftpUrl: draftState.ftpUrl,
        primaryDownloadLabel: draftState.primaryDownloadLabel,
        activateDownloads: draftState.activateDownloads,
        isPublished: draftState.isPublished,
        externalDomainId: draftState.externalDomainId,
        externalPath: draftState.externalPath,
        landingPageTemplateId: draftState.landingPageTemplateId,
        links: cloneLandingPageLinks(draftState.links).map((link, index) => ({
            url: link.url,
            label: link.label,
            kind: link.kind ?? 'related',
            position: typeof link.position === 'number' ? link.position : index,
        })),
        files: cloneLandingPageFiles(draftState.files).map((file, index) => ({
            id: file.id,
            url: file.url,
            label: file.label ?? null,
            position: typeof file.position === 'number' ? file.position : index,
        })),
    };
}

function arePersistedLandingPageDraftStatesEqual(left: PersistedLandingPageDraftState, right: PersistedLandingPageDraftState): boolean {
    return JSON.stringify(normalizePersistedLandingPageDraftState(left)) === JSON.stringify(normalizePersistedLandingPageDraftState(right));
}

function parsePersistedLandingPageDraftState(rawValue: string | null, fallbackFiles: LandingPageFile[] = []): PersistedLandingPageDraftState | null {
    if (!rawValue) {
        return null;
    }

    try {
        const parsed = JSON.parse(rawValue) as Partial<PersistedLandingPageDraftState> | null;

        if (!parsed || typeof parsed !== 'object' || typeof parsed.template !== 'string') {
            return null;
        }

        const links = Array.isArray(parsed.links)
            ? parsed.links.map((link, index) => {
                  if (!link || typeof link !== 'object') {
                      return {
                          url: '',
                          label: '',
                          position: index,
                      } satisfies LandingPageLink;
                  }

                  const candidate = link as Partial<LandingPageLink>;

                  return {
                      id: typeof candidate.id === 'number' ? candidate.id : undefined,
                      _clientId: typeof candidate._clientId === 'string' ? candidate._clientId : undefined,
                      url: typeof candidate.url === 'string' ? candidate.url : '',
                      label: typeof candidate.label === 'string' ? candidate.label : '',
                      kind: isLandingPageLinkKind(candidate.kind) ? candidate.kind : 'related',
                      position: typeof candidate.position === 'number' ? candidate.position : index,
                  } satisfies LandingPageLink;
              })
            : [];

        const files: LandingPageFile[] = Array.isArray(parsed.files)
            ? parsed.files.flatMap((file, index): LandingPageFile[] => {
                  if (!file || typeof file !== 'object') {
                      return [];
                  }

                  const candidate = file as Partial<LandingPageFile>;

                  if (typeof candidate.id !== 'number' || typeof candidate.url !== 'string') {
                      return [];
                  }

                  return [
                      {
                          id: candidate.id,
                          url: candidate.url,
                          label: typeof candidate.label === 'string' ? candidate.label : null,
                          tracked_url: typeof candidate.tracked_url === 'string' ? candidate.tracked_url : null,
                          position: typeof candidate.position === 'number' ? candidate.position : index,
                      },
                  ];
              })
            : cloneLandingPageFiles(fallbackFiles);

        return {
            tombstoneRevision: typeof parsed.tombstoneRevision === 'number' ? parsed.tombstoneRevision : 0,
            template: parsed.template,
            ftpUrl: typeof parsed.ftpUrl === 'string' ? parsed.ftpUrl : '',
            primaryDownloadLabel: typeof parsed.primaryDownloadLabel === 'string' ? parsed.primaryDownloadLabel : '',
            activateDownloads: parsed.downloadWorkflowVersion === 2 && parsed.activateDownloads === true,
            isPublished: parsed.isPublished === true,
            externalDomainId: typeof parsed.externalDomainId === 'string' ? parsed.externalDomainId : '',
            externalPath: typeof parsed.externalPath === 'string' ? parsed.externalPath : '',
            landingPageTemplateId: typeof parsed.landingPageTemplateId === 'number' ? parsed.landingPageTemplateId : null,
            links,
            files,
        };
    } catch {
        return null;
    }
}

function readSessionStorageItem(key: string): string | null {
    if (typeof window === 'undefined') {
        return null;
    }

    try {
        return window.sessionStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeSessionStorageItem(key: string, value: string): void {
    if (typeof window === 'undefined') {
        return;
    }

    try {
        window.sessionStorage.setItem(key, value);
    } catch {
        // Ignore storage errors so the modal remains usable.
    }
}

function removeSessionStorageItem(key: string): void {
    if (typeof window === 'undefined') {
        return;
    }

    try {
        window.sessionStorage.removeItem(key);
    } catch {
        // Ignore storage errors so the modal remains usable.
    }
}

function SortableLinkItem({
    link,
    index,
    onRemove,
    onUpdate,
}: {
    link: LandingPageLink;
    index: number;
    onRemove: (index: number) => void;
    onUpdate: (index: number, field: 'url' | 'label' | 'kind', value: string) => void;
}) {
    const sortableId = link.id ?? link._clientId ?? `new-${link.position}`;
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sortableId });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
    };

    return (
        <div ref={setNodeRef} style={style} className="flex items-start gap-2 rounded-md border bg-background p-2">
            <button
                type="button"
                aria-label="Reorder link"
                className="mt-2 cursor-grab touch-none text-muted-foreground hover:text-foreground"
                {...attributes}
                {...listeners}
            >
                <GripVertical className="size-4" />
            </button>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Input
                    placeholder="Display text"
                    value={link.label}
                    onChange={(e) => onUpdate(index, 'label', e.target.value)}
                    className="h-8 text-sm"
                />
                <Select value={link.kind ?? 'related'} onValueChange={(value) => onUpdate(index, 'kind', value)}>
                    <SelectTrigger aria-label={'Link role'} size={'sm'}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={'related'}>Related page</SelectItem>
                        <SelectItem value={'download'}>Direct download</SelectItem>
                        <SelectItem value={'repository'}>Source repository</SelectItem>
                    </SelectContent>
                </Select>
                <Input
                    type="url"
                    placeholder="https://..."
                    value={link.url}
                    onChange={(e) => onUpdate(index, 'url', e.target.value)}
                    className="h-8 text-sm"
                />
            </div>
            <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove link"
                className="mt-1 size-7 shrink-0"
                onClick={() => onRemove(index)}
            >
                <X className="size-3.5" />
            </Button>
        </div>
    );
}

export default function SetupLandingPageModal({
    context,
    resource,
    isOpen,
    onClose,
    onSuccess,
    onReviewStatusChanged,
    existingConfig,
    openPreviewOnSuccess = false,
    onDirtyChange,
}: SetupLandingPageModalProps) {
    const { auth } = usePage<{ auth: { user: AuthUser | null } }>().props;
    const canDeleteLandingPages = auth.user?.can_delete_landing_pages ?? false;

    // PhysicalObject resources (IGSNs) default to the IGSN renderer; everything
    // else uses the standard `default_gfz` template.
    const initialTemplate = getPreferredTemplateForResource(resource.resourcetypegeneral, existingConfig?.template);
    const storageKey = resource.id ? `${LANDING_PAGE_DRAFT_STORAGE_PREFIX}:${resource.id}` : null;
    const hydratedDraftStateKeyRef = useRef<string | null>(null);
    const currentDraftScope = isOpen ? storageKey : null;

    useEffect(() => {
        hydratedDraftStateKeyRef.current = null;
    }, [currentDraftScope]);

    const readPersistedDraftState = useCallback(
        (fallbackFiles: LandingPageFile[] = []): PersistedLandingPageDraftState | null => {
            if (typeof window === 'undefined' || storageKey === null) {
                return null;
            }

            const persistedDraft = parsePersistedLandingPageDraftState(readSessionStorageItem(storageKey), fallbackFiles);

            if (!persistedDraft) {
                return null;
            }

            return {
                ...persistedDraft,
                template: getPreferredTemplateForResource(resource.resourcetypegeneral, persistedDraft.template),
                links: cloneLandingPageLinks(persistedDraft.links),
                files: cloneLandingPageFiles(persistedDraft.files),
            };
        },
        [resource.resourcetypegeneral, storageKey],
    );

    const persistDraftState = useCallback(
        (draftState: PersistedLandingPageDraftState) => {
            if (typeof window === 'undefined' || storageKey === null) {
                return;
            }

            writeSessionStorageItem(
                storageKey,
                JSON.stringify({
                    ...draftState,
                    downloadWorkflowVersion: 2,
                    links: cloneLandingPageLinks(draftState.links),
                    files: cloneLandingPageFiles(draftState.files),
                }),
            );
        },
        [storageKey],
    );

    const clearPersistedDraftState = useCallback(() => {
        if (typeof window === 'undefined' || storageKey === null) {
            return;
        }

        removeSessionStorageItem(storageKey);
    }, [storageKey]);

    const buildDraftStateFromConfig = useCallback(
        (config: LandingPageConfig | null): PersistedLandingPageDraftState => {
            const preferredTemplate = getPreferredTemplateForResource(resource.resourcetypegeneral, config?.template);

            return {
                tombstoneRevision: config?.tombstone_revision ?? 0,
                template: preferredTemplate,
                ftpUrl: config?.ftp_url ?? '',
                primaryDownloadLabel: config?.primary_download_label ?? '',
                activateDownloads: false,
                isPublished: (config?.status ?? 'draft') === 'published',
                externalDomainId: String(config?.external_domain_id ?? ''),
                externalPath: config?.external_path ?? '',
                landingPageTemplateId: getHydratedLandingPageTemplateId(preferredTemplate, config),
                links: cloneLandingPageLinks(config?.links ?? []),
                files: cloneLandingPageFiles(config?.files ?? []),
            };
        },
        [resource.resourcetypegeneral],
    );

    const applyDraftState = useCallback((draftState: PersistedLandingPageDraftState) => {
        setTemplate(draftState.template);
        setFtpUrl(draftState.ftpUrl);
        setDownloadInputOpen(draftState.ftpUrl.trim() !== '');
        setPrimaryDownloadLabel(draftState.primaryDownloadLabel);
        setActivateDownloads(draftState.activateDownloads);
        setIsPublished(draftState.isPublished);
        setExternalDomainId(draftState.externalDomainId);
        setExternalPath(draftState.externalPath);
        setLinks(cloneLandingPageLinks(draftState.links));
        setFiles(cloneLandingPageFiles(draftState.files));
        setLandingPageTemplateId(draftState.landingPageTemplateId);
    }, []);

    const [template, setTemplate] = useState<string>(initialTemplate);
    const [downloadInputOpen, setDownloadInputOpen] = useState(Boolean(existingConfig?.ftp_url?.trim()));
    const downloadInputRef = useRef<HTMLInputElement>(null);
    const addDownloadButtonRef = useRef<HTMLButtonElement>(null);
    const [ftpUrl, setFtpUrl] = useState<string>(existingConfig?.ftp_url ?? '');
    const [primaryDownloadLabel, setPrimaryDownloadLabel] = useState<string>(existingConfig?.primary_download_label ?? '');
    const [activateDownloads, setActivateDownloads] = useState<boolean>(false);
    const [isPublished, setIsPublished] = useState<boolean>((existingConfig?.status ?? 'draft') === 'published');
    const [previewUrl, setPreviewUrl] = useState<string>(existingConfig?.preview_url ?? '');
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [isSavingReview, setIsSavingReview] = useState(false);
    const [tombstoneDirty, setTombstoneDirty] = useState(false);
    const [tombstoneBusy, setTombstoneBusy] = useState(false);
    const [currentConfig, setCurrentConfig] = useState<LandingPageConfig | null>(existingConfig ?? null);

    // External landing page state
    const [externalDomainId, setExternalDomainId] = useState<string>(String(existingConfig?.external_domain_id ?? ''));
    const [externalPath, setExternalPath] = useState<string>(existingConfig?.external_path ?? '');
    const [availableDomains, setAvailableDomains] = useState<LandingPageDomain[]>([]);

    // Custom templates state
    const [customTemplates, setCustomTemplates] = useState<LandingPageTemplateSummary[]>([]);
    const [templateOptions, setTemplateOptions] = useState<ResourceTemplateOptions | null>(null);

    // Download URL suggestion state
    const [downloadUrlSuggestions, setDownloadUrlSuggestions] = useState<LandingPageDownloadUrlSuggestions>(EMPTY_DOWNLOAD_URL_SUGGESTIONS);
    const [downloadUrlSuggestionsLoaded, setDownloadUrlSuggestionsLoaded] = useState(false);
    const [downloadUrlSuggestionsLoading, setDownloadUrlSuggestionsLoading] = useState(false);
    const [downloadUrlSuggestionsOpen, setDownloadUrlSuggestionsOpen] = useState(false);
    const [downloadUrlSuggestionQuery, setDownloadUrlSuggestionQuery] = useState('');
    const [activeDownloadUrlSuggestionIndex, setActiveDownloadUrlSuggestionIndex] = useState<number | null>(null);
    const [hasHydratedDraftState, setHasHydratedDraftState] = useState(false);

    // Landing page template ID (for custom templates)
    const [landingPageTemplateId, setLandingPageTemplateId] = useState<number | null>(
        getHydratedLandingPageTemplateId(initialTemplate, existingConfig),
    );

    // Additional links and imported file descriptors state
    const [links, setLinks] = useState<LandingPageLink[]>(existingConfig?.links ?? []);
    const [files, setFiles] = useState<LandingPageFile[]>(existingConfig?.files ?? []);

    const isExternal = template === 'external';
    const isIgsn = template === 'default_gfz_igsn';
    const supportsFtpUrl = !isExternal && !isIgsn;
    const supportsDownloadActivation = supportsFtpUrl;
    const supportsLinks = !isExternal && !isIgsn;
    const MAX_LINKS = 10;

    // Resource type drives which built-in templates are offered and which
    // custom templates are eligible.
    //
    // - Built-in templates: `getTemplateOptions(resource.resourcetypegeneral)`
    //   returns the built-in templates valid for the current setup flow.
    //   PhysicalObject resources are treated as IGSN landing pages, so they
    //   only see IGSN-compatible built-ins plus shared options such as
    //   `external`. Everything else stays on the resource template path.
    // - Custom templates: filtered strictly to the resource's eligible
    //   `template_type` (PhysicalObject → `igsn`, otherwise → `resource`).
    const isPhysicalObject = isIgsnLandingPageResourceType(resource.resourcetypegeneral);
    const eligibleTemplateType: 'resource' | 'igsn' = isPhysicalObject ? 'igsn' : 'resource';
    const eligibleCustomTemplates = useMemo(
        () => customTemplates.filter((ct) => (ct.template_type ?? 'resource') === eligibleTemplateType && (!isPhysicalObject || !ct.is_default)),
        [customTemplates, eligibleTemplateType, isPhysicalObject],
    );
    const builtInTemplateOptions = useMemo(
        () => getTemplateOptions(resource.resourcetypegeneral).filter((option) => isPhysicalObject || option.value !== 'default_gfz'),
        [isPhysicalObject, resource.resourcetypegeneral],
    );
    const automaticTemplateDescription =
        templateOptions?.automatic_source === 'datacenter' && templateOptions.automatic_template
            ? `Datacenter template: ${templateOptions.automatic_template.name}`
            : `Fallback template: ${templateOptions?.system_default?.name ?? 'Templates Resources'}`;
    const importedDownloadFiles = files;
    const hasImportedFiles = importedDownloadFiles.length > 0;
    const hasUsableImportedFiles = importedDownloadFiles.some((file) => {
        try {
            const url = new URL(file.url.trim());
            return ['http:', 'https:'].includes(url.protocol) && url.hostname !== '';
        } catch {
            return false;
        }
    });
    const currentDraftState = useMemo<PersistedLandingPageDraftState>(
        () => ({
            tombstoneRevision: currentConfig?.tombstone_revision ?? 0,
            template,
            ftpUrl,
            primaryDownloadLabel,
            activateDownloads,
            isPublished,
            externalDomainId,
            externalPath,
            landingPageTemplateId,
            links: cloneLandingPageLinks(links),
            files: cloneLandingPageFiles(files),
        }),
        [
            currentConfig?.tombstone_revision,
            activateDownloads,
            externalDomainId,
            externalPath,
            files,
            ftpUrl,
            primaryDownloadLabel,
            isPublished,
            landingPageTemplateId,
            links,
            template,
        ],
    );
    const baselineDraftState = useMemo(() => buildDraftStateFromConfig(currentConfig), [buildDraftStateFromConfig, currentConfig]);

    const applyConfigState = useCallback(
        (config: LandingPageConfig | null) => {
            const baseDraftState = buildDraftStateFromConfig(config);
            const persistedDraftState = readPersistedDraftState(baseDraftState.files);

            hydratedDraftStateKeyRef.current = storageKey;
            setCurrentConfig(config);
            setPreviewUrl(config?.preview_url ?? '');
            const usableDraft =
                !config?.is_tombstone && (persistedDraftState?.tombstoneRevision ?? 0) === (config?.tombstone_revision ?? 0)
                    ? persistedDraftState
                    : null;
            applyDraftState(usableDraft ?? baseDraftState);
            setHasHydratedDraftState(true);
        },
        [applyDraftState, buildDraftStateFromConfig, readPersistedDraftState, storageKey],
    );

    useEffect(() => {
        if (!isOpen || !hasHydratedDraftState || hydratedDraftStateKeyRef.current !== storageKey) {
            return;
        }

        if (arePersistedLandingPageDraftStatesEqual(currentDraftState, baselineDraftState)) {
            clearPersistedDraftState();
            return;
        }

        persistDraftState(currentDraftState);
    }, [baselineDraftState, clearPersistedDraftState, currentDraftState, hasHydratedDraftState, isOpen, persistDraftState, storageKey]);

    const loadAvailableDomains = async () => {
        try {
            const response = await axios.get<{ domains: LandingPageDomain[] }>('/api/landing-page-domains/list');
            setAvailableDomains(response.data.domains);
        } catch (error) {
            console.error('Failed to load landing page domains:', error);
            // Non-critical: domains will be empty, select will show placeholder
        }
    };

    const loadCustomTemplates = useCallback(async () => {
        try {
            const response = await axios.get<ResourceTemplateOptions>(`/resources/${resource.id}/landing-page/template-options`);
            setCustomTemplates(response.data.templates ?? []);
            setTemplateOptions(response.data);
        } catch (error) {
            console.error('Failed to load custom templates:', error);
        }
    }, [resource.id]);

    const loadDownloadUrlSuggestions = async () => {
        if (downloadUrlSuggestionsLoaded || downloadUrlSuggestionsLoading) {
            return;
        }

        setDownloadUrlSuggestionsLoading(true);

        try {
            const response = await axios.get<{ suggestions: LandingPageDownloadUrlSuggestions }>('/api/landing-page-download-url-suggestions');
            setDownloadUrlSuggestions(response.data.suggestions ?? EMPTY_DOWNLOAD_URL_SUGGESTIONS);
            setDownloadUrlSuggestionsLoaded(true);
        } catch (error) {
            console.error('Failed to load landing page download URL suggestions:', error);
            setDownloadUrlSuggestions(EMPTY_DOWNLOAD_URL_SUGGESTIONS);
            setDownloadUrlSuggestionsLoaded(true);
        } finally {
            setDownloadUrlSuggestionsLoading(false);
        }
    };

    const loadLandingPageConfig = useCallback(async () => {
        setIsLoading(true);
        try {
            const response = await axios.get<{ landing_page: LandingPageConfig }>(`/resources/${resource.id}/landing-page`);
            applyConfigState(response.data.landing_page);
        } catch (error) {
            if (isLandingPageNotFoundError(error)) {
                applyConfigState(null);
            } else {
                console.error('Failed to load landing page config:', error);
                toast.error('Failed to load landing page configuration');
                applyConfigState(null);
            }
        } finally {
            setIsLoading(false);
        }
    }, [applyConfigState, resource.id]);

    // Load existing config when modal opens
    useEffect(() => {
        if (isOpen && resource.id) {
            setHasHydratedDraftState(false);
            if (existingConfig) {
                applyConfigState(existingConfig);
            } else {
                void loadLandingPageConfig();
            }
            void loadAvailableDomains();
            void loadCustomTemplates();
        } else if (!isOpen) {
            setHasHydratedDraftState(false);
            setCurrentConfig(null);
            setPreviewUrl('');
            applyDraftState(buildDraftStateFromConfig(null));
            setDownloadUrlSuggestions(EMPTY_DOWNLOAD_URL_SUGGESTIONS);
            setDownloadUrlSuggestionsLoaded(false);
            setDownloadUrlSuggestionsLoading(false);
            setDownloadUrlSuggestionsOpen(false);
            setDownloadUrlSuggestionQuery('');
            setActiveDownloadUrlSuggestionIndex(null);
        }
    }, [
        applyConfigState,
        applyDraftState,
        buildDraftStateFromConfig,
        existingConfig,
        isOpen,
        loadCustomTemplates,
        loadLandingPageConfig,
        resource.id,
    ]);

    useEffect(() => {
        if (!supportsFtpUrl || hasUsableImportedFiles) {
            setDownloadUrlSuggestionsOpen(false);
            setDownloadUrlSuggestionQuery('');
            setActiveDownloadUrlSuggestionIndex(null);
        }
    }, [hasUsableImportedFiles, supportsFtpUrl]);

    const handleReviewStatusChange = async (enabled: boolean) => {
        if (!currentConfig?.review_status || isSavingReview) return;

        const pageId = currentConfig.id;
        const url = `/resources/${resource.id}/landing-page`;
        const applyReviewStatus = (status?: LandingPageReviewStatus) => {
            setCurrentConfig((config) => (config?.id === pageId ? { ...config, review_status: status } : config));
            if (status) onReviewStatusChanged?.(status.public_status);
        };

        setIsSavingReview(true);
        try {
            const { data } = await axios.put<{ review_status: LandingPageReviewStatus }>(`${url}/review-status`, {
                landing_page_id: pageId,
                enabled,
            });
            applyReviewStatus(data.review_status);
        } catch (error) {
            toast.error(getLandingPageRequestErrorMessage(error, 'Failed to update the review status.'));
            // Reconcile an uncertain write or a changed preview without hydrating over other form edits.
            try {
                const { data } = await axios.get<{ landing_page: LandingPageConfig }>(url);
                const page = data.landing_page;
                if (page.id === pageId && page.status === 'draft' && !page.is_tombstone) {
                    applyReviewStatus(page.review_status);
                    setPreviewUrl(page.preview_url ?? '');
                } else {
                    setPreviewUrl('');
                }
            } catch (refreshError) {
                if (isLandingPageNotFoundError(refreshError)) setPreviewUrl('');
            }
        } finally {
            setIsSavingReview(false);
        }
    };

    const handleSave = async () => {
        if (!resource.id) {
            toast.error('Resource ID is missing');
            return;
        }

        let preopenedPreviewWindow: Window | null = null;

        if (openPreviewOnSuccess) {
            preopenedPreviewWindow = openLandingPagePreviewPlaceholder();

            if (!preopenedPreviewWindow) {
                toast.error(LANDING_PAGE_POPUP_BLOCKED_MESSAGE);
                return;
            }
        }

        setIsSaving(true);

        try {
            const payload = buildLandingPageSetupPayload({
                template,
                landingPageTemplateId,
                isPublished,
                supportsFtpUrl,
                ftpUrl,
                primaryDownloadLabel,
                supportsDownloadActivation,
                activateDownloads,
                supportsLinks,
                links,
                files,
                isExternal,
                externalDomainId,
                externalPath,
            });

            payload.tombstone_revision = currentConfig?.tombstone_revision ?? 0;
            const url = `/resources/${resource.id}/landing-page`;
            const shouldUpdate = currentConfig !== null;

            const response = shouldUpdate
                ? await axios.put<{
                      message: string;
                      landing_page: LandingPageConfig;
                  }>(url, payload)
                : await axios.post<{
                      message: string;
                      landing_page: LandingPageConfig;
                      preview_url: string;
                  }>(url, payload);

            toast.success(response.data.message);

            if (response.data.landing_page) {
                clearPersistedDraftState();
                applyConfigState(response.data.landing_page);
            }

            try {
                await axios.delete(`/resources/${resource.id}/landing-page/preview`);
            } catch {
                // Ignore errors from clearing preview session
            }

            const savedLandingPage = response.data.landing_page ?? null;

            if (preopenedPreviewWindow) {
                onSuccess?.(savedLandingPage, preopenedPreviewWindow);
            } else {
                onSuccess?.(savedLandingPage);
            }
        } catch (error) {
            preopenedPreviewWindow?.close();
            console.error('Failed to save landing page:', error);
            toast.error(getLandingPageRequestErrorMessage(error, 'Failed to save landing page configuration'));
        } finally {
            setIsSaving(false);
        }
    };

    /**
     * Remove a draft preview landing page.
     * Note: Published landing pages cannot be removed because DOIs are persistent
     * and must always resolve to a valid landing page.
     */
    const handleRemovePreview = async () => {
        if (!resource.id || !currentConfig) return;

        // Only allow removal of draft landing pages
        // Published landing pages cannot be depublished because DOIs are persistent
        if (currentConfig.status === 'published') {
            toast.error('Published landing pages cannot be removed. DOIs must always resolve to a valid landing page.');
            return;
        }

        if (!confirm('Are you sure you want to remove this landing page preview?')) {
            return;
        }

        setIsSaving(true);

        try {
            await axios.delete(`/resources/${resource.id}/landing-page`);
            clearPersistedDraftState();
            setCurrentConfig(null);
            setPreviewUrl('');
            applyDraftState(buildDraftStateFromConfig(null));
            toast.success('Landing page preview removed successfully');
            onSuccess?.(null);
            onClose();
        } catch (error) {
            console.error('Failed to remove preview:', error);
            toast.error('Failed to remove landing page preview');
        } finally {
            setIsSaving(false);
        }
    };

    /**
     * Track whether the user has made unsaved changes to the configuration.
     * Used to determine if session-based preview should be used and to show visual feedback.
     */
    const hasUnsavedChanges = hasHydratedDraftState && !arePersistedLandingPageDraftStatesEqual(currentDraftState, baselineDraftState);

    useEffect(() => {
        if (isOpen && hasHydratedDraftState) onDirtyChange?.(hasUnsavedChanges || isSaving || tombstoneDirty || tombstoneBusy);
    }, [hasHydratedDraftState, hasUnsavedChanges, isOpen, isSaving, onDirtyChange, tombstoneDirty, tombstoneBusy]);

    const copyToClipboard = async (text: string, label: string) => {
        try {
            // Ensure we copy a full URL (with origin) for sharing.
            // If the URL is already absolute (starts with http), use as-is.
            // Otherwise, prepend the current origin to make it shareable.
            const fullUrl = text.startsWith('http') ? text : `${window.location.origin}${text}`;
            await navigator.clipboard.writeText(fullUrl);
            toast.success(`${label} copied to clipboard`);
        } catch (error) {
            console.error('Failed to copy:', error);
            toast.error(`Failed to copy ${label.toLowerCase()}`);
        }
    };

    /**
     * Open a preview of the landing page.
     *
     * If the user has made unsaved changes (template or FTP URL), we use the
     * session-based preview to show the new configuration before saving.
     * Otherwise, we open the existing saved preview/public URL.
     */
    /**
     * Compute the external URL from the current domain selection and path.
     */
    const computedExternalUrl = useMemo(() => {
        return getPreviewableExternalUrl({
            availableDomains,
            externalDomainId,
            externalPath,
            isExternal,
        });
    }, [isExternal, externalDomainId, externalPath, availableDomains]);

    const filteredDownloadUrlSuggestions = useMemo(() => {
        const normalizedQuery = downloadUrlSuggestionQuery.trim().toLowerCase();

        const filterSuggestions = (suggestions: LandingPageDownloadUrlSuggestionItem[]) => {
            if (normalizedQuery === '') {
                return suggestions;
            }

            return suggestions.filter((suggestion) => suggestion.value.toLowerCase().includes(normalizedQuery));
        };

        return {
            domains: filterSuggestions(downloadUrlSuggestions.domains),
            urls: filterSuggestions(downloadUrlSuggestions.urls),
        };
    }, [downloadUrlSuggestionQuery, downloadUrlSuggestions]);

    const visibleDownloadUrlSuggestionEntries = useMemo(
        () => [
            ...filteredDownloadUrlSuggestions.domains.map((suggestion, index): DownloadUrlSuggestionEntry => ({
                id: `ftp-url-domain-suggestion-${index}`,
                value: suggestion.value,
                usageCount: suggestion.usage_count,
            })),
            ...filteredDownloadUrlSuggestions.urls.map((suggestion, index): DownloadUrlSuggestionEntry => ({
                id: `ftp-url-full-suggestion-${index}`,
                value: suggestion.value,
                usageCount: suggestion.usage_count,
            })),
        ],
        [filteredDownloadUrlSuggestions.domains, filteredDownloadUrlSuggestions.urls],
    );

    const shouldShowDownloadUrlSuggestions = supportsFtpUrl && !hasUsableImportedFiles && downloadUrlSuggestionsOpen;
    const hasVisibleDownloadUrlSuggestions = filteredDownloadUrlSuggestions.domains.length > 0 || filteredDownloadUrlSuggestions.urls.length > 0;
    const activeDownloadUrlSuggestion =
        activeDownloadUrlSuggestionIndex === null ? null : (visibleDownloadUrlSuggestionEntries[activeDownloadUrlSuggestionIndex] ?? null);

    useEffect(() => {
        if (!shouldShowDownloadUrlSuggestions) {
            setActiveDownloadUrlSuggestionIndex(null);

            return;
        }

        if (activeDownloadUrlSuggestionIndex !== null && activeDownloadUrlSuggestionIndex >= visibleDownloadUrlSuggestionEntries.length) {
            setActiveDownloadUrlSuggestionIndex(null);
        }
    }, [activeDownloadUrlSuggestionIndex, shouldShowDownloadUrlSuggestions, visibleDownloadUrlSuggestionEntries.length]);

    const openDownloadUrlSuggestions = () => {
        if (!supportsFtpUrl || hasUsableImportedFiles) {
            return;
        }

        setDownloadUrlSuggestionsOpen(true);
        setActiveDownloadUrlSuggestionIndex(null);

        void loadDownloadUrlSuggestions();
    };

    const applyDownloadUrlSuggestion = (value: string) => {
        setFtpUrl(value);
        setDownloadUrlSuggestionQuery('');
        setDownloadUrlSuggestionsOpen(false);
        setActiveDownloadUrlSuggestionIndex(null);
    };

    const moveActiveDownloadUrlSuggestion = (direction: 'next' | 'previous') => {
        if (visibleDownloadUrlSuggestionEntries.length === 0) {
            return;
        }

        setActiveDownloadUrlSuggestionIndex((currentIndex) => {
            if (currentIndex === null) {
                return direction === 'next' ? 0 : visibleDownloadUrlSuggestionEntries.length - 1;
            }

            if (direction === 'next') {
                return (currentIndex + 1) % visibleDownloadUrlSuggestionEntries.length;
            }

            return (currentIndex - 1 + visibleDownloadUrlSuggestionEntries.length) % visibleDownloadUrlSuggestionEntries.length;
        });
    };

    const openPreview = async () => {
        // For external landing pages, open the external URL directly
        if (isExternal) {
            if (computedExternalUrl) {
                window.open(computedExternalUrl, '_blank', 'noopener,noreferrer');
            } else if (!hasUnsavedChanges && currentConfig?.external_url) {
                window.open(currentConfig.external_url, '_blank', 'noopener,noreferrer');
            } else {
                toast.error('Please select a domain and enter a path to preview the external URL.');
            }
            return;
        }

        // If there are unsaved changes or no saved config, use session-based preview
        // This allows users to preview template changes before saving
        if (hasUnsavedChanges || !currentConfig) {
            if (!resource.id) {
                toast.error('Unable to generate preview');
                return;
            }

            const previewWindow = openLandingPagePreviewPlaceholder();

            if (!previewWindow) {
                toast.error(LANDING_PAGE_POPUP_BLOCKED_MESSAGE);
                return;
            }

            try {
                const payload = buildLandingPagePreviewPayload({
                    template,
                    landingPageTemplateId,
                    supportsFtpUrl,
                    ftpUrl,
                    primaryDownloadLabel,
                    supportsDownloadActivation,
                    activateDownloads,
                    supportsLinks,
                    links,
                    files,
                    isExternal,
                    externalDomainId,
                    externalPath,
                });

                // Store preview in session and get preview URL
                const response = await axios.post<{ preview_url: string }>(`/resources/${resource.id}/landing-page/preview`, payload);

                // Open preview in the tab that was created synchronously by the click handler.
                const previewUrlFromServer = response.data?.preview_url;
                const fallbackPreviewUrl = `/resources/${resource.id}/landing-page/preview`;
                previewWindow.location.href = previewUrlFromServer || fallbackPreviewUrl;
            } catch (error) {
                previewWindow.close();
                console.error('Failed to create preview:', error);
                toast.error(getLandingPageRequestErrorMessage(error, 'Failed to create preview'));
            }
            return;
        }

        // No unsaved changes - use existing saved preview URL (with token)
        // Always use preview URL for the Preview button, even if published,
        // to maintain consistency and distinguish from the Public URL copy action
        if (previewUrl) {
            window.open(previewUrl, '_blank', 'noopener,noreferrer');
            return;
        }

        // Fallback to public URL if no preview URL is available
        if (currentConfig.status === 'published' && currentConfig.public_url) {
            window.open(currentConfig.public_url, '_blank', 'noopener,noreferrer');
            return;
        }

        toast.error('Unable to generate preview');
    };

    // --- Additional Links management ---
    const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

    const handleDragEnd = useCallback((event: DragEndEvent) => {
        const { active, over } = event;
        if (!over || active.id === over.id) return;

        setLinks((prev) => {
            const getSortableId = (l: LandingPageLink) => l.id ?? l._clientId ?? `new-${l.position}`;
            const oldIndex = prev.findIndex((l) => getSortableId(l) === active.id);
            const newIndex = prev.findIndex((l) => getSortableId(l) === over.id);
            if (oldIndex === -1 || newIndex === -1) return prev;
            const reordered = arrayMove(prev, oldIndex, newIndex);
            return reordered.map((link, i) => ({ ...link, position: i }));
        });
    }, []);

    const addLink = useCallback(() => {
        if (links.length >= MAX_LINKS) return;
        setLinks((prev) => [...prev, { url: '', label: '', kind: 'related', position: prev.length, _clientId: crypto.randomUUID() }]);
    }, [links.length]);

    const removeLink = useCallback((index: number) => {
        setLinks((prev) => prev.filter((_, i) => i !== index).map((link, i) => ({ ...link, position: i })));
    }, []);

    const updateLink = useCallback((index: number, field: 'url' | 'label' | 'kind', value: string) => {
        setLinks((prev) =>
            prev.map((link, i) => {
                if (i !== index) return link;

                const updated = { ...link, [field]: value };

                return updated;
            }),
        );
    }, []);

    const displayTitle = resource.title ?? `Resource #${resource.id}`;

    return (
        <Dialog open={isOpen} onOpenChange={isSavingReview ? undefined : onClose}>
            <DialogContent data-testid="setup-lp-modal-content" className="flex max-h-[90vh] max-w-2xl flex-col gap-0 overflow-hidden p-0">
                <DialogHeader className="shrink-0 border-b px-6 pt-6 pb-4">
                    <DialogTitle className="flex items-center gap-2">
                        <Globe className="size-5" />
                        Setup Landing Page
                    </DialogTitle>
                    <DialogDescription>
                        Configure the public landing page for:
                        {/* delayDuration aligned with the global TooltipProvider in
                            app-sidebar-layout.tsx to keep tooltip timing consistent
                            across the UI. The local provider is kept so the modal is
                            self-contained when rendered in tests or outside the app shell. */}
                        <TooltipProvider delayDuration={0}>
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <span
                                        data-testid="setup-lp-modal-resource-title"
                                        tabIndex={0}
                                        className="mt-1 line-clamp-2 block rounded-sm font-medium wrap-break-word text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                                    >
                                        {displayTitle}
                                    </span>
                                </TooltipTrigger>
                                <TooltipContent
                                    data-testid="setup-lp-modal-resource-title-tooltip"
                                    side="bottom"
                                    className="max-w-[min(32rem,calc(100vw-2rem))] text-left wrap-break-word whitespace-normal"
                                >
                                    {displayTitle}
                                </TooltipContent>
                            </Tooltip>
                        </TooltipProvider>
                    </DialogDescription>
                </DialogHeader>

                {isLoading ? (
                    <div
                        data-testid="setup-lp-modal-scroll-area"
                        className="min-h-0 flex-1 overflow-y-auto px-6 py-8 text-center text-muted-foreground"
                    >
                        Loading configuration...
                    </div>
                ) : (
                    <div data-testid="setup-lp-modal-scroll-area" className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                        <fieldset
                            data-testid="setup-lp-modal-editable-fields"
                            disabled={isSaving || tombstoneBusy || currentConfig?.is_tombstone === true}
                            inert={isSaving || tombstoneBusy || currentConfig?.is_tombstone === true}
                            aria-busy={isSaving}
                            className="min-w-0 space-y-6 border-0 p-0"
                        >
                            {/* Template Selection */}
                            <div className="space-y-2">
                                <Label htmlFor="template">Landing Page Template</Label>
                                <Select
                                    value={
                                        landingPageTemplateId
                                            ? `custom:${landingPageTemplateId}`
                                            : !isPhysicalObject && template === 'default_gfz'
                                              ? 'automatic'
                                              : template
                                    }
                                    onValueChange={(val) => {
                                        if (val === 'automatic') {
                                            setLandingPageTemplateId(null);
                                            setTemplate('default_gfz');
                                        } else if (val.startsWith('custom:')) {
                                            const id = Number(val.replace('custom:', ''));
                                            setLandingPageTemplateId(id);
                                            // Resolve the renderer key from the selected custom
                                            // template's template_type (resource → default_gfz,
                                            // igsn → default_gfz_igsn) so the correct landing
                                            // page renderer is used regardless of which custom
                                            // template the curator picks.
                                            const selected = customTemplates.find((ct) => ct.id === id);
                                            const rendererKey =
                                                (selected?.template_type ?? 'resource') === 'igsn' ? 'default_gfz_igsn' : 'default_gfz';
                                            setTemplate(rendererKey);
                                        } else {
                                            setLandingPageTemplateId(null);
                                            setTemplate(val);
                                        }
                                    }}
                                >
                                    <SelectTrigger id="template">
                                        <SelectValue placeholder="Select a template" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {!isPhysicalObject && (
                                            <>
                                                <SelectItem value="automatic">
                                                    <div className="flex flex-col">
                                                        <span>Use automatic template</span>
                                                        <span className="text-xs text-muted-foreground">{automaticTemplateDescription}</span>
                                                    </div>
                                                </SelectItem>
                                                <SelectSeparator />
                                            </>
                                        )}
                                        {builtInTemplateOptions.map((tmpl) => (
                                            <SelectItem key={tmpl.value} value={tmpl.value}>
                                                <div className="flex flex-col">
                                                    <span>{tmpl.label}</span>
                                                    <span className="text-xs text-muted-foreground">{tmpl.description}</span>
                                                </div>
                                            </SelectItem>
                                        ))}
                                        {eligibleCustomTemplates.length > 0 && (
                                            <>
                                                <SelectSeparator />
                                                <SelectGroup>
                                                    <SelectLabel>{isPhysicalObject ? 'Custom Templates' : 'Explicit Templates'}</SelectLabel>
                                                    {eligibleCustomTemplates.map((ct) => (
                                                        <SelectItem key={`custom:${ct.id}`} value={`custom:${ct.id}`}>
                                                            <div className="flex flex-col">
                                                                <span>{ct.name}</span>
                                                                <span className="text-xs text-muted-foreground">
                                                                    {ct.is_default
                                                                        ? 'Explicit copy template (overrides datacenter inheritance)'
                                                                        : `Custom section order${ct.logo_url ? ' & logo' : ''}`}
                                                                </span>
                                                            </div>
                                                        </SelectItem>
                                                    ))}
                                                </SelectGroup>
                                            </>
                                        )}
                                    </SelectContent>
                                </Select>
                                <p className="text-sm text-muted-foreground">Choose the design template for your landing page</p>
                            </div>

                            {/* External Landing Page Fields */}
                            {isExternal && (
                                <ExternalLandingPageFields
                                    availableDomains={availableDomains}
                                    externalDomainId={externalDomainId}
                                    onExternalDomainIdChange={setExternalDomainId}
                                    externalPath={externalPath}
                                    onExternalPathChange={setExternalPath}
                                    computedExternalUrl={computedExternalUrl}
                                    pathExample="/dataset/12345"
                                />
                            )}

                            {supportsDownloadActivation && currentConfig?.download_activation_required && !activateDownloads && (
                                <div className="space-y-2 rounded-md border border-amber-300 p-3" role="status">
                                    <p className="font-medium">Existing downloads are currently hidden</p>
                                    <p className="text-sm text-muted-foreground">
                                        Activate these saved links to offer automatic downloads. Preview does not change the published page; save to
                                        apply the activation.
                                    </p>
                                    <Button type="button" variant="outline" onClick={() => setActivateDownloads(true)}>
                                        Activate downloads
                                    </Button>
                                </div>
                            )}
                            {supportsFtpUrl && !hasUsableImportedFiles && !downloadInputOpen && (
                                <div className="space-y-3">
                                    <p className="text-sm font-medium">Download URL</p>
                                    <p className="text-sm text-muted-foreground">
                                        As long as no specific download URL has been created, the &ldquo;No data available for automatic
                                        download&rdquo; box will automatically be displayed on the landing page.
                                    </p>
                                    <Button
                                        ref={addDownloadButtonRef}
                                        type="button"
                                        variant="outline"
                                        className="w-full"
                                        onClick={() => {
                                            setDownloadInputOpen(true);
                                            requestAnimationFrame(() => downloadInputRef.current?.focus());
                                        }}
                                    >
                                        <Plus className="mr-2 size-4" />
                                        Add Download URL
                                    </Button>
                                </div>
                            )}
                            {supportsFtpUrl && !hasUsableImportedFiles && downloadInputOpen && (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <Label htmlFor="ftp-url">Download URL</Label>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            aria-label="Remove download URL"
                                            onClick={() => {
                                                setFtpUrl('');
                                                setPrimaryDownloadLabel('');
                                                setDownloadInputOpen(false);
                                                setDownloadUrlSuggestionsOpen(false);
                                                requestAnimationFrame(() => addDownloadButtonRef.current?.focus());
                                            }}
                                        >
                                            <X className="size-4" />
                                        </Button>
                                    </div>
                                    <div
                                        className="relative"
                                        onFocusCapture={openDownloadUrlSuggestions}
                                        onBlurCapture={(event) => {
                                            if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
                                                return;
                                            }

                                            setDownloadUrlSuggestionsOpen(false);
                                            setDownloadUrlSuggestionQuery('');
                                            setActiveDownloadUrlSuggestionIndex(null);
                                        }}
                                    >
                                        <Input
                                            ref={downloadInputRef}
                                            id="ftp-url"
                                            type="url"
                                            role="combobox"
                                            placeholder="https://example.org/download/..."
                                            value={ftpUrl}
                                            onChange={(e) => {
                                                setFtpUrl(e.target.value);
                                                setDownloadUrlSuggestionQuery(e.target.value);
                                                setActiveDownloadUrlSuggestionIndex(null);

                                                if (!downloadUrlSuggestionsOpen) {
                                                    setDownloadUrlSuggestionsOpen(true);
                                                }

                                                void loadDownloadUrlSuggestions();
                                            }}
                                            onKeyDown={(event) => {
                                                if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !downloadUrlSuggestionsOpen) {
                                                    setDownloadUrlSuggestionsOpen(true);
                                                    setActiveDownloadUrlSuggestionIndex(null);
                                                    void loadDownloadUrlSuggestions();
                                                }

                                                if (event.key === 'ArrowDown') {
                                                    event.preventDefault();
                                                    moveActiveDownloadUrlSuggestion('next');

                                                    return;
                                                }

                                                if (event.key === 'ArrowUp') {
                                                    event.preventDefault();
                                                    moveActiveDownloadUrlSuggestion('previous');

                                                    return;
                                                }

                                                if (event.key === 'Enter' && activeDownloadUrlSuggestion !== null) {
                                                    event.preventDefault();
                                                    applyDownloadUrlSuggestion(activeDownloadUrlSuggestion.value);

                                                    return;
                                                }

                                                if (event.key === 'Escape') {
                                                    setDownloadUrlSuggestionsOpen(false);
                                                    setDownloadUrlSuggestionQuery('');
                                                    setActiveDownloadUrlSuggestionIndex(null);
                                                }
                                            }}
                                            disabled={hasUsableImportedFiles}
                                            autoComplete="off"
                                            aria-activedescendant={activeDownloadUrlSuggestion?.id}
                                            aria-autocomplete="list"
                                            aria-expanded={shouldShowDownloadUrlSuggestions}
                                            aria-controls={shouldShowDownloadUrlSuggestions ? 'ftp-url-suggestions' : undefined}
                                            aria-haspopup="listbox"
                                        />

                                        {shouldShowDownloadUrlSuggestions && (
                                            <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md">
                                                <div id="ftp-url-suggestions" role="listbox" className="max-h-64 overflow-y-auto py-1">
                                                    {downloadUrlSuggestionsLoading ? (
                                                        <div className="px-3 py-2 text-sm text-muted-foreground" role="status">
                                                            Loading suggestions...
                                                        </div>
                                                    ) : !hasVisibleDownloadUrlSuggestions ? (
                                                        <div className="px-3 py-2 text-sm text-muted-foreground">No matching suggestions.</div>
                                                    ) : (
                                                        <>
                                                            {filteredDownloadUrlSuggestions.domains.length > 0 && (
                                                                <div className="p-1 text-foreground">
                                                                    <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                                                                        Suggested domains
                                                                    </div>
                                                                    {filteredDownloadUrlSuggestions.domains.map((suggestion, index) => {
                                                                        const suggestionId = `ftp-url-domain-suggestion-${index}`;
                                                                        const suggestionIndex = index;
                                                                        const isActive = activeDownloadUrlSuggestion?.id === suggestionId;

                                                                        return (
                                                                            <div
                                                                                key={`domain-${suggestion.value}`}
                                                                                id={suggestionId}
                                                                                role="option"
                                                                                aria-selected={isActive}
                                                                                className={cn(
                                                                                    'relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none',
                                                                                    isActive ? 'bg-accent text-accent-foreground' : 'text-foreground',
                                                                                )}
                                                                                onMouseDown={(event) => event.preventDefault()}
                                                                                onMouseEnter={() =>
                                                                                    setActiveDownloadUrlSuggestionIndex(suggestionIndex)
                                                                                }
                                                                                onClick={() => applyDownloadUrlSuggestion(suggestion.value)}
                                                                            >
                                                                                <span className="truncate">{suggestion.value}</span>
                                                                                <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                                                                                    {suggestion.usage_count}x
                                                                                </span>
                                                                            </div>
                                                                        );
                                                                    })}
                                                                </div>
                                                            )}

                                                            {filteredDownloadUrlSuggestions.urls.length > 0 && (
                                                                <div className="p-1 text-foreground">
                                                                    <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                                                                        Previously used full URLs
                                                                    </div>
                                                                    {filteredDownloadUrlSuggestions.urls.map((suggestion, index) => {
                                                                        const suggestionId = `ftp-url-full-suggestion-${index}`;
                                                                        const suggestionIndex = filteredDownloadUrlSuggestions.domains.length + index;
                                                                        const isActive = activeDownloadUrlSuggestion?.id === suggestionId;

                                                                        return (
                                                                            <div
                                                                                key={`url-${suggestion.value}`}
                                                                                id={suggestionId}
                                                                                role="option"
                                                                                aria-selected={isActive}
                                                                                className={cn(
                                                                                    'relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none',
                                                                                    isActive ? 'bg-accent text-accent-foreground' : 'text-foreground',
                                                                                )}
                                                                                onMouseDown={(event) => event.preventDefault()}
                                                                                onMouseEnter={() =>
                                                                                    setActiveDownloadUrlSuggestionIndex(suggestionIndex)
                                                                                }
                                                                                onClick={() => applyDownloadUrlSuggestion(suggestion.value)}
                                                                            >
                                                                                <span className="truncate">{suggestion.value}</span>
                                                                                <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                                                                                    {suggestion.usage_count}x
                                                                                </span>
                                                                            </div>
                                                                        );
                                                                    })}
                                                                </div>
                                                            )}
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                    {hasUsableImportedFiles ? (
                                        <p className="text-sm text-muted-foreground">
                                            This field is not used because imported download files are available below.
                                        </p>
                                    ) : (
                                        <p className="text-sm text-muted-foreground">
                                            Direct link to download the primary data files. Start typing or pick a suggested domain or full URL from
                                            existing landing pages.
                                        </p>
                                    )}

                                    {!hasUsableImportedFiles && (
                                        <div className="space-y-2">
                                            <Label htmlFor="primary-download-label">Button label</Label>
                                            <Input
                                                id="primary-download-label"
                                                type="text"
                                                maxLength={255}
                                                placeholder="Download data and description"
                                                value={primaryDownloadLabel}
                                                onChange={(event) => setPrimaryDownloadLabel(event.target.value)}
                                                disabled={ftpUrl.trim() === ''}
                                            />
                                            <p className="text-sm text-muted-foreground">
                                                Optional text for the primary download button. If left empty, “Download data and description” is
                                                shown.
                                            </p>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Imported download files (read-only URLs with editable labels) */}
                            {!isExternal && hasImportedFiles && (
                                <div className="space-y-2">
                                    <Label>Imported Download Files</Label>
                                    <div className="space-y-3 rounded-md border bg-muted/50 p-3">
                                        {importedDownloadFiles.map((file) => (
                                            <div key={file.id ?? file.url} className="space-y-1.5">
                                                <a
                                                    href={file.url}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="block truncate text-sm text-blue-600 hover:underline dark:text-blue-400"
                                                    title={file.url}
                                                >
                                                    {file.url}
                                                </a>
                                                <Label htmlFor={`imported-file-label-${file.id}`}>
                                                    Button label<span className="sr-only"> for {file.url}</span>
                                                </Label>
                                                <Input
                                                    id={`imported-file-label-${file.id}`}
                                                    type="text"
                                                    maxLength={255}
                                                    placeholder="Download data and description"
                                                    value={file.label ?? ''}
                                                    onChange={(event) =>
                                                        setFiles((current) =>
                                                            current.map((entry) =>
                                                                entry.id === file.id ? { ...entry, label: event.target.value } : entry,
                                                            ),
                                                        )
                                                    }
                                                />
                                            </div>
                                        ))}
                                    </div>
                                    <p className="text-sm text-muted-foreground">Labels can be edited. Imported target URLs remain read-only.</p>
                                </div>
                            )}

                            {/* Additional Links (only for GFZ templates, not external or IGSN) */}
                            {supportsLinks && (
                                <div className="space-y-3">
                                    <div className="space-y-1">
                                        <Label>Additional Links</Label>
                                        <p className="text-sm text-muted-foreground">
                                            Additional download links displayed below the main download link on the landing page (e.g., GitLab
                                            repository, project website)
                                        </p>
                                    </div>

                                    {links.length > 0 && (
                                        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                                            <SortableContext
                                                items={links.map((l) => l.id ?? l._clientId ?? `new-${l.position}`)}
                                                strategy={verticalListSortingStrategy}
                                            >
                                                <div className="space-y-2">
                                                    {links.map((link, index) => (
                                                        <SortableLinkItem
                                                            key={link.id ?? link._clientId ?? `new-${link.position}`}
                                                            link={link}
                                                            index={index}
                                                            onRemove={removeLink}
                                                            onUpdate={updateLink}
                                                        />
                                                    ))}
                                                </div>
                                            </SortableContext>
                                        </DndContext>
                                    )}

                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={addLink}
                                        disabled={links.length >= MAX_LINKS}
                                        className="w-full"
                                    >
                                        <Plus className="mr-2 size-4" />
                                        Add Link ({links.length}/{MAX_LINKS})
                                    </Button>
                                </div>
                            )}

                            {/* Unsaved Changes Warning */}
                            {hasUnsavedChanges && (
                                <div className="rounded-lg border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800 dark:border-yellow-800 dark:bg-yellow-950/30 dark:text-yellow-200">
                                    You have unsaved changes. Preview will show the new configuration.
                                </div>
                            )}

                            {/* Status Toggle */}
                            <div className="flex items-center justify-between rounded-lg border p-4">
                                <div className="space-y-0.5">
                                    <Label htmlFor="published" className="text-base">
                                        Publish Landing Page
                                    </Label>
                                    <p className="text-sm text-muted-foreground">
                                        {currentConfig?.status === 'published'
                                            ? 'This landing page is published. DOIs are persistent and must always resolve to a valid landing page.'
                                            : 'Make this landing page publicly accessible'}
                                    </p>
                                </div>
                                <Switch
                                    id="published"
                                    checked={isPublished}
                                    onCheckedChange={setIsPublished}
                                    disabled={currentConfig?.status === 'published'}
                                />
                            </div>

                            {/* Preview URL (if draft exists) */}
                            {currentConfig && currentConfig.status === 'draft' && previewUrl && (
                                <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-950/30">
                                    <Label className="text-blue-900 dark:text-blue-100">Preview URL (Draft Mode)</Label>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Input readOnly value={previewUrl} className="min-w-32 flex-1 bg-white font-mono text-xs dark:bg-gray-950" />
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="outline"
                                            onClick={() => copyToClipboard(previewUrl, 'Preview URL')}
                                            title="Copy preview URL"
                                        >
                                            <Copy className="size-4" />
                                        </Button>
                                        {currentConfig.review_status && (
                                            <div className="flex items-center gap-2">
                                                <Switch
                                                    id="resource-in-review"
                                                    aria-describedby="resource-in-review-help"
                                                    checked={
                                                        currentConfig.review_status.manual || currentConfig.review_status.public_status === 'review'
                                                    }
                                                    disabled={isSavingReview || currentConfig.review_status.disabled_reason !== null}
                                                    onCheckedChange={handleReviewStatusChange}
                                                />
                                                <Label htmlFor="resource-in-review">Resource in review</Label>
                                            </div>
                                        )}
                                    </div>
                                    {currentConfig.review_status && (
                                        <p id="resource-in-review-help" className="text-xs text-blue-700 dark:text-blue-300" aria-live="polite">
                                            {isSavingReview
                                                ? 'Saving review status…'
                                                : (currentConfig.review_status.disabled_reason ??
                                                  (currentConfig.review_status.manual && currentConfig.review_status.public_status === 'draft'
                                                      ? 'Review resumes when the required fields are complete. You can turn it off here.'
                                                      : 'Saves immediately without sending email.'))}
                                        </p>
                                    )}
                                    <p className="text-xs text-blue-700 dark:text-blue-300">
                                        Share this URL with authors for review (requires preview token)
                                    </p>
                                </div>
                            )}

                            {/* Public URL (only if actually published in database) */}
                            {currentConfig && currentConfig.status === 'published' && currentConfig.public_url && (
                                <div className="space-y-2 rounded-lg border border-green-200 bg-green-50 p-4 dark:border-green-800 dark:bg-green-950/30">
                                    <Label className="text-green-900 dark:text-green-100">Public URL</Label>
                                    <div className="flex gap-2">
                                        <Input readOnly value={currentConfig.public_url} className="bg-white font-mono text-xs dark:bg-gray-950" />
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="outline"
                                            onClick={() => copyToClipboard(currentConfig.public_url, 'Public URL')}
                                            title="Copy public URL"
                                        >
                                            <Copy className="size-4" />
                                        </Button>
                                    </div>
                                    <p className="text-xs text-green-700 dark:text-green-300">This landing page is publicly accessible</p>
                                </div>
                            )}
                        </fieldset>
                        {context === 'resource-list' &&
                            !isPhysicalObject &&
                            (resource.doi || currentConfig?.is_tombstone) &&
                            auth.user?.role &&
                            (auth.user.role !== 'beginner' || currentConfig?.is_tombstone) && (
                                <TombstoneLandingPageControls
                                    key={`${resource.id}:${resource.doi ?? ''}`}
                                    resourceId={resource.id}
                                    revision={currentConfig?.tombstone_revision ?? 0}
                                    onDirtyChange={setTombstoneDirty}
                                    onBusyChange={setTombstoneBusy}
                                    onSaved={(page) => {
                                        clearPersistedDraftState();
                                        applyConfigState(page);
                                        onSuccess?.(page);
                                    }}
                                />
                            )}
                    </div>
                )}

                <DialogFooter data-testid="setup-lp-modal-footer" className="shrink-0 flex-wrap gap-2 border-t px-6 py-4">
                    <ResourceFeedbackButton resourceId={resource.id} disabled={isSaving || isSavingReview || tombstoneBusy} />
                    {/* Only show Remove Preview for draft landing pages.
                        Published landing pages cannot be removed because DOIs are persistent. */}
                    {canDeleteLandingPages && currentConfig && currentConfig.status === 'draft' && (
                        <Button
                            type="button"
                            variant="destructive"
                            onClick={handleRemovePreview}
                            disabled={isSaving || isSavingReview}
                            className="mr-auto"
                        >
                            Remove Preview
                        </Button>
                    )}

                    <Button type="button" variant="outline" onClick={openPreview} disabled={isLoading || tombstoneBusy}>
                        <Eye className="mr-2 size-4" />
                        Preview
                    </Button>

                    <Button type="button" variant="secondary" onClick={onClose} disabled={isSaving || isSavingReview || tombstoneBusy}>
                        Cancel
                    </Button>

                    <Button
                        type="button"
                        onClick={handleSave}
                        disabled={isSaving || isSavingReview || isLoading || tombstoneBusy || currentConfig?.is_tombstone === true}
                    >
                        {isSaving
                            ? 'Saving...'
                            : currentConfig
                              ? currentConfig.status === 'draft' && isPublished
                                  ? 'Publish'
                                  : 'Update'
                              : isPublished
                                ? 'Create & Publish'
                                : 'Create Preview'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
