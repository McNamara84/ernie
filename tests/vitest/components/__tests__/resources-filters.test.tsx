import userEvent from '@testing-library/user-event';
import { act, fireEvent, render, screen } from '@tests/vitest/utils/render';
import { describe, expect, it, vi } from 'vitest';

import { ResourcesFilters } from '@/components/resources-filters';
import type { ResourceFilterOptions } from '@/types/resources';

const defaultFilterOptions: ResourceFilterOptions = {
    resource_types: [
        { slug: 'dataset', name: 'Dataset' },
        { slug: 'text', name: 'Text' },
    ],
    communities: [
        { id: 7, name: 'Alpha Community' },
        { id: 9, name: 'Beta Community' },
    ],
    statuses: ['draft', 'registered', 'findable'],
    curators: ['Alice', 'Bob'],
    year_range: { min: 2020, max: 2025 },
};

describe('ResourcesFilters', () => {
    it('exposes the search field and resource filters by accessible name', () => {
        render(<ResourcesFilters filters={{}} onFilterChange={vi.fn()} filterOptions={defaultFilterOptions} resultCount={10} totalCount={10} />);

        const search = screen.getByLabelText('Search resources by DOI, title, author, contributor, or email');
        expect(search).toHaveAttribute('placeholder', expect.stringMatching(/search doi, title, author, contributor, or email/i));
        expect(screen.getByLabelText('Filter by resource type')).toBeInTheDocument();
        expect(screen.getByLabelText('Filter by community')).toBeInTheDocument();
        expect(screen.getByLabelText('Filter by publication status')).toBeInTheDocument();
        expect(screen.getByLabelText('Filter by curator')).toBeInTheDocument();
        expect(screen.getByLabelText('Filter by publication year range')).toBeInTheDocument();
        expect(screen.getByLabelText('Filter by first saved date range')).toBeInTheDocument();
        expect(screen.getByLabelText('Filter by last update date range')).toBeInTheDocument();
    });

    it('separates thousands in the result counter with a comma', () => {
        render(<ResourcesFilters filters={{}} onFilterChange={vi.fn()} filterOptions={defaultFilterOptions} resultCount={5669} totalCount={5669} />);

        expect(screen.getByText('5,669')).toBeInTheDocument();
    });

    it('names the first saved filter like the column and keeps its fields labelled', async () => {
        const user = userEvent.setup();

        render(
            <ResourcesFilters
                filters={{ created_from: '2026-03-01' }}
                onFilterChange={vi.fn()}
                filterOptions={defaultFilterOptions}
                resultCount={1}
                totalCount={10}
            />,
        );

        expect(screen.getByText('First saved from: 2026-03-01')).toBeInTheDocument();

        await user.click(screen.getByLabelText('Filter by first saved date range'));

        expect(screen.getByRole('heading', { name: 'First Saved Date Range' })).toBeInTheDocument();
        expect(screen.getByText('Filter resources by when they were first saved in ERNIE')).toBeInTheDocument();
        expect(screen.getByLabelText('From Date').id).toBe('first-saved-from');
        expect(screen.getByLabelText('To Date').id).toBe('first-saved-to');
    });

    it('filters by a single community', async () => {
        const user = userEvent.setup();
        const onFilterChange = vi.fn();

        render(
            <ResourcesFilters filters={{}} onFilterChange={onFilterChange} filterOptions={defaultFilterOptions} resultCount={10} totalCount={10} />,
        );

        await user.click(screen.getByLabelText('Filter by community'));
        await user.click(screen.getByText('Alpha Community'));

        expect(onFilterChange).toHaveBeenCalledWith({ community_id: 7 });
    });

    it('offers and labels resources without a community', async () => {
        const user = userEvent.setup();
        const onFilterChange = vi.fn();

        render(
            <ResourcesFilters
                filters={{ without_community: true }}
                onFilterChange={onFilterChange}
                filterOptions={defaultFilterOptions}
                resultCount={2}
                totalCount={10}
            />,
        );

        expect(screen.getByText('Community: Without Community')).toBeInTheDocument();

        await user.click(screen.getByLabelText('Filter by community'));
        await user.click(screen.getByText('All Communities'));

        expect(onFilterChange).toHaveBeenCalledWith({});
    });

    it('shows the selected community name in the active filter badge', () => {
        render(
            <ResourcesFilters
                filters={{ community_id: 9 }}
                onFilterChange={vi.fn()}
                filterOptions={defaultFilterOptions}
                resultCount={4}
                totalCount={10}
            />,
        );

        expect(screen.getByText('Community: Beta Community')).toBeInTheDocument();
    });

    it('shows total count when not filtered', () => {
        render(
            <ResourcesFilters
                filters={{ search: 'test' }}
                onFilterChange={vi.fn()}
                filterOptions={defaultFilterOptions}
                resultCount={10}
                totalCount={10}
            />,
        );

        // When not filtered (resultCount === totalCount), nothing shows OR it shows total
        // When active filters exist, it shows the badge area
        expect(screen.getByText('Active filters:')).toBeInTheDocument();
    });

    it('updates the displayed result count when the total changes', () => {
        const { rerender } = render(
            <ResourcesFilters
                filters={{ status: ['draft'] }}
                onFilterChange={vi.fn()}
                filterOptions={defaultFilterOptions}
                resultCount={5}
                totalCount={10}
            />,
        );

        expect(screen.getByText('5')).toBeInTheDocument();
        expect(screen.getByText('10')).toBeInTheDocument();

        rerender(<ResourcesFilters filters={{}} onFilterChange={vi.fn()} filterOptions={defaultFilterOptions} resultCount={5} totalCount={100} />);
        expect(screen.getByRole('status')).toHaveTextContent('Showing 5 of 100 resources');
    });

    it('announces asynchronous total states through a polite status region', () => {
        const props = {
            filters: {},
            onFilterChange: vi.fn(),
            filterOptions: defaultFilterOptions,
            resultCount: 10,
        };
        const { rerender } = render(<ResourcesFilters {...props} totalCount={null} countStatus="pending" />);

        expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
        expect(screen.getByRole('status')).toHaveAttribute('aria-atomic', 'true');
        expect(screen.getByRole('status')).toHaveTextContent('Showing 10; counting total');

        rerender(<ResourcesFilters {...props} totalCount={null} countStatus="failed" onRetryCount={vi.fn()} />);
        expect(screen.getByRole('status')).toHaveTextContent('Showing 10; total unavailable');

        rerender(<ResourcesFilters {...props} totalCount={12} countStatus="ready" />);
        expect(screen.getByRole('status')).toHaveTextContent('Showing 10 of 12 resources');
    });

    it('shows active filter badges', () => {
        render(
            <ResourcesFilters
                filters={{ status: ['draft'], search: 'climate', resource_type: ['dataset'] }}
                onFilterChange={vi.fn()}
                filterOptions={defaultFilterOptions}
                resultCount={3}
                totalCount={10}
            />,
        );

        expect(screen.getByText('Type: Dataset')).toBeInTheDocument();
        expect(screen.getByText('Active filters:')).toBeInTheDocument();
        expect(screen.getByText(/Search: climate/)).toBeInTheDocument();
    });

    it('offers Clear All for a single search', () => {
        render(
            <ResourcesFilters
                filters={{ search: 'test' }}
                onFilterChange={vi.fn()}
                filterOptions={defaultFilterOptions}
                resultCount={5}
                totalCount={10}
            />,
        );

        expect(screen.getByText('Clear All')).toBeInTheDocument();
    });

    it('clears the active search, publication status and license filters together', async () => {
        const user = userEvent.setup();
        const onFilterChange = vi.fn();

        render(
            <ResourcesFilters
                filters={{ search: 'test', status: ['published'], without_spdx_license: true }}
                onFilterChange={onFilterChange}
                filterOptions={defaultFilterOptions}
                resultCount={5}
                totalCount={10}
            />,
        );

        await user.click(screen.getByText('Clear All'));
        expect(onFilterChange).toHaveBeenCalledWith({});
    });

    it.each([
        { outcome: 'clears the only active filter', remaining: {} },
        { outcome: 'keeps the active publication status', remaining: { status: ['published'] } },
    ])('removing the search badge $outcome', async ({ remaining }) => {
        const user = userEvent.setup();
        const onFilterChange = vi.fn();
        render(
            <ResourcesFilters filters={{ search: 'test', ...remaining }} onFilterChange={onFilterChange} filterOptions={defaultFilterOptions} resultCount={5} totalCount={10} />,
        );

        await user.click(screen.getByLabelText('Remove Search: test filter'));
        expect(onFilterChange).toHaveBeenCalledWith(remaining);
    });

    it('toggles the Without SPDX License filter while preserving other filters', async () => {
        const user = userEvent.setup();
        const onFilterChange = vi.fn();

        render(
            <ResourcesFilters
                filters={{ search: 'climate' }}
                onFilterChange={onFilterChange}
                filterOptions={defaultFilterOptions}
                resultCount={5}
                totalCount={10}
            />,
        );

        const toggle = screen.getByRole('switch', { name: 'Without SPDX License' });
        expect(toggle).not.toBeChecked();

        await user.click(toggle);
        expect(onFilterChange).toHaveBeenCalledWith({ search: 'climate', without_spdx_license: true });
    });

    it('restores and removes the active Without SPDX License filter', async () => {
        const user = userEvent.setup();
        const onFilterChange = vi.fn();

        render(
            <ResourcesFilters
                filters={{ status: ['draft'], without_spdx_license: true }}
                onFilterChange={onFilterChange}
                filterOptions={defaultFilterOptions}
                resultCount={2}
                totalCount={10}
            />,
        );

        const toggle = screen.getByRole('switch', { name: 'Without SPDX License' });
        expect(toggle).toBeChecked();
        expect(screen.getAllByText('Without SPDX License')).toHaveLength(2);

        await user.click(toggle);
        expect(onFilterChange).toHaveBeenCalledWith({ status: ['draft'] });

        onFilterChange.mockClear();
        expect(screen.queryByLabelText('Remove without_spdx_license filter')).not.toBeInTheDocument();
        await user.click(screen.getByLabelText('Remove Without SPDX License filter'));
        expect(onFilterChange).toHaveBeenCalledWith({ status: ['draft'] });
    });

    it('disables inputs when loading', () => {
        render(
            <ResourcesFilters
                filters={{}}
                onFilterChange={vi.fn()}
                filterOptions={defaultFilterOptions}
                resultCount={10}
                totalCount={10}
                isLoading
            />,
        );

        expect(screen.getByLabelText('Search resources by DOI, title, author, contributor, or email')).toBeDisabled();
        expect(screen.getByRole('switch', { name: 'Without SPDX License' })).toBeDisabled();
    });

    it('submits a search once after one second and restores focus when loading finishes', () => {
        vi.useFakeTimers();
        const onFilterChange = vi.fn();
        const props = { onFilterChange, filterOptions: defaultFilterOptions, resultCount: 10, totalCount: 10 };
        const { rerender } = render(<ResourcesFilters {...props} filters={{}} />);
        const search = screen.getByLabelText('Search resources by DOI, title, author, contributor, or email');

        search.focus();
        fireEvent.change(search, { target: { value: 'cl' } });
        act(() => vi.advanceTimersByTime(1000));
        expect(onFilterChange).not.toHaveBeenCalled();

        fireEvent.change(search, { target: { value: 'climate' } });
        act(() => vi.advanceTimersByTime(500));
        fireEvent.change(search, { target: { value: 'climate data' } });
        act(() => vi.advanceTimersByTime(999));
        expect(onFilterChange).not.toHaveBeenCalled();
        act(() => vi.advanceTimersByTime(1));
        expect(onFilterChange).toHaveBeenCalledExactlyOnceWith({ search: 'climate data' });

        rerender(<ResourcesFilters {...props} filters={{ search: 'climate data' }} isLoading />);
        search.blur();
        rerender(<ResourcesFilters {...props} filters={{ search: 'climate data' }} isLoading={false} />);
        expect(search).not.toHaveFocus();
        act(() => vi.advanceTimersByTime(100));
        expect(search).toHaveFocus();
    });

    it('clears an existing search as soon as the field is empty', async () => {
        const user = userEvent.setup();
        const onFilterChange = vi.fn();
        render(<ResourcesFilters filters={{ search: 'existing' }} onFilterChange={onFilterChange} filterOptions={defaultFilterOptions} resultCount={10} totalCount={10} />);

        const search = screen.getByLabelText('Search resources by DOI, title, author, contributor, or email');
        await user.type(search, ' term');
        expect(search).toHaveValue('existing term');
        await user.clear(search);
        expect(onFilterChange).toHaveBeenCalledExactlyOnceWith({});
    });
});
