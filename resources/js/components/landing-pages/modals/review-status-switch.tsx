import { type Dispatch, type SetStateAction, useState } from 'react';
import { toast } from 'sonner';

import { getLandingPageRequestErrorMessage, isLandingPageNotFoundError } from '@/components/landing-pages/modals/landing-page-modal-helpers';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { apiRequest } from '@/lib/api-client';
import type { LandingPageConfig, LandingPageReviewStatus } from '@/types/landing-page';

export function useLandingPageReviewStatus(
    resourceId: number | null | undefined,
    currentConfig: LandingPageConfig | null,
    setCurrentConfig: Dispatch<SetStateAction<LandingPageConfig | null>>,
    setPreviewUrl: (url: string) => void,
    onReviewStatusChanged?: (status: LandingPageReviewStatus['public_status']) => void,
) {
    const [isSavingReview, setIsSavingReview] = useState(false);
    const handleReviewStatusChange = async (enabled: boolean) => {
        if (!currentConfig?.review_status || isSavingReview) return;

        const pageId = currentConfig.id;
        const url = `/resources/${resourceId}/landing-page`;
        const applyReviewStatus = (status?: LandingPageReviewStatus) => {
            setCurrentConfig((config) => (config?.id === pageId ? { ...config, review_status: status } : config));
            if (status) onReviewStatusChanged?.(status.public_status);
        };

        setIsSavingReview(true);
        try {
            const data = await apiRequest<{ review_status: LandingPageReviewStatus }>(`${url}/review-status`, {
                method: 'PUT',
                body: {
                    landing_page_id: pageId,
                    enabled,
                },
            });
            applyReviewStatus(data.review_status);
        } catch (error) {
            toast.error(getLandingPageRequestErrorMessage(error, 'Failed to update the review status.'));
            // Reconcile an uncertain write or a changed preview without hydrating over other form edits.
            try {
                const data = await apiRequest<{ landing_page: LandingPageConfig }>(url);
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
    return { isSavingReview, handleReviewStatusChange };
}

export function ReviewStatusSwitch({
    state,
    saving,
    offSetsDraft = false,
    onChange,
}: {
    state: LandingPageReviewStatus;
    saving: boolean;
    /** Samples return to the status derived from their registration instead. */
    offSetsDraft?: boolean;
    onChange: (enabled: boolean) => void;
}) {
    const inReview = state.manual || state.public_status === 'review';

    return (
        <>
            <div className="flex items-center gap-2">
                <Switch
                    id="resource-in-review"
                    aria-describedby="resource-in-review-help"
                    checked={inReview}
                    disabled={saving || state.disabled_reason !== null}
                    onCheckedChange={onChange}
                />
                <Label htmlFor="resource-in-review">Resource in review</Label>
            </div>
            <p id="resource-in-review-help" className="text-xs text-blue-700 dark:text-blue-300" aria-live="polite">
                {saving
                    ? 'Saving review status…'
                    : (state.disabled_reason ??
                      (state.manual && state.public_status === 'draft'
                          ? 'Review resumes when the required fields are complete. You can turn it off here.'
                          : offSetsDraft && inReview
                            ? 'Turn this off to set the resource to Draft. Saves immediately without sending email.'
                            : 'Saves immediately without sending email.'))}
            </p>
        </>
    );
}
