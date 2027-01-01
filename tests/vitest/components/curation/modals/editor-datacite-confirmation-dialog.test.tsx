import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { settleRender } from '@tests/vitest/helpers/settled-render';
import { render as rawRender, screen, waitFor } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EditorDataCiteConfirmationDialog } from '@/components/curation/modals/editor-datacite-confirmation-dialog';

vi.mock('@/components/user-feedback-dialog', () => ({ ResourceFeedbackButton: () => null }));

const render = settleRender(rawRender);

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

const defaultProps = {
    open: true,
    action: 'register' as const,
    doi: '',
    hasLandingPage: true,
    isSubmitting: false,
    submittingAction: null,
    error: null,
    orcidBlockers: [],
    orcidWarnings: [],
    onClose: vi.fn(),
    onConfirm: vi.fn(),
};

function mockStatus(status: { state: string; can_publish: boolean }) {
    mockApi.get.mockImplementation((url) =>
        Promise.resolve(
            url.endsWith('/datacite-status')
                ? { mode: 'test', can_update: false, publication: null, ...status }
                : { test: ['10.83279'], production: ['10.5880'], test_mode: true },
        ),
    );
}

describe('EditorDataCiteConfirmationDialog', () => {
    beforeEach(() => {
        mockApi.get.mockResolvedValue({
            test: ['10.83279'],
            production: ['10.5880'],
            test_mode: true,
        });
    });

    it('requires an explicit confirmation and passes the configured prefix', async () => {
        const user = userEvent.setup();
        const onConfirm = vi.fn();

        await render(<EditorDataCiteConfirmationDialog {...defaultProps} onConfirm={onConfirm} />);

        expect(screen.getByText(/publish the landing page, then publish the DOI at DataCite/i)).toBeInTheDocument();
        expect(onConfirm).not.toHaveBeenCalled();

        const confirmButton = await screen.findByTestId('confirm-editor-datacite-action');
        await waitFor(() => expect(confirmButton).toBeEnabled());
        await user.click(confirmButton);

        expect(onConfirm).toHaveBeenCalledWith({ action: 'register', prefix: '10.83279', force: false, submittingAction: 'submit' });
    });

    it('labels the title in a way that fits every resource type', async () => {
        await render(<EditorDataCiteConfirmationDialog {...defaultProps} title="Seismic processing toolbox" />);

        expect(screen.getByText('Seismic processing toolbox').closest('[role="alert"]')).toHaveTextContent('ResourceSeismic processing toolbox');
        expect(screen.queryByText('Dataset')).not.toBeInTheDocument();
    });

    it('explains that an update changes the existing DOI and a local save may remain on failure', async () => {
        await render(<EditorDataCiteConfirmationDialog {...defaultProps} action="update" doi="10.5880/existing" />);
        expect(screen.getByText(/Visibility stays unchanged. Local changes remain saved if the transfer fails/i)).toBeInTheDocument();
    });

    it('closes without confirming and explains the landing-page continuation', async () => {
        const user = userEvent.setup();
        const onClose = vi.fn();
        const onConfirm = vi.fn();

        await render(<EditorDataCiteConfirmationDialog {...defaultProps} hasLandingPage={false} onClose={onClose} onConfirm={onConfirm} />);

        expect(screen.getByText('Landing page setup follows')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(onClose).toHaveBeenCalledOnce();
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it('blocks an existing DOI update when its environment cannot be loaded', async () => {
        const user = userEvent.setup();
        const onConfirm = vi.fn();
        mockApi.get.mockRejectedValueOnce(new Error('Configuration unavailable'));

        await render(<EditorDataCiteConfirmationDialog {...defaultProps} action="update" doi="10.5880/existing" onConfirm={onConfirm} />);

        expect(await screen.findByText('DOI prefix configuration unavailable')).toBeInTheDocument();
        expect(screen.getByText(/The environment must be verified/)).toBeInTheDocument();

        const confirmButton = screen.getByTestId('confirm-editor-datacite-action');
        await waitFor(() => expect(confirmButton).toBeDisabled());
        await user.click(confirmButton);

        expect(onConfirm).not.toHaveBeenCalled();
    });

    it('keeps a prefix configuration failure blocking for a new DOI registration', async () => {
        mockApi.get.mockRejectedValueOnce(new Error('Configuration unavailable'));

        await render(<EditorDataCiteConfirmationDialog {...defaultProps} />);

        expect(await screen.findByText('DataCite action unavailable')).toBeInTheDocument();
        expect(screen.getByTestId('confirm-editor-datacite-action')).toBeDisabled();
    });

    it('offers retry and override actions for transient ORCID warnings', async () => {
        const user = userEvent.setup();
        const onConfirm = vi.fn();
        const warning = {
            severity: 'warning' as const,
            reason: 'timeout' as const,
            role: 'creator' as const,
            position: 1,
            orcid: '0000-0002-1825-0097',
            displayName: 'Ada Lovelace',
        };

        await render(<EditorDataCiteConfirmationDialog {...defaultProps} onConfirm={onConfirm} orcidWarnings={[warning]} />);

        await waitFor(() => expect(screen.getByTestId('editor-orcid-preflight-retry')).toBeEnabled());
        await user.click(screen.getByTestId('editor-orcid-preflight-retry'));
        await user.click(screen.getByTestId('editor-orcid-preflight-override'));

        expect(onConfirm).toHaveBeenNthCalledWith(1, { action: 'register', prefix: '10.83279', force: false, submittingAction: 'retry' });
        expect(onConfirm).toHaveBeenNthCalledWith(2, { action: 'register', prefix: '10.83279', force: true, submittingAction: 'override' });
    });

    it.each(['missing', 'draft'])('offers explicit publication for an existing DOI with DataCite state %s', async (state) => {
        const user = userEvent.setup();
        const onConfirm = vi.fn();
        mockApi.get.mockImplementation((url) =>
            Promise.resolve(
                url.endsWith('/datacite-status')
                    ? { state, mode: 'test', can_update: false, can_publish: true, publication: null }
                    : { test: ['10.83279'], production: ['10.5880'], test_mode: true },
            ),
        );

        await render(
            <EditorDataCiteConfirmationDialog {...defaultProps} action="update" resourceId={42} doi="10.83279/preassigned" onConfirm={onConfirm} />,
        );

        const confirmButton = await screen.findByRole('button', { name: 'Publish DOI and landing page' });
        expect(screen.getByRole('heading', { name: 'Confirm DOI and landing page publication' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Update DataCite metadata' })).not.toBeInTheDocument();
        expect(onConfirm).not.toHaveBeenCalled();
        await user.click(confirmButton);

        expect(onConfirm).toHaveBeenCalledWith({ action: 'register', prefix: '', force: false, submittingAction: 'submit' });
    });

    it('keeps the action disabled when the DOI is missing and publication is unavailable', async () => {
        mockApi.get.mockImplementation((url) =>
            Promise.resolve(
                url.endsWith('/datacite-status')
                    ? { state: 'missing', mode: 'test', can_update: false, can_publish: false, publication: null }
                    : { test: ['10.83279'], production: ['10.5880'], test_mode: true },
            ),
        );

        await render(<EditorDataCiteConfirmationDialog {...defaultProps} action="update" resourceId={42} doi="10.83279/preassigned" />);

        expect(await screen.findByRole('status')).toHaveTextContent('missing');
        expect(screen.getByTestId('confirm-editor-datacite-action')).toBeDisabled();
    });

    it.each([
        { state: 'unassigned', doi: '', prefix: '10.83279' },
        { state: 'missing', doi: '10.83279/preassigned', prefix: '' },
    ])('continues to the landing page setup for a saved resource with DataCite state $state', async ({ state, doi, prefix }) => {
        const user = userEvent.setup();
        const onConfirm = vi.fn();
        mockStatus({ state, can_publish: false });

        await render(<EditorDataCiteConfirmationDialog {...defaultProps} hasLandingPage={false} resourceId={42} doi={doi} onConfirm={onConfirm} />);

        expect(await screen.findByRole('status')).not.toHaveTextContent('Publication is unavailable');
        expect(screen.getByText('Landing page setup follows')).toBeInTheDocument();
        const confirmButton = screen.getByTestId('confirm-editor-datacite-action');
        expect(confirmButton).toBeEnabled();
        await user.click(confirmButton);

        expect(onConfirm).toHaveBeenCalledWith({ action: 'register', prefix, force: false, submittingAction: 'submit' });
    });

    it('gives a reason when the existing landing page does not allow a publication', async () => {
        mockStatus({ state: 'unassigned', can_publish: false });

        await render(<EditorDataCiteConfirmationDialog {...defaultProps} resourceId={42} />);

        expect(await screen.findByRole('status')).toHaveTextContent('Publication is unavailable');
        expect(screen.getByTestId('confirm-editor-datacite-action')).toBeDisabled();
    });

    it('keeps the action disabled without a landing page when the DataCite status cannot be loaded', async () => {
        mockApi.get.mockImplementation((url) =>
            url.endsWith('/datacite-status')
                ? Promise.reject(new Error('Unavailable'))
                : Promise.resolve({ test: ['10.83279'], production: ['10.5880'], test_mode: true }),
        );

        await render(<EditorDataCiteConfirmationDialog {...defaultProps} hasLandingPage={false} resourceId={42} />);

        expect(await screen.findByText('DataCite action unavailable')).toBeInTheDocument();
        expect(screen.getByTestId('confirm-editor-datacite-action')).toBeDisabled();
    });

    it('does not load remote state until an explicit action opens', async () => {
        await render(<EditorDataCiteConfirmationDialog {...defaultProps} open={false} resourceId={42} doi="10.83279/preassigned" />);
        expect(mockApi.get).not.toHaveBeenCalled();
    });
});
