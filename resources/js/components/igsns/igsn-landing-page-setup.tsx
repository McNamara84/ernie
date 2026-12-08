import axios from 'axios';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { getLandingPageRequestErrorMessage } from '@/components/landing-pages/modals/landing-page-modal-helpers';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { LandingPageTemplateSummary } from '@/types/landing-page';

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
    const [templates, setTemplates] = useState<LandingPageTemplateSummary[]>([]);
    const [templateError, setTemplateError] = useState(false);
    const [template, setTemplate] = useState('automatic');
    const [publish, setPublish] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [revision, setRevision] = useState(0);
    const [error, setError] = useState('');
    const [starting, setStarting] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        axios
            .get<{ templates: LandingPageTemplateSummary[] }>('/api/landing-page-templates', { signal: controller.signal })
            .then(({ data }) => {
                if (!controller.signal.aborted) setTemplates(data.templates.filter((t) => t.template_type === 'igsn' && !t.is_default));
            })
            .catch(() => {
                if (!controller.signal.aborted) setTemplateError(true);
            });
        return () => controller.abort();
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        setPreview(null);
        setError('');
        axios
            .post<Preview>(
                endpoint + '/preview',
                {
                    ids,
                    status: publish ? 'published' : 'draft',
                    landing_page_template_id: template === 'automatic' ? null : Number(template),
                },
                { signal: controller.signal },
            )
            .then(({ data }) => {
                if (!controller.signal.aborted) setPreview(data);
            })
            .catch((cause) => {
                if (!controller.signal.aborted) setError(getLandingPageRequestErrorMessage(cause, 'Could not check the selected IGSNs.'));
            });
        return () => controller.abort();
    }, [ids, template, publish, revision]);

    async function start() {
        if (!preview?.preview_id || starting) return;
        if (publish && !confirming) {
            setConfirming(true);
            return;
        }
        setStarting(true);
        setError('');
        try {
            const { data } = await axios.post<{ run: SetupRun }>(endpoint + '/runs', {
                preview_id: preview.preview_id,
                confirm_publish: publish && confirming,
            });
            onStarted(data.run.id);
        } catch (cause) {
            setError(getLandingPageRequestErrorMessage(cause, 'Could not start landing page setup.'));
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
                            ? `The ${missing} new ${pages} will be publicly accessible in ERNIE. DOI registration is a separate action.`
                            : 'Create the missing landing pages for the selected IGSNs. Existing pages are skipped.'}
                    </DialogDescription>
                </DialogHeader>
                <p role="status">
                    {preview
                        ? `${preview.total} selected · ${missing} to create · ${preview.skipped} already set up`
                        : error
                          ? `${ids.length} selected`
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
                                    setPreview(null);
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
                            {templateError && <p role="alert">Custom templates could not be loaded. Reopen setup to try again.</p>}
                        </div>
                        <div className="flex items-center justify-between gap-4">
                            <Label htmlFor="igsn-setup-publish">Publish in ERNIE</Label>
                            <Switch
                                id="igsn-setup-publish"
                                checked={publish}
                                disabled={starting}
                                onCheckedChange={(checked) => {
                                    setPreview(null);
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
                                setRevision((n) => n + 1);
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
    const [result, setResult] = useState<ProgressResponse | null>(null);
    const [page, setPage] = useState(1);
    const [attempt, setAttempt] = useState(0);
    const [error, setError] = useState('');
    const notified = useRef(false);
    const finished = useEffectEvent(onTerminal);

    // Reopening retries a failed request. Pending runs still report completion while the dialog is closed.
    useEffect(() => {
        if (!open && notified.current) return;

        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function poll() {
            try {
                const { data } = await axios.get<ProgressResponse>(endpoint + '/runs/' + runId, { params: { page }, signal: controller.signal });
                if (controller.signal.aborted) return;
                setResult(data);
                setError('');
                if (data.run.pending > 0) timer = setTimeout(() => void poll(), 1500);
                else if (!notified.current) {
                    notified.current = true;
                    finished();
                }
            } catch (cause) {
                if (!controller.signal.aborted) setError(getLandingPageRequestErrorMessage(cause, 'Could not load setup progress.'));
            }
        }
        void poll();
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, [runId, page, attempt, open]);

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
                    <DialogDescription>
                        {result?.run.pending === 0 ? 'Setup finished.' : 'You can close this dialog while setup continues.'}
                    </DialogDescription>
                </DialogHeader>
                {result && (
                    <>
                        <Progress
                            aria-label="Landing page setup progress"
                            value={(100 * (result.run.total - result.run.pending)) / result.run.total}
                        />
                        <p role="status">
                            {result.run.created} created · {result.run.skipped} skipped · {result.run.failed} failed · {result.run.pending} pending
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
                {error && (
                    <div role="alert">
                        <p>{error}</p>
                        <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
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
