import { useMutation } from '@tanstack/react-query';
import axios, { isAxiosError } from 'axios';
import { useState } from 'react';
import { toast } from 'sonner';

import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

export interface JobAction {
    kind: 'cancel' | 'retry';
    jobId: number;
    /** Label and subject of the job */
    name: string;
    effect: string;
}

interface BackgroundJobActionDialogProps {
    /** Null while the dialog is closed */
    action: JobAction | null;
    onClose: () => void;
    /** Reloads the list. The dialog stays open until then, so that the focus can move to a button that still exists. */
    onSettled: () => Promise<unknown>;
    onCloseAutoFocus: (event: Event) => void;
}

const texts = {
    cancel: { title: 'Cancel', confirm: 'Cancel job', dismiss: 'Keep job', error: 'The job could not be cancelled. Please try again.' },
    retry: { title: 'Retry', confirm: 'Retry job', dismiss: 'Close', error: 'The job could not be retried. Please try again.' },
};

/** These responses explain why the action is not possible. Others only contain technical messages. */
const EXPLAINED_STATUSES = [409, 422, 503];

function errorMessage(error: unknown, fallback: string): string {
    if (!isAxiosError<{ message?: string }>(error) || !EXPLAINED_STATUSES.includes(error.response?.status ?? 0)) return fallback;

    return error.response?.data.message || fallback;
}

export function BackgroundJobActionDialog({ action, onClose, onSettled, onCloseAutoFocus }: BackgroundJobActionDialogProps) {
    // The text must not disappear before the closing animation has ended.
    const [shown, setShown] = useState(action);
    if (action !== null && action !== shown) setShown(action);

    const { mutate, isPending } = useMutation({
        mutationFn: async ({ jobId, kind }: JobAction) =>
            (await axios.post<{ message: string }>(`/logs/background-jobs/${jobId}/${kind}`)).data.message,
        onSuccess: (message) => toast.success(message),
        onError: (error, { kind }) => toast.error(errorMessage(error, texts[kind].error)),
        onSettled: async () => {
            await onSettled();
            onClose();
        },
    });

    const text = texts[shown?.kind ?? 'cancel'];

    return (
        <AlertDialog open={action !== null} onOpenChange={(open) => !open && !isPending && onClose()}>
            <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
                <AlertDialogHeader>
                    <AlertDialogTitle className="break-words">
                        {text.title} {shown?.name}?
                    </AlertDialogTitle>
                    <AlertDialogDescription>{shown?.effect}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{text.dismiss}</AlertDialogCancel>
                    {/* Not disabled while sending, because that would take the keyboard focus away. */}
                    <Button
                        type="button"
                        variant={shown?.kind === 'cancel' ? 'destructive' : 'default'}
                        aria-disabled={isPending}
                        aria-busy={isPending}
                        className="aria-disabled:opacity-50"
                        onClick={() => action !== null && !isPending && mutate(action)}
                    >
                        {isPending && <Spinner size="sm" aria-hidden="true" />}
                        {text.confirm}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
