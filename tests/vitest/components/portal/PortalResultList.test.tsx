import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { render, screen } from '@tests/vitest/utils/render';
import { describe, expect, it, vi } from 'vitest';

import { PortalResultList } from '@/components/portal/PortalResultList';
import type { PortalPagination, PortalResource, PortalSort } from '@/types/portal';

/**
 * Factory to create a mock PortalResource
 */
function createMockResource(id: number, overrides: Partial<PortalResource> = {}): PortalResource {
    return {
        id,
        title: `Resource ${id}`,
        doi: `10.5880/GFZ.TEST.${id}`,
        resourceType: 'Dataset',
        resourceTypeSlug: 'dataset',
        isIgsn: false,
        year: 2024,
        landingPageUrl: `/landing/resource-${id}`,
        creators: [{ name: `Author ${id}` }],
        searchMatches: [],
        geoLocations: [],
        ...overrides,
    };
}

/**
 * Factory to create mock pagination
 */
function createMockPagination(overrides: Partial<PortalPagination> = {}): PortalPagination {
    return {
        current_page: 1,
        last_page: 1,
        per_page: 20,
        from: 1,
        to: 10,
        total: 10,
        has_more: false,
        count_status: 'ready',
        filter_fingerprint: 'default-fingerprint',
        ...overrides,
    };
}

describe('PortalResultList', () => {
    const defaultProps = {
        basePath: '/doi-search' as const,
        resources: [createMockResource(1), createMockResource(2), createMockResource(3)],
        pagination: createMockPagination({ from: 1, to: 3, total: 3 }),
        onPageChange: vi.fn(),
        onPageSizeChange: vi.fn(),
        onSortChange: vi.fn(),
        isLoading: false,
    };

    describe('Page Size', () => {
        it('offers the supported sizes even for a single page and reports the selected numeric size', async () => {
            const user = userEvent.setup();
            const onPageSizeChange = vi.fn();
            render(<PortalResultList {...defaultProps} onPageSizeChange={onPageSizeChange} />);

            const select = screen.getByRole('combobox', { name: 'Results per page' });
            expect(select).toHaveTextContent('20');
            await user.click(select);
            expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['20', '50', '100']);
            await user.click(screen.getByRole('option', { name: '100' }));
            expect(onPageSizeChange).toHaveBeenCalledExactlyOnceWith(100);
        });

        it('shows the server-selected size even when no results match', () => {
            render(<PortalResultList {...defaultProps} resources={[]} pagination={createMockPagination({ per_page: 50, total: 0 })} />);

            const select = screen.getByRole('combobox', { name: 'Results per page' });
            expect(select).toHaveTextContent('50');
            expect(select).toBeEnabled();
        });

        it('disables size changes while the page is navigating', () => {
            render(<PortalResultList {...defaultProps} isLoading />);

            expect(screen.getByRole('combobox', { name: 'Results per page' })).toBeDisabled();
        });
    });

    describe('Sort Order', () => {
        const sorting = {
            active: 'relevance' as const,
            options: ['relevance', 'recent', 'year-desc', 'year-asc', 'title-asc', 'title-desc'] as PortalSort[],
        };

        it('offers the orders of the server and reports the selected one', async () => {
            const user = userEvent.setup();
            const onSortChange = vi.fn();
            render(<PortalResultList {...defaultProps} sorting={sorting} onSortChange={onSortChange} />);

            const select = screen.getByRole('combobox', { name: 'Sort by' });
            expect(select).toHaveTextContent('Relevance');
            await user.click(select);
            expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
                'Relevance',
                'Recently added',
                'Publication year (newest first)',
                'Publication year (oldest first)',
                'Title (A–Z)',
                'Title (Z–A)',
            ]);
            await user.click(screen.getByRole('option', { name: 'Publication year (newest first)' }));
            expect(onSortChange).toHaveBeenCalledExactlyOnceWith('year-desc');
        });

        it('stays available without results and is disabled while the page is navigating', () => {
            const { rerender } = render(
                <PortalResultList
                    {...defaultProps}
                    resources={[]}
                    pagination={createMockPagination({ total: 0 })}
                    sorting={{ active: 'recent', options: ['recent', 'year-desc'] }}
                />,
            );
            expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Recently added');

            rerender(<PortalResultList {...defaultProps} sorting={sorting} isLoading />);
            expect(screen.getByRole('combobox', { name: 'Sort by' })).toBeDisabled();
        });

        it('opens page history from before sorting existed without the selection', () => {
            render(<PortalResultList {...defaultProps} />);

            expect(screen.queryByRole('combobox', { name: 'Sort by' })).not.toBeInTheDocument();
            expect(screen.getByRole('combobox', { name: 'Results per page' })).toBeInTheDocument();
        });
    });

    describe('Results Display', () => {
        it('renders all resource cards', () => {
            render(<PortalResultList {...defaultProps} />);

            expect(screen.getByText('Resource 1')).toBeInTheDocument();
            expect(screen.getByText('Resource 2')).toBeInTheDocument();
            expect(screen.getByText('Resource 3')).toBeInTheDocument();
        });

        it('displays result count header', () => {
            render(<PortalResultList {...defaultProps} />);

            expect(screen.getByText(/showing 1-3 of 3 results/i)).toBeInTheDocument();
        });

        it('separates thousands in large result counts with a comma', () => {
            const pagination = createMockPagination({
                from: 1,
                to: 12,
                total: 1500,
            });
            render(<PortalResultList {...defaultProps} pagination={pagination} />);

            expect(screen.getByText(/showing 1-12 of 1,500 results/i)).toBeInTheDocument();
        });

        it('keeps next-page navigation available while the total is pending', () => {
            render(
                <PortalResultList
                    {...defaultProps}
                    pagination={createMockPagination({
                        total: null,
                        last_page: null,
                        has_more: true,
                        count_status: 'pending',
                    })}
                />,
            );

            expect(screen.getByText(/counting total/i)).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /next/i })).toBeEnabled();
            expect(screen.getByRole('combobox', { name: 'Results per page' })).toBeEnabled();
        });

        it('keeps results visible and retries when the total count failed', async () => {
            const user = userEvent.setup();
            const onRetryCount = vi.fn();
            render(
                <PortalResultList
                    {...defaultProps}
                    pagination={createMockPagination({
                        total: null,
                        last_page: null,
                        count_status: 'failed',
                    })}
                    onRetryCount={onRetryCount}
                />,
            );

            expect(screen.getByText('Resource 1')).toBeInTheDocument();
            await user.click(screen.getByRole('button', { name: /retry count/i }));
            expect(onRetryCount).toHaveBeenCalledOnce();
        });
    });

    describe('Loading State', () => {
        it('shows skeleton loaders when loading without any results yet', () => {
            render(
                <PortalResultList
                    {...defaultProps}
                    resources={[]}
                    pagination={createMockPagination({ total: 0, from: 0, to: 0 })}
                    isLoading={true}
                />,
            );

            // Skeletons should be rendered
            const skeletons = document.querySelectorAll('[class*="animate-pulse"]');
            expect(skeletons.length).toBeGreaterThan(0);
            expect(screen.getByTestId('portal-results-loading')).toBeInTheDocument();
        });

        it('keeps current resource cards visible and shows a refresh badge when reloading', () => {
            render(<PortalResultList {...defaultProps} isLoading={true} />);

            expect(screen.getByText('Resource 1')).toBeInTheDocument();
            expect(screen.getByTestId('portal-results-refreshing').textContent).toMatch(/refreshing results/i);
        });
    });

    describe('Empty State', () => {
        it('shows empty state when no resources', () => {
            render(<PortalResultList {...defaultProps} resources={[]} pagination={createMockPagination({ total: 0, from: 0, to: 0 })} />);

            expect(screen.getByText(/no results found/i)).toBeInTheDocument();
            expect(screen.getByText(/try adjusting your search/i)).toBeInTheDocument();
        });

        it('offers a clear-filters action when filters are active', async () => {
            const user = userEvent.setup();
            const onClearFilters = vi.fn();

            render(
                <PortalResultList
                    {...defaultProps}
                    resources={[]}
                    pagination={createMockPagination({ total: 0, from: 0, to: 0 })}
                    hasActiveFilters={true}
                    onClearFilters={onClearFilters}
                />,
            );

            await user.click(screen.getByRole('button', { name: /clear filters/i }));

            expect(onClearFilters).toHaveBeenCalledTimes(1);
        });

        it('does not show pagination in empty state', () => {
            render(<PortalResultList {...defaultProps} resources={[]} pagination={createMockPagination({ total: 0 })} />);

            expect(screen.queryByRole('button', { name: /previous/i })).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /next/i })).not.toBeInTheDocument();
        });
    });

    describe('Pagination', () => {
        const paginatedProps = {
            ...defaultProps,
            resources: Array.from({ length: 12 }, (_, i) => createMockResource(i + 1)),
            pagination: createMockPagination({
                current_page: 2,
                last_page: 5,
                from: 13,
                to: 24,
                total: 60,
                has_more: true,
            }),
        };

        it('shows pagination when more than one page', () => {
            render(<PortalResultList {...paginatedProps} />);

            expect(screen.getByRole('button', { name: /previous/i })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument();
        });

        it('does not show pagination when only one page', () => {
            render(<PortalResultList {...defaultProps} />);

            expect(screen.queryByRole('button', { name: /previous/i })).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /next/i })).not.toBeInTheDocument();
        });

        it('calls onPageChange when previous button clicked', async () => {
            const user = userEvent.setup();
            const onPageChange = vi.fn();
            render(<PortalResultList {...paginatedProps} onPageChange={onPageChange} />);

            const prevButton = screen.getByRole('button', { name: /previous/i });
            await user.click(prevButton);

            expect(onPageChange).toHaveBeenCalledWith(1); // current is 2, prev is 1
        });

        it('calls onPageChange when next button clicked', async () => {
            const user = userEvent.setup();
            const onPageChange = vi.fn();
            render(<PortalResultList {...paginatedProps} onPageChange={onPageChange} />);

            const nextButton = screen.getByRole('button', { name: /next/i });
            await user.click(nextButton);

            expect(onPageChange).toHaveBeenCalledWith(3); // current is 2, next is 3
        });

        it('disables previous button on first page', () => {
            const firstPageProps = {
                ...paginatedProps,
                pagination: createMockPagination({
                    current_page: 1,
                    last_page: 5,
                    from: 1,
                    to: 12,
                    total: 60,
                }),
            };
            render(<PortalResultList {...firstPageProps} />);

            const prevButton = screen.getByRole('button', { name: /previous/i });
            expect(prevButton).toBeDisabled();
        });

        it('disables next button on last page', () => {
            const lastPageProps = {
                ...paginatedProps,
                pagination: createMockPagination({
                    current_page: 5,
                    last_page: 5,
                    from: 49,
                    to: 60,
                    total: 60,
                }),
            };
            render(<PortalResultList {...lastPageProps} />);

            const nextButton = screen.getByRole('button', { name: /next/i });
            expect(nextButton).toBeDisabled();
        });

        it('highlights current page button', () => {
            render(<PortalResultList {...paginatedProps} />);

            expect(screen.getByRole('button', { current: 'page' })).toHaveAccessibleName('2');
        });

        it('calls onPageChange when page number is clicked', async () => {
            const user = userEvent.setup();
            const onPageChange = vi.fn();
            render(<PortalResultList {...paginatedProps} onPageChange={onPageChange} />);

            // Click on page 4
            const page4Button = screen.getByRole('button', { name: '4' });
            await user.click(page4Button);

            expect(onPageChange).toHaveBeenCalledWith(4);
        });
    });

    describe('Page Number Generation', () => {
        it('shows all page numbers when total pages <= 7', () => {
            const props = {
                ...defaultProps,
                resources: Array.from({ length: 12 }, (_, i) => createMockResource(i + 1)),
                pagination: createMockPagination({
                    current_page: 3,
                    last_page: 5,
                    from: 25,
                    to: 36,
                    total: 60,
                }),
            };
            render(<PortalResultList {...props} />);

            // Should show all pages: 1, 2, 3, 4, 5
            for (let i = 1; i <= 5; i++) {
                expect(screen.getByRole('button', { name: String(i) })).toBeInTheDocument();
            }
        });

        it.each([
            { page: 1, numbers: ['1', '2', '20'], gaps: 1 },
            { page: 2, numbers: ['1', '2', '3', '20'], gaps: 1 },
            { page: 10, numbers: ['1', '9', '10', '11', '20'], gaps: 2 },
            { page: 20, numbers: ['1', '19', '20'], gaps: 1 },
        ])('shows the current page, nearby pages and endpoints on page $page of 20', ({ page, numbers, gaps }) => {
            const pagination = createMockPagination({
                current_page: page,
                last_page: 20,
                from: (page - 1) * 12 + 1,
                to: page * 12,
                total: 240,
                has_more: page < 20,
            });
            render(<PortalResultList {...defaultProps} pagination={pagination} />);

            expect(screen.getAllByRole('button', { name: /^\d+$/ }).map((button) => button.textContent)).toEqual(numbers);
            expect(screen.getAllByText('...')).toHaveLength(gaps);
            expect(screen.getByRole('button', { current: 'page' })).toHaveAccessibleName(String(page));
        });
    });

    describe('List Layout', () => {
        it('allows the populated flex result viewport to shrink and keeps pagination outside it', () => {
            render(
                <PortalResultList
                    {...defaultProps}
                    pagination={createMockPagination({ current_page: 1, last_page: 2, total: 40, has_more: true })}
                />,
            );

            const resultList = screen.getByTestId('portal-results-list');
            const scrollArea = resultList.querySelector('[data-slot="scroll-area"]');
            const resultsHeader = screen.getByText(/^Showing /).parentElement;
            const pagination = screen.getByRole('button', { name: /next/i }).parentElement;

            expect(resultList).toHaveClass('min-h-0');
            expect(resultsHeader).toHaveClass('shrink-0');
            expect(scrollArea).toHaveClass('min-h-0', 'flex-1');
            expect(scrollArea?.querySelector('[data-slot="scroll-area-viewport"]')).toHaveAttribute('scroll-region');
            expect(pagination).toHaveClass('shrink-0');
        });
    });
});
