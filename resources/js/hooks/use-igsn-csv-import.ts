import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { buildCsrfHeaders } from '@/lib/csrf-token';
import { login } from '@/routes';
import { uploadIgsnCsv } from '@/routes/dashboard';

const issueSchema = z.object({
    message: z.string(),
    row: z.number().nullable().optional(),
    identifier: z.string().nullable().optional(),
});

const statusSchema = z.object({
    id: z.string(),
    filename: z.string(),
    status: z.enum(['queued', 'validating', 'importing', 'completed', 'failed']),
    total: z.number().int().nonnegative().nullable(),
    processed: z.number().int().nonnegative(),
    created: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    message: z.string().nullable(),
    errors: z.array(issueSchema),
    warnings: z.array(issueSchema),
    page: z.number().int().positive(),
    last_page: z.number().int().positive(),
});

const receiptSchema = z.object({
    id: z.string(),
    status_url: z
        .string()
        .startsWith('/')
        .refine((url) => !url.startsWith('//')),
});
const rejectionSchema = z.object({ message: z.string(), error: issueSchema.optional(), errors: z.array(issueSchema).optional().catch(undefined) });
const pollInterval = 1500;

type Receipt = z.infer<typeof receiptSchema>;
type RequestIssue = z.infer<typeof issueSchema>;
type RequestFailure = {
    message: string;
    action: 'login' | 'reload' | 'retry-upload' | 'retry-status' | 'choose-file';
    issues?: RequestIssue[];
};

const unconfirmedUpload: RequestFailure = {
    message: 'We could not confirm whether the file was queued. Retry this upload to check or finish submitting it.',
    action: 'retry-upload',
};
const unavailableStatus: RequestFailure = {
    message: 'The current import status could not be loaded.',
    action: 'retry-status',
};
const staleSession: RequestFailure = {
    message: 'Reload the page to refresh your session.',
    action: 'reload',
};

function sessionFailure(response: Response): RequestFailure | undefined {
    if (response.status === 419) return staleSession;

    if (response.status === 401 || (response.redirected && new URL(response.url).pathname === login.url())) {
        return { message: 'Your session has expired. Log in again to continue.', action: 'login' };
    }
}

function readReceipt(storageKey: string): Receipt | null {
    if (typeof window === 'undefined') return null;
    try {
        return receiptSchema.safeParse(JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')).data ?? null;
    } catch {
        return null;
    }
}

export function useIgsnCsvImport(userId?: number) {
    const storageKey = `ernie.igsn-csv-import.${userId ?? 'standalone'}`;
    const [receipt, setReceipt] = useState(() => readReceipt(storageKey));
    const [uploading, setUploading] = useState(false);
    const [filename, setFilename] = useState<string>();
    const [run, setRun] = useState<z.infer<typeof statusSchema>>();
    const [failure, setFailure] = useState<RequestFailure>();
    const [page, setPage] = useState(1);
    const [statusAttempt, setStatusAttempt] = useState(0);
    const submission = useRef<{ file: File; requestId: string }>(null);
    const uploadController = useRef<AbortController>(null);

    const remember = useCallback(
        (nextReceipt: Receipt | null) => {
            setReceipt(nextReceipt);
            try {
                if (nextReceipt) window.localStorage.setItem(storageKey, JSON.stringify(nextReceipt));
                else window.localStorage.removeItem(storageKey);
            } catch {
                // A browser that blocks storage can still show progress while this page is open.
            }
        },
        [storageKey],
    );

    const clear = useCallback(() => {
        uploadController.current?.abort();
        uploadController.current = null;
        submission.current = null;
        remember(null);
        setRun(undefined);
        setFailure(undefined);
        setFilename(undefined);
        setUploading(false);
        setPage(1);
    }, [remember]);

    const send = useCallback(
        async (file: File, requestId: string) => {
            if (uploadController.current) return;

            setFilename(file.name);
            setFailure(undefined);
            const csrf = buildCsrfHeaders();
            if (!csrf['X-CSRF-TOKEN'] && !csrf['X-XSRF-TOKEN']) {
                setFailure(staleSession);
                return;
            }

            const controller = new AbortController();
            uploadController.current = controller;
            setUploading(true);
            const body = new FormData();
            body.append('file', file);
            body.append('request_id', requestId);

            try {
                const response = await fetch(uploadIgsnCsv.url(), {
                    method: 'POST',
                    body,
                    headers: { ...csrf, Accept: 'application/json' },
                    credentials: 'same-origin',
                    signal: controller.signal,
                });
                if (controller.signal.aborted) return;

                const sessionError = sessionFailure(response);
                if (sessionError) {
                    setFailure(sessionError);
                } else if (response.status === 202) {
                    const accepted = receiptSchema.parse(await response.json());
                    if (!controller.signal.aborted) remember(accepted);
                } else if (response.status >= 400 && response.status < 500) {
                    const rejected = rejectionSchema.parse(await response.json());
                    if (!controller.signal.aborted) {
                        setFailure({
                            message: rejected.message,
                            issues: rejected.errors,
                            action: 'choose-file',
                        });
                    }
                } else {
                    setFailure(unconfirmedUpload);
                }
            } catch {
                if (!controller.signal.aborted) setFailure(unconfirmedUpload);
            } finally {
                if (!controller.signal.aborted) {
                    uploadController.current = null;
                    setUploading(false);
                }
            }
        },
        [remember],
    );

    const upload = useCallback(
        (file: File) => {
            if (uploadController.current) return;
            const requestId = crypto.randomUUID();
            submission.current = { file, requestId };
            void send(file, requestId);
        },
        [send],
    );

    function retryUpload() {
        if (submission.current) void send(submission.current.file, submission.current.requestId);
    }

    useEffect(() => () => uploadController.current?.abort(), []);

    useEffect(() => {
        if (!receipt) return;

        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function poll(accepted: Receipt) {
            try {
                const url = new URL(accepted.status_url, window.location.origin);
                if (url.origin !== window.location.origin) throw new Error('Invalid import status URL');
                url.searchParams.set('page', String(page));
                const response = await fetch(url.pathname + url.search, {
                    headers: { Accept: 'application/json' },
                    credentials: 'same-origin',
                    signal: controller.signal,
                });
                if (controller.signal.aborted) return;

                const sessionError = sessionFailure(response);
                if (sessionError) {
                    setFailure(sessionError);
                    return;
                }
                if (response.status === 404) {
                    remember(null);
                    setFailure({ message: 'This import is no longer available for your account.', action: 'choose-file' });
                    return;
                }
                if (!response.ok) throw new Error('Import status unavailable');

                const current = statusSchema.parse(await response.json());
                if (current.id !== accepted.id) throw new Error('Unexpected import run');
                if (controller.signal.aborted) return;

                setRun(current);
                setFailure(undefined);
                if (current.status !== 'completed' && current.status !== 'failed') {
                    timer = setTimeout(() => void poll(accepted), pollInterval);
                }
            } catch {
                if (!controller.signal.aborted) setFailure(unavailableStatus);
            }
        }

        void poll(receipt);
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, [receipt, page, statusAttempt, remember]);

    return {
        active: uploading || !!receipt || !!failure,
        uploading,
        filename,
        run,
        failure,
        clear,
        upload,
        retryUpload,
        retryStatus: () => setStatusAttempt((attempt) => attempt + 1),
        setPage,
    };
}
