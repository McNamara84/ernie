import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { fireEvent, render, screen, waitFor, within } from '@tests/vitest/utils/render';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IgsnCommunityDialog } from '@/components/igsns/igsn-community-dialog';
import { ApiError } from '@/lib/api-client';

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));
vi.mock('sonner', () => ({ toast: { success: toastSuccess } }));

const communities = [
    { id: 1, name: 'EnMAP' },
    { id: 2, name: 'ICDP' },
    { id: 3, name: 'Medusa' },
];
const sample = (id: number, community_id: number | null = null): ComponentProps<typeof IgsnCommunityDialog>['igsns'][number] => ({
    id,
    igsn: `SAMPLE-${id}`,
    title: `Rock ${id}`,
    community_id,
});

function renderDialog(igsns: ReturnType<typeof sample>[]) {
    const onClose = vi.fn();
    const onAssigned = vi.fn();
    render(<IgsnCommunityDialog igsns={igsns} igsnCommunities={communities.slice(1)} onClose={onClose} onAssigned={onAssigned} />);

    return { user: userEvent.setup(), onClose, onAssigned };
}

async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
    const dropdown = screen.getByRole('combobox', { name: 'Community' });
    await waitFor(() => expect(dropdown).toBeEnabled());
    await user.click(dropdown);
    await user.click(await screen.findByRole('option', { name }));
}

beforeEach(() => {
    mockApi.get.mockReset().mockResolvedValue(communities);
    mockApi.patch.mockReset().mockResolvedValue({ message: 'Assigned.' });
    toastSuccess.mockReset();
});

describe('IgsnCommunityDialog', () => {
    it('assigns one unassigned IGSN to the chosen community', async () => {
        const { user, onAssigned } = renderDialog([sample(8)]);
        expect(screen.getByRole('dialog', { name: 'Assign community' })).toHaveTextContent('Choose the community for SAMPLE-8.');
        expect(screen.getByRole('button', { name: 'Assign' })).toBeDisabled();

        await choose(user, 'EnMAP');
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Assign' }));

        await waitFor(() => expect(onAssigned).toHaveBeenCalledOnce());
        expect(mockApi.patch).toHaveBeenCalledExactlyOnceWith('/igsns/batch/community', { ids: [8], community_id: 1 });
        expect(toastSuccess).toHaveBeenCalledWith('Assigned.');
    });

    it('lists communities with IGSNs before the others', async () => {
        const { user } = renderDialog([sample(8)]);
        const dropdown = screen.getByRole('combobox', { name: 'Community' });
        await waitFor(() => expect(dropdown).toBeEnabled());
        await user.click(dropdown);

        const names = (group: string) => within(screen.getByRole('group', { name: group })).getAllByRole('option');
        expect(names('Communities with IGSNs').map((option) => option.textContent)).toEqual(['ICDP', 'Medusa']);
        expect(names('Other communities').map((option) => option.textContent)).toEqual(['EnMAP']);
    });

    it('preselects the shared community and announces its replacement', async () => {
        const { user } = renderDialog([sample(8, 2)]);
        await waitFor(() => expect(screen.getByRole('combobox', { name: 'Community' })).toHaveTextContent('ICDP'));
        expect(screen.getByRole('button', { name: 'Assign' })).toBeDisabled();

        await choose(user, 'Medusa');
        expect(screen.getByRole('status')).toHaveTextContent('This replaces the current community ICDP.');
        expect(screen.getByRole('button', { name: 'Assign' })).toBeEnabled();
    });

    it('counts the selected IGSNs that already belong to another community', async () => {
        const { user, onAssigned } = renderDialog([sample(8, 2), sample(11, 3), sample(42)]);
        expect(screen.getByRole('dialog')).toHaveTextContent('Choose the community for the 3 selected IGSNs.');
        expect(screen.getByRole('combobox', { name: 'Community' })).toHaveTextContent('Loading communities…');

        await choose(user, 'EnMAP');
        expect(screen.getByRole('status')).toHaveTextContent('2 of 3 IGSNs already belong to another community.');
        await choose(user, 'Medusa');
        expect(screen.getByRole('status')).toHaveTextContent('1 of 3 IGSNs already belongs to another community.');
        await user.click(screen.getByRole('button', { name: 'Assign' }));

        await waitFor(() => expect(onAssigned).toHaveBeenCalledOnce());
        expect(mockApi.patch).toHaveBeenCalledExactlyOnceWith('/igsns/batch/community', { ids: [8, 11, 42], community_id: 3 });
    });

    it('stays open with the server message if the assignment fails', async () => {
        mockApi.patch.mockRejectedValueOnce(new ApiError('Request failed', 422, { message: 'Some selected resources are not valid IGSNs.' }));
        const { user, onAssigned } = renderDialog([sample(8), sample(11)]);
        await choose(user, 'ICDP');
        await user.click(screen.getByRole('button', { name: 'Assign' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Some selected resources are not valid IGSNs.');
        expect(onAssigned).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: 'Assign' }));
        await waitFor(() => expect(onAssigned).toHaveBeenCalledOnce());
    });

    it('cannot be closed or sent twice while the assignment is running', async () => {
        const request = Promise.withResolvers<{ message: string }>();
        mockApi.patch.mockReturnValueOnce(request.promise);
        const { user, onClose, onAssigned } = renderDialog([sample(8)]);
        await choose(user, 'ICDP');
        await user.click(screen.getByRole('button', { name: 'Assign' }));

        await waitFor(() => expect(screen.getByRole('button', { name: 'Assign' })).toBeDisabled());
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
        await user.keyboard('{Escape}');
        expect(onClose).not.toHaveBeenCalled();

        request.resolve({ message: 'Assigned.' });
        await waitFor(() => expect(onAssigned).toHaveBeenCalledOnce());
        expect(mockApi.patch).toHaveBeenCalledOnce();
    });

    it('identifies an IGSN and its community without their names', async () => {
        mockApi.get.mockResolvedValueOnce(communities.slice(0, 2));
        const { user } = renderDialog([{ ...sample(8, 3), igsn: null }]);
        expect(screen.getByRole('dialog')).toHaveTextContent('Choose the community for Rock 8.');

        await choose(user, 'ICDP');
        expect(screen.getByRole('status').textContent).toBe('This replaces the current community.');
    });

    it('ignores a submission without a chosen community', async () => {
        renderDialog([sample(8)]);
        await waitFor(() => expect(screen.getByRole('combobox', { name: 'Community' })).toBeEnabled());
        fireEvent.submit(screen.getByRole('button', { name: 'Assign' }).closest('form')!);
        expect(mockApi.patch).not.toHaveBeenCalled();
    });

    it('closes with Escape', async () => {
        const { user, onClose } = renderDialog([sample(8)]);
        await user.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('offers a retry if the communities cannot be loaded', async () => {
        mockApi.get.mockRejectedValueOnce(new Error('Offline'));
        const { user } = renderDialog([sample(8)]);
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the communities.');
        expect(screen.getByRole('combobox', { name: 'Community' })).toBeDisabled();

        await user.click(screen.getByRole('button', { name: 'Retry' }));
        await choose(user, 'ICDP');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('reports that no community exists', async () => {
        mockApi.get.mockResolvedValueOnce([]);
        const { user, onClose } = renderDialog([sample(8)]);
        expect(await screen.findByText('No communities available.')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onClose).toHaveBeenCalledOnce();
    });
});
