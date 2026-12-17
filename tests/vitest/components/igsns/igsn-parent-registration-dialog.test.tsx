import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { IgsnParentRegistrationDialog, type IgsnRegistrationPlan } from '@/components/igsns/igsn-parent-registration-dialog';

const plan: IgsnRegistrationPlan = {
    parents: [
        { id: 8, identifier: '10.60510/root', title: 'Borehole' },
        { id: 10, identifier: '10.60510/parent', title: null },
    ],
    total: 3,
    is_simulation: false,
    approval: 'parent-approval',
};

describe('IGSN parent registration dialog', () => {
    it('shows the additional parents and confirms the production action', async () => {
        const user = userEvent.setup();
        const onConfirm = vi.fn();
        const onCancel = vi.fn();
        render(<IgsnParentRegistrationDialog plan={plan} submitting={false} onCancel={onCancel} onConfirm={onConfirm} />);

        const dialog = screen.getByRole('alertdialog', { name: 'Register required parent IGSNs' });
        const parents = within(dialog).getByRole('list', { name: 'Required parent IGSNs' });
        expect(
            within(parents)
                .getAllByRole('listitem')
                .map((item) => item.textContent),
        ).toEqual(['10.60510/rootBorehole', '10.60510/parent']);
        expect(within(dialog).getByText('1 selected · 2 additional parents · 3 total')).toBeVisible();
        expect(within(dialog).getByText(/draft landing pages will be published/)).toBeVisible();

        await user.click(within(dialog).getByRole('button', { name: 'Register with parents' }));
        expect(onConfirm).toHaveBeenCalledOnce();
        expect(onCancel).not.toHaveBeenCalled();
    });

    it('offers cancellation and distinguishes a local preview from production', async () => {
        const user = userEvent.setup();
        const onConfirm = vi.fn();
        const onCancel = vi.fn();
        render(<IgsnParentRegistrationDialog plan={{ ...plan, is_simulation: true }} submitting={false} onCancel={onCancel} onConfirm={onConfirm} />);
        expect(screen.getByText(/prepare local previews/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Preview with parents' })).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onCancel).toHaveBeenCalledOnce();
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it('disables both actions while the confirmation is being submitted', async () => {
        const user = userEvent.setup();
        const onCancel = vi.fn();
        const onConfirm = vi.fn();
        render(<IgsnParentRegistrationDialog plan={plan} submitting onCancel={onCancel} onConfirm={onConfirm} />);
        expect(screen.getByRole('button', { name: 'Register with parents' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
        await user.keyboard('{Escape}');
        expect(onCancel).not.toHaveBeenCalled();
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it('provides a dismissal action for blocked registrations', async () => {
        const user = userEvent.setup();
        const onCancel = vi.fn();
        const issue = 'Parent IGSN 10.60510/root: A landing page is required.';
        render(<IgsnParentRegistrationDialog issues={[issue]} submitting={false} onCancel={onCancel} onConfirm={vi.fn()} />);
        const dialog = screen.getByRole('alertdialog', { name: 'IGSN registration blocked' });
        expect(within(dialog).getByRole('listitem')).toHaveTextContent(issue);
        expect(within(dialog).getAllByRole('button')).toHaveLength(1);
        await user.click(within(dialog).getByRole('button', { name: 'Close' }));
        expect(onCancel).toHaveBeenCalledOnce();
    });
});
