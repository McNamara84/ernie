import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { isContactPersonRole, normaliseContributorRoleLabel } from '@/lib/contributors';

import type { ContributorEntry } from '../fields/contributor';
import { willKeepContributorContact } from '../utils/make-author';

interface MakeAuthorDialogProps {
    contributor: ContributorEntry | undefined;
    onClose: () => void;
    onConfirm: () => void;
    onCloseAutoFocus: (event: Event) => void;
}

export function MakeAuthorDialog({ contributor, onClose, onConfirm, onCloseAutoFocus }: MakeAuthorDialogProps) {
    const keepContact = contributor !== undefined && willKeepContributorContact(contributor);
    const lostRoles = new Set(
        contributor?.roles
            .map(({ value }) => normaliseContributorRoleLabel(value))
            .filter((role) => role && !(keepContact && isContactPersonRole(role))),
    );
    const name = contributor?.type === 'person' ? `${contributor.firstName} ${contributor.lastName}`.trim() : contributor?.institutionName.trim();

    return (
        <Dialog open={contributor !== undefined} onOpenChange={(open) => !open && onClose()}>
            <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
                <DialogHeader>
                    <DialogTitle>Make Author</DialogTitle>
                    <DialogDescription>Do you want to make {name || 'this contributor'} an author?</DialogDescription>
                </DialogHeader>
                {lostRoles.size > 0 && (
                    <div className="space-y-2 text-sm">
                        <p>If you make this contributor an author, the following roles will be lost.</p>
                        <ul className="list-disc space-y-1 pl-5">
                            {[...lostRoles].map((role) => (
                                <li key={role}>{role}</li>
                            ))}
                        </ul>
                    </div>
                )}
                {keepContact && <p className="text-sm">The Contact Person role, email address and website will be carried over to the author.</p>}
                <DialogFooter>
                    <DialogClose asChild>
                        <Button type="button" variant="outline">
                            No
                        </Button>
                    </DialogClose>
                    <Button type="button" onClick={onConfirm}>
                        Yes
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
