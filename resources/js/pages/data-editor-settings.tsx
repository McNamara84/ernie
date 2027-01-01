import { Head, useForm } from '@inertiajs/react';
import { ChevronDown, ChevronRight, Database, Globe, Pencil, Trash2 } from 'lucide-react';
import { Fragment, useState } from 'react';
import { toast } from 'sonner';

import { type ContributorRoleRow, ContributorRolesCard } from '@/components/settings/contributor-roles-card';
import { DownloadUrlSuggestions } from '@/components/settings/download-url-suggestions';
import { EditorSettingsSaveBar } from '@/components/settings/editor-settings-save-bar';
import { EditorSettingsAccordion, EditorSettingsSection } from '@/components/settings/editor-settings-section';
import { LicenseResourceTypePopover } from '@/components/settings/license-resource-type-popover';
import { MissingThesauriAlert } from '@/components/settings/missing-thesauri-alert';
import { type PidSettingData, PidSettingsCard } from '@/components/settings/pid-settings-card';
import { pluralizedCount, SettingsSectionSummary } from '@/components/settings/settings-section-summary';
import { ThesaurusCard, type ThesaurusData } from '@/components/settings/thesaurus-card';
import { ThesaurusReviewStatus } from '@/components/settings/thesaurus-review-status';
import { TruncatedLicenseIdentifier } from '@/components/settings/truncated-license-identifier';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingButton } from '@/components/ui/loading-button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import AppLayout from '@/layouts/app-layout';
import { apiErrorBody, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { getSelectAllState } from '@/lib/select-all';
import { dataEditorSettings } from '@/routes';
import { type BreadcrumbItem } from '@/types';
import type { LandingPageDownloadUrlSuggestionItem } from '@/types/landing-page';
import type { ThesaurusReviewReminder } from '@/types/thesaurus-review';

interface ResourceTypeRow {
    id: number;
    name: string;
    active: boolean;
    elmo_active: boolean;
    elmo_msl_active?: boolean;
}

interface TitleTypeRow {
    id: number;
    name: string;
    slug: string;
    active: boolean;
    elmo_active: boolean;
    elmo_msl_active?: boolean;
}

interface LicenseRow {
    id: number;
    identifier: string;
    name: string;
    active: boolean;
    elmo_active: boolean;
    elmo_msl_active?: boolean;
    excluded_resource_type_ids: number[];
    elmo_excluded_resource_type_ids?: number[];
    elmo_msl_excluded_resource_type_ids?: number[];
}

interface LanguageRow {
    id: number;
    code: string;
    name: string;
    active: boolean;
    elmo_active: boolean;
    elmo_msl_active?: boolean;
}

interface DateTypeRow {
    id: number;
    name: string;
    slug: string;
    description: string | null;
    active: boolean;
    elmo_active?: boolean;
    elmo_msl_active?: boolean;
}

interface DescriptionTypeRow {
    id: number;
    name: string;
    slug: string;
    active: boolean;
    elmo_active: boolean;
    elmo_msl_active?: boolean;
}

interface LandingPageDomainRow {
    id: number;
    domain: string;
}

interface CommunityRow {
    id: number;
    name: string;
    resources_count: number;
}

interface RelationTypeRow {
    id: number;
    name: string;
    slug: string;
    active: boolean;
    elmo_active: boolean;
    elmo_msl_active?: boolean;
}

interface IdentifierTypePatternRow {
    id: number;
    type: 'validation' | 'detection';
    pattern: string;
    is_active: boolean;
    priority: number;
}

interface IdentifierTypeRow {
    id: number;
    name: string;
    slug: string;
    active: boolean;
    elmo_active: boolean;
    elmo_msl_active?: boolean;
    patterns: IdentifierTypePatternRow[];
}

interface EditorSettingsProps {
    downloadUrlSuggestions?: LandingPageDownloadUrlSuggestionItem[];
    downloadUrlSuggestionOrder?: string[];
    resourceTypes: ResourceTypeRow[];
    titleTypes: TitleTypeRow[];
    licenses: LicenseRow[];
    languages: LanguageRow[];
    dateTypes: DateTypeRow[];
    descriptionTypes: DescriptionTypeRow[];
    thesauri: ThesaurusData[];
    thesaurusReviewReminder?: ThesaurusReviewReminder;
    focusSection?: 'thesauri' | null;
    pidSettings: PidSettingData[];
    landingPageDomains: LandingPageDomainRow[];
    contributorPersonRoles: ContributorRoleRow[];
    contributorInstitutionRoles: ContributorRoleRow[];
    contributorBothRoles: ContributorRoleRow[];
    relationTypes: RelationTypeRow[];
    identifierTypes: IdentifierTypeRow[];
    communities: CommunityRow[];
}

const breadcrumbs: BreadcrumbItem[] = [{ title: 'Data Editor Settings', href: dataEditorSettings().url }];

/** The validation message for one field, or else what the server or the fallback says. */
function fieldErrorMessage(error: unknown, field: string, fallback: string): string {
    return apiErrorBody<{ errors: Record<string, string[]> }>(error)?.errors?.[field]?.[0] ?? apiErrorMessage(error, fallback);
}

export default function EditorSettings({
    downloadUrlSuggestions = [],
    downloadUrlSuggestionOrder = [],
    resourceTypes,
    titleTypes,
    licenses,
    languages,
    dateTypes,
    descriptionTypes,
    thesauri,
    thesaurusReviewReminder,
    focusSection = null,
    pidSettings,
    landingPageDomains,
    contributorPersonRoles,
    contributorInstitutionRoles,
    contributorBothRoles,
    relationTypes,
    identifierTypes,
    communities: initialCommunities,
}: EditorSettingsProps) {
    // Landing page domains - managed separately via API (not part of main form)
    const [domains, setDomains] = useState<LandingPageDomainRow[]>(landingPageDomains);
    const [newDomain, setNewDomain] = useState('');
    const [isAddingDomain, setIsAddingDomain] = useState(false);
    const [expandedIdentifierTypes, setExpandedIdentifierTypes] = useState<Set<number>>(new Set());
    const [openSections, setOpenSections] = useState<string[]>(focusSection === 'thesauri' ? ['thesauri'] : []);
    // Downloads and version changes on the Thesauri card do not reload the page props.
    const [changedThesaurusExists, setChangedThesaurusExists] = useState<Record<string, boolean>>({});
    const [savedDownloadUrlSuggestionOrder, setSavedDownloadUrlSuggestionOrder] = useState(downloadUrlSuggestionOrder);

    // Community management - managed separately via API
    const [communities, setCommunities] = useState<CommunityRow[]>(initialCommunities);
    const [newCommunity, setNewCommunity] = useState('');
    const [isAddingCommunity, setIsAddingCommunity] = useState(false);
    const [editingCommunityId, setEditingCommunityId] = useState<number | null>(null);
    const [communityNameDraft, setCommunityNameDraft] = useState('');
    const [communityRenameError, setCommunityRenameError] = useState('');
    const [isRenamingCommunity, setIsRenamingCommunity] = useState(false);

    const handleAddDomain = async () => {
        if (!newDomain.trim()) return;

        setIsAddingDomain(true);
        try {
            const { domain, message } = await apiRequest<{ domain: LandingPageDomainRow; message: string }>('/api/landing-page-domains', {
                method: 'POST',
                body: {
                    domain: newDomain.trim(),
                },
            });
            setDomains((prev) => [...prev, domain].sort((a, b) => a.domain.localeCompare(b.domain)));
            setNewDomain('');
            toast.success(message);
        } catch (error) {
            toast.error(fieldErrorMessage(error, 'domain', 'Failed to add domain'));
        } finally {
            setIsAddingDomain(false);
        }
    };

    const handleDeleteDomain = async (domainId: number) => {
        if (!confirm('Are you sure you want to delete this domain? It cannot be deleted if it is used by any landing page.')) return;

        try {
            const { message } = await apiRequest<{ message: string }>(`/api/landing-page-domains/${domainId}`, { method: 'DELETE' });
            setDomains((prev) => prev.filter((d) => d.id !== domainId));
            toast.success(message);
        } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to delete domain'));
        }
    };

    const handleAddCommunity = async () => {
        if (!newCommunity.trim()) return;

        setIsAddingCommunity(true);
        try {
            const { community, message } = await apiRequest<{ community: CommunityRow; message: string }>('/api/communities', {
                method: 'POST',
                body: {
                    name: newCommunity.trim(),
                },
            });
            setCommunities((prev) => [...prev, community].sort((a, b) => a.name.localeCompare(b.name)));
            setNewCommunity('');
            toast.success(message);
        } catch (error) {
            toast.error(fieldErrorMessage(error, 'name', 'Failed to add community'));
        } finally {
            setIsAddingCommunity(false);
        }
    };

    const handleDeleteCommunity = async (communityId: number) => {
        if (!confirm('Are you sure you want to delete this community? It cannot be deleted if it is assigned to any resource.')) return;

        try {
            const { message } = await apiRequest<{ message: string }>(`/api/communities/${communityId}`, { method: 'DELETE' });
            setCommunities((prev) => prev.filter((d) => d.id !== communityId));
            toast.success(message);
        } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to delete community'));
        }
    };

    const cancelCommunityRename = () => {
        setEditingCommunityId(null);
        setCommunityNameDraft('');
        setCommunityRenameError('');
    };

    const handleRenameCommunity = async (community: CommunityRow) => {
        const name = communityNameDraft.trim();
        if (name === community.name) {
            cancelCommunityRename();
            return;
        }
        if (!name || Array.from(name).length > 255) {
            setCommunityRenameError(name ? 'Community names must be at most 255 characters.' : 'Enter a community name.');
            return;
        }

        setIsRenamingCommunity(true);
        setCommunityRenameError('');
        try {
            const { community: renamed, message } = await apiRequest<{ community: CommunityRow; message: string }>(
                `/api/communities/${community.id}`,
                {
                    method: 'PATCH',
                    body: { name },
                },
            );
            setCommunities((previous) =>
                previous.map((item) => (item.id === community.id ? renamed : item)).sort((a, b) => a.name.localeCompare(b.name)),
            );
            cancelCommunityRename();
            toast.success(message);
        } catch (error) {
            setCommunityRenameError(fieldErrorMessage(error, 'name', 'Failed to rename community'));
        } finally {
            setIsRenamingCommunity(false);
        }
    };

    const { data, setData, setDefaults, transform, post, processing, isDirty, recentlySuccessful, errors } = useForm({
        downloadUrlSuggestionOrder,
        resourceTypes: resourceTypes.map((r) => ({
            id: r.id,
            name: r.name,
            active: r.active,
            elmo_active: r.elmo_active,
            elmo_msl_active: r.elmo_msl_active ?? false,
        })),
        titleTypes: titleTypes.map((t) => ({
            id: t.id,
            name: t.name,
            slug: t.slug,
            active: t.active,
            elmo_active: t.elmo_active,
            elmo_msl_active: t.elmo_msl_active ?? false,
        })),
        licenses: licenses.map((l) => ({
            id: l.id,
            identifier: l.identifier,
            name: l.name,
            active: l.active,
            elmo_active: l.elmo_active,
            elmo_msl_active: l.elmo_msl_active ?? false,
            excluded_resource_type_ids: l.excluded_resource_type_ids,
            elmo_excluded_resource_type_ids: l.elmo_excluded_resource_type_ids ?? [],
            elmo_msl_excluded_resource_type_ids: l.elmo_msl_excluded_resource_type_ids ?? [],
        })),
        languages: languages.map((l) => ({
            id: l.id,
            code: l.code,
            name: l.name,
            active: l.active,
            elmo_active: l.elmo_active,
            elmo_msl_active: l.elmo_msl_active ?? false,
        })),
        dateTypes: dateTypes.map((d) => ({
            id: d.id,
            name: d.name,
            slug: d.slug,
            description: d.description,
            active: d.active,
            elmo_active: d.elmo_active ?? false,
            elmo_msl_active: d.elmo_msl_active ?? false,
        })),
        descriptionTypes: descriptionTypes.map((d) => ({
            id: d.id,
            name: d.name,
            slug: d.slug,
            active: d.slug === 'Abstract' ? true : d.active,
            elmo_active: d.slug === 'Abstract' ? true : d.elmo_active,
            elmo_msl_active: d.slug === 'Abstract' ? true : (d.elmo_msl_active ?? false),
        })),
        thesauri: thesauri.map((t) => ({
            type: t.type,
            isActive: t.isActive,
            isElmoActive: t.isElmoActive,
            isElmoMslActive: t.isElmoMslActive ?? false,
        })),
        pidSettings: pidSettings.map((p) => ({
            type: p.type,
            isActive: p.isActive,
            isElmoActive: p.isElmoActive,
            isElmoMslActive: p.isElmoMslActive ?? false,
        })),
        contributorPersonRoles: contributorPersonRoles.map((r) => ({
            id: r.id,
            name: r.name,
            slug: r.slug,
            category: r.category,
            active: r.active,
            elmo_active: r.elmo_active,
            elmo_msl_active: r.elmo_msl_active ?? false,
        })),
        contributorInstitutionRoles: contributorInstitutionRoles.map((r) => ({
            id: r.id,
            name: r.name,
            slug: r.slug,
            category: r.category,
            active: r.active,
            elmo_active: r.elmo_active,
            elmo_msl_active: r.elmo_msl_active ?? false,
        })),
        contributorBothRoles: contributorBothRoles.map((r) => ({
            id: r.id,
            name: r.name,
            slug: r.slug,
            category: r.category,
            active: r.active,
            elmo_active: r.elmo_active,
            elmo_msl_active: r.elmo_msl_active ?? false,
        })),
        relationTypes: relationTypes.map((r) => ({
            id: r.id,
            name: r.name,
            slug: r.slug,
            active: r.active,
            elmo_active: r.elmo_active,
            elmo_msl_active: r.elmo_msl_active ?? false,
        })),
        identifierTypes: identifierTypes.map((it) => ({
            id: it.id,
            name: it.name,
            slug: it.slug,
            active: it.active,
            elmo_active: it.elmo_active,
            elmo_msl_active: it.elmo_msl_active ?? false,
            patterns: it.patterns.map((p) => ({
                id: p.id,
                type: p.type,
                pattern: p.pattern,
                is_active: p.is_active,
                priority: p.priority,
            })),
        })),
    });
    const pidSettingsData = data.pidSettings ?? [];

    const handleTypeChange = (index: number, value: string) => {
        setData(
            'resourceTypes',
            data.resourceTypes.map((r, i) => (i === index ? { ...r, name: value } : r)),
        );
    };

    const handleActiveChange = (index: number, value: boolean) => {
        setData(
            'resourceTypes',
            data.resourceTypes.map((r, i) => (i === index ? { ...r, active: value } : r)),
        );
    };

    const handleElmoActiveChange = (index: number, value: boolean) => {
        setData(
            'resourceTypes',
            data.resourceTypes.map((r, i) => (i === index ? { ...r, elmo_active: value } : r)),
        );
    };

    const handleElmoMslActiveChange = (index: number, value: boolean) => {
        setData(
            'resourceTypes',
            data.resourceTypes.map((r, i) => (i === index ? { ...r, elmo_msl_active: value } : r)),
        );
    };

    const handleTitleTypeChange = (index: number, field: 'name' | 'slug', value: string) => {
        setData(
            'titleTypes',
            data.titleTypes.map((t, i) => (i === index ? { ...t, [field]: value } : t)),
        );
    };

    const handleTitleActiveChange = (index: number, value: boolean) => {
        setData(
            'titleTypes',
            data.titleTypes.map((t, i) => (i === index ? { ...t, active: value } : t)),
        );
    };

    const handleTitleElmoActiveChange = (index: number, value: boolean) => {
        setData(
            'titleTypes',
            data.titleTypes.map((t, i) => (i === index ? { ...t, elmo_active: value } : t)),
        );
    };

    const handleTitleElmoMslActiveChange = (index: number, value: boolean) => {
        setData(
            'titleTypes',
            data.titleTypes.map((t, i) => (i === index ? { ...t, elmo_msl_active: value } : t)),
        );
    };

    const handleLicenseActiveChange = (index: number, value: boolean) => {
        setData(
            'licenses',
            data.licenses.map((l, i) => (i === index ? { ...l, active: value } : l)),
        );
    };

    const handleLicenseElmoActiveChange = (index: number, value: boolean) => {
        setData(
            'licenses',
            data.licenses.map((l, i) => (i === index ? { ...l, elmo_active: value } : l)),
        );
    };

    const handleLicenseElmoMslActiveChange = (index: number, value: boolean) => {
        setData(
            'licenses',
            data.licenses.map((l, i) => (i === index ? { ...l, elmo_msl_active: value } : l)),
        );
    };

    const handleLicenseExcludedResourceTypesChange = (
        index: number,
        field: 'excluded_resource_type_ids' | 'elmo_excluded_resource_type_ids' | 'elmo_msl_excluded_resource_type_ids',
        excludedIds: number[],
    ) => {
        setData(
            'licenses',
            data.licenses.map((l, i) => (i === index ? { ...l, [field]: excludedIds } : l)),
        );
    };

    const handleLanguageActiveChange = (index: number, value: boolean) => {
        setData(
            'languages',
            data.languages.map((l, i) => (i === index ? { ...l, active: value } : l)),
        );
    };

    const handleLanguageElmoActiveChange = (index: number, value: boolean) => {
        setData(
            'languages',
            data.languages.map((l, i) => (i === index ? { ...l, elmo_active: value } : l)),
        );
    };

    const handleLanguageElmoMslActiveChange = (index: number, value: boolean) => {
        setData(
            'languages',
            data.languages.map((l, i) => (i === index ? { ...l, elmo_msl_active: value } : l)),
        );
    };

    const handleDateTypeActiveChange = (index: number, value: boolean) => {
        setData(
            'dateTypes',
            data.dateTypes.map((d, i) => (i === index ? { ...d, active: value } : d)),
        );
    };

    const handleDateTypeElmoMslActiveChange = (index: number, value: boolean) => {
        setData(
            'dateTypes',
            data.dateTypes.map((d, i) => (i === index ? { ...d, elmo_msl_active: value } : d)),
        );
    };

    const handleDateTypeElmoActiveChange = (index: number, value: boolean) => {
        setData(
            'dateTypes',
            data.dateTypes.map((d, i) => (i === index ? { ...d, elmo_active: value } : d)),
        );
    };

    const handleDescriptionTypeActiveChange = (index: number, value: boolean) => {
        setData(
            'descriptionTypes',
            data.descriptionTypes.map((d, i) => (i === index ? { ...d, active: value } : d)),
        );
    };

    const handleDescriptionTypeElmoActiveChange = (index: number, value: boolean) => {
        setData(
            'descriptionTypes',
            data.descriptionTypes.map((d, i) => (i === index ? { ...d, elmo_active: value } : d)),
        );
    };

    const handleDescriptionTypeElmoMslActiveChange = (index: number, value: boolean) => {
        setData(
            'descriptionTypes',
            data.descriptionTypes.map((d, i) => (i === index ? { ...d, elmo_msl_active: value } : d)),
        );
    };

    const handleThesaurusActiveChange = (type: string, isActive: boolean) => {
        setData(
            'thesauri',
            data.thesauri.map((t) => (t.type === type ? { ...t, isActive } : t)),
        );
    };

    const handleThesaurusElmoActiveChange = (type: string, isElmoActive: boolean) => {
        setData(
            'thesauri',
            data.thesauri.map((t) => (t.type === type ? { ...t, isElmoActive } : t)),
        );
    };

    const handleThesaurusElmoMslActiveChange = (type: string, isElmoMslActive: boolean) => {
        setData(
            'thesauri',
            data.thesauri.map((t) => (t.type === type ? { ...t, isElmoMslActive } : t)),
        );
    };

    const handleBulkThesaurusActiveChange = (isActive: boolean) => {
        setData(
            'thesauri',
            data.thesauri.map((t) => ({ ...t, isActive })),
        );
    };

    const handleBulkThesaurusElmoActiveChange = (isElmoActive: boolean) => {
        setData(
            'thesauri',
            data.thesauri.map((t) => ({ ...t, isElmoActive })),
        );
    };

    const handleBulkThesaurusElmoMslActiveChange = (isElmoMslActive: boolean) => {
        setData(
            'thesauri',
            data.thesauri.map((t) => ({ ...t, isElmoMslActive })),
        );
    };

    const handlePidActiveChange = (type: string, isActive: boolean) => {
        setData(
            'pidSettings',
            pidSettingsData.map((p) => (p.type === type ? { ...p, isActive } : p)),
        );
    };

    const handlePidElmoActiveChange = (type: string, isElmoActive: boolean) => {
        setData(
            'pidSettings',
            pidSettingsData.map((p) => (p.type === type ? { ...p, isElmoActive } : p)),
        );
    };

    const handlePidElmoMslActiveChange = (type: string, isElmoMslActive: boolean) => {
        setData(
            'pidSettings',
            pidSettingsData.map((p) => (p.type === type ? { ...p, isElmoMslActive } : p)),
        );
    };

    const handleContributorRoleChange = (
        arrayKey: 'contributorPersonRoles' | 'contributorInstitutionRoles' | 'contributorBothRoles',
        index: number,
        field: 'active' | 'elmo_active' | 'elmo_msl_active' | 'category',
        value: boolean | string,
    ) => {
        if (field === 'category') {
            const categoryToKey = {
                person: 'contributorPersonRoles',
                institution: 'contributorInstitutionRoles',
                both: 'contributorBothRoles',
            } as const;
            const targetKey = categoryToKey[value as 'person' | 'institution' | 'both'];

            if (targetKey && targetKey !== arrayKey) {
                const role = { ...data[arrayKey][index], category: value as 'person' | 'institution' | 'both' };
                setData({
                    ...data,
                    [arrayKey]: data[arrayKey].filter((_, i) => i !== index),
                    [targetKey]: [...data[targetKey], role],
                });
                return;
            }
        }

        setData(
            arrayKey,
            data[arrayKey].map((r, i) => (i === index ? { ...r, [field]: value } : r)),
        );
    };

    // Select-all state for each card's ERNIE / ELMO columns
    const licenseErnieState = getSelectAllState(data.licenses.map((l) => l.active));
    const licenseElmoState = getSelectAllState(data.licenses.map((l) => l.elmo_active));
    const licenseElmoMslState = getSelectAllState(data.licenses.map((l) => l.elmo_msl_active));
    const rtErnieState = getSelectAllState(data.resourceTypes.map((r) => r.active));
    const rtElmoState = getSelectAllState(data.resourceTypes.map((r) => r.elmo_active));
    const rtElmoMslState = getSelectAllState(data.resourceTypes.map((r) => r.elmo_msl_active));
    const ttErnieState = getSelectAllState(data.titleTypes.map((t) => t.active));
    const ttElmoState = getSelectAllState(data.titleTypes.map((t) => t.elmo_active));
    const ttElmoMslState = getSelectAllState(data.titleTypes.map((t) => t.elmo_msl_active));
    const langErnieState = getSelectAllState(data.languages.map((l) => l.active));
    const langElmoState = getSelectAllState(data.languages.map((l) => l.elmo_active));
    const langElmoMslState = getSelectAllState(data.languages.map((l) => l.elmo_msl_active));
    const dtElmoState = getSelectAllState(data.dateTypes.map((d) => d.elmo_active));
    const dtElmoMslState = getSelectAllState(data.dateTypes.map((d) => d.elmo_msl_active));
    const dtErnieState = getSelectAllState(data.dateTypes.map((d) => d.active));
    const descTypeErnieState = getSelectAllState(data.descriptionTypes.filter((d) => d.slug !== 'Abstract').map((d) => d.active));
    const descTypeElmoState = getSelectAllState(data.descriptionTypes.filter((d) => d.slug !== 'Abstract').map((d) => d.elmo_active));
    const descTypeElmoMslState = getSelectAllState(data.descriptionTypes.filter((d) => d.slug !== 'Abstract').map((d) => d.elmo_msl_active));
    const relTypeErnieState = getSelectAllState(data.relationTypes.map((r) => r.active));
    const relTypeElmoState = getSelectAllState(data.relationTypes.map((r) => r.elmo_active));
    const relTypeElmoMslState = getSelectAllState(data.relationTypes.map((r) => r.elmo_msl_active));
    const idTypeErnieState = getSelectAllState(data.identifierTypes.map((it) => it.active));
    const idTypeElmoState = getSelectAllState(data.identifierTypes.map((it) => it.elmo_active));
    const idTypeElmoMslState = getSelectAllState(data.identifierTypes.map((it) => it.elmo_msl_active));
    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        transform(({ downloadUrlSuggestionOrder: order, ...otherSettings }) => {
            const orderUnchanged =
                order.length === savedDownloadUrlSuggestionOrder.length &&
                order.every((prefix, index) => prefix === savedDownloadUrlSuggestionOrder[index]);

            // Preserve the installation default until this section is explicitly changed.
            return orderUnchanged ? otherSettings : { ...otherSettings, downloadUrlSuggestionOrder: order };
        });
        post(dataEditorSettings().url, {
            onSuccess: () => {
                setSavedDownloadUrlSuggestionOrder(data.downloadUrlSuggestionOrder);
                // Keep edits made during the request dirty against the submitted snapshot.
                setDefaults(data);
            },
        });
    };

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title="Data Editor Settings" />
            <form onSubmit={handleSubmit} className="flex flex-col gap-4 p-4">
                <EditorSettingsSaveBar isDirty={isDirty} processing={processing} recentlySuccessful={recentlySuccessful} />

                <MissingThesauriAlert thesauri={thesauri.map((t) => ({ ...t, exists: changedThesaurusExists[t.type] ?? t.exists }))} />

                <EditorSettingsAccordion value={openSections} onValueChange={setOpenSections}>
                    <EditorSettingsSection
                        value="download-url-suggestions"
                        title="Download URL suggestions"
                        summary={<span className="text-sm font-normal text-muted-foreground">{downloadUrlSuggestions.length} suggestions</span>}
                    >
                        <DownloadUrlSuggestions
                            order={data.downloadUrlSuggestionOrder}
                            suggestions={downloadUrlSuggestions}
                            onChange={(order) => setData('downloadUrlSuggestionOrder', order)}
                            errors={errors}
                        />
                    </EditorSettingsSection>
                    {/* Licenses */}
                    <EditorSettingsSection
                        value="licenses"
                        title="Licenses"
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(data.licenses.length, 'license'),
                                    `${data.licenses.filter((license) => license.active).length} ERNIE`,
                                    `${data.licenses.filter((license) => license.elmo_active).length} ELMO`,
                                    `${data.licenses.filter((license) => license.elmo_msl_active).length} ELMO-MSL`,
                                ]}
                            />
                        }
                    >
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>ID</TableHead>
                                        <TableHead>Identifier</TableHead>
                                        <TableHead>Name</TableHead>
                                        <TableHead className="text-center">
                                            ERNIE
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={licenseErnieState.allChecked}
                                                    indeterminate={licenseErnieState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'licenses',
                                                            data.licenses.map((l) => ({ ...l, active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ERNIE active for Licenses"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={licenseElmoState.allChecked}
                                                    indeterminate={licenseElmoState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'licenses',
                                                            data.licenses.map((l) => ({ ...l, elmo_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO active for Licenses"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO-MSL
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={licenseElmoMslState.allChecked}
                                                    indeterminate={licenseElmoMslState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'licenses',
                                                            data.licenses.map((l) => ({ ...l, elmo_msl_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO-MSL active for Licenses"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            Resource
                                            <br />
                                            Types
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.licenses.map((license, index) => (
                                        <TableRow key={license.id}>
                                            <TableCell>{license.id}</TableCell>
                                            <TableCell>
                                                <TruncatedLicenseIdentifier identifier={license.identifier} />
                                            </TableCell>
                                            <TableCell>{license.name}</TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`lic-active-${license.id}`} className="sr-only">
                                                    ERNIE active
                                                </Label>
                                                <Checkbox
                                                    id={`lic-active-${license.id}`}
                                                    checked={license.active}
                                                    onCheckedChange={(checked) => handleLicenseActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`lic-elmo-active-${license.id}`} className="sr-only">
                                                    ELMO active
                                                </Label>
                                                <Checkbox
                                                    id={`lic-elmo-active-${license.id}`}
                                                    checked={license.elmo_active}
                                                    onCheckedChange={(checked) => handleLicenseElmoActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`lic-elmo-msl-active-${license.id}`} className="sr-only">
                                                    ELMO-MSL active
                                                </Label>
                                                <Checkbox
                                                    id={`lic-elmo-msl-active-${license.id}`}
                                                    checked={license.elmo_msl_active}
                                                    onCheckedChange={(checked) => handleLicenseElmoMslActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <LicenseResourceTypePopover
                                                    licenseId={license.id}
                                                    editor="ERNIE"
                                                    licenseName={license.name}
                                                    resourceTypes={data.resourceTypes.map((rt) => ({
                                                        id: rt.id,
                                                        name: rt.name,
                                                    }))}
                                                    excludedIds={license.excluded_resource_type_ids}
                                                    onExcludedChange={(ids) =>
                                                        handleLicenseExcludedResourceTypesChange(index, 'excluded_resource_type_ids', ids)
                                                    }
                                                />
                                                <LicenseResourceTypePopover
                                                    licenseId={license.id}
                                                    editor="ELMO"
                                                    licenseName={license.name}
                                                    resourceTypes={data.resourceTypes.map((rt) => ({
                                                        id: rt.id,
                                                        name: rt.name,
                                                    }))}
                                                    excludedIds={license.elmo_excluded_resource_type_ids}
                                                    onExcludedChange={(ids) =>
                                                        handleLicenseExcludedResourceTypesChange(index, 'elmo_excluded_resource_type_ids', ids)
                                                    }
                                                />
                                                <LicenseResourceTypePopover
                                                    licenseId={license.id}
                                                    editor="ELMO-MSL"
                                                    licenseName={license.name}
                                                    resourceTypes={data.resourceTypes.map((rt) => ({
                                                        id: rt.id,
                                                        name: rt.name,
                                                    }))}
                                                    excludedIds={license.elmo_msl_excluded_resource_type_ids}
                                                    onExcludedChange={(ids) =>
                                                        handleLicenseExcludedResourceTypesChange(index, 'elmo_msl_excluded_resource_type_ids', ids)
                                                    }
                                                />
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    </EditorSettingsSection>

                    {/* Landing Page Domains */}
                    <EditorSettingsSection
                        value="landing-page-domains"
                        title="Landing Page Domains"
                        description="Manage domains available for external landing pages. These domains can be selected when setting up an external landing page for a resource."
                        icon={<Globe className="size-5" />}
                        summary={<SettingsSectionSummary items={[pluralizedCount(domains.length, 'domain'), 'Saved immediately']} />}
                    >
                        <div className="space-y-4">
                            {/* Add new domain */}
                            <div className="flex gap-2">
                                <Input
                                    placeholder="https://example.org/"
                                    value={newDomain}
                                    onChange={(e) => setNewDomain(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleAddDomain();
                                        }
                                    }}
                                />
                                <Button type="button" onClick={handleAddDomain} disabled={isAddingDomain || !newDomain.trim()}>
                                    {isAddingDomain ? 'Adding...' : 'Add'}
                                </Button>
                            </div>

                            {/* Domain list */}
                            {domains.length > 0 ? (
                                <div className="overflow-x-auto">
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                <TableHead>Domain</TableHead>
                                                <TableHead className="w-16 text-center">Actions</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {domains.map((domain) => (
                                                <TableRow key={domain.id}>
                                                    <TableCell className="font-mono text-sm">{domain.domain}</TableCell>
                                                    <TableCell className="text-center">
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="icon"
                                                            onClick={() => handleDeleteDomain(domain.id)}
                                                            title="Delete domain"
                                                            aria-label="Delete domain"
                                                        >
                                                            <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                                                        </Button>
                                                    </TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </div>
                            ) : (
                                <p className="text-sm text-muted-foreground">No domains configured yet. Add a domain URL above to get started.</p>
                            )}
                        </div>
                    </EditorSettingsSection>

                    {/* Communities */}
                    <EditorSettingsSection
                        value="communities"
                        title="Communities"
                        description="Manage communities that can be assigned to resources. Each validated resource must be assigned to exactly one community."
                        icon={<Database className="size-5" />}
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(communities.length, 'community', 'communities'),
                                    pluralizedCount(
                                        communities.reduce((count, community) => count + community.resources_count, 0),
                                        'assigned resource',
                                    ),
                                    'Saved immediately',
                                ]}
                            />
                        }
                    >
                        <div className="space-y-4">
                            {/* Add new community */}
                            <div className="flex gap-2">
                                <Input
                                    placeholder="Community name"
                                    value={newCommunity}
                                    onChange={(e) => setNewCommunity(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleAddCommunity();
                                        }
                                    }}
                                />
                                <Button type="button" onClick={handleAddCommunity} disabled={isAddingCommunity || !newCommunity.trim()}>
                                    {isAddingCommunity ? 'Adding...' : 'Add'}
                                </Button>
                            </div>

                            {/* Community list */}
                            {communities.length > 0 ? (
                                <div className="overflow-x-auto">
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                <TableHead>Name</TableHead>
                                                <TableHead className="w-24 text-center">Resources</TableHead>
                                                <TableHead className="w-44 text-center">Actions</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {communities.map((dc) => (
                                                <TableRow key={dc.id}>
                                                    <TableCell>
                                                        {editingCommunityId === dc.id ? (
                                                            <div className="space-y-1">
                                                                <Input
                                                                    aria-label={`Community name for ${dc.name}`}
                                                                    aria-invalid={Boolean(communityRenameError)}
                                                                    aria-describedby={
                                                                        communityRenameError ? `community-rename-error-${dc.id}` : undefined
                                                                    }
                                                                    value={communityNameDraft}
                                                                    onChange={(event) => {
                                                                        setCommunityNameDraft(event.target.value);
                                                                        setCommunityRenameError('');
                                                                    }}
                                                                    onKeyDown={(event) => {
                                                                        if (event.key === 'Enter') {
                                                                            event.preventDefault();
                                                                            void handleRenameCommunity(dc);
                                                                        } else if (event.key === 'Escape' && !isRenamingCommunity) {
                                                                            cancelCommunityRename();
                                                                        }
                                                                    }}
                                                                    disabled={isRenamingCommunity}
                                                                />
                                                                {communityRenameError ? (
                                                                    <p
                                                                        id={`community-rename-error-${dc.id}`}
                                                                        role="alert"
                                                                        className="text-sm text-destructive"
                                                                    >
                                                                        {communityRenameError}
                                                                    </p>
                                                                ) : null}
                                                            </div>
                                                        ) : (
                                                            dc.name
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="text-center">{formatNumber(dc.resources_count)}</TableCell>
                                                    <TableCell className="text-center">
                                                        {editingCommunityId === dc.id ? (
                                                            <div className="flex justify-center gap-1">
                                                                <LoadingButton
                                                                    type="button"
                                                                    size="sm"
                                                                    onClick={() => void handleRenameCommunity(dc)}
                                                                    loading={isRenamingCommunity}
                                                                >
                                                                    Save
                                                                </LoadingButton>
                                                                <Button
                                                                    type="button"
                                                                    size="sm"
                                                                    variant="ghost"
                                                                    onClick={cancelCommunityRename}
                                                                    disabled={isRenamingCommunity}
                                                                >
                                                                    Cancel
                                                                </Button>
                                                            </div>
                                                        ) : (
                                                            <div className="flex justify-center gap-1">
                                                                <Button
                                                                    type="button"
                                                                    variant="ghost"
                                                                    size="icon"
                                                                    onClick={() => {
                                                                        setEditingCommunityId(dc.id);
                                                                        setCommunityNameDraft(dc.name);
                                                                        setCommunityRenameError('');
                                                                    }}
                                                                    disabled={isRenamingCommunity}
                                                                    title="Rename community"
                                                                    aria-label={`Rename ${dc.name}`}
                                                                >
                                                                    <Pencil className="size-4" aria-hidden="true" />
                                                                </Button>
                                                                <Button
                                                                    type="button"
                                                                    variant="ghost"
                                                                    size="icon"
                                                                    onClick={() => handleDeleteCommunity(dc.id)}
                                                                    disabled={isRenamingCommunity || dc.resources_count > 0}
                                                                    title={
                                                                        dc.resources_count > 0
                                                                            ? 'Cannot delete: community is assigned to resources'
                                                                            : 'Delete community'
                                                                    }
                                                                    aria-label="Delete community"
                                                                >
                                                                    <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                                                                </Button>
                                                            </div>
                                                        )}
                                                    </TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </div>
                            ) : (
                                <p className="text-sm text-muted-foreground">
                                    No communities configured yet. Add a community name above to get started.
                                </p>
                            )}
                        </div>
                    </EditorSettingsSection>
                    {/* Resource Types */}
                    <EditorSettingsSection
                        value="resource-types"
                        title="Resource Types"
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(data.resourceTypes.length, 'resource type'),
                                    `${data.resourceTypes.filter((type) => type.active).length} ERNIE`,
                                    `${data.resourceTypes.filter((type) => type.elmo_active).length} ELMO`,
                                    `${data.resourceTypes.filter((type) => type.elmo_msl_active).length} ELMO-MSL`,
                                ]}
                            />
                        }
                    >
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>ID</TableHead>
                                        <TableHead>Name</TableHead>
                                        <TableHead className="text-center">
                                            ERNIE
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={rtErnieState.allChecked}
                                                    indeterminate={rtErnieState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'resourceTypes',
                                                            data.resourceTypes.map((r) => ({ ...r, active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ERNIE active for Resource Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={rtElmoState.allChecked}
                                                    indeterminate={rtElmoState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'resourceTypes',
                                                            data.resourceTypes.map((r) => ({ ...r, elmo_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO active for Resource Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO-MSL
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={rtElmoMslState.allChecked}
                                                    indeterminate={rtElmoMslState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'resourceTypes',
                                                            data.resourceTypes.map((r) => ({ ...r, elmo_msl_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO-MSL active for Resource Types"
                                                />
                                            </div>
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.resourceTypes.map((type, index) => (
                                        <TableRow key={type.id}>
                                            <TableCell>{type.id}</TableCell>
                                            <TableCell>
                                                <Label htmlFor={`rt-${type.id}`} className="sr-only">
                                                    Name
                                                </Label>
                                                <Input
                                                    id={`rt-${type.id}`}
                                                    value={type.name}
                                                    onChange={(e) => handleTypeChange(index, e.target.value)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`active-${type.id}`} className="sr-only">
                                                    ERNIE active
                                                </Label>
                                                <Checkbox
                                                    id={`active-${type.id}`}
                                                    checked={type.active}
                                                    onCheckedChange={(checked) => handleActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`elmo-active-${type.id}`} className="sr-only">
                                                    ELMO active
                                                </Label>
                                                <Checkbox
                                                    id={`elmo-active-${type.id}`}
                                                    checked={type.elmo_active}
                                                    onCheckedChange={(checked) => handleElmoActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`elmo-msl-active-${type.id}`} className="sr-only">
                                                    ELMO-MSL active
                                                </Label>
                                                <Checkbox
                                                    id={`elmo-msl-active-${type.id}`}
                                                    checked={type.elmo_msl_active}
                                                    onCheckedChange={(checked) => handleElmoMslActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    </EditorSettingsSection>

                    {/* Title Types */}
                    <EditorSettingsSection
                        value="title-types"
                        title="Title Types"
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(data.titleTypes.length, 'title type'),
                                    `${data.titleTypes.filter((type) => type.active).length} ERNIE`,
                                    `${data.titleTypes.filter((type) => type.elmo_active).length} ELMO`,
                                    `${data.titleTypes.filter((type) => type.elmo_msl_active).length} ELMO-MSL`,
                                ]}
                            />
                        }
                    >
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>ID</TableHead>
                                        <TableHead>Name</TableHead>
                                        <TableHead>Slug</TableHead>
                                        <TableHead className="text-center">
                                            ERNIE
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={ttErnieState.allChecked}
                                                    indeterminate={ttErnieState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'titleTypes',
                                                            data.titleTypes.map((t) => ({ ...t, active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ERNIE active for Title Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={ttElmoState.allChecked}
                                                    indeterminate={ttElmoState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'titleTypes',
                                                            data.titleTypes.map((t) => ({ ...t, elmo_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO active for Title Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO-MSL
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={ttElmoMslState.allChecked}
                                                    indeterminate={ttElmoMslState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'titleTypes',
                                                            data.titleTypes.map((t) => ({ ...t, elmo_msl_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO-MSL active for Title Types"
                                                />
                                            </div>
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.titleTypes.map((type, index) => (
                                        <TableRow key={type.id}>
                                            <TableCell>{type.id}</TableCell>
                                            <TableCell>
                                                <Label htmlFor={`tt-name-${type.id}`} className="sr-only">
                                                    Name
                                                </Label>
                                                <Input
                                                    id={`tt-name-${type.id}`}
                                                    value={type.name}
                                                    onChange={(e) => handleTitleTypeChange(index, 'name', e.target.value)}
                                                />
                                            </TableCell>
                                            <TableCell>
                                                <Label htmlFor={`tt-slug-${type.id}`} className="sr-only">
                                                    Slug
                                                </Label>
                                                <Input
                                                    id={`tt-slug-${type.id}`}
                                                    value={type.slug}
                                                    onChange={(e) => handleTitleTypeChange(index, 'slug', e.target.value)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`tt-active-${type.id}`} className="sr-only">
                                                    ERNIE active
                                                </Label>
                                                <Checkbox
                                                    id={`tt-active-${type.id}`}
                                                    checked={type.active}
                                                    onCheckedChange={(checked) => handleTitleActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`tt-elmo-active-${type.id}`} className="sr-only">
                                                    ELMO active
                                                </Label>
                                                <Checkbox
                                                    id={`tt-elmo-active-${type.id}`}
                                                    checked={type.elmo_active}
                                                    onCheckedChange={(checked) => handleTitleElmoActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`tt-elmo-msl-active-${type.id}`} className="sr-only">
                                                    ELMO-MSL active
                                                </Label>
                                                <Checkbox
                                                    id={`tt-elmo-msl-active-${type.id}`}
                                                    checked={type.elmo_msl_active}
                                                    onCheckedChange={(checked) => handleTitleElmoMslActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    </EditorSettingsSection>

                    {/* Languages */}
                    <EditorSettingsSection
                        value="languages"
                        title="Languages"
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(data.languages.length, 'language'),
                                    `${data.languages.filter((language) => language.active).length} ERNIE`,
                                    `${data.languages.filter((language) => language.elmo_active).length} ELMO`,
                                    `${data.languages.filter((language) => language.elmo_msl_active).length} ELMO-MSL`,
                                ]}
                            />
                        }
                    >
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>ID</TableHead>
                                        <TableHead>Code</TableHead>
                                        <TableHead>Name</TableHead>
                                        <TableHead className="text-center">
                                            ERNIE
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={langErnieState.allChecked}
                                                    indeterminate={langErnieState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'languages',
                                                            data.languages.map((l) => ({ ...l, active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ERNIE active for Languages"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={langElmoState.allChecked}
                                                    indeterminate={langElmoState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'languages',
                                                            data.languages.map((l) => ({ ...l, elmo_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO active for Languages"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO-MSL
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={langElmoMslState.allChecked}
                                                    indeterminate={langElmoMslState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'languages',
                                                            data.languages.map((l) => ({ ...l, elmo_msl_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO-MSL active for Languages"
                                                />
                                            </div>
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.languages.map((language, index) => (
                                        <TableRow key={language.id}>
                                            <TableCell>{language.id}</TableCell>
                                            <TableCell>{language.code}</TableCell>
                                            <TableCell>{language.name}</TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`lang-active-${language.id}`} className="sr-only">
                                                    ERNIE active
                                                </Label>
                                                <Checkbox
                                                    id={`lang-active-${language.id}`}
                                                    checked={language.active}
                                                    onCheckedChange={(checked) => handleLanguageActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`lang-elmo-active-${language.id}`} className="sr-only">
                                                    ELMO active
                                                </Label>
                                                <Checkbox
                                                    id={`lang-elmo-active-${language.id}`}
                                                    checked={language.elmo_active}
                                                    onCheckedChange={(checked) => handleLanguageElmoActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`lang-elmo-msl-active-${language.id}`} className="sr-only">
                                                    ELMO-MSL active
                                                </Label>
                                                <Checkbox
                                                    id={`lang-elmo-msl-active-${language.id}`}
                                                    checked={language.elmo_msl_active}
                                                    onCheckedChange={(checked) => handleLanguageElmoMslActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    </EditorSettingsSection>

                    {/* Date Types */}
                    <EditorSettingsSection
                        value="date-types"
                        title="Date Types"
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(data.dateTypes.length, 'date type'),
                                    `${data.dateTypes.filter((type) => type.active).length} ERNIE`,
                                    `${data.dateTypes.filter((type) => type.elmo_active).length} ELMO`,
                                    `${data.dateTypes.filter((type) => type.elmo_msl_active).length} ELMO-MSL`,
                                ]}
                            />
                        }
                    >
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>ID</TableHead>
                                        <TableHead>Name</TableHead>
                                        <TableHead>Slug</TableHead>
                                        <TableHead className="text-center">
                                            ERNIE
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={dtErnieState.allChecked}
                                                    indeterminate={dtErnieState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'dateTypes',
                                                            data.dateTypes.map((d) => ({ ...d, active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ERNIE active for Date Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={dtElmoState.allChecked}
                                                    indeterminate={dtElmoState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'dateTypes',
                                                            data.dateTypes.map((d) => ({ ...d, elmo_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO active for Date Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO-MSL
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={dtElmoMslState.allChecked}
                                                    indeterminate={dtElmoMslState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'dateTypes',
                                                            data.dateTypes.map((d) => ({ ...d, elmo_msl_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO-MSL active for Date Types"
                                                />
                                            </div>
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.dateTypes.map((dateType, index) => (
                                        <TableRow key={dateType.id}>
                                            <TableCell>{dateType.id}</TableCell>
                                            <TableCell>{dateType.name}</TableCell>
                                            <TableCell>{dateType.slug}</TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`dt-active-${dateType.id}`} className="sr-only">
                                                    ERNIE active
                                                </Label>
                                                <Checkbox
                                                    id={`dt-active-${dateType.id}`}
                                                    checked={dateType.active}
                                                    onCheckedChange={(checked) => handleDateTypeActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`dt-elmo-active-${dateType.id}`} className="sr-only">
                                                    ELMO active
                                                </Label>
                                                <Checkbox
                                                    id={`dt-elmo-active-${dateType.id}`}
                                                    checked={dateType.elmo_active}
                                                    onCheckedChange={(checked) => handleDateTypeElmoActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`dt-elmo-msl-active-${dateType.id}`} className="sr-only">
                                                    ELMO-MSL active
                                                </Label>
                                                <Checkbox
                                                    id={`dt-elmo-msl-active-${dateType.id}`}
                                                    checked={dateType.elmo_msl_active}
                                                    onCheckedChange={(checked) => handleDateTypeElmoMslActiveChange(index, checked === true)}
                                                />
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    </EditorSettingsSection>

                    {/* Description Types */}
                    <EditorSettingsSection
                        value="description-types"
                        title="Description Types"
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(data.descriptionTypes.length, 'description type'),
                                    `${data.descriptionTypes.filter((type) => type.active).length} ERNIE`,
                                    `${data.descriptionTypes.filter((type) => type.elmo_active).length} ELMO`,
                                    `${data.descriptionTypes.filter((type) => type.elmo_msl_active).length} ELMO-MSL`,
                                ]}
                            />
                        }
                    >
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>ID</TableHead>
                                        <TableHead>Name</TableHead>
                                        <TableHead>Slug</TableHead>
                                        <TableHead className="text-center">
                                            ERNIE
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={descTypeErnieState.allChecked}
                                                    indeterminate={descTypeErnieState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'descriptionTypes',
                                                            data.descriptionTypes.map((d) =>
                                                                d.slug === 'Abstract' ? d : { ...d, active: checked === true },
                                                            ),
                                                        );
                                                    }}
                                                    aria-label="Select all ERNIE active for Description Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={descTypeElmoState.allChecked}
                                                    indeterminate={descTypeElmoState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'descriptionTypes',
                                                            data.descriptionTypes.map((d) =>
                                                                d.slug === 'Abstract' ? d : { ...d, elmo_active: checked === true },
                                                            ),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO active for Description Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO-MSL
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={descTypeElmoMslState.allChecked}
                                                    indeterminate={descTypeElmoMslState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'descriptionTypes',
                                                            data.descriptionTypes.map((d) =>
                                                                d.slug === 'Abstract' ? d : { ...d, elmo_msl_active: checked === true },
                                                            ),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO-MSL active for Description Types"
                                                />
                                            </div>
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.descriptionTypes.map((descType, index) => {
                                        const isAbstract = descType.slug === 'Abstract';
                                        return (
                                            <TableRow key={descType.id}>
                                                <TableCell>{descType.id}</TableCell>
                                                <TableCell>{descType.name}</TableCell>
                                                <TableCell>{descType.slug}</TableCell>
                                                <TableCell className="text-center">
                                                    <Label htmlFor={`desc-active-${descType.id}`} className="sr-only">
                                                        ERNIE active
                                                    </Label>
                                                    <Checkbox
                                                        id={`desc-active-${descType.id}`}
                                                        checked={descType.active}
                                                        disabled={isAbstract}
                                                        onCheckedChange={(checked) => handleDescriptionTypeActiveChange(index, checked === true)}
                                                    />
                                                </TableCell>
                                                <TableCell className="text-center">
                                                    <Label htmlFor={`desc-elmo-active-${descType.id}`} className="sr-only">
                                                        ELMO active
                                                    </Label>
                                                    <Checkbox
                                                        id={`desc-elmo-active-${descType.id}`}
                                                        checked={descType.elmo_active}
                                                        disabled={isAbstract}
                                                        onCheckedChange={(checked) => handleDescriptionTypeElmoActiveChange(index, checked === true)}
                                                    />
                                                </TableCell>
                                                <TableCell className="text-center">
                                                    <Label htmlFor={`desc-elmo-msl-active-${descType.id}`} className="sr-only">
                                                        ELMO-MSL active
                                                    </Label>
                                                    <Checkbox
                                                        id={`desc-elmo-msl-active-${descType.id}`}
                                                        checked={descType.elmo_msl_active}
                                                        disabled={isAbstract}
                                                        onCheckedChange={(checked) =>
                                                            handleDescriptionTypeElmoMslActiveChange(index, checked === true)
                                                        }
                                                    />
                                                </TableCell>
                                            </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                        </div>
                    </EditorSettingsSection>

                    {/* Thesauri */}
                    <EditorSettingsSection
                        value="thesauri"
                        focusOnOpen={focusSection === 'thesauri'}
                        title="Thesauri"
                        description="Manage controlled vocabularies for scientific keywords, platforms, instruments, and MSL laboratories."
                        forceMount
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(data.thesauri.length, 'thesaurus', 'thesauri'),
                                    `${data.thesauri.filter((thesaurus) => thesaurus.isActive).length} ERNIE`,
                                    `${data.thesauri.filter((thesaurus) => thesaurus.isElmoActive).length} ELMO`,
                                    `${data.thesauri.filter((thesaurus) => thesaurus.isElmoMslActive).length} ELMO-MSL`,
                                ]}
                            />
                        }
                    >
                        {thesaurusReviewReminder && <ThesaurusReviewStatus reminder={thesaurusReviewReminder} />}
                        <ThesaurusCard
                            thesauri={thesauri.map((t) => {
                                const formData = data.thesauri.find((d) => d.type === t.type);
                                return {
                                    ...t,
                                    isActive: formData?.isActive ?? t.isActive,
                                    isElmoActive: formData?.isElmoActive ?? t.isElmoActive,
                                    isElmoMslActive: formData?.isElmoMslActive ?? t.isElmoMslActive ?? false,
                                };
                            })}
                            onActiveChange={handleThesaurusActiveChange}
                            onElmoActiveChange={handleThesaurusElmoActiveChange}
                            onElmoMslActiveChange={handleThesaurusElmoMslActiveChange}
                            onExistsChange={(type, exists) => setChangedThesaurusExists((previous) => ({ ...previous, [type]: exists }))}
                            onBulkActiveChange={handleBulkThesaurusActiveChange}
                            onBulkElmoActiveChange={handleBulkThesaurusElmoActiveChange}
                            onBulkElmoMslActiveChange={handleBulkThesaurusElmoMslActiveChange}
                        />
                    </EditorSettingsSection>

                    {/* Persistent Identifiers */}
                    <EditorSettingsSection
                        value="persistent-identifiers"
                        title="Persistent Identifiers"
                        description="Manage persistent identifier registries: PIDINST (B2INST + DataCite) for research instruments and ROR for research organizations."
                        forceMount
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(pidSettingsData.length, 'registry', 'registries'),
                                    `${pidSettingsData.filter((pidSetting) => pidSetting.isActive).length} ERNIE`,
                                    `${pidSettingsData.filter((pidSetting) => pidSetting.isElmoActive).length} ELMO`,
                                    `${pidSettingsData.filter((pidSetting) => pidSetting.isElmoMslActive).length} ELMO-MSL`,
                                ]}
                            />
                        }
                    >
                        <PidSettingsCard
                            pidSettings={pidSettings.map((p) => {
                                const formData = pidSettingsData.find((d) => d.type === p.type);
                                return {
                                    ...p,
                                    isActive: formData?.isActive ?? p.isActive,
                                    isElmoActive: formData?.isElmoActive ?? p.isElmoActive,
                                    isElmoMslActive: formData?.isElmoMslActive ?? p.isElmoMslActive ?? false,
                                };
                            })}
                            onActiveChange={handlePidActiveChange}
                            onElmoActiveChange={handlePidElmoActiveChange}
                            onElmoMslActiveChange={handlePidElmoMslActiveChange}
                            onBulkActiveChange={(field, active) =>
                                setData(
                                    'pidSettings',
                                    pidSettingsData.map((setting) => ({ ...setting, [field]: active })),
                                )
                            }
                        />
                    </EditorSettingsSection>

                    {/* Contributor Roles (Persons) */}
                    <ContributorRolesCard
                        value="contributor-person-roles"
                        title="Contributor Roles (Persons)"
                        description="Contributor types applicable to person contributors."
                        roles={data.contributorPersonRoles}
                        dataKey="contributorPersonRoles"
                        onRoleChange={(index, field, value) => handleContributorRoleChange('contributorPersonRoles', index, field, value)}
                        onSetAll={(roles) =>
                            setData(
                                'contributorPersonRoles',
                                roles.map((role) => ({ ...role, elmo_msl_active: role.elmo_msl_active ?? false })),
                            )
                        }
                    />

                    {/* Contributor Roles (Institutions) */}
                    <ContributorRolesCard
                        value="contributor-institution-roles"
                        title="Contributor Roles (Institutions)"
                        description="Contributor types applicable to institution contributors."
                        roles={data.contributorInstitutionRoles}
                        dataKey="contributorInstitutionRoles"
                        onRoleChange={(index, field, value) => handleContributorRoleChange('contributorInstitutionRoles', index, field, value)}
                        onSetAll={(roles) =>
                            setData(
                                'contributorInstitutionRoles',
                                roles.map((role) => ({ ...role, elmo_msl_active: role.elmo_msl_active ?? false })),
                            )
                        }
                    />

                    {/* Contributor Roles (Both) */}
                    <ContributorRolesCard
                        value="contributor-both-roles"
                        title="Contributor Roles (Both)"
                        description="Contributor types applicable to both person and institution contributors."
                        roles={data.contributorBothRoles}
                        dataKey="contributorBothRoles"
                        onRoleChange={(index, field, value) => handleContributorRoleChange('contributorBothRoles', index, field, value)}
                        onSetAll={(roles) =>
                            setData(
                                'contributorBothRoles',
                                roles.map((role) => ({ ...role, elmo_msl_active: role.elmo_msl_active ?? false })),
                            )
                        }
                    />

                    {/* Relation Types */}
                    <EditorSettingsSection
                        value="relation-types"
                        title="Relation Types"
                        description="DataCite relationType values for Related Identifiers."
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(data.relationTypes.length, 'relation type'),
                                    `${data.relationTypes.filter((type) => type.active).length} ERNIE`,
                                    `${data.relationTypes.filter((type) => type.elmo_active).length} ELMO`,
                                    `${data.relationTypes.filter((type) => type.elmo_msl_active).length} ELMO-MSL`,
                                ]}
                            />
                        }
                    >
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>ID</TableHead>
                                        <TableHead>Name</TableHead>
                                        <TableHead>Slug</TableHead>
                                        <TableHead className="text-center">
                                            ERNIE
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={relTypeErnieState.allChecked}
                                                    indeterminate={relTypeErnieState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'relationTypes',
                                                            data.relationTypes.map((r) => ({ ...r, active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ERNIE active for Relation Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={relTypeElmoState.allChecked}
                                                    indeterminate={relTypeElmoState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'relationTypes',
                                                            data.relationTypes.map((r) => ({ ...r, elmo_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO active for Relation Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO-MSL
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={relTypeElmoMslState.allChecked}
                                                    indeterminate={relTypeElmoMslState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'relationTypes',
                                                            data.relationTypes.map((r) => ({ ...r, elmo_msl_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO-MSL active for Relation Types"
                                                />
                                            </div>
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.relationTypes.map((relType, index) => (
                                        <TableRow key={relType.id}>
                                            <TableCell>{relType.id}</TableCell>
                                            <TableCell>{relType.name}</TableCell>
                                            <TableCell className="font-mono text-sm">{relType.slug}</TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`rel-active-${relType.id}`} className="sr-only">
                                                    ERNIE active
                                                </Label>
                                                <Checkbox
                                                    id={`rel-active-${relType.id}`}
                                                    checked={relType.active}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'relationTypes',
                                                            data.relationTypes.map((r, i) => (i === index ? { ...r, active: checked === true } : r)),
                                                        );
                                                    }}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`rel-elmo-active-${relType.id}`} className="sr-only">
                                                    ELMO active
                                                </Label>
                                                <Checkbox
                                                    id={`rel-elmo-active-${relType.id}`}
                                                    checked={relType.elmo_active}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'relationTypes',
                                                            data.relationTypes.map((r, i) =>
                                                                i === index ? { ...r, elmo_active: checked === true } : r,
                                                            ),
                                                        );
                                                    }}
                                                />
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Label htmlFor={`rel-elmo-msl-active-${relType.id}`} className="sr-only">
                                                    ELMO-MSL active
                                                </Label>
                                                <Checkbox
                                                    id={`rel-elmo-msl-active-${relType.id}`}
                                                    checked={relType.elmo_msl_active}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'relationTypes',
                                                            data.relationTypes.map((r, i) =>
                                                                i === index ? { ...r, elmo_msl_active: checked === true } : r,
                                                            ),
                                                        );
                                                    }}
                                                />
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    </EditorSettingsSection>

                    {/* Identifier Types */}
                    <EditorSettingsSection
                        value="identifier-types"
                        title="Identifier Types"
                        description="DataCite relatedIdentifierType values with validation and detection patterns."
                        summary={
                            <SettingsSectionSummary
                                items={[
                                    pluralizedCount(data.identifierTypes.length, 'identifier type'),
                                    `${data.identifierTypes.filter((type) => type.active).length} ERNIE`,
                                    `${data.identifierTypes.filter((type) => type.elmo_active).length} ELMO`,
                                    `${data.identifierTypes.filter((type) => type.elmo_msl_active).length} ELMO-MSL`,
                                    pluralizedCount(
                                        data.identifierTypes.reduce((count, type) => count + type.patterns.length, 0),
                                        'pattern',
                                    ),
                                ]}
                            />
                        }
                    >
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="w-8" />
                                        <TableHead>ID</TableHead>
                                        <TableHead>Name</TableHead>
                                        <TableHead>Slug</TableHead>
                                        <TableHead className="text-center">
                                            ERNIE
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={idTypeErnieState.allChecked}
                                                    indeterminate={idTypeErnieState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'identifierTypes',
                                                            data.identifierTypes.map((it) => ({ ...it, active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ERNIE active for Identifier Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={idTypeElmoState.allChecked}
                                                    indeterminate={idTypeElmoState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'identifierTypes',
                                                            data.identifierTypes.map((it) => ({ ...it, elmo_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO active for Identifier Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">
                                            ELMO-MSL
                                            <br />
                                            active
                                            <div className="mt-1">
                                                <Checkbox
                                                    checked={idTypeElmoMslState.allChecked}
                                                    indeterminate={idTypeElmoMslState.indeterminate}
                                                    onCheckedChange={(checked) => {
                                                        setData(
                                                            'identifierTypes',
                                                            data.identifierTypes.map((it) => ({ ...it, elmo_msl_active: checked === true })),
                                                        );
                                                    }}
                                                    aria-label="Select all ELMO-MSL active for Identifier Types"
                                                />
                                            </div>
                                        </TableHead>
                                        <TableHead className="text-center">Patterns</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.identifierTypes.map((idType, typeIndex) => {
                                        const isExpanded = expandedIdentifierTypes.has(idType.id);
                                        return (
                                            <Fragment key={idType.id}>
                                                <TableRow>
                                                    <TableCell>
                                                        {idType.patterns.length > 0 && (
                                                            <Button
                                                                type="button"
                                                                variant="ghost"
                                                                size="icon"
                                                                className="size-6"
                                                                onClick={() => {
                                                                    setExpandedIdentifierTypes((prev) => {
                                                                        const next = new Set(prev);
                                                                        if (next.has(idType.id)) {
                                                                            next.delete(idType.id);
                                                                        } else {
                                                                            next.add(idType.id);
                                                                        }
                                                                        return next;
                                                                    });
                                                                }}
                                                                aria-label={isExpanded ? 'Collapse patterns' : 'Expand patterns'}
                                                            >
                                                                {isExpanded ? (
                                                                    <ChevronDown className="size-4" />
                                                                ) : (
                                                                    <ChevronRight className="size-4" />
                                                                )}
                                                            </Button>
                                                        )}
                                                    </TableCell>
                                                    <TableCell>{idType.id}</TableCell>
                                                    <TableCell>{idType.name}</TableCell>
                                                    <TableCell className="font-mono text-sm">{idType.slug}</TableCell>
                                                    <TableCell className="text-center">
                                                        <Label htmlFor={`id-active-${idType.id}`} className="sr-only">
                                                            ERNIE active
                                                        </Label>
                                                        <Checkbox
                                                            id={`id-active-${idType.id}`}
                                                            checked={idType.active}
                                                            onCheckedChange={(checked) => {
                                                                setData(
                                                                    'identifierTypes',
                                                                    data.identifierTypes.map((it, i) =>
                                                                        i === typeIndex ? { ...it, active: checked === true } : it,
                                                                    ),
                                                                );
                                                            }}
                                                        />
                                                    </TableCell>
                                                    <TableCell className="text-center">
                                                        <Label htmlFor={`id-elmo-active-${idType.id}`} className="sr-only">
                                                            ELMO active
                                                        </Label>
                                                        <Checkbox
                                                            id={`id-elmo-active-${idType.id}`}
                                                            checked={idType.elmo_active}
                                                            onCheckedChange={(checked) => {
                                                                setData(
                                                                    'identifierTypes',
                                                                    data.identifierTypes.map((it, i) =>
                                                                        i === typeIndex ? { ...it, elmo_active: checked === true } : it,
                                                                    ),
                                                                );
                                                            }}
                                                        />
                                                    </TableCell>
                                                    <TableCell className="text-center">
                                                        <Label htmlFor={`id-elmo-msl-active-${idType.id}`} className="sr-only">
                                                            ELMO-MSL active
                                                        </Label>
                                                        <Checkbox
                                                            id={`id-elmo-msl-active-${idType.id}`}
                                                            checked={idType.elmo_msl_active}
                                                            onCheckedChange={(checked) => {
                                                                setData(
                                                                    'identifierTypes',
                                                                    data.identifierTypes.map((it, i) =>
                                                                        i === typeIndex ? { ...it, elmo_msl_active: checked === true } : it,
                                                                    ),
                                                                );
                                                            }}
                                                        />
                                                    </TableCell>
                                                    <TableCell className="text-center text-sm text-muted-foreground">
                                                        {idType.patterns.length}
                                                    </TableCell>
                                                </TableRow>
                                                {isExpanded && (
                                                    <TableRow className="bg-muted/50">
                                                        <TableCell />
                                                        <TableCell colSpan={7} className="p-2">
                                                            <Table>
                                                                <TableHeader>
                                                                    <TableRow>
                                                                        <TableHead className="text-xs">Type</TableHead>
                                                                        <TableHead className="text-xs">Pattern</TableHead>
                                                                        <TableHead className="text-center text-xs">Active</TableHead>
                                                                        <TableHead className="text-center text-xs">Priority</TableHead>
                                                                    </TableRow>
                                                                </TableHeader>
                                                                <TableBody>
                                                                    {idType.patterns.map((pattern, patternIndex) => (
                                                                        <TableRow key={`pattern-${pattern.id}`}>
                                                                            <TableCell className="text-xs text-muted-foreground">
                                                                                {pattern.type}
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                <Input
                                                                                    value={pattern.pattern}
                                                                                    className="font-mono text-xs"
                                                                                    aria-label={`${idType.name} ${pattern.type} pattern`}
                                                                                    onChange={(e) => {
                                                                                        setData(
                                                                                            'identifierTypes',
                                                                                            data.identifierTypes.map((it, i) =>
                                                                                                i === typeIndex
                                                                                                    ? {
                                                                                                          ...it,
                                                                                                          patterns: it.patterns.map((p, pi) =>
                                                                                                              pi === patternIndex
                                                                                                                  ? {
                                                                                                                        ...p,
                                                                                                                        pattern: e.target.value,
                                                                                                                    }
                                                                                                                  : p,
                                                                                                          ),
                                                                                                      }
                                                                                                    : it,
                                                                                            ),
                                                                                        );
                                                                                    }}
                                                                                />
                                                                            </TableCell>
                                                                            <TableCell className="text-center">
                                                                                <Checkbox
                                                                                    checked={pattern.is_active}
                                                                                    aria-label={`${idType.name} ${pattern.type} pattern active`}
                                                                                    onCheckedChange={(checked) => {
                                                                                        setData(
                                                                                            'identifierTypes',
                                                                                            data.identifierTypes.map((it, i) =>
                                                                                                i === typeIndex
                                                                                                    ? {
                                                                                                          ...it,
                                                                                                          patterns: it.patterns.map((p, pi) =>
                                                                                                              pi === patternIndex
                                                                                                                  ? {
                                                                                                                        ...p,
                                                                                                                        is_active: checked === true,
                                                                                                                    }
                                                                                                                  : p,
                                                                                                          ),
                                                                                                      }
                                                                                                    : it,
                                                                                            ),
                                                                                        );
                                                                                    }}
                                                                                />
                                                                            </TableCell>
                                                                            <TableCell className="text-center">
                                                                                <Input
                                                                                    type="number"
                                                                                    min={0}
                                                                                    max={100}
                                                                                    value={pattern.priority}
                                                                                    className="mx-auto w-16 text-center text-xs"
                                                                                    aria-label={`${idType.name} ${pattern.type} pattern priority`}
                                                                                    onChange={(e) => {
                                                                                        setData(
                                                                                            'identifierTypes',
                                                                                            data.identifierTypes.map((it, i) =>
                                                                                                i === typeIndex
                                                                                                    ? {
                                                                                                          ...it,
                                                                                                          patterns: it.patterns.map((p, pi) =>
                                                                                                              pi === patternIndex
                                                                                                                  ? {
                                                                                                                        ...p,
                                                                                                                        priority: Number(
                                                                                                                            e.target.value,
                                                                                                                        ),
                                                                                                                    }
                                                                                                                  : p,
                                                                                                          ),
                                                                                                      }
                                                                                                    : it,
                                                                                            ),
                                                                                        );
                                                                                    }}
                                                                                />
                                                                            </TableCell>
                                                                        </TableRow>
                                                                    ))}
                                                                </TableBody>
                                                            </Table>
                                                        </TableCell>
                                                    </TableRow>
                                                )}
                                            </Fragment>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                        </div>
                    </EditorSettingsSection>
                </EditorSettingsAccordion>
            </form>
        </AppLayout>
    );
}
