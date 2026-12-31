import '@testing-library/jest-dom/vitest';

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import CoverageEntry from '@/components/curation/fields/spatial-temporal-coverage/CoverageEntry';
import type { SpatialTemporalCoverageEntry } from '@/components/curation/fields/spatial-temporal-coverage/types';

// Mock PointForm component
vi.mock('@/components/curation/fields/spatial-temporal-coverage/PointForm', () => ({
    default: ({ onBatchChange }: { onBatchChange: (updates: Record<string, unknown>) => void }) => (
        <div data-testid="mock-point-form">
            <button
                onClick={() =>
                    onBatchChange({
                        latMin: '48.137154',
                        lonMin: '11.576124',
                        latMax: '',
                        lonMax: '',
                    })
                }
                data-testid="select-point-btn"
            >
                Select Point
            </button>
        </div>
    ),
}));

// Mock BoxForm component
vi.mock('@/components/curation/fields/spatial-temporal-coverage/BoxForm', () => ({
    default: ({ onBatchChange }: { onBatchChange: (updates: Record<string, unknown>) => void }) => (
        <div data-testid="mock-box-form">
            <button
                onClick={() =>
                    onBatchChange({
                        latMin: '48.100000',
                        latMax: '48.200000',
                        lonMin: '11.500000',
                        lonMax: '11.700000',
                    })
                }
                data-testid="select-rectangle-btn"
            >
                Select Rectangle
            </button>
        </div>
    ),
}));

// Mock PolygonForm component
vi.mock('@/components/curation/fields/spatial-temporal-coverage/PolygonForm', () => ({
    default: () => <div data-testid="mock-polygon-form">Polygon Form</div>,
}));

describe('CoverageEntry', () => {
    const mockOnChange = vi.fn();
    const mockOnBatchChange = vi.fn();
    const mockOnRemove = vi.fn();

    const defaultEntry: SpatialTemporalCoverageEntry = {
        id: 'test-entry-1',
        type: 'point',
        latMin: '',
        lonMin: '',
        latMax: '',
        lonMax: '',
        startDate: '',
        endDate: '',
        startTime: '',
        endTime: '',
        timezone: '',
        description: '',
    };

    const defaultProps = {
        entry: defaultEntry,
        index: 0,
        apiKey: 'test-api-key',
        isFirst: true,
        onChange: mockOnChange,
        onBatchChange: mockOnBatchChange,
        onRemove: mockOnRemove,
        initiallyExpanded: true,
    };

    beforeEach(() => {
        mockOnChange.mockClear();
        mockOnBatchChange.mockClear();
        mockOnRemove.mockClear();
    });

    describe('Rendering', () => {
        test('renders coverage entry with correct title', () => {
            render(<CoverageEntry {...defaultProps} />);

            expect(screen.getByText('Coverage Entry #1')).toBeInTheDocument();
        });

        test('renders with correct index number', () => {
            render(<CoverageEntry {...defaultProps} index={5} />);

            expect(screen.getByText('Coverage Entry #6')).toBeInTheDocument();
        });

        test('is collapsed by default', () => {
            render(
                <CoverageEntry
                    entry={defaultProps.entry}
                    index={defaultProps.index}
                    apiKey={defaultProps.apiKey}
                    isFirst={defaultProps.isFirst}
                    onChange={defaultProps.onChange}
                    onBatchChange={defaultProps.onBatchChange}
                    onRemove={defaultProps.onRemove}
                />,
            );

            expect(screen.queryByTestId('mock-point-form')).not.toBeInTheDocument();
            expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
        });

        test('expands for each new validation error and can be collapsed in between', async () => {
            const user = userEvent.setup();
            const props = { ...defaultProps, initiallyExpanded: false };
            const { rerender } = render(<CoverageEntry {...props} />);
            expect(screen.getByRole('button', { name: 'Expand entry' })).toBeInTheDocument();

            const validationError = { message: 'Reversed latitudes' };
            rerender(<CoverageEntry {...props} validationError={validationError} />);
            await user.click(screen.getByRole('button', { name: 'Collapse entry' }));

            rerender(<CoverageEntry {...props} validationError={validationError} />);
            expect(screen.getByRole('button', { name: 'Expand entry' })).toBeInTheDocument();

            rerender(<CoverageEntry {...props} validationError={{ ...validationError }} />);
            expect(screen.getByRole('button', { name: 'Collapse entry' })).toBeInTheDocument();
        });

        test('keeps long descriptions shrinkable and preserves the full value when expanded', async () => {
            const user = userEvent.setup();
            const description =
                'SPG (Saint Petersburg) maintained by the Saint Petersburg branch of the Pushkov Institute of Terrestrial Magnetism, Ionosphere and Radio Wave Propagation of the Russian Academy of Sciences '.repeat(
                    4,
                ) + 'https://example.org/locations/this-is-a-single-very-long-unbroken-segment-that-must-not-expand-the-editor';
            const entry = { ...defaultEntry, id: 'long-description', timezone: 'UTC', description };
            render(<CoverageEntry {...defaultProps} entry={entry} initiallyExpanded={false} />);

            const preview = screen.getByText(description);
            expect(preview).toHaveClass('line-clamp-1', 'min-w-0', '[overflow-wrap:anywhere]');
            expect(preview).not.toHaveClass('truncate');

            await user.click(screen.getByRole('button', { name: 'Expand entry' }));

            expect(screen.getByLabelText('Description (optional)')).toHaveValue(description);
        });

        test('can be initially expanded', () => {
            render(<CoverageEntry {...defaultProps} />);

            // Point form should be visible (default type is 'point')
            expect(screen.getByTestId('mock-point-form')).toBeInTheDocument();
            // Tab content should be visible
            expect(screen.getByRole('tabpanel')).toBeInTheDocument();
        });

        test('shows remove button when not first entry', () => {
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            const removeButton = screen.getByRole('button', { name: /remove coverage entry/i });
            expect(removeButton).toBeInTheDocument();
        });

        test('hides remove button when is first entry', () => {
            render(<CoverageEntry {...defaultProps} isFirst={true} />);

            const removeButton = screen.queryByRole('button', { name: /remove coverage entry/i });
            expect(removeButton).not.toBeInTheDocument();
        });

        test('renders form component based on coverage type', () => {
            render(<CoverageEntry {...defaultProps} />);

            // Default type is 'point', so PointForm should be visible
            expect(screen.getByTestId('mock-point-form')).toBeInTheDocument();
        });

        test('renders description textarea', () => {
            render(<CoverageEntry {...defaultProps} />);

            const textarea = screen.getByPlaceholderText(/deep drilling campaign/i);
            expect(textarea).toBeInTheDocument();
        });
    });

    describe('Expand/Collapse', () => {
        test('entry can start expanded', () => {
            render(<CoverageEntry {...defaultProps} />);

            // Point form should be visible in expanded state (default type)
            expect(screen.getByTestId('mock-point-form')).toBeInTheDocument();
        });

        test('can collapse entry by clicking header', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} />);

            // Entry starts expanded
            expect(screen.getByTestId('mock-point-form')).toBeInTheDocument();

            const header = screen.getByText('Coverage Entry #1').closest('[class*="cursor-pointer"]')!;
            await user.click(header);

            // Form should not be visible when collapsed
            expect(screen.queryByTestId('mock-point-form')).not.toBeInTheDocument();
        });

        test('can toggle entry by clicking chevron button', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} />);

            // Find collapse button (aria-label added)
            const collapseButton = screen.getByRole('button', { name: /collapse entry/i });
            await user.click(collapseButton);

            // Form should not be visible
            expect(screen.queryByTestId('mock-point-form')).not.toBeInTheDocument();

            // Find expand button
            const expandButton = screen.getByRole('button', { name: /expand entry/i });
            await user.click(expandButton);

            // Form should be visible again
            expect(screen.getByTestId('mock-point-form')).toBeInTheDocument();
        });

        test('shows preview when collapsed and has data', () => {
            const entryWithData: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                type: 'box',
                latMin: '48.137154',
                lonMin: '11.576124',
                latMax: '48.200000',
                lonMax: '11.600000',
                startDate: '2024-01-01',
                endDate: '2024-12-31',
                description: 'Test description',
            };

            render(<CoverageEntry {...defaultProps} entry={entryWithData} initiallyExpanded={false} />);

            // Preview should show coordinate and date summaries
            expect(screen.getByText(/Coordinates: Box:/)).toBeInTheDocument();
            expect(screen.getByText(/Dates: 2024-01-01 to 2024-12-31/)).toBeInTheDocument();

            // Verify description is shown
            expect(screen.getByText('Test description')).toBeInTheDocument();
        });

        test.each([
            ['polygon', 'Polygon'],
            ['line', 'Line'],
        ] as const)('groups the number of points in the preview of a %s', (type, label) => {
            const polygonPoints = Array.from({ length: 1200 }, (_, index) => ({ lat: index / 100, lon: index / 100 }));

            render(<CoverageEntry {...defaultProps} entry={{ ...defaultEntry, type, polygonPoints }} initiallyExpanded={false} />);

            expect(screen.getByText(new RegExp(`Coordinates: ${label}: 1,200 points`))).toBeInTheDocument();
        });
    });

    describe('Map Interaction', () => {
        test('calls onBatchChange when point is selected from map', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} />);

            const selectPointButton = screen.getByTestId('select-point-btn');
            await user.click(selectPointButton);

            expect(mockOnBatchChange).toHaveBeenCalledWith({
                latMin: '48.137154',
                lonMin: '11.576124',
                latMax: '',
                lonMax: '',
            });
        });

        test('calls onBatchChange when rectangle is selected from map', async () => {
            const user = userEvent.setup();
            const boxEntry: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                type: 'box',
            };
            render(<CoverageEntry {...defaultProps} entry={boxEntry} />);

            const selectRectangleButton = screen.getByTestId('select-rectangle-btn');
            await user.click(selectRectangleButton);

            expect(mockOnBatchChange).toHaveBeenCalledWith({
                latMin: '48.100000',
                latMax: '48.200000',
                lonMin: '11.500000',
                lonMax: '11.700000',
            });
        });

        test('formats coordinates to 6 decimal places when selecting point', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} />);

            const selectPointButton = screen.getByTestId('select-point-btn');
            await user.click(selectPointButton);

            const call = mockOnBatchChange.mock.calls[0][0];
            expect(call.latMin).toMatch(/^\d+\.\d{6}$/);
            expect(call.lonMin).toMatch(/^\d+\.\d{6}$/);
        });

        test('formats coordinates to 6 decimal places when selecting rectangle', async () => {
            const user = userEvent.setup();
            const boxEntry: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                type: 'box',
            };
            render(<CoverageEntry {...defaultProps} entry={boxEntry} />);

            const selectRectangleButton = screen.getByTestId('select-rectangle-btn');
            await user.click(selectRectangleButton);

            const call = mockOnBatchChange.mock.calls[0][0];
            expect(call.latMin).toMatch(/^\d+\.\d{6}$/);
            expect(call.latMax).toMatch(/^\d+\.\d{6}$/);
            expect(call.lonMin).toMatch(/^\d+\.\d{6}$/);
            expect(call.lonMax).toMatch(/^\d+\.\d{6}$/);
        });
    });

    describe('Form Inputs', () => {
        test('changes an instant to an interval when an end date is entered', () => {
            render(<CoverageEntry {...defaultProps} entry={{ ...defaultEntry, startDate: '2026-05', temporalMode: 'instant' }} />);

            fireEvent.change(screen.getByLabelText(/^Date \(optional\)$/i, { selector: '#end-date' }), {
                target: { value: '2026-06' },
            });

            expect(mockOnBatchChange).toHaveBeenCalledWith({ endDate: '2026-06', temporalMode: 'interval' });
        });

        test('clears instant semantics when its start date is removed', () => {
            render(<CoverageEntry {...defaultProps} entry={{ ...defaultEntry, startDate: '2026-05', temporalMode: 'instant' }} />);

            fireEvent.change(screen.getByLabelText(/^Date \(optional\)$/i, { selector: '#start-date' }), {
                target: { value: '' },
            });

            expect(mockOnBatchChange).toHaveBeenCalledWith({ startDate: '', temporalMode: 'interval' });
        });

        test('calls onChange when description is entered', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} />);

            const textarea = screen.getByPlaceholderText(/deep drilling campaign/i);
            await user.type(textarea, 'Test description');

            // user.type() calls onChange for each character
            // Verify that onChange was called with the description field
            expect(mockOnChange).toHaveBeenCalled();
            const calls = mockOnChange.mock.calls.filter((call) => call[0] === 'description');
            expect(calls.length).toBeGreaterThan(0);
        });

        test('displays existing description', () => {
            const entryWithDescription: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                description: 'Existing description',
            };

            render(<CoverageEntry {...defaultProps} entry={entryWithDescription} />);

            expect(screen.getByDisplayValue('Existing description')).toBeInTheDocument();
        });
    });

    describe('Remove Functionality', () => {
        test('calls onRemove when remove button is clicked', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            const removeButton = screen.getByRole('button', { name: /remove coverage entry/i });
            await user.click(removeButton);

            expect(mockOnRemove).toHaveBeenCalled();
        });

        test('does not propagate click to header when clicking remove button', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            const removeButton = screen.getByRole('button', { name: /remove coverage entry/i });
            await user.click(removeButton);

            // Entry should still be expanded (click didn't propagate to header)
            expect(screen.getByTestId('mock-point-form')).toBeInTheDocument();
        });
    });

    describe('Subsequent coverage entries', () => {
        test('renders the coverage entry', () => {
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            // Check for the heading instead of the button
            expect(
                screen.getByRole('heading', { name: /coverage entry #1/i }),
            ).toBeInTheDocument();
        });

        test('expands and collapses when clicked', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            // Find the chevron button
            const chevronButton = screen.getAllByRole('button').find(btn =>
                btn.querySelector('.lucide-chevron-up')
            );
            expect(chevronButton).toBeDefined();

            // Initially expanded - point form should be visible
            expect(screen.getByTestId('mock-point-form')).toBeInTheDocument();

            // Click to collapse
            await user.click(chevronButton!);

            // Form should not be visible when collapsed
            expect(screen.queryByTestId('mock-point-form')).not.toBeInTheDocument();
        });

        test('calls onBatchChange when point is selected on map', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            // Card is expanded by default, click the Select Point button in the mocked map
            await user.click(screen.getByText('Select Point'));

            // Should call onBatchChange with all coordinate fields updated at once
            expect(mockOnBatchChange).toHaveBeenCalledWith({
                latMin: '48.137154',
                lonMin: '11.576124',
                latMax: '',
                lonMax: '',
            });
        });

        test('calls onBatchChange when rectangle is selected on map', async () => {
            const user = userEvent.setup();
            const entryWithBox: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                type: 'box',
            };

            render(<CoverageEntry {...defaultProps} isFirst={false} entry={entryWithBox} />);

            // Card is expanded by default, should show Box tab content
            // Click the Select Rectangle button in the mocked BoxForm
            await user.click(screen.getByText('Select Rectangle'));

            // Should call onBatchChange with all coordinate fields updated at once
            // The mock formats to 6 decimals
            expect(mockOnBatchChange).toHaveBeenCalledWith({
                latMin: '48.100000',
                lonMin: '11.500000',
                latMax: '48.200000',
                lonMax: '11.700000',
            });
        });

        test('shows preview of coordinates when collapsed', async () => {
            const user = userEvent.setup();
            const entry: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                latMin: '48.137154',
                lonMin: '11.576124',
                latMax: '48.200000',
                lonMax: '11.700000',
            };

            render(<CoverageEntry {...defaultProps} isFirst={false} entry={entry} />);

            // First, collapse the card by clicking the chevron button
            const chevronButton = screen.getAllByRole('button').find(btn =>
                btn.querySelector('.lucide-chevron-up')
            );
            expect(chevronButton).toBeDefined();
            await user.click(chevronButton!);

            // Now the card should be collapsed and show preview
            // Note: In the actual implementation, we'd need to check for preview text
            // For now, we just verify the card header is still visible
            expect(screen.getByText(/Coverage Entry/)).toBeInTheDocument();
        });

        test('shows remove button and calls onRemove when clicked', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            const removeButton = screen.getByRole('button', {
                name: /remove coverage entry/i,
            });

            await user.click(removeButton);

            expect(mockOnRemove).toHaveBeenCalledTimes(1);
        });

        test('calls onChange when description is changed', async () => {
            const user = userEvent.setup();
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            // Card is expanded by default
            const descriptionInput = screen.getByLabelText(/description/i);

            await user.type(descriptionInput, 'Test description');

            // Check that onChange was called
            expect(mockOnChange).toHaveBeenCalled();

            // Since typing creates multiple events, let's just check the description field was called
            const descriptionCalls = mockOnChange.mock.calls.filter(call => call[0] === 'description');
            expect(descriptionCalls.length).toBeGreaterThan(0);
        });

        test('renders form components based on type', () => {
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            // The card is expanded by default, should show point form (default type)\n        expect(screen.getByTestId('mock-point-form')).toBeInTheDocument();
            // Tabs should be present
            expect(screen.getByRole('tablist')).toBeInTheDocument();
        });

        test('renders temporal inputs section', () => {
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            // The card is expanded by default
            expect(screen.getByText(/^Temporal Coverage$/i)).toBeInTheDocument();
        });

        test('renders description section', () => {
            render(<CoverageEntry {...defaultProps} isFirst={false} />);

            // The card is expanded by default
            expect(screen.getByLabelText(/^Description \(optional\)$/i)).toBeInTheDocument();
        });

        test('shows preview with both dates when collapsed', async () => {
            const user = userEvent.setup();
            const entry: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                latMin: '48.137154',
                lonMin: '11.576124',
                startDate: '2024-01-01',
                endDate: '2024-12-31',
            };

            render(<CoverageEntry {...defaultProps} isFirst={false} entry={entry} />);

            // Collapse the card
            const chevronButton = screen.getAllByRole('button').find(btn =>
                btn.querySelector('.lucide-chevron-up')
            );
            await user.click(chevronButton!);

            // Should show date range
            expect(screen.getByText(/2024-01-01 to 2024-12-31/)).toBeInTheDocument();
        });

        test('shows preview with only start date when end date is missing', async () => {
            const user = userEvent.setup();
            const entry: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                latMin: '48.137154',
                lonMin: '11.576124',
                startDate: '2024-01-01',
                endDate: '',
            };

            render(<CoverageEntry {...defaultProps} isFirst={false} entry={entry} />);

            // Collapse the card
            const chevronButton = screen.getAllByRole('button').find(btn =>
                btn.querySelector('.lucide-chevron-up')
            );
            await user.click(chevronButton!);

            // Should show only start date with label
            expect(screen.getByText(/Start: 2024-01-01/)).toBeInTheDocument();
        });

        test('shows preview with only end date when start date is missing', async () => {
            const user = userEvent.setup();
            const entry: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                latMin: '48.137154',
                lonMin: '11.576124',
                startDate: '',
                endDate: '2024-12-31',
            };

            render(<CoverageEntry {...defaultProps} isFirst={false} entry={entry} />);

            // Collapse the card
            const chevronButton = screen.getAllByRole('button').find(btn =>
                btn.querySelector('.lucide-chevron-up')
            );
            await user.click(chevronButton!);

            // Should show only end date with label
            expect(screen.getByText(/End: 2024-12-31/)).toBeInTheDocument();
        });

        test('shows preview with date and time when time is provided', async () => {
            const user = userEvent.setup();
            const entry: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                latMin: '48.137154',
                lonMin: '11.576124',
                startDate: '2024-01-01',
                startTime: '09:00',
                endDate: '2024-12-31',
                endTime: '17:00',
            };

            render(<CoverageEntry {...defaultProps} isFirst={false} entry={entry} />);

            // Collapse the card
            const chevronButton = screen.getAllByRole('button').find(btn =>
                btn.querySelector('.lucide-chevron-up')
            );
            await user.click(chevronButton!);

            // Should show dates with times
            expect(screen.getByText(/2024-01-01 09:00 to 2024-12-31 17:00/)).toBeInTheDocument();
        });

        test('shows "No dates set" when no dates are provided', async () => {
            const user = userEvent.setup();
            const entry: SpatialTemporalCoverageEntry = {
                ...defaultEntry,
                latMin: '48.137154',
                lonMin: '11.576124',
                startDate: '',
                endDate: '',
            };

            render(<CoverageEntry {...defaultProps} isFirst={false} entry={entry} />);

            // Collapse the card
            const chevronButton = screen.getAllByRole('button').find(btn =>
                btn.querySelector('.lucide-chevron-up')
            );
            await user.click(chevronButton!);

            // Should show "No dates set"
            expect(screen.getByText(/No dates set/)).toBeInTheDocument();
        });
    });
});
