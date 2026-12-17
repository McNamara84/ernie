/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PortalCommunityFilter } from '@/components/portal/PortalCommunityFilter';
import type { CommunityFacet } from '@/types/portal';

describe('PortalCommunityFilter', () => {
    const facets: CommunityFacet[] = [
        { name: 'EPOS', count: 3 },
        { name: 'GEOFON', count: 15 },
        { name: 'GFZ Data Services', count: 1_234 },
    ];

    const defaultProps = {
        facets,
        selectedNames: [] as string[],
        onSelectionChange: vi.fn(),
    };


    it('shows the search, communities, and resource counts inline without another trigger', () => {
        render(<PortalCommunityFilter {...defaultProps} />);

        expect(screen.getByPlaceholderText('Search communities...')).toBeVisible();
        expect(screen.getByRole('group', { name: 'Communities' })).toBeVisible();
        expect(screen.getByText('EPOS')).toBeVisible();
        expect(screen.getByText('GEOFON')).toBeVisible();
        expect(screen.getByText('GFZ Data Services')).toBeVisible();
        expect(screen.getByText('3')).toBeVisible();
        expect(screen.getByText('15')).toBeVisible();
        expect(screen.getByText('1,234')).toBeVisible();
        expect(screen.queryByText('All Communities')).not.toBeInTheDocument();
    });

    it('preserves the facet order supplied by the backend', () => {
        render(<PortalCommunityFilter {...defaultProps} />);

        const checkboxes = within(screen.getByRole('group', { name: 'Communities' })).getAllByRole('checkbox');

        expect(checkboxes.map((checkbox) => checkbox.getAttribute('aria-label'))).toEqual([
            'Select EPOS',
            'Select GEOFON',
            'Select GFZ Data Services',
        ]);
    });

    it('selects an unchecked community while preserving existing selections', async () => {
        const user = userEvent.setup();
        const onSelectionChange = vi.fn();

        render(<PortalCommunityFilter {...defaultProps} selectedNames={['EPOS']} onSelectionChange={onSelectionChange} />);

        await user.click(screen.getByRole('checkbox', { name: 'Select GEOFON' }));

        expect(onSelectionChange).toHaveBeenCalledWith(['EPOS', 'GEOFON']);
    });

    it('deselects a checked community from its checkbox', async () => {
        const user = userEvent.setup();
        const onSelectionChange = vi.fn();

        render(<PortalCommunityFilter {...defaultProps} selectedNames={['EPOS', 'GEOFON']} onSelectionChange={onSelectionChange} />);

        expect(screen.getByRole('checkbox', { name: 'Select EPOS' })).toBeChecked();
        await user.click(screen.getByRole('checkbox', { name: 'Select EPOS' }));

        expect(onSelectionChange).toHaveBeenCalledWith(['GEOFON']);
    });

    it('shows selected communities as removable chips', async () => {
        const user = userEvent.setup();
        const onSelectionChange = vi.fn();

        render(<PortalCommunityFilter {...defaultProps} selectedNames={['EPOS', 'GEOFON']} onSelectionChange={onSelectionChange} />);

        await user.click(screen.getByRole('button', { name: 'Remove GEOFON' }));

        expect(onSelectionChange).toHaveBeenCalledWith(['EPOS']);
    });

    it('filters communities through the inline search without changing their selection', async () => {
        const user = userEvent.setup();

        render(<PortalCommunityFilter {...defaultProps} selectedNames={['EPOS']} />);

        await user.type(screen.getByPlaceholderText('Search communities...'), 'geo');

        expect(screen.getByText('GEOFON')).toBeVisible();
        expect(screen.queryByRole('checkbox', { name: 'Select EPOS' })).not.toBeInTheDocument();
        expect(screen.queryByText('GFZ Data Services')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Remove EPOS' })).toBeVisible();
    });

    it('shows a no-match state for an unsuccessful search', async () => {
        const user = userEvent.setup();

        render(<PortalCommunityFilter {...defaultProps} />);

        await user.type(screen.getByPlaceholderText('Search communities...'), 'missing');

        expect(screen.getByText('No matching values.')).toBeVisible();
        expect(screen.queryByRole('group', { name: 'Communities' })).not.toBeInTheDocument();
    });

    it('shows an empty state without rendering a redundant search field', () => {
        render(<PortalCommunityFilter {...defaultProps} facets={[]} />);

        expect(screen.getByText('No communities available.')).toBeVisible();
        expect(screen.queryByPlaceholderText('Search communities...')).not.toBeInTheDocument();
    });

    it('keeps a selected URL value removable when it is absent from the available facets', async () => {
        const user = userEvent.setup();
        const onSelectionChange = vi.fn();

        render(<PortalCommunityFilter facets={[]} selectedNames={['Missing community']} onSelectionChange={onSelectionChange} />);

        await user.click(screen.getByRole('button', { name: 'Remove Missing community' }));

        expect(onSelectionChange).toHaveBeenCalledWith([]);
    });

    it('keeps a long selected value absent from the facets readable and keyboard removable', async () => {
        const user = userEvent.setup();
        const onSelectionChange = vi.fn();
        const longName = 'CommunityWithAnUnbrokenIdentifierABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

        render(<PortalCommunityFilter facets={[]} selectedNames={[longName]} onSelectionChange={onSelectionChange} />);

        expect(screen.getByText(longName)).toBeVisible();
        await user.tab();
        expect(screen.getByRole('button', { name: `Remove ${longName}` })).toHaveFocus();
        await user.keyboard('{Enter}');

        expect(onSelectionChange).toHaveBeenCalledWith([]);
    });

    it('describes the unchanged OR semantics', () => {
        render(<PortalCommunityFilter {...defaultProps} />);

        expect(screen.getByText('A result may match any selected community.')).toBeVisible();
    });
});
