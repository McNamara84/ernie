import { Calendar, Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateRangeFilterPopover } from '@/components/ui/date-range-filter-popover';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useBufferedYearRangeFilter } from '@/hooks/use-buffered-year-range-filter';
import { formatNumber } from '@/lib/format';
import { type ContactSelection, contactSelectionLabel } from '@/types/contact-persons';
import type { ResourceFilterOptions, ResourceFilterState } from '@/types/resources';

/**
 * Minimum number of characters required for search query.
 * Search requests are only triggered when the input reaches this length.
 */
const MIN_SEARCH_LENGTH = 3;

/**
 * Debounce delay in milliseconds before triggering search.
 * Increased to allow users to finish typing before search is triggered.
 */
const SEARCH_DEBOUNCE_MS = 1000;

interface ResourcesFiltersProps {
    contactSelection?: ContactSelection | null;
    filters: ResourceFilterState;
    onFilterChange: (filters: ResourceFilterState) => void;
    filterOptions: ResourceFilterOptions | null;
    resultCount: number;
    totalCount: number | null;
    countStatus?: 'pending' | 'ready' | 'failed';
    onRetryCount?: () => void;
    isLoading?: boolean;
}

export function ResourcesFilters({
    contactSelection,
    filters,
    onFilterChange,
    filterOptions,
    resultCount,
    totalCount,
    countStatus = 'ready',
    onRetryCount,
    isLoading = false,
}: ResourcesFiltersProps) {
    const activeFilterCount = Object.keys(filters).filter((key) => {
        const value = filters[key as keyof ResourceFilterState];
        if (Array.isArray(value)) {
            return value.length > 0;
        }
        return value !== undefined && value !== null && value !== '';
    }).length;

    const hasActiveFilters = activeFilterCount > 0;
    const isFiltered = totalCount !== null && resultCount !== totalCount;

    const clearAllFilters = useCallback(() => {
        onFilterChange({});
    }, [onFilterChange]);

    const removeFilter = useCallback(
        (key: keyof ResourceFilterState) => {
            const newFilters = { ...filters };
            delete newFilters[key];
            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    // Local state for search input (for immediate UI feedback)
    const [searchInput, setSearchInput] = useState(filters.search || '');
    const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const searchInputRef = useRef<HTMLInputElement>(null);

    // Local states for Select components to ensure proper synchronization
    const [resourceTypeValue, setResourceTypeValue] = useState(filters.resource_type?.[0] || 'all');
    const [communityValue, setCommunityValue] = useState(
        filters.without_community ? 'without' : filters.community_id ? String(filters.community_id) : 'all',
    );
    const [statusValue, setStatusValue] = useState(filters.status?.[0] || 'all');
    const [curatorValue, setCuratorValue] = useState(filters.curator?.[0] || 'all');
    const {
        yearFromInput,
        yearToInput,
        hasYearRangeInput,
        hasEffectiveYearRangeChange,
        yearRangeMin,
        yearRangeMax,
        handleYearFromChange,
        handleYearToChange,
        applyYearRange,
        clearYearRange,
    } = useBufferedYearRangeFilter({
        filters,
        onFilterChange,
        bounds: filterOptions?.year_range,
    });

    // Sync Select values when filters change externally
    useEffect(() => {
        setResourceTypeValue(filters.resource_type?.[0] || 'all');
        setCommunityValue(filters.without_community ? 'without' : filters.community_id ? String(filters.community_id) : 'all');
        setStatusValue(filters.status?.[0] || 'all');
        setCuratorValue(filters.curator?.[0] || 'all');
    }, [filters.resource_type, filters.community_id, filters.without_community, filters.status, filters.curator]);

    // Debounced search handler
    const handleSearchChange = useCallback(
        (value: string) => {
            setSearchInput(value);

            // Clear existing timeout
            if (searchTimeoutRef.current) {
                window.clearTimeout(searchTimeoutRef.current);
            }

            // Only trigger search if:
            // 1. Value is empty (to clear search)
            // 2. Value has at least MIN_SEARCH_LENGTH characters
            if (value.trim().length === 0) {
                const newFilters = { ...filters };
                delete newFilters.search;
                onFilterChange(newFilters);
                return;
            }

            if (value.trim().length < MIN_SEARCH_LENGTH) {
                // Don't search yet, but keep the input value
                return;
            }

            // Debounce: wait longer to allow users to finish typing
            searchTimeoutRef.current = setTimeout(() => {
                const newFilters = { ...filters };
                newFilters.search = value.trim();
                onFilterChange(newFilters);
            }, SEARCH_DEBOUNCE_MS);
        },
        [filters, onFilterChange],
    );

    // Sync search input with filters when filters change externally
    useEffect(() => {
        setSearchInput(filters.search || '');
    }, [filters.search]);

    // Restore focus after loading completes
    useEffect(() => {
        if (!isLoading && searchInput.trim().length >= MIN_SEARCH_LENGTH) {
            // Small delay to ensure the page has fully rendered
            const timeoutId = setTimeout(() => {
                searchInputRef.current?.focus();
            }, 100);

            return () => clearTimeout(timeoutId);
        }
    }, [isLoading, searchInput]);

    // Cleanup timeout on unmount
    useEffect(() => {
        return () => {
            if (searchTimeoutRef.current) {
                clearTimeout(searchTimeoutRef.current);
            }
        };
    }, []);

    const handleResourceTypeChange = useCallback(
        (value: string) => {
            const newFilters = { ...filters };
            if (value && value !== 'all') {
                newFilters.resource_type = [value];
            } else {
                delete newFilters.resource_type;
            }
            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    const handleStatusChange = useCallback(
        (value: string) => {
            const newFilters = { ...filters };
            if (value && value !== 'all') {
                newFilters.status = [value];
            } else {
                delete newFilters.status;
            }
            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    const handleCommunityChange = useCallback(
        (value: string) => {
            const newFilters = { ...filters };
            delete newFilters.community_id;
            delete newFilters.without_community;

            if (value === 'without') {
                newFilters.without_community = true;
            } else if (value && value !== 'all') {
                newFilters.community_id = Number(value);
            }

            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    const handleCuratorChange = useCallback(
        (value: string) => {
            const newFilters = { ...filters };
            if (value && value !== 'all') {
                newFilters.curator = [value];
            } else {
                delete newFilters.curator;
            }
            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    const handleWithoutSpdxLicenseChange = useCallback(
        (checked: boolean) => {
            const newFilters = { ...filters };
            if (checked) {
                newFilters.without_spdx_license = true;
            } else {
                delete newFilters.without_spdx_license;
            }
            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    const handleCreatedFromChange = useCallback(
        (value: string) => {
            const newFilters = { ...filters };
            if (value) {
                newFilters.created_from = value;
            } else {
                delete newFilters.created_from;
            }
            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    const handleCreatedToChange = useCallback(
        (value: string) => {
            const newFilters = { ...filters };
            if (value) {
                newFilters.created_to = value;
            } else {
                delete newFilters.created_to;
            }
            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    const handleUpdatedFromChange = useCallback(
        (value: string) => {
            const newFilters = { ...filters };
            if (value) {
                newFilters.updated_from = value;
            } else {
                delete newFilters.updated_from;
            }
            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    const handleUpdatedToChange = useCallback(
        (value: string) => {
            const newFilters = { ...filters };
            if (value) {
                newFilters.updated_to = value;
            } else {
                delete newFilters.updated_to;
            }
            onFilterChange(newFilters);
        },
        [filters, onFilterChange],
    );

    const formatFilterLabel = useCallback(
        (key: keyof ResourceFilterState, value: unknown): string => {
            if (key === 'contact') return contactSelectionLabel(contactSelection);
            const labelMap: Record<string, string> = {
                resource_type: 'Type',
                status: 'Status',
                curator: 'Curator',
                community_id: 'Community',
                search: 'Search',
                year_from: 'Year from',
                year_to: 'Year to',
                created_from: 'First saved from',
                created_to: 'First saved to',
                updated_from: 'Updated from',
                updated_to: 'Updated to',
            };

            const label = labelMap[key] || key;

            if (Array.isArray(value)) {
                // For resource types, show the name instead of slug
                if (key === 'resource_type' && filterOptions?.resource_types) {
                    const names = value.map((slug) => {
                        const type = filterOptions.resource_types.find((t) => t.slug === slug);
                        return type?.name || slug;
                    });
                    return `${label}: ${names.join(', ')}`;
                }
                return `${label}: ${value.join(', ')}`;
            }

            if (key === 'community_id' && filterOptions?.communities) {
                const community = filterOptions.communities.find((option) => option.id === value);
                return `${label}: ${community?.name || String(value)}`;
            }

            if (key === 'without_community') {
                return 'Community: Without Community';
            }

            if (key === 'without_spdx_license') {
                return 'Without SPDX License';
            }

            return `${label}: ${String(value)}`;
        },
        [filterOptions, contactSelection],
    );

    return (
        <div className="mb-4 space-y-4">
            {/* Filter Controls */}
            <div className="flex flex-wrap items-center gap-2">
                {/* Search Input */}
                <div className="relative w-full sm:w-auto sm:min-w-[280px]">
                    <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        ref={searchInputRef}
                        type="search"
                        placeholder={`Search DOI, title, author, contributor, or email (min. ${MIN_SEARCH_LENGTH} characters)...`}
                        value={searchInput}
                        onChange={(e) => handleSearchChange(e.target.value)}
                        className="pl-9"
                        disabled={isLoading}
                        aria-label="Search resources by DOI, title, author, contributor, or email"
                    />
                </div>

                {/* Resource Type Select */}
                <Select value={resourceTypeValue} onValueChange={handleResourceTypeChange} disabled={isLoading || !filterOptions}>
                    <SelectTrigger size="sm" className="w-full sm:w-[180px]" aria-label="Filter by resource type">
                        <SelectValue placeholder="Resource Type" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All Types</SelectItem>
                        {filterOptions?.resource_types?.map((type) => (
                            <SelectItem key={type.slug} value={type.slug}>
                                {type.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>

                {/* Community Select */}
                <Select value={communityValue} onValueChange={handleCommunityChange} disabled={isLoading || !filterOptions}>
                    <SelectTrigger size="sm" className="w-full sm:w-[180px]" aria-label="Filter by community">
                        <SelectValue placeholder="Community" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All Communities</SelectItem>
                        <SelectItem value="without">Without Community</SelectItem>
                        {filterOptions?.communities?.map((community) => (
                            <SelectItem key={community.id} value={String(community.id)}>
                                {community.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>

                {/* Status Select */}
                <Select value={statusValue} onValueChange={handleStatusChange} disabled={isLoading || !filterOptions}>
                    <SelectTrigger size="sm" className="w-full sm:w-[180px]" aria-label="Filter by publication status">
                        <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All Statuses</SelectItem>
                        {filterOptions?.statuses?.map((status) => (
                            <SelectItem key={status} value={status}>
                                {status.charAt(0).toUpperCase() + status.slice(1)}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>

                {/* Curator Select */}
                <Select value={curatorValue} onValueChange={handleCuratorChange} disabled={isLoading || !filterOptions}>
                    <SelectTrigger size="sm" className="w-full sm:w-[180px]" aria-label="Filter by curator">
                        <SelectValue placeholder="Curator" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All Curators</SelectItem>
                        {filterOptions?.curators?.map((curator) => (
                            <SelectItem key={curator} value={curator}>
                                {curator}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>

                {/* Publication Year Range Popover */}
                <Popover>
                    <PopoverTrigger asChild>
                        <Button
                            variant="outline"
                            size="default"
                            className={`w-full justify-start font-normal sm:w-[180px] ${
                                filters.year_from || filters.year_to ? 'border-primary' : ''
                            }`}
                            disabled={isLoading || !filterOptions}
                            aria-label="Filter by publication year range"
                        >
                            <Calendar className="mr-2 h-4 w-4" />
                            {filters.year_from || filters.year_to ? (
                                <span>
                                    {filters.year_from || '...'} - {filters.year_to || '...'}
                                </span>
                            ) : (
                                <span>Year Range</span>
                            )}
                        </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-80" align="start">
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <h4 className="text-sm font-medium">Publication Year Range</h4>
                                <p className="text-xs text-muted-foreground">Filter resources by their publication year</p>
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label htmlFor="year-from" className="text-xs">
                                        From Year
                                    </Label>
                                    <Input
                                        id="year-from"
                                        type="number"
                                        placeholder={yearRangeMin == null ? undefined : String(yearRangeMin)}
                                        value={yearFromInput}
                                        onChange={(e) => handleYearFromChange(e.target.value)}
                                        min={yearRangeMin ?? undefined}
                                        max={yearRangeMax ?? undefined}
                                        className="h-9"
                                        disabled={isLoading || !filterOptions}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="year-to" className="text-xs">
                                        To Year
                                    </Label>
                                    <Input
                                        id="year-to"
                                        type="number"
                                        placeholder={yearRangeMax == null ? undefined : String(yearRangeMax)}
                                        value={yearToInput}
                                        onChange={(e) => handleYearToChange(e.target.value)}
                                        min={yearRangeMin ?? undefined}
                                        max={yearRangeMax ?? undefined}
                                        className="h-9"
                                        disabled={isLoading || !filterOptions}
                                    />
                                </div>
                            </div>
                            <div className="flex gap-2 pt-1">
                                <Button
                                    type="button"
                                    size="sm"
                                    className="flex-1"
                                    onClick={applyYearRange}
                                    disabled={!hasEffectiveYearRangeChange || isLoading || !filterOptions}
                                >
                                    Apply
                                </Button>
                                {hasYearRangeInput && (
                                    <Button type="button" variant="ghost" size="sm" onClick={clearYearRange} disabled={isLoading}>
                                        <X className="mr-1 h-3 w-3" />
                                        Clear
                                    </Button>
                                )}
                            </div>
                        </div>
                    </PopoverContent>
                </Popover>

                {/* First Saved Date Range Popover */}
                <DateRangeFilterPopover
                    label="First Saved"
                    description="Filter resources by when they were first saved in ERNIE"
                    fromValue={filters.created_from}
                    toValue={filters.created_to}
                    onFromChange={handleCreatedFromChange}
                    onToChange={handleCreatedToChange}
                    onClear={() => {
                        const newFilters = { ...filters };
                        delete newFilters.created_from;
                        delete newFilters.created_to;
                        onFilterChange(newFilters);
                    }}
                    disabled={isLoading}
                    ariaLabel="Filter by first saved date range"
                />

                {/* Updated Date Range Popover */}
                <DateRangeFilterPopover
                    label="Updated"
                    description="Filter resources by when they were last updated in ERNIE"
                    fromValue={filters.updated_from}
                    toValue={filters.updated_to}
                    onFromChange={handleUpdatedFromChange}
                    onToChange={handleUpdatedToChange}
                    onClear={() => {
                        const newFilters = { ...filters };
                        delete newFilters.updated_from;
                        delete newFilters.updated_to;
                        onFilterChange(newFilters);
                    }}
                    disabled={isLoading}
                    ariaLabel="Filter by last update date range"
                />

                <div className="flex h-9 items-center gap-2 rounded-md border border-input px-3 shadow-xs">
                    <Switch
                        id="without-spdx-license-filter"
                        size="sm"
                        checked={filters.without_spdx_license === true}
                        onCheckedChange={handleWithoutSpdxLicenseChange}
                        disabled={isLoading}
                        aria-label="Without SPDX License"
                    />
                    <Label htmlFor="without-spdx-license-filter" className="cursor-pointer text-sm font-normal whitespace-nowrap">
                        Without SPDX License
                    </Label>
                </div>

                {/* Clear All Filters Button */}
                {hasActiveFilters && (
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={clearAllFilters}
                        disabled={isLoading}
                        className="text-muted-foreground hover:text-foreground"
                    >
                        Clear All
                    </Button>
                )}
            </div>

            {/* Active Filters & Result Count Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                {/* Active Filter Badges */}
                {hasActiveFilters && (
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm text-muted-foreground">Active filters:</span>
                        {Object.entries(filters).map(([key, value]) => {
                            if (value === undefined || value === null || value === '') {
                                return null;
                            }
                            if (Array.isArray(value) && value.length === 0) {
                                return null;
                            }

                            const filterLabel = formatFilterLabel(key as keyof ResourceFilterState, value);

                            return (
                                <Badge key={key} variant="secondary" className="gap-1 pr-1">
                                    <span>{filterLabel}</span>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-auto p-0.5 hover:bg-transparent"
                                        onClick={() => removeFilter(key as keyof ResourceFilterState)}
                                        aria-label={`Remove ${filterLabel} filter`}
                                    >
                                        <X className="h-3 w-3" />
                                    </Button>
                                </Badge>
                            );
                        })}
                    </div>
                )}

                {/* Result Counter */}
                <div className="ml-auto text-sm text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">
                    {countStatus === 'failed' ? (
                        <span>
                            Showing <span className="font-semibold text-foreground">{formatNumber(resultCount)}</span>; total unavailable
                            {onRetryCount ? (
                                <Button variant="link" size="sm" className="h-auto px-1 py-0" onClick={onRetryCount}>
                                    Retry
                                </Button>
                            ) : null}
                        </span>
                    ) : countStatus === 'pending' || totalCount === null ? (
                        <span>
                            Showing <span className="font-semibold text-foreground">{formatNumber(resultCount)}</span>; counting total…
                        </span>
                    ) : isFiltered ? (
                        <span>
                            Showing <span className="font-semibold text-foreground">{formatNumber(resultCount)}</span> of{' '}
                            <span className="font-semibold text-foreground">{formatNumber(totalCount)}</span> resources
                        </span>
                    ) : (
                        <span>
                            <span className="font-semibold text-foreground">{formatNumber(totalCount)}</span> resources total
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
}
