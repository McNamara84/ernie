import { CloudUpload, Globe, Trash2, Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { formatNumber } from '@/lib/format';

interface BulkActionsToolbarProps {
    selectedCount: number;
    onDelete: () => void;
    onRegister?: () => void;
    onSetupLandingPages?: () => void;
    onAssignCommunity: () => void;
    onReviewCitations?: () => void;
    canDelete: boolean;
    onSendReviewLinks?: () => void;
    reviewLinkUnavailable?: string;
    isDeleting?: boolean;
    isRegistering?: boolean;
}

/**
 * Toolbar component for bulk actions on IGSN list.
 *
 * Provides the actions that apply to every selected IGSN.
 */
export function BulkActionsToolbar({
    selectedCount,
    onDelete,
    onRegister,
    onSetupLandingPages,
    onAssignCommunity,
    onReviewCitations,
    onSendReviewLinks,
    reviewLinkUnavailable,
    canDelete,
    isDeleting = false,
    isRegistering = false,
}: BulkActionsToolbarProps) {
    if (selectedCount === 0) {
        return null;
    }

    return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/50 px-4 py-2">
            <span className="text-sm text-muted-foreground">
                {formatNumber(selectedCount)} {selectedCount === 1 ? 'item' : 'items'} selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
                {onSendReviewLinks && (
                    <span title={reviewLinkUnavailable}>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={onSendReviewLinks}
                            disabled={!!reviewLinkUnavailable || isDeleting || isRegistering}
                        >
                            {selectedCount === 1 ? 'Send review link' : 'Send review links'}
                        </Button>
                    </span>
                )}
                {onReviewCitations && (
                    <Button variant="outline" size="sm" onClick={onReviewCitations} disabled={isDeleting || isRegistering}>
                        Review citation labels
                    </Button>
                )}
                <Button variant="outline" size="sm" onClick={onAssignCommunity} disabled={isDeleting || isRegistering}>
                    <Users className="mr-2 size-4" />
                    Assign community
                </Button>
                {onSetupLandingPages && (
                    <Button variant="outline" size="sm" onClick={onSetupLandingPages} disabled={isDeleting || isRegistering}>
                        <Globe className="mr-2 size-4" />
                        Set up landing pages
                    </Button>
                )}
                {onRegister && (
                    <Button variant="default" size="sm" onClick={onRegister} disabled={isRegistering || isDeleting}>
                        {isRegistering ? (
                            <>
                                <Spinner size="sm" className="mr-2" />
                                Registering...
                            </>
                        ) : (
                            <>
                                <CloudUpload className="mr-2 size-4" />
                                Register Selected
                            </>
                        )}
                    </Button>
                )}

                {canDelete && (
                    <Button variant="destructive" size="sm" onClick={onDelete} disabled={isDeleting || isRegistering}>
                        <Trash2 className="mr-2 size-4" />
                        {isDeleting ? 'Deleting...' : 'Delete'}
                    </Button>
                )}
            </div>
        </div>
    );
}
