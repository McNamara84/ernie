import { Head, router, usePage } from '@inertiajs/react';
import axios, { isAxiosError } from 'axios';
import { Copy, ImagePlus, LayoutTemplate, Pencil, Plus, Trash2 } from 'lucide-react';
import { type ChangeEvent, useRef, useState } from 'react';
import { toast } from 'sonner';

import { HeaderLogoPreview } from '@/components/landing-pages/header-logo-preview';
import { CommunityAssignmentField, TemplateEditorDialog } from '@/components/landing-pages/template-editor-dialog';
import { TemplateUsageList } from '@/components/landing-pages/template-usage-list';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingButton } from '@/components/ui/loading-button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import AppLayout from '@/layouts/app-layout';
import {
    IGSN_SECTION_LABELS,
    normalizeIgsnColumnOrders,
    normalizeResourceColumnOrders,
    SECTION_LABELS,
} from '@/pages/LandingPages/lib/section-catalog';
import { type BreadcrumbItem, type SharedData } from '@/types';
import type {
    IgsnSection,
    LandingPageTemplateCommunity,
    LandingPageTemplateConfig,
    LandingPageTemplateUsage,
    LandingPageTypeOption,
    ResourceSection,
} from '@/types/landing-page';

export { moveIgsnSection, moveResourceSection, moveTemplateSection } from '@/components/landing-pages/template-editor-dialog';

const breadcrumbs: BreadcrumbItem[] = [{ title: 'Landing Pages', href: '/landing-pages' }];
const DISPLAY_LIMIT_DEFAULT = 50;
const logoFileSizeFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

interface LogoUploadConstraints {
    minWidth: number;
    minHeight: number;
    recommendedWidth: number;
    recommendedHeight: number;
    maxWidth: number;
    maxHeight: number;
    aspectRatio: string;
    aspectRatioValue: number;
    maxSizeKb: number;
    formats: string[];
}

interface PageProps extends SharedData {
    templates: LandingPageTemplateConfig[];
    communities: LandingPageTemplateCommunity[];
    dateTypes: LandingPageTypeOption[];
    relationTypes: LandingPageTypeOption[];
    logoUploadConstraints: LogoUploadConstraints;
    [key: string]: unknown;
}

function withUsageCounts(template: LandingPageTemplateConfig, usage: LandingPageTemplateUsage): LandingPageTemplateConfig {
    return {
        ...template,
        landing_pages_count: usage.total,
        communities: usage.communities,
        communities_count: usage.communities.length,
    };
}

function summaryTitle(template: LandingPageTemplateConfig, key: IgsnSection | ResourceSection) {
    const label = template.template_type === 'igsn' ? IGSN_SECTION_LABELS[key as IgsnSection] : SECTION_LABELS[key];
    return key === 'version_notice' || template.is_default ? label : (template.card_titles?.[key] ?? label);
}

export default function LandingPageTemplatesPage() {
    const { templates, communities, logoUploadConstraints, dateTypes = [], relationTypes = [] } = usePage<PageProps>().props;
    const maxLogoSizeMb = logoFileSizeFormatter.format(logoUploadConstraints.maxSizeKb / 1024);

    // Clone dialog
    const [cloneOpen, setCloneOpen] = useState(false);
    const [cloneName, setCloneName] = useState('');
    const [cloneType, setCloneType] = useState<'resource' | 'igsn'>('resource');
    const [cloneCommunityIds, setCloneCommunityIds] = useState<number[]>([]);
    const [cloning, setCloning] = useState(false);

    // Edit dialog
    const [editTemplate, openEdit] = useState<LandingPageTemplateConfig | null>(null);

    // Delete dialog
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleteTemplate, setDeleteTemplate] = useState<LandingPageTemplateConfig | null>(null);
    const [deleteUsage, setDeleteUsage] = useState<LandingPageTemplateUsage | null>(null);
    // Counts every opening and closing of the delete dialog, so a usage response
    // that arrives after the dialog was closed or reopened can be discarded.
    const deleteDialogSessionRef = useRef(0);
    const [deleting, setDeleting] = useState(false);

    // Logo upload
    const [uploadingLogo, setUploadingLogo] = useState<number | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [logoTargetId, setLogoTargetId] = useState<number | null>(null);

    // --- Clone ---
    const openClone = (templateType: 'resource' | 'igsn' = 'resource') => {
        setCloneType(templateType);
        setCloneName('');
        setCloneCommunityIds([]);
        setCloneOpen(true);
    };

    const handleClone = async () => {
        if (!cloneName.trim()) return;
        setCloning(true);
        try {
            await axios.post('/landing-pages', {
                name: cloneName.trim(),
                template_type: cloneType,
                community_ids: cloneCommunityIds,
            });
            toast.success('Template cloned successfully');
            setCloneOpen(false);
            setCloneName('');
            router.reload({ only: ['templates', 'communities'] });
        } catch (error) {
            if (isAxiosError(error) && error.response?.data?.errors) {
                const errors = error.response.data.errors;
                toast.error(Object.values(errors).flat().join(', '));
            } else {
                toast.error('Failed to clone template');
            }
        } finally {
            setCloning(false);
        }
    };

    // --- Delete ---
    const handleDelete = async () => {
        if (!deleteTemplate) return;
        const template = deleteTemplate;
        // Captured before the request: the dialog may be closed or reopened, even for the
        // same template, while it runs. Only the dialog that sent it may be changed.
        const dialogSession = deleteDialogSessionRef.current;
        const isSameDialog = () => deleteDialogSessionRef.current === dialogSession;

        setDeleting(true);
        try {
            await axios.delete(`/landing-pages/${template.id}`);
            toast.success('Template deleted successfully');
            router.reload({ only: ['templates'] });
            if (isSameDialog()) {
                setDeleteOpen(false);
                setDeleteTemplate(null);
            }
        } catch (error) {
            if (isAxiosError(error) && error.response?.data?.message) {
                toast.error(error.response.data.message);
            } else {
                toast.error('Failed to delete template');
            }

            const usageUrl: unknown = isAxiosError(error) && error.response?.status === 422 ? error.response.data?.usage_url : undefined;
            if (typeof usageUrl === 'string') {
                // The counts shown when the dialog opened were stale: keep the dialog open
                // and show what blocks the deletion, as reported by the server.
                await showBlockingUsage(template, usageUrl, isSameDialog);
            } else if (isSameDialog()) {
                setDeleteOpen(false);
            }
        } finally {
            setDeleting(false);
        }
    };

    const showBlockingUsage = async (template: LandingPageTemplateConfig, usageUrl: string, isSameDialog: () => boolean) => {
        router.reload({ only: ['templates'] });
        if (!isSameDialog()) return;

        let usage: LandingPageTemplateUsage | null;
        try {
            usage = (await axios.get<LandingPageTemplateUsage>(usageUrl)).data;
        } catch {
            usage = null;
        }

        if (!isSameDialog()) return;

        if (usage === null) {
            setDeleteOpen(false);
            return;
        }

        setDeleteUsage(usage);
        setDeleteTemplate(withUsageCounts(template, usage));
    };

    // --- Logo Upload ---
    const triggerLogoUpload = (templateId: number) => {
        setLogoTargetId(templateId);
        fileInputRef.current?.click();
    };

    const handleLogoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !logoTargetId) return;

        // Reset file input
        e.target.value = '';

        setUploadingLogo(logoTargetId);
        try {
            const formData = new FormData();
            formData.append('logo', file);
            await axios.post(`/landing-pages/${logoTargetId}/logo`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            });
            toast.success('Logo uploaded successfully');
            router.reload({ only: ['templates'] });
        } catch (error) {
            if (isAxiosError(error) && error.response?.data?.errors?.logo) {
                toast.error(error.response.data.errors.logo[0]);
            } else {
                toast.error('Failed to upload logo');
            }
        } finally {
            setUploadingLogo(null);
            setLogoTargetId(null);
        }
    };

    const handleDeleteLogo = async (templateId: number) => {
        try {
            await axios.delete(`/landing-pages/${templateId}/logo`);
            toast.success('Logo removed');
            router.reload({ only: ['templates'] });
        } catch {
            toast.error('Failed to remove logo');
        }
    };

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title="Landing Pages" />

            {/* Hidden file input for logo upload */}
            <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleLogoFileChange} />

            <div className="mx-auto max-w-5xl space-y-6 p-6">
                {/* Page Header */}
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight">Landing Pages</h1>
                        <p className="text-muted-foreground">
                            Manage custom templates for resource and IGSN landing pages. Start from a built-in copy template and customize section
                            order and logo.
                        </p>
                        <p data-testid="landing-page-logo-size-hint" className="mt-2 text-sm text-muted-foreground">
                            New and replacement header logos: use a {logoUploadConstraints.aspectRatio} image. Recommended:{' '}
                            {logoUploadConstraints.recommendedWidth} × {logoUploadConstraints.recommendedHeight} px. Accepted range:{' '}
                            {logoUploadConstraints.minWidth} × {logoUploadConstraints.minHeight} to {logoUploadConstraints.maxWidth} ×{' '}
                            {logoUploadConstraints.maxHeight} px. {logoUploadConstraints.formats.join(', ')}, max. {maxLogoSizeMb} MB. Existing logos
                            remain supported until replaced.
                        </p>
                    </div>
                    <Button onClick={() => openClone('resource')}>
                        <Plus className="mr-2 size-4" />
                        New Template
                    </Button>
                </div>

                <Separator />

                {/* Template Cards */}
                <div className="grid gap-4 md:grid-cols-2">
                    {templates.map((tmpl) => (
                        <Card key={tmpl.id} className={tmpl.is_default ? 'border-primary/30 bg-muted/20' : ''}>
                            <CardHeader className="pb-3">
                                <div className="flex items-start justify-between">
                                    <div className="flex items-center gap-2">
                                        <LayoutTemplate className="size-5 text-muted-foreground" />
                                        <div>
                                            <CardTitle className="text-base">{tmpl.name}</CardTitle>
                                            <CardDescription className="text-xs">
                                                {tmpl.is_default ? 'Built-in copy template' : `Created by ${tmpl.creator?.name ?? 'Unknown'}`}
                                            </CardDescription>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1">
                                        {tmpl.is_default && (
                                            <Badge variant="secondary" className="text-xs">
                                                Copy template
                                            </Badge>
                                        )}
                                        <Badge variant="outline" className="text-xs">
                                            {tmpl.template_type === 'igsn' ? 'IGSN' : 'Resource'}
                                        </Badge>
                                        {(tmpl.landing_pages_count ?? 0) > 0 && (
                                            <Badge variant="outline" className="text-xs">
                                                {tmpl.landing_pages_count} {tmpl.landing_pages_count === 1 ? 'page' : 'pages'}
                                            </Badge>
                                        )}
                                        {(tmpl.communities_count ?? 0) > 0 && (
                                            <Badge variant="outline" className="text-xs">
                                                {tmpl.communities_count} {tmpl.communities_count === 1 ? 'community' : 'communities'}
                                            </Badge>
                                        )}
                                    </div>
                                </div>
                            </CardHeader>

                            <CardContent className="space-y-3">
                                {/* Logo Preview */}
                                {tmpl.logo_url && (
                                    <HeaderLogoPreview
                                        src={tmpl.logo_url}
                                        alt={`${tmpl.name} logo`}
                                        filename={tmpl.logo_filename}
                                        expectedAspectRatio={logoUploadConstraints.aspectRatioValue}
                                        expectedAspectRatioLabel={logoUploadConstraints.aspectRatio}
                                        onRemove={tmpl.is_default ? undefined : () => handleDeleteLogo(tmpl.id)}
                                    />
                                )}

                                <div className="grid grid-cols-3 gap-2 rounded-md border bg-muted/20 p-2 text-xs">
                                    <div>
                                        <span className="block font-medium text-foreground">Creators shown</span>
                                        <span className="text-muted-foreground">{tmpl.creator_display_limit ?? DISPLAY_LIMIT_DEFAULT}</span>
                                    </div>
                                    <div>
                                        <span className="block font-medium text-foreground">Contributors shown</span>
                                        <span className="text-muted-foreground">{tmpl.contributor_display_limit ?? DISPLAY_LIMIT_DEFAULT}</span>
                                    </div>
                                    <div>
                                        <span className="block font-medium text-foreground">Citation authors</span>
                                        <span className="text-muted-foreground">{tmpl.citation_author_display_limit ?? DISPLAY_LIMIT_DEFAULT}</span>
                                    </div>
                                </div>

                                {(tmpl.communities?.length ?? 0) > 0 && (
                                    <div className="rounded-md border bg-muted/20 p-2 text-xs">
                                        <span className="font-medium text-foreground">Assigned communities:</span>
                                        <ul className="mt-1 list-inside list-disc text-muted-foreground">
                                            {tmpl.communities?.map((community) => (
                                                <li key={community.id}>{community.name}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {/* Section Order Summary */}
                                <div
                                    className={`grid gap-2 text-xs text-muted-foreground ${tmpl.template_type === 'igsn' ? 'grid-cols-3' : 'grid-cols-2'}`}
                                >
                                    <div>
                                        <span className="font-medium text-foreground">Left Column:</span>
                                        <ol className="mt-0.5 list-inside list-decimal space-y-0.5">
                                            {(tmpl.template_type === 'igsn'
                                                ? normalizeIgsnColumnOrders(tmpl.left_column_order, tmpl.right_column_order, tmpl.hidden_sections)
                                                      .left
                                                : normalizeResourceColumnOrders(tmpl.left_column_order, tmpl.right_column_order, tmpl.hidden_sections)
                                                      .left
                                            ).map((key) => (
                                                <li key={key} className="wrap-anywhere">
                                                    {summaryTitle(tmpl, key)}
                                                </li>
                                            ))}
                                        </ol>
                                    </div>
                                    <div>
                                        <span className="font-medium text-foreground">Right Column:</span>
                                        <ol className="mt-0.5 list-inside list-decimal space-y-0.5">
                                            {(tmpl.template_type === 'igsn'
                                                ? normalizeIgsnColumnOrders(tmpl.left_column_order, tmpl.right_column_order, tmpl.hidden_sections)
                                                      .right
                                                : normalizeResourceColumnOrders(tmpl.left_column_order, tmpl.right_column_order, tmpl.hidden_sections)
                                                      .right
                                            ).map((key) => (
                                                <li key={key} className="wrap-anywhere">
                                                    {summaryTitle(tmpl, key)}
                                                </li>
                                            ))}
                                        </ol>
                                    </div>
                                    <div>
                                        <span className="font-medium text-foreground">Hidden:</span>
                                        <ol className="mt-0.5 list-inside list-decimal space-y-0.5">
                                            {(tmpl.template_type === 'igsn' ? normalizeIgsnColumnOrders : normalizeResourceColumnOrders)(
                                                tmpl.left_column_order,
                                                tmpl.right_column_order,
                                                tmpl.hidden_sections,
                                            ).hidden.map((key) => (
                                                <li key={key} className="wrap-anywhere">
                                                    {summaryTitle(tmpl, key)}
                                                </li>
                                            ))}
                                        </ol>
                                    </div>
                                </div>

                                {/* Actions */}
                                {tmpl.is_default ? (
                                    <div className="flex items-center gap-2 pt-1">
                                        <Button variant="outline" size="sm" onClick={() => openClone(tmpl.template_type)}>
                                            <Copy className="mr-1.5 size-3.5" />
                                            Clone this template
                                        </Button>
                                        <Button variant="outline" size="sm" onClick={() => openEdit(tmpl)}>
                                            <Pencil className="mr-1.5 size-3.5" />
                                            Limits
                                        </Button>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-2 pt-1">
                                        <Button variant="outline" size="sm" onClick={() => openEdit(tmpl)}>
                                            <Pencil className="mr-1.5 size-3.5" />
                                            Edit
                                        </Button>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => triggerLogoUpload(tmpl.id)}
                                            disabled={uploadingLogo === tmpl.id}
                                        >
                                            <ImagePlus className="mr-1.5 size-3.5" />
                                            {tmpl.logo_url ? 'Replace Logo' : 'Upload Logo'}
                                        </Button>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="ml-auto text-destructive hover:text-destructive"
                                            onClick={() => {
                                                deleteDialogSessionRef.current += 1;
                                                setDeleteTemplate(tmpl);
                                                setDeleteUsage(null);
                                                setDeleteOpen(true);
                                            }}
                                        >
                                            <Trash2 className="mr-1.5 size-3.5" />
                                            Delete
                                        </Button>
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    ))}
                </div>

                {templates.length === 0 && (
                    <div className="py-12 text-center text-muted-foreground">
                        <LayoutTemplate className="mx-auto mb-4 size-12 opacity-50" />
                        <p>No templates found. Create one to get started.</p>
                    </div>
                )}
            </div>

            {/* Clone Dialog */}
            <Dialog open={cloneOpen} onOpenChange={setCloneOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                            <Copy className="size-5" />
                            Clone Copy Template
                        </DialogTitle>
                        <DialogDescription>
                            Create a new template based on the selected copy template type (resource or IGSN). You can customize the section order and
                            logo afterwards.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-2">
                        <div className="space-y-2">
                            <Label htmlFor="clone-type">Template Type</Label>
                            <Select
                                value={cloneType}
                                onValueChange={(value) => {
                                    setCloneType(value as 'resource' | 'igsn');
                                    setCloneCommunityIds([]);
                                }}
                            >
                                <SelectTrigger id="clone-type">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="resource">Resource (DOI) — Templates Resources</SelectItem>
                                    <SelectItem value="igsn">IGSN — Templates IGSN</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="clone-name">Template Name</Label>
                            <Input
                                id="clone-name"
                                placeholder="e.g. GFZ Geophysics Template"
                                value={cloneName}
                                onChange={(e) => setCloneName(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && handleClone()}
                                autoFocus
                            />
                        </div>
                        <CommunityAssignmentField
                            options={communities}
                            selected={cloneCommunityIds}
                            onChange={setCloneCommunityIds}
                            currentTemplateId={null}
                            isCopyTemplate={false}
                            templateType={cloneType}
                        />
                    </div>

                    <DialogFooter className="gap-2">
                        <Button variant="outline" onClick={() => setCloneOpen(false)}>
                            Cancel
                        </Button>
                        <LoadingButton loading={cloning} disabled={!cloneName.trim()} onClick={handleClone}>
                            Clone Template
                        </LoadingButton>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {editTemplate && (
                <TemplateEditorDialog
                    template={editTemplate}
                    communities={communities}
                    dateTypes={dateTypes}
                    relationTypes={relationTypes}
                    onClose={() => openEdit(null)}
                />
            )}

            {/* Delete Confirmation */}
            <AlertDialog
                open={deleteOpen}
                onOpenChange={(open) => {
                    deleteDialogSessionRef.current += 1;
                    setDeleteOpen(open);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete Template</AlertDialogTitle>
                        <AlertDialogDescription>
                            Are you sure you want to delete &ldquo;{deleteTemplate?.name}&rdquo;?
                            {(deleteTemplate?.landing_pages_count ?? 0) > 0 && (
                                <span className="mt-2 block font-medium text-destructive">
                                    This template is currently used by {deleteTemplate?.landing_pages_count} landing page(s) and cannot be deleted.
                                    Please reassign those pages to a different template first.
                                </span>
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {deleteTemplate && (
                        <TemplateUsageList
                            key={`${deleteTemplate.id}-${deleteUsage ? 'server' : 'props'}`}
                            template={deleteTemplate}
                            initialUsage={deleteUsage}
                            // Counts on the cards can be stale in both directions: the loaded usage decides
                            // whether the template is still in use and whether Delete is enabled.
                            onUsageLoaded={(usage) => setDeleteTemplate(withUsageCounts(deleteTemplate, usage))}
                        />
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={(event) => {
                                // Keep the dialog open until the request settles so a rejection can show its usage list.
                                event.preventDefault();
                                void handleDelete();
                            }}
                            disabled={deleting || (deleteTemplate?.landing_pages_count ?? 0) > 0 || (deleteTemplate?.communities_count ?? 0) > 0}
                        >
                            {deleting ? 'Deleting...' : 'Delete'}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </AppLayout>
    );
}
