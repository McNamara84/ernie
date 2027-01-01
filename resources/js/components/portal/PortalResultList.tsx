import { ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react';
import { useId } from 'react';

import { PortalResultCard } from '@/components/portal/PortalResultCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { formatNumber } from '@/lib/format';
import {
    PORTAL_PAGE_SIZES,
    type PortalBasePath,
    type PortalPagination,
    type PortalResource,
    type PortalSort,
    type PortalSorting,
} from '@/types/portal';

const SORT_LABELS: Record<PortalSort, string> = {
    relevance: 'Relevance',
    recent: 'Recently added',
    'year-desc': 'Publication year (newest first)',
    'year-asc': 'Publication year (oldest first)',
    'title-asc': 'Title (A–Z)',
    'title-desc': 'Title (Z–A)',
};

interface PortalResultListProps {
    basePath: PortalBasePath;
    resources: PortalResource[];
    pagination: PortalPagination;
    onPageChange: (page: number) => void;
    onPageSizeChange: (perPage: number) => void;
    sorting?: PortalSorting;
    onSortChange: (sort: PortalSort) => void;
    isLoading?: boolean;
    hasActiveFilters?: boolean;
    onClearFilters?: () => void;
    onRetryCount?: () => void;
}

/**
 * Paginated list of portal search results.
 */
export function PortalResultList({
    basePath,
    resources,
    pagination,
    onPageChange,
    onPageSizeChange,
    sorting,
    onSortChange,
    isLoading = false,
    hasActiveFilters = false,
    onClearFilters,
    onRetryCount,
}: PortalResultListProps) {
    const { current_page, last_page, per_page, from, to, total, has_more, count_status } = pagination;
    const sortId = useId();
    const pageSizeId = useId();
    const resultsHeader = (
        <div className="@container flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-2">
            {/* A narrow list gives the text its own row. Otherwise the results move when the total replaces the longer interim text. */}
            <p className="w-full text-sm text-muted-foreground @3xl:w-auto" aria-live="polite">
                {total === 0
                    ? '0 results'
                    : `Showing ${from}-${to}${
                          total === null
                              ? count_status === 'failed'
                                  ? ' results'
                                  : ' results (counting total...)'
                              : ` of ${formatNumber(total)} results`
                      }`}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {sorting && (
                    // On a narrow phone with a wide font, the label moves above the select.
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Label htmlFor={sortId} className="text-xs whitespace-nowrap text-muted-foreground">
                            Sort by
                        </Label>
                        <Select value={sorting.active} onValueChange={(sort) => onSortChange(sort as PortalSort)} disabled={isLoading}>
                            <SelectTrigger id={sortId} size="sm" className="w-auto">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent position="popper" align="start">
                                {sorting.options.map((sort) => (
                                    <SelectItem key={sort} value={sort}>
                                        {SORT_LABELS[sort]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                )}
                <div className="flex items-center gap-2">
                    <Label htmlFor={pageSizeId} className="text-xs whitespace-nowrap text-muted-foreground">
                        Results per page
                    </Label>
                    <Select value={String(per_page)} onValueChange={(size) => onPageSizeChange(Number(size))} disabled={isLoading}>
                        <SelectTrigger id={pageSizeId} size="sm">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper" align="end">
                            {PORTAL_PAGE_SIZES.map((size) => (
                                <SelectItem key={size} value={String(size)}>
                                    {size}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                {count_status === 'failed' && onRetryCount && (
                    <Button variant="ghost" size="sm" onClick={onRetryCount}>
                        <RefreshCw className="mr-1 h-3.5 w-3.5" /> Retry count
                    </Button>
                )}
                {isLoading && (
                    <Badge variant="secondary" data-testid="portal-results-refreshing">
                        Refreshing results...
                    </Badge>
                )}
            </div>
        </div>
    );

    if (isLoading && resources.length === 0) {
        return (
            <div className="flex min-h-0 flex-1 flex-col" data-testid="portal-results-loading">
                {resultsHeader}
                <div className="flex-1 space-y-3 p-4">
                    {Array.from({ length: 8 }).map((_, i) => (
                        <Skeleton key={i} className="h-28 w-full rounded-xl" />
                    ))}
                </div>
            </div>
        );
    }

    if (resources.length === 0) {
        return (
            <div className="flex min-h-0 flex-1 flex-col">
                {resultsHeader}
                <div className="flex flex-1 items-center justify-center p-8">
                    <EmptyState
                        icon={<Search className="h-8 w-8" />}
                        title="No results found"
                        description={
                            hasActiveFilters
                                ? 'Try clearing one or more filters to widen the result set.'
                                : "Try adjusting your search or filters to find what you're looking for."
                        }
                        action={
                            hasActiveFilters && onClearFilters
                                ? {
                                      label: 'Clear filters',
                                      onClick: onClearFilters,
                                  }
                                : undefined
                        }
                    />
                </div>
            </div>
        );
    }

    const showPagination = current_page > 1 || has_more || (last_page !== null && last_page > 1);

    return (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="portal-results-list" aria-busy={isLoading}>
            {resultsHeader}

            {/* Results List. Radix lays the scroll content out as a table, which grows with the longest title instead of shortening it. */}
            <ScrollArea className="min-h-0 flex-1 [&>[data-slot=scroll-area-viewport]>div]:block!" scrollRegion>
                <div className={`flex flex-col gap-2 p-4 transition-opacity ${isLoading ? 'opacity-70' : 'opacity-100'}`}>
                    {resources.map((resource) => (
                        <PortalResultCard key={resource.id} resource={resource} basePath={basePath} />
                    ))}
                </div>
            </ScrollArea>

            {/* Pagination */}
            {showPagination && (
                <div className="@container flex shrink-0 flex-wrap items-center justify-center gap-2 border-t px-4 py-3">
                    <Button variant="outline" size="sm" onClick={() => onPageChange(current_page - 1)} disabled={current_page === 1 || isLoading}>
                        <ChevronLeft className="mr-1 h-4 w-4" />
                        Previous
                    </Button>

                    {/* A narrow list has no room for the page numbers between the buttons. Above them, they do not move the buttons when the total arrives. */}
                    {last_page !== null && (
                        <div className="order-first flex w-full flex-wrap items-center justify-center gap-1 @xl:order-none @xl:w-auto">
                            {generatePageNumbers(current_page, last_page).map((page, index) =>
                                page === '...' ? (
                                    <span key={`ellipsis-${index}`} className="px-2 text-muted-foreground">
                                        ...
                                    </span>
                                ) : (
                                    <Button
                                        key={page}
                                        variant={page === current_page ? 'default' : 'outline'}
                                        aria-current={page === current_page ? 'page' : undefined}
                                        size="sm"
                                        onClick={() => onPageChange(page as number)}
                                        disabled={isLoading}
                                        className="min-w-[2.5rem] px-2"
                                    >
                                        {page}
                                    </Button>
                                ),
                            )}
                        </div>
                    )}

                    <Button variant="outline" size="sm" onClick={() => onPageChange(current_page + 1)} disabled={!has_more || isLoading}>
                        Next
                        <ChevronRight className="ml-1 h-4 w-4" />
                    </Button>
                </div>
            )}
        </div>
    );
}

/**
 * Generate page numbers with ellipsis for large page counts.
 */
function generatePageNumbers(current: number, total: number): (number | '...')[] {
    if (total <= 7) {
        return Array.from({ length: total }, (_, i) => i + 1);
    }

    const pages: (number | '...')[] = [];

    // Always show first page
    pages.push(1);

    if (current > 3) {
        pages.push('...');
    }

    // Show pages around current
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);

    for (let i = start; i <= end; i++) {
        pages.push(i);
    }

    if (current < total - 2) {
        pages.push('...');
    }

    pages.push(total);
    return pages;
}
