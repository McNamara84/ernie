import { usePage } from '@inertiajs/react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Calendar, CheckCircle2, Database, Pencil, RefreshCw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { useVocabularyUpdate } from '@/hooks/use-vocabulary-update';
import { ApiError, apiErrorBody, apiRequest } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import { getSelectAllState } from '@/lib/select-all';
import { type SharedData } from '@/types';

export interface ThesaurusData {
    type: string;
    displayName: string;
    isActive: boolean;
    isElmoActive: boolean;
    isElmoMslActive?: boolean;
    version?: string | null;
    supportsVersioning?: boolean;
    exists: boolean;
    conceptCount: number;
    lastUpdated: string | null;
    sourceSha?: string | null;
    hasInvalidIds?: boolean;
    hasNonTimeUnits?: boolean;
}

interface UpdateCheckResult {
    localCount: number;
    remoteCount: number;
    updateAvailable: boolean;
    lastUpdated: string | null;
    localVersion?: string | null;
    remoteVersion?: string | null;
    reason?: string | null;
    localSha?: string | null;
    remoteSha?: string | null;
}

type PublishedThesaurusStatus = Pick<
    ThesaurusData,
    'exists' | 'conceptCount' | 'lastUpdated' | 'version' | 'sourceSha' | 'hasInvalidIds' | 'hasNonTimeUnits'
>;

/** Update reasons that describe a faulty local file instead of new concepts in the source. */
const LOCAL_FILE_PROBLEMS: Record<string, string> = {
    invalid_concept_ids: 'wrong concept IDs',
    non_time_units: 'entries that are not time units',
};

interface ThesaurusRowProps {
    thesaurus: ThesaurusData;
    onActiveChange: (type: string, isActive: boolean) => void;
    onElmoActiveChange: (type: string, isElmoActive: boolean) => void;
    onElmoMslActiveChange?: (type: string, isElmoMslActive: boolean) => void;
    onExistsChange?: (type: string, exists: boolean) => void;
}

function ThesaurusRow({ thesaurus, onActiveChange, onElmoActiveChange, onElmoMslActiveChange, onExistsChange }: ThesaurusRowProps) {
    const queryClient = useQueryClient();
    const [checkStatus, setCheckStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
    const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
    const [checkError, setCheckError] = useState<string | null>(null);
    const [published, setPublished] = useState<PublishedThesaurusStatus | null>(null);
    const localStatus = published ?? thesaurus;
    const localFileProblem = LOCAL_FILE_PROBLEMS[updateInfo?.reason ?? ''];
    const { jobStatus, isUpdating, triggerUpdate, clearResult } = useVocabularyUpdate<PublishedThesaurusStatus>(
        '/thesauri',
        thesaurus.type,
        (result) => {
            setPublished(result);
            onExistsChange?.(thesaurus.type, result.exists);
            setCheckStatus('idle');
            setUpdateInfo(null);
            if (thesaurus.type === 'msl_laboratories') {
                void queryClient.invalidateQueries({ queryKey: queryKeys.msl.laboratories() });
            }
        },
    );

    const [isEditingVersion, setIsEditingVersion] = useState(false);
    const [versionInput, setVersionInput] = useState(thesaurus.version ?? '');
    const [versionError, setVersionError] = useState<string | null>(null);
    const [isSavingVersion, setIsSavingVersion] = useState(false);

    const { auth } = usePage<SharedData>().props;
    const canManageThesauri = auth.user?.role === 'admin' || auth.user?.role === 'group_leader';
    const isMslLaboratories = thesaurus.type === 'msl_laboratories';
    const itemLabel = isMslLaboratories ? 'laboratories' : 'concepts';
    const supportsManualVersioning = thesaurus.supportsVersioning && !isMslLaboratories;
    const isActiveWithoutData = !localStatus.exists && (thesaurus.isActive || thesaurus.isElmoActive || thesaurus.isElmoMslActive);

    useEffect(() => {
        setPublished(null);
    }, [
        thesaurus.exists,
        thesaurus.conceptCount,
        thesaurus.lastUpdated,
        thesaurus.version,
        thesaurus.sourceSha,
        thesaurus.hasInvalidIds,
        thesaurus.hasNonTimeUnits,
    ]);

    const checkForUpdates = useCallback(async () => {
        setCheckStatus('loading');
        setUpdateInfo(null);
        setCheckError(null);

        try {
            setUpdateInfo(await apiRequest<UpdateCheckResult>(`/thesauri/${thesaurus.type}/check`, { method: 'POST' }));
            setCheckStatus('done');
        } catch (error) {
            const message = apiErrorBody<{ error: unknown }>(error)?.error;
            const status = error instanceof ApiError ? ` (HTTP ${error.status})` : '';
            setCheckError(typeof message === 'string' && message.trim() ? message : `Could not check for updates${status}. Please try again later.`);
            setCheckStatus('error');
        }
    }, [thesaurus.type]);

    const saveVersion = async () => {
        const trimmed = versionInput.trim();
        if (!trimmed) {
            setVersionError('Version is required');
            return;
        }
        if (!/^\d+(-\d+)*$/.test(trimmed)) {
            setVersionError('Version must be digits separated by dashes (e.g. 1-4)');
            return;
        }
        setVersionError(null);
        setIsSavingVersion(true);

        try {
            const result = await apiRequest<PublishedThesaurusStatus>(`/thesauri/${thesaurus.type}/version`, {
                method: 'PATCH',
                body: { version: trimmed },
            });
            setPublished(result);
            onExistsChange?.(thesaurus.type, result.exists);
            setIsEditingVersion(false);
            setCheckStatus('idle');
            setUpdateInfo(null);
            clearResult();
        } catch (error) {
            const body = apiErrorBody<{ error: string; errors: { version?: string[] } }>(error);
            setVersionError(body?.errors?.version?.[0] || body?.error || (error instanceof Error ? error.message : 'Failed to save version'));
        } finally {
            setIsSavingVersion(false);
        }
    };

    const formatDate = (dateString: string | null) => {
        if (!dateString) return 'Never';
        try {
            return new Date(dateString).toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
            });
        } catch {
            return dateString;
        }
    };

    return (
        <div className="rounded-lg border p-4" data-testid={`thesaurus-row-${thesaurus.type}`}>
            {/* Header with name and toggles */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex-1">
                    <h3 className="font-medium">{thesaurus.displayName}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                        {localStatus.exists ? (
                            <>
                                <span className="flex items-center gap-1">
                                    <Database className="h-3.5 w-3.5" />
                                    {localStatus.conceptCount.toLocaleString()} {itemLabel}
                                </span>
                                <span className="text-muted-foreground/50">•</span>
                                <span className="flex items-center gap-1">
                                    <Calendar className="h-3.5 w-3.5" />
                                    {formatDate(localStatus.lastUpdated)}
                                </span>
                                {localStatus.sourceSha && (
                                    <>
                                        <span className="text-muted-foreground/50">•</span>
                                        <span title={localStatus.sourceSha}>SHA-256 {localStatus.sourceSha.slice(0, 12)}…</span>
                                    </>
                                )}
                            </>
                        ) : (
                            <Badge variant="outline" className="text-amber-600">
                                <AlertCircle className="mr-1 h-3 w-3" />
                                Not yet downloaded
                            </Badge>
                        )}
                        {localStatus.hasInvalidIds && (
                            <Badge variant="outline" className="text-amber-600">
                                <AlertCircle className="mr-1 h-3 w-3" />
                                Wrong concept IDs
                            </Badge>
                        )}
                        {localStatus.hasNonTimeUnits && (
                            <Badge variant="outline" className="text-amber-600">
                                <AlertCircle className="mr-1 h-3 w-3" />
                                Not only time units
                            </Badge>
                        )}
                        {localStatus.version && (
                            <>
                                {localStatus.exists && <span className="text-muted-foreground/50">•</span>}
                                <Badge variant="outline" className="text-xs">
                                    v{localStatus.version}
                                </Badge>
                            </>
                        )}
                    </div>
                </div>

                {/* Active toggles */}
                <div className="flex gap-4">
                    <div className="flex items-center gap-2">
                        <Checkbox
                            id={`thesaurus-ernie-${thesaurus.type}`}
                            checked={thesaurus.isActive}
                            onCheckedChange={(checked) => onActiveChange(thesaurus.type, checked === true)}
                            aria-label={`${thesaurus.displayName}: ERNIE active`}
                        />
                        <Label htmlFor={`thesaurus-ernie-${thesaurus.type}`} className="text-sm font-normal">
                            ERNIE
                        </Label>
                    </div>
                    <div className="flex items-center gap-2">
                        <Checkbox
                            id={`thesaurus-elmo-${thesaurus.type}`}
                            checked={thesaurus.isElmoActive}
                            onCheckedChange={(checked) => onElmoActiveChange(thesaurus.type, checked === true)}
                            aria-label={`${thesaurus.displayName}: ELMO active`}
                        />
                        <Label htmlFor={`thesaurus-elmo-${thesaurus.type}`} className="text-sm font-normal">
                            ELMO
                        </Label>
                    </div>
                    <div className="flex items-center gap-2">
                        <Checkbox
                            id={`thesaurus-elmo-msl-${thesaurus.type}`}
                            checked={thesaurus.isElmoMslActive ?? false}
                            onCheckedChange={(checked) => onElmoMslActiveChange?.(thesaurus.type, checked === true)}
                            aria-label={`${thesaurus.displayName}: ELMO-MSL active`}
                        />
                        <Label htmlFor={`thesaurus-elmo-msl-${thesaurus.type}`} className="text-sm font-normal">
                            ELMO-MSL
                        </Label>
                    </div>
                </div>
            </div>

            {isActiveWithoutData && !isUpdating && (
                <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
                    This vocabulary is active but has no data. To download it, use Check for Updates and then Update Now.
                </p>
            )}

            {/* Update check section – visible to admins and group leaders (routes require manage-thesauri) */}
            {canManageThesauri && (
                <>
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={checkForUpdates}
                            disabled={checkStatus === 'loading' || isUpdating || isEditingVersion}
                        >
                            {checkStatus === 'loading' ? (
                                <>
                                    <Spinner size="xs" className="mr-1" />
                                    Checking...
                                </>
                            ) : (
                                <>
                                    <RefreshCw className="mr-1 h-3.5 w-3.5" />
                                    Check for Updates
                                </>
                            )}
                        </Button>

                        {updateInfo?.updateAvailable && !isUpdating && (
                            <Button type="button" size="sm" onClick={triggerUpdate} disabled={isEditingVersion}>
                                <RefreshCw className="mr-1 h-3.5 w-3.5" />
                                Update Now
                            </Button>
                        )}

                        {supportsManualVersioning && !isEditingVersion && (
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setVersionInput(localStatus.version ?? '');
                                    setVersionError(null);
                                    setIsEditingVersion(true);
                                }}
                                disabled={isUpdating || checkStatus === 'loading'}
                            >
                                <Pencil className="mr-1 h-3.5 w-3.5" />
                                Change Version
                            </Button>
                        )}
                    </div>

                    {/* Version editor */}
                    {supportsManualVersioning && isEditingVersion && (
                        <div className="mt-3 flex flex-wrap items-start gap-2">
                            <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-2">
                                    <Input
                                        value={versionInput}
                                        onChange={(e) => {
                                            setVersionInput(e.target.value);
                                            setVersionError(null);
                                        }}
                                        placeholder="e.g. 1-4"
                                        className="h-8 w-32"
                                        disabled={isSavingVersion}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                void saveVersion();
                                            }
                                            if (e.key === 'Escape') setIsEditingVersion(false);
                                        }}
                                    />
                                    <Button type="button" size="sm" onClick={saveVersion} disabled={isSavingVersion}>
                                        {isSavingVersion ? <Spinner size="xs" className="mr-1" /> : null}
                                        Save
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setIsEditingVersion(false)}
                                        disabled={isSavingVersion}
                                    >
                                        Cancel
                                    </Button>
                                </div>
                                {versionError && <p className="text-xs text-destructive">{versionError}</p>}
                            </div>
                        </div>
                    )}

                    {/* Check error message */}
                    {checkStatus === 'error' && checkError && (
                        <div
                            role="alert"
                            className="mt-3 flex items-start gap-2 rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-400"
                        >
                            <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                            <span>{checkError}</span>
                        </div>
                    )}

                    {/* Update info message */}
                    {updateInfo && checkStatus === 'done' && (
                        <div
                            className={`mt-3 flex items-start gap-2 rounded-md p-3 text-sm ${
                                updateInfo.updateAvailable
                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400'
                                    : 'bg-green-50 text-green-700 dark:bg-green-950/50 dark:text-green-400'
                            }`}
                        >
                            {localFileProblem ? (
                                <>
                                    <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                                    <span>
                                        The local file of {thesaurus.displayName} contains {localFileProblem}. Would you like to update the thesaurus?
                                    </span>
                                </>
                            ) : updateInfo.updateAvailable ? (
                                <>
                                    <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                                    <span>
                                        ERNIE contains {updateInfo.localCount.toLocaleString()} {itemLabel}
                                        {updateInfo.localVersion ? ` (v${updateInfo.localVersion})` : ''}, but {thesaurus.displayName} contains{' '}
                                        {updateInfo.remoteCount.toLocaleString()} {itemLabel}
                                        {updateInfo.remoteVersion ? ` (v${updateInfo.remoteVersion})` : ''}. Would you like to update the thesaurus?
                                        {updateInfo.reason && (
                                            <span className="mt-1 block">Update reason: {updateInfo.reason.replaceAll('_', ' ')}</span>
                                        )}
                                        {updateInfo.localSha && updateInfo.remoteSha && (
                                            <span className="mt-1 block" title={`Local: ${updateInfo.localSha}\nRemote: ${updateInfo.remoteSha}`}>
                                                Content hash: {updateInfo.localSha.slice(0, 12)}… → {updateInfo.remoteSha.slice(0, 12)}…
                                            </span>
                                        )}
                                    </span>
                                </>
                            ) : (
                                <>
                                    <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" />
                                    <span>
                                        Thesaurus is up to date ({updateInfo.localCount.toLocaleString()} {itemLabel}
                                        {updateInfo.localVersion ? `, v${updateInfo.localVersion}` : ''})
                                    </span>
                                </>
                            )}
                        </div>
                    )}
                </>
            )}

            {/* Update progress */}
            {jobStatus && (
                <div
                    className={`mt-3 flex items-start gap-2 rounded-md p-3 text-sm ${
                        jobStatus.status === 'running'
                            ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-400'
                            : jobStatus.status === 'completed'
                              ? 'bg-green-50 text-green-700 dark:bg-green-950/50 dark:text-green-400'
                              : 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-400'
                    }`}
                >
                    {jobStatus.status === 'running' ? (
                        <>
                            <Spinner size="sm" className="mt-0.5 flex-shrink-0" />
                            <span>{jobStatus.progress}</span>
                        </>
                    ) : jobStatus.status === 'completed' ? (
                        <>
                            <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" />
                            <span>{jobStatus.progress}</span>
                        </>
                    ) : (
                        <>
                            <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                            <span>
                                {jobStatus.progress}
                                {jobStatus.error && `: ${jobStatus.error}`}
                            </span>
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

export interface ThesaurusCardProps {
    thesauri: ThesaurusData[];
    onActiveChange: (type: string, isActive: boolean) => void;
    onElmoActiveChange: (type: string, isElmoActive: boolean) => void;
    onElmoMslActiveChange?: (type: string, isElmoMslActive: boolean) => void;
    /** Called when a download or a version change on this card adds or removes the local data. */
    onExistsChange?: (type: string, exists: boolean) => void;
    onBulkActiveChange?: (isActive: boolean) => void;
    onBulkElmoActiveChange?: (isElmoActive: boolean) => void;
    onBulkElmoMslActiveChange?: (isElmoMslActive: boolean) => void;
}

export function ThesaurusCard({
    thesauri,
    onActiveChange,
    onElmoActiveChange,
    onElmoMslActiveChange,
    onExistsChange,
    onBulkActiveChange,
    onBulkElmoActiveChange,
    onBulkElmoMslActiveChange,
}: ThesaurusCardProps) {
    // Select-all state for ERNIE / ELMO columns
    const ernieState = getSelectAllState(thesauri.map((t) => t.isActive));
    const elmoMslState = getSelectAllState(thesauri.map((t) => t.isElmoMslActive ?? false));
    const elmoState = getSelectAllState(thesauri.map((t) => t.isElmoActive));

    return (
        <div className="space-y-4" data-testid="thesaurus-card">
            {/* Select all row */}
            {thesauri.length > 0 && (
                <div className="flex items-center justify-end gap-4 border-b pb-3">
                    <div className="flex items-center gap-2">
                        <Checkbox
                            id="thesaurus-all-ernie"
                            checked={ernieState.allChecked}
                            indeterminate={ernieState.indeterminate}
                            onCheckedChange={(checked) => {
                                const newValue = checked === true;
                                if (onBulkActiveChange) {
                                    onBulkActiveChange(newValue);
                                } else {
                                    thesauri.forEach((t) => onActiveChange(t.type, newValue));
                                }
                            }}
                            aria-label="Select all ERNIE active for Thesauri"
                        />
                        <Label htmlFor="thesaurus-all-ernie" className="text-sm font-medium">
                            All ERNIE
                        </Label>
                    </div>
                    <div className="flex items-center gap-2">
                        <Checkbox
                            id="thesaurus-all-elmo"
                            checked={elmoState.allChecked}
                            indeterminate={elmoState.indeterminate}
                            onCheckedChange={(checked) => {
                                const newValue = checked === true;
                                if (onBulkElmoActiveChange) {
                                    onBulkElmoActiveChange(newValue);
                                } else {
                                    thesauri.forEach((t) => onElmoActiveChange(t.type, newValue));
                                }
                            }}
                            aria-label="Select all ELMO active for Thesauri"
                        />
                        <Label htmlFor="thesaurus-all-elmo" className="text-sm font-medium">
                            All ELMO
                        </Label>
                    </div>
                    <div className="flex items-center gap-2">
                        <Checkbox
                            id="thesaurus-all-elmo-msl"
                            checked={elmoMslState.allChecked}
                            indeterminate={elmoMslState.indeterminate}
                            onCheckedChange={(checked) => {
                                const newValue = checked === true;
                                if (onBulkElmoMslActiveChange) {
                                    onBulkElmoMslActiveChange(newValue);
                                } else {
                                    thesauri.forEach((t) => onElmoMslActiveChange?.(t.type, newValue));
                                }
                            }}
                            aria-label="Select all ELMO-MSL active for Thesauri"
                        />
                        <Label htmlFor="thesaurus-all-elmo-msl" className="text-sm font-medium">
                            All ELMO-MSL
                        </Label>
                    </div>
                </div>
            )}

            {thesauri.map((thesaurus) => (
                <ThesaurusRow
                    key={thesaurus.type}
                    thesaurus={thesaurus}
                    onActiveChange={onActiveChange}
                    onElmoActiveChange={onElmoActiveChange}
                    onElmoMslActiveChange={onElmoMslActiveChange}
                    onExistsChange={onExistsChange}
                />
            ))}
        </div>
    );
}
