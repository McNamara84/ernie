import axios, { isAxiosError } from 'axios';
import { type MouseEvent as ReactMouseEvent, useCallback } from 'react';
import { toast } from 'sonner';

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
import { ResourceFeedbackButton } from '@/components/user-feedback-dialog';

interface ReviewLinkBatchResponse {
    message: string;
    queued_messages: number;
    successful_resources: Array<{ id: number; queued_recipients: number }>;
    failed_resources: Array<{ id: number; reason: string }>;
    skipped_recipients_count: number;
}

export type ReviewLinkEmailKind = 'invitation' | 'migration';

const normalizeValidationMessage = (value: unknown): string | null => {
    if (typeof value === 'string' && value.trim() !== '') {
        return value;
    }

    if (Array.isArray(value)) {
        return value.find((message): message is string => typeof message === 'string' && message.trim() !== '') ?? null;
    }

    return null;
};

interface ReviewLinkDialogProps {
    reviewLinkEmailKind: ReviewLinkEmailKind | null;
    selectedResourceIds: number[];
    isSendingReviewLinks: boolean;
    setIsSendingReviewLinks: (sending: boolean) => void;
    onClose: () => void;
    onQueued: () => void;
}

export function ReviewLinkDialog({
    reviewLinkEmailKind,
    selectedResourceIds,
    isSendingReviewLinks,
    setIsSendingReviewLinks,
    onClose,
    onQueued,
}: ReviewLinkDialogProps) {
    const selectedCount = selectedResourceIds.length;
    const isReviewLinkDialogOpen = reviewLinkEmailKind !== null;
    const isReviewLinkMigration = reviewLinkEmailKind === 'migration';
    const handleReviewLinkDialogOpenChange = useCallback(
        (open: boolean) => {
            if (!open && !isSendingReviewLinks) {
                onClose();
            }
        },
        [isSendingReviewLinks, onClose],
    );

    const handleConfirmSendReviewLinks = useCallback(
        async (event: ReactMouseEvent<HTMLButtonElement>) => {
            event.preventDefault();

            if (isSendingReviewLinks || reviewLinkEmailKind === null || selectedResourceIds.length === 0) {
                return;
            }

            setIsSendingReviewLinks(true);

            try {
                const endpoint = reviewLinkEmailKind === 'migration' ? '/resources/send-review-link-migrations' : '/resources/send-review-links';
                const response = await axios.post<ReviewLinkBatchResponse>(endpoint, {
                    ids: selectedResourceIds,
                });
                const result = response.data;
                const queuedMessages = result.queued_messages ?? 0;
                const successfulResources = result.successful_resources?.length ?? 0;
                const failedResources = result.failed_resources?.length ?? 0;
                const skippedRecipients = result.skipped_recipients_count ?? 0;
                const singularEmail = reviewLinkEmailKind === 'migration' ? 'migration notice' : 'review invitation';
                const emailLabel = queuedMessages === 1 ? singularEmail : `${singularEmail}s`;

                if (failedResources > 0 || skippedRecipients > 0) {
                    toast.warning(
                        `${queuedMessages} ${emailLabel} queued for ${successfulResources} ${successfulResources === 1 ? 'resource' : 'resources'}; ${skippedRecipients} ${skippedRecipients === 1 ? 'recipient was' : 'recipients were'} skipped and ${failedResources} ${failedResources === 1 ? 'resource has' : 'resources have'} no queued email.`,
                    );
                } else {
                    toast.success(
                        `${queuedMessages} ${emailLabel} queued for ${successfulResources} ${successfulResources === 1 ? 'resource' : 'resources'}.`,
                    );
                }

                if (queuedMessages > 0) {
                    onQueued();
                }

                onClose();
            } catch (error) {
                console.error('Failed to queue review emails:', error);

                let message = reviewLinkEmailKind === 'migration' ? 'Failed to send review-link migration notices.' : 'Failed to send review links.';
                if (isAxiosError(error) && error.response?.data && typeof error.response.data === 'object') {
                    const responseData = error.response.data as { message?: unknown; errors?: Record<string, unknown> };
                    const idsError = normalizeValidationMessage(responseData.errors?.ids);

                    if (idsError) {
                        message = idsError;
                    } else if (typeof responseData.message === 'string' && responseData.message.trim() !== '') {
                        message = responseData.message;
                    }
                }

                toast.error(message);
            } finally {
                setIsSendingReviewLinks(false);
            }
        },
        [isSendingReviewLinks, reviewLinkEmailKind, selectedResourceIds, onClose, onQueued, setIsSendingReviewLinks],
    );

    return (
        <AlertDialog open={isReviewLinkDialogOpen} onOpenChange={handleReviewLinkDialogOpenChange}>
            <AlertDialogContent
                data-testid={
                    isReviewLinkMigration ? 'resources-review-link-migration-confirmation-dialog' : 'resources-review-link-confirmation-dialog'
                }
            >
                <AlertDialogHeader>
                    <AlertDialogTitle>{isReviewLinkMigration ? 'Send review-link migration notices?' : 'Send review links?'}</AlertDialogTitle>
                    {isReviewLinkMigration ? (
                        <AlertDialogDescription>
                            Use this only when the ContactPerson previously received a review link that became invalid during the server migration.
                            The email explicitly says that the old link no longer works and provides the replacement link for {selectedCount}{' '}
                            {selectedCount === 1 ? 'resource' : 'resources'}.
                        </AlertDialogDescription>
                    ) : (
                        <AlertDialogDescription>
                            This will queue review invitations for {selectedCount} {selectedCount === 1 ? 'resource' : 'resources'}. Every
                            ContactPerson contributor with a valid email address receives one separate invitation per resource. The GFZ Data Services
                            contact address is included in Cc on every message.
                        </AlertDialogDescription>
                    )}
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <ResourceFeedbackButton resourceId={selectedCount === 1 ? selectedResourceIds[0] : undefined} disabled={isSendingReviewLinks} />
                    <AlertDialogCancel disabled={isSendingReviewLinks}>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                        onClick={(event) => void handleConfirmSendReviewLinks(event)}
                        disabled={isSendingReviewLinks}
                        data-testid={isReviewLinkMigration ? 'resources-confirm-send-review-link-migrations' : 'resources-confirm-send-review-links'}
                    >
                        {isSendingReviewLinks ? 'Queuing...' : isReviewLinkMigration ? 'Send migration notices' : 'Send review links'}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
