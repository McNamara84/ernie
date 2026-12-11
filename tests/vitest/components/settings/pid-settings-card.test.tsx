import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type PidSettingData, PidSettingsCard } from '@/components/settings/pid-settings-card';

import { renderWithQueryClient as render } from '../../helpers/render-with-query-client';

const inertiaMocks = vi.hoisted(() => ({
    reload: vi.fn(),
}));

vi.mock('@inertiajs/react', () => ({
    router: {
        reload: inertiaMocks.reload,
    },
    usePage: () => ({
        props: {
            auth: {
                user: {
                    id: 1,
                    name: 'Admin User',
                    role: 'admin',
                },
            },
        },
    }),
}));

const raidSetting: PidSettingData = {
    type: 'raid',
    displayName: 'RAiD (Research Activity Identifier)',
    isActive: true,
    isElmoActive: true,
    exists: false,
    itemCount: 0,
    lastUpdated: null,
};

describe('PidSettingsCard update flow', () => {
    let originalFetch: typeof globalThis.fetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
        vi.clearAllMocks();
        Object.defineProperty(document, 'cookie', {
            configurable: true,
            writable: true,
            value: 'XSRF-TOKEN=test-token',
        });
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        vi.restoreAllMocks();
    });

    it.each([false, true])('allows PIDINST refresh at equal counts and displays the published result (exists: %s)', async (exists) => {
        const user = userEvent.setup();
        globalThis.fetch = vi
            .fn()
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({ localCount: 12, remoteCount: 12, updateAvailable: false, comparisonBasis: 'count' }),
            })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ jobId: 'pidinst-job' }) })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    status: 'completed',
                    pidType: 'pid4inst',
                    progress: 'Update completed successfully',
                    exists: true,
                    itemCount: 11,
                    lastUpdated: '2026-10-29T09:00:00Z',
                    completedAt: '2026-10-29T09:05:00Z',
                }),
            });
        const { client } = render(
            <PidSettingsCard
                pidSettings={[{ ...raidSetting, type: 'pid4inst', displayName: 'PIDINST', exists, itemCount: 12 }]}
                onActiveChange={vi.fn()}
                onElmoActiveChange={vi.fn()}
            />,
        );
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        expect(screen.getByRole('button', { name: /update now/i })).toBeEnabled();
        await user.click(screen.getByRole('button', { name: /check for updates/i }));
        expect(await screen.findByText(/metadata freshness has not been checked/i)).toBeInTheDocument();
        expect(screen.queryByText(/Registry is up to date/i)).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /update now/i }));
        expect(await screen.findByText(/11 instruments/i)).toBeInTheDocument();
        expect(screen.queryByText(/12 instruments/i)).not.toBeInTheDocument();
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['pid4inst', 'instruments'] });
    });

    it('retains the ROR and RAiD update gating when counts match', async () => {
        const user = userEvent.setup();
        globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ localCount: 10, remoteCount: 10, updateAvailable: false }) });
        render(<PidSettingsCard pidSettings={[{ ...raidSetting, itemCount: 10 }]} onActiveChange={vi.fn()} onElmoActiveChange={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: /check for updates/i }));
        expect(await screen.findByText(/Registry is up to date/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /update now/i })).not.toBeInTheDocument();
    });

    it('distinguishes source records from offered instruments and reports each source count', async () => {
        const user = userEvent.setup();
        globalThis.fetch = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                localCount: 11,
                remoteCount: 15,
                updateAvailable: true,
                comparisonBasis: 'count',
                sources: { b2inst: { syncedCount: 9, remoteCount: 10 }, datacite: { syncedCount: 6, remoteCount: 5 } },
            }),
        });
        render(
            <PidSettingsCard
                pidSettings={[{ ...raidSetting, type: 'pid4inst', displayName: 'PIDINST' }]}
                onActiveChange={vi.fn()}
                onElmoActiveChange={vi.fn()}
            />,
        );
        await user.click(screen.getByRole('button', { name: /check for updates/i }));
        expect(await screen.findByText(/B2INST: 10 records; DataCite: 5 records/i)).toBeInTheDocument();
        expect(screen.getByText(/ERNIE currently offers 11 instruments/i)).toBeInTheDocument();
        expect(screen.queryByText(/15 instruments/i)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /update now/i })).toBeEnabled();
    });

    it('allows a full refresh after a failed source count check', async () => {
        const user = userEvent.setup();
        globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'DataCite unavailable' }) });
        render(
            <PidSettingsCard
                pidSettings={[{ ...raidSetting, type: 'pid4inst', displayName: 'PIDINST', exists: true, itemCount: 11 }]}
                onActiveChange={vi.fn()}
                onElmoActiveChange={vi.fn()}
            />,
        );
        await user.click(screen.getByRole('button', { name: /check for updates/i }));
        expect(await screen.findByText(/DataCite unavailable/i)).toBeInTheDocument();
        expect(screen.getByText(/11 instruments/i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /update now/i })).toBeEnabled();
    });

    it('retains the offered instrument count when a combined update fails', async () => {
        const user = userEvent.setup();
        globalThis.fetch = vi
            .fn()
            .mockResolvedValueOnce({ ok: true, json: async () => ({ jobId: 'failed-job' }) })
            .mockResolvedValue({
                ok: true,
                json: async () => ({ status: 'failed', pidType: 'pid4inst', progress: 'Update failed', error: 'DataCite page incomplete' }),
            });
        const { client } = render(
            <PidSettingsCard
                pidSettings={[{ ...raidSetting, type: 'pid4inst', displayName: 'PIDINST', exists: true, itemCount: 11 }]}
                onActiveChange={vi.fn()}
                onElmoActiveChange={vi.fn()}
            />,
        );
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        await user.click(screen.getByRole('button', { name: /update now/i }));
        expect(await screen.findByText(/DataCite page incomplete/i)).toBeInTheDocument();
        expect(screen.getByText(/11 instruments/i)).toBeInTheDocument();
        expect(invalidate).not.toHaveBeenCalled();
    });

    it.each([
        ['raid', 'projects'],
        ['ror', 'organizations'],
    ])('shows the published %s data without submitting its parent form', async (type, label) => {
        const user = userEvent.setup();
        const onSubmit = vi.fn();
        const response = (data: unknown) => ({ ok: true, json: async () => data });
        globalThis.fetch = vi
            .fn()
            .mockResolvedValueOnce(response({ localCount: 0, remoteCount: 570, updateAvailable: true }))
            .mockResolvedValueOnce(response({ jobId: 'update-job' }))
            .mockResolvedValueOnce(
                response({
                    status: 'completed',
                    pidType: type,
                    progress: 'Update completed successfully',
                    exists: true,
                    itemCount: 563,
                    lastUpdated: null,
                    completedAt: '2026-06-26T03:00:00Z',
                }),
            );
        const { client } = render(
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    onSubmit();
                }}
            >
                <PidSettingsCard pidSettings={[{ ...raidSetting, type }]} onActiveChange={vi.fn()} onElmoActiveChange={vi.fn()} />
            </form>,
        );
        const invalidate = vi.spyOn(client, 'invalidateQueries');

        await user.click(screen.getByRole('button', { name: /check for updates/i }));
        await user.click(await screen.findByRole('button', { name: /update now/i }));
        expect(await screen.findByText(`563 ${label}`)).toBeInTheDocument();
        expect(screen.getByText('Never')).toBeInTheDocument();
        expect(globalThis.fetch).toHaveBeenCalledTimes(3);
        expect(onSubmit).not.toHaveBeenCalled();
        if (type === 'ror') expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ['ror', 'affiliations'] });
        else expect(invalidate).not.toHaveBeenCalled();
    });
});
