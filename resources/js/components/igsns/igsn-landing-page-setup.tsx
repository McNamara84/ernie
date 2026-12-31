import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { getLandingPageRequestErrorMessage } from '@/components/landing-pages/modals/landing-page-modal-helpers';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useLandingPageTemplates } from '@/hooks/use-landing-page-lookups';
import { apiRequest } from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { queryKeys } from '@/lib/query-keys';

const endpoint = '/igsns/landing-page-setup';

interface Preview {
    total: number;
    missing: number;
    skipped: number;
    preview_id: string | null;
}

interface SetupRun {
    id: string;
    total: number;
    pending: number;
    created: number;
    skipped: number;
    failed: number;
}

interface ProgressResponse {
    run: SetupRun;
    errors: { resource_id: number; identifier: string; error: string }[];
    current_page: number;
    last_page: number;
}

export function IgsnLandingPageSetupDialog({ ids, onClose, onStarted }: { ids: number[]; onClose: () => void; onStarted: (id: string) => void }) {
    const templatesQuery = useLandingPageTemplates(true);
    const templates = templatesQuery.data?.filter((t) => t.template_type === 'igsn' && !t.is_default) ?? [];
    const [template, setTemplate] = useState('automatic');
    const [publish, setPublish] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [startError, setStartError] = useState('');
    const [starting, setStarting] = useState(false);
    // Each preview reserves the exact selection to create, so an earlier one is never reused.
    const previewQuery = useQuery({
        queryKey: queryKeys.igsnLandingPageSetup.preview(ids, publish, template),
        queryFn: ({ signal }) =>
            apiRequest<Preview>(endpoint + '/preview', {
                method: 'POST',
                body: {
                    ids,
                    status: publish ? 'published' : 'draft',
                    landing_page_template_id: template === 'automatic' ? null : Number(template),
                },
                signal,
            }),
        staleTime: Infinity,
        gcTime: 0,
        retry: false,
    });
    const preview = previewQuery.isFetching ? null : previewQuery.data;
    const previewError =
        previewQuery.isError && !previewQuery.isFetching
            ? getLandingPageRequestErrorMessage(previewQuery.error, 'Could not check the selected IGSNs.')
            : '';
    const error = startError || previewError;

    async function start() {
        if (!preview?.preview_id || starting) return;
        if (publish && !confirming) {
            setConfirming(true);
            return;
        }
        setStarting(true);
        setStartError('');
        try {
            const data = await apiRequest<{ run: SetupRun }>(endpoint + '/runs', {
                method: 'POST',
                body: {
                    preview_id: preview.preview_id,
                    confirm_publish: publish && confirming,
                },
            });
            onStarted(data.run.id);
        } catch (cause) {
            setStartError(getLandingPageRequestErrorMessage(cause, 'Could not start landing page setup.'));
            setStarting(false);
        }
    }

    const missing = preview?.missing ?? 0;
    const pages = missing === 1 ? 'landing page' : 'landing pages';
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !starting) onClose();
            }}
        >
            <DialogContent showCloseButton={false}>
                <DialogHeader>
                    <DialogTitle>{confirming ? 'Confirm publication in ERNIE' : 'Set up landing pages'}</DialogTitle>
                    <DialogDescription>
                        {confirming
                            ? `The ${formatNumber(missing)} new ${pages} will be publicly accessible in ERNIE. DOI registration is a separate action.`
                            : 'Create the missing landing pages for the selected IGSNs. Existing pages are skipped.'}
                    </DialogDescription>
                </DialogHeader>
                <p role="status">
                    {preview
                        ? `${formatNumber(preview.total)} selected · ${formatNumber(missing)} to create · ${formatNumber(preview.skipped)} already set up`
                        : error
                          ? `${formatNumber(ids.length)} selected`
                          : 'Checking selected IGSNs…'}
                </p>
                {!confirming && preview?.missing !== 0 && (
                    <div className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="igsn-setup-template">Landing page template</Label>
                            <Select
                                value={template}
                                disabled={starting}
                                onValueChange={(value) => {
                                    setStartError('');
                                    setTemplate(value);
                                }}
                            >
                                <SelectTrigger id="igsn-setup-template">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="automatic">Automatic per IGSN</SelectItem>
                                    {templates.map((t) => (
                                        <SelectItem key={t.id} value={String(t.id)}>
                                            {t.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <p className="text-sm text-muted-foreground">
                                Automatic uses each sample’s community template or the IGSN system default.
                            </p>
                            {templatesQuery.isError && <p role="alert">Custom templates could not be loaded. Reopen setup to try again.</p>}
                        </div>
                        <div className="flex items-center justify-between gap-4">
                            <Label htmlFor="igsn-setup-publish">Publish in ERNIE</Label>
                            <Switch
                                id="igsn-setup-publish"
                                checked={publish}
                                disabled={starting}
                                onCheckedChange={(checked) => {
                                    setStartError('');
                                    setPublish(checked);
                                }}
                            />
                        </div>
                    </div>
                )}
                {error && (
                    <div role="alert" className="space-y-2 text-sm">
                        <p>{error}</p>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setConfirming(false);
                                setStartError('');
                                void previewQuery.refetch();
                            }}
                        >
                            Refresh preview
                        </Button>
                    </div>
                )}
                <DialogFooter>
                    <Button variant="outline" disabled={starting} onClick={onClose}>
                        {preview?.missing === 0 ? 'Close' : 'Cancel'}
                    </Button>
                    {preview?.missing !== 0 && (
                        <Button disabled={!preview?.preview_id || starting} onClick={() => void start()}>
                            {starting
                                ? 'Starting…'
                                : confirming
                                  ? `Create and publish ${missing} ${pages}`
                                  : publish
                                    ? 'Review publication'
                                    : `Create ${missing} ${missing === 1 ? 'draft' : 'drafts'}`}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

export function IgsnLandingPageSetupProgress({
    runId,
    open,
    onClose,
    onTerminal,
}: {
    runId: string;
    open: boolean;
    onClose: () => void;
    onTerminal: () => void;
}) {
    const [page, setPage] = useState(1);
    // Polling goes on while the dialog is closed, so that a finished run is still reported.
    const {
        data: result,
        error,
        isError,
        isFetching,
        refetch,
    } = useQuery({
        queryKey: queryKeys.igsnLandingPageSetup.run(runId, page),
        queryFn: ({ signal }) => apiRequest<ProgressResponse>(endpoint + '/runs/' + runId, { params: { page }, signal }),
        placeholderData: keepPreviousData,
        staleTime: 0,
        refetchInterval: ({ state }) => (state.status === 'error' || state.data?.run.pending === 0 ? false : 1500),
    });
    const isFinished = result?.run.pending === 0;
    const notified = useRef(false);
    const reportFinished = useEffectEvent(() => {
        if (notified.current) return;
        notified.current = true;
        onTerminal();
    });
    const retryFailedRequest = useEffectEvent(() => {
        if (isError) void refetch();
    });

    useEffect(() => {
        if (isFinished) reportFinished();
    }, [isFinished]);

    useEffect(() => {
        if (open) retryFailedRequest();
    }, [open]);

    return (
        <Dialog
            open={open}
            onOpenChange={(value) => {
                if (!value) onClose();
            }}
        >
            <DialogContent showCloseButton={false}>
                <DialogHeader>
                    <DialogTitle>Landing page setup progress</DialogTitle>
                    <DialogDescription>{isFinished ? 'Setup finished.' : 'You can close this dialog while setup continues.'}</DialogDescription>
                </DialogHeader>
                {result && (
                    <>
                        <Progress
                            aria-label="Landing page setup progress"
                            value={(100 * (result.run.total - result.run.pending)) / result.run.total}
                        />
                        <p role="status">
                            {formatNumber(result.run.created)} created · {formatNumber(result.run.skipped)} skipped ·{' '}
                            {formatNumber(result.run.failed)} failed · {formatNumber(result.run.pending)} pending
                        </p>
                        {result.errors.length > 0 && (
                            <ul aria-label="Failed IGSNs" className="max-h-60 space-y-2 overflow-auto text-sm">
                                {result.errors.map((item) => (
                                    <li key={item.resource_id}>
                                        <strong>{item.identifier}</strong> — {item.error}
                                    </li>
                                ))}
                            </ul>
                        )}
                        {result.last_page > 1 && (
                            <div className="flex items-center gap-2">
                                <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                                    Previous errors
                                </Button>
                                <span>
                                    {result.current_page} / {result.last_page}
                                </span>
                                <Button variant="outline" disabled={page >= result.last_page} onClick={() => setPage(page + 1)}>
                                    Next errors
                                </Button>
                            </div>
                        )}
                    </>
                )}
                {isError && !isFetching && (
                    <div role="alert">
                        <p>{getLandingPageRequestErrorMessage(error, 'Could not load setup progress.')}</p>
                        <Button variant="outline" onClick={() => void refetch()}>
                            Retry
                        </Button>
                    </div>
                )}
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Close
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
