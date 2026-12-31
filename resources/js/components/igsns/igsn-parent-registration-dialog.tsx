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
import { formatNumber } from '@/lib/format';

export interface IgsnRegistrationPlan {
    parents: { id: number; identifier: string; title: string | null }[];
    total: number;
    already_registered?: number;
    requires_submission?: boolean;
    is_simulation: boolean;
    approval: string | null;
}

interface IgsnParentRegistrationDialogProps {
    plan?: IgsnRegistrationPlan;
    issues?: string[];
    submitting: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}

export function IgsnParentRegistrationDialog({ plan, issues, submitting, onCancel, onConfirm }: IgsnParentRegistrationDialogProps) {
    return (
        <AlertDialog open={Boolean(plan || issues)} onOpenChange={(open) => !open && !submitting && onCancel()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{plan ? 'Register required parent IGSNs' : 'IGSN registration blocked'}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {plan
                            ? plan.is_simulation
                                ? 'ERNIE will prepare local previews for the required parent IGSNs before the selected samples.'
                                : 'ERNIE will register the required parent IGSNs before the selected samples. Eligible draft landing pages will be published.'
                            : 'Resolve the following parent issues before registering the selected samples.'}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                {plan && (
                    <>
                        <p className="text-sm">
                            {formatNumber(plan.total - plan.parents.length)} selected · {formatNumber(plan.parents.length)} additional parents ·{' '}
                            {formatNumber(plan.total)} total
                            {Boolean(plan.already_registered) && ` · ${plan.already_registered} already registered`}
                        </p>
                        <ol
                            aria-label="Required parent IGSNs"
                            tabIndex={0}
                            className="max-h-64 space-y-2 overflow-auto rounded-md border p-3 text-sm"
                        >
                            {plan.parents.map((parent) => (
                                <li key={parent.id} className="wrap-anywhere">
                                    <span className="font-medium">{parent.identifier}</span>
                                    {parent.title && <span className="ml-2 text-muted-foreground">{parent.title}</span>}
                                </li>
                            ))}
                        </ol>
                    </>
                )}
                {issues && (
                    <ul aria-label="Parent registration issues" tabIndex={0} className="max-h-64 list-disc space-y-2 overflow-auto pl-5 text-sm">
                        {issues.map((issue) => (
                            <li key={issue}>{issue}</li>
                        ))}
                    </ul>
                )}
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={submitting}>{plan ? 'Cancel' : 'Close'}</AlertDialogCancel>
                    {plan && (
                        <Button disabled={submitting} aria-busy={submitting} onClick={onConfirm}>
                            {submitting && <Spinner size="sm" aria-hidden="true" />}
                            {plan.is_simulation ? 'Preview with parents' : 'Register with parents'}
                        </Button>
                    )}
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
