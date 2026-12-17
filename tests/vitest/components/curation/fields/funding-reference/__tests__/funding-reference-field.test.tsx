import '@testing-library/jest-dom/vitest';

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FundingReferenceField } from '@/components/curation/fields/funding-reference/funding-reference-field';
import type { FundingReferenceEntry, RorFunder } from '@/components/curation/fields/funding-reference/types';

// Mock DnD kit
vi.mock('@dnd-kit/core', () => ({
    DndContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    closestCenter: vi.fn(),
    KeyboardSensor: vi.fn(),
    PointerSensor: vi.fn(),
    useSensor: vi.fn(() => ({})),
    useSensors: vi.fn(() => []),
}));

vi.mock('@dnd-kit/sortable', () => ({
    SortableContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    sortableKeyboardCoordinates: vi.fn(),
    verticalListSortingStrategy: 'vertical',
}));

const mockLoadRorFunders = vi.fn<() => Promise<RorFunder[]>>();
const mockGetFunderByRorId = vi.fn<(funders: RorFunder[], rorId: string) => RorFunder | undefined>();

vi.mock('@/components/curation/fields/funding-reference/ror-search', () => ({
    loadRorFunders: (...args: Parameters<typeof mockLoadRorFunders>) => mockLoadRorFunders(...args),
    getFunderByRorId: (...args: Parameters<typeof mockGetFunderByRorId>) => mockGetFunderByRorId(...args),
}));

// Mock SortableFundingReferenceItem
vi.mock('@/components/curation/fields/funding-reference/sortable-funding-reference-item', () => ({
    SortableFundingReferenceItem: ({
        funding,
        index,
        onFunderNameChange,
        onAwardNumberChange,
        onRemove,
    }: {
        funding: FundingReferenceEntry;
        index: number;
        onFunderNameChange: (val: string) => void;
        onAwardNumberChange: (val: string) => void;
        onRemove: () => void;
    }) => (
        <div data-testid={`funding-item-${index}`}>
            <span data-testid={`funder-name-${index}`}>{funding.funderName}</span>
            <span data-testid={`award-number-${index}`}>{funding.awardNumber}</span>
            <button data-testid={`change-name-${index}`} onClick={() => onFunderNameChange('Updated Funder')}>
                Change Name
            </button>
            <button data-testid={`change-award-${index}`} onClick={() => onAwardNumberChange('AWARD-123')}>
                Change Award
            </button>
            <button data-testid={`remove-funding-${index}`} onClick={onRemove}>
                Remove
            </button>
        </div>
    ),
}));

const createFunding = (overrides: Partial<FundingReferenceEntry> = {}): FundingReferenceEntry => ({
    id: `funding-${Date.now()}-${Math.random().toString(36).substring(7)}`,
    funderName: '',
    funderIdentifier: '',
    funderIdentifierType: null,
    awardNumber: '',
    awardUri: '',
    awardTitle: '',
    isExpanded: false,
    ...overrides,
});

describe('FundingReferenceField', () => {
    let onChange = vi.fn<(fundings: FundingReferenceEntry[]) => void>();

    beforeEach(() => {
        onChange = vi.fn<(fundings: FundingReferenceEntry[]) => void>();
        vi.clearAllMocks();
        mockLoadRorFunders.mockResolvedValue([]);
    });

    describe('empty state', () => {
        it('shows empty state when no funding references', async () => {
            render(<FundingReferenceField value={[]} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.getByText(/no funding references added/i)).toBeInTheDocument();
            });
        });

        it('shows descriptive text in empty state', async () => {
            render(<FundingReferenceField value={[]} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.getByText(/add information about grants/i)).toBeInTheDocument();
            });
        });

        it('shows exactly one add action when no funding references exist', async () => {
            render(<FundingReferenceField value={[]} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            expect(screen.getByRole('button', { name: /^add funding reference$/i })).toBeInTheDocument();
        });

        it('does not show an artificial maximum', async () => {
            render(<FundingReferenceField value={[]} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/\/ 99/i)).not.toBeInTheDocument();
            });
        });
    });

    describe('loading state', () => {
        it('shows loading ROR data message while loading', () => {
            mockLoadRorFunders.mockImplementation(() => new Promise(() => {})); // Never resolves

            render(<FundingReferenceField value={[]} onChange={onChange} />);

            expect(screen.getByText(/loading ror data/i)).toBeInTheDocument();
        });

        it('hides loading message after ROR data loads', async () => {
            mockLoadRorFunders.mockResolvedValue([]);

            render(<FundingReferenceField value={[]} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });
        });
    });

    describe('add/remove', () => {
        it('adds a new funding reference when Add button is clicked', async () => {
            const user = userEvent.setup();

            render(<FundingReferenceField value={[]} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            const addButton = screen.getByRole('button', { name: /^add funding reference$/i });
            await user.click(addButton);

            expect(onChange).toHaveBeenCalledWith([
                expect.objectContaining({
                    funderName: '',
                    awardNumber: '',
                    isExpanded: false,
                }),
            ]);
        });

        it('creates unique ids for rapid funding-reference additions', async () => {
            const user = userEvent.setup();
            const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
            const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5);

            try {
                render(<FundingReferenceField value={[]} onChange={onChange} />);

                await waitFor(() => {
                    expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
                });

                const addButton = screen.getByRole('button', { name: /^add funding reference$/i });
                await user.click(addButton);
                await user.click(addButton);

                const firstId = onChange.mock.calls[0][0][0].id;
                const secondId = onChange.mock.calls[1][0][0].id;

                expect(firstId).toMatch(/^funding-[0-9a-f-]{36}$/i);
                expect(secondId).toMatch(/^funding-[0-9a-f-]{36}$/i);
                expect(secondId).not.toBe(firstId);
            } finally {
                dateNowSpy.mockRestore();
                randomSpy.mockRestore();
            }
        });

        it('shows one add action for existing references and appends another reference', async () => {
            const user = userEvent.setup();
            const fundings = [createFunding({ id: 'f1', funderName: 'DFG' })];

            render(<FundingReferenceField value={fundings} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            await user.click(screen.getByRole('button', { name: /^add funding reference$/i }));

            expect(onChange).toHaveBeenCalledWith([
                expect.objectContaining({ id: 'f1', funderName: 'DFG' }),
                expect.objectContaining({
                    id: expect.stringMatching(/^funding-[0-9a-f-]{36}$/i),
                    funderName: '',
                    isExpanded: false,
                }),
            ]);
        });

        it('allows adding beyond the former maximum', async () => {
            const legacySizedFundings = Array.from({ length: 100 }, (_, i) =>
                createFunding({ id: `f-${i}`, funderName: `Funder ${i}` }),
            );

            render(<FundingReferenceField value={legacySizedFundings} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            const addButton = screen.getByRole('button', { name: /add funding reference/i });
            expect(addButton).toBeEnabled();
            expect(addButton.textContent).not.toMatch(/maximum reached/i);
        });

        it('removes a funding reference', async () => {
            const user = userEvent.setup();
            const fundings = [
                createFunding({ id: 'f1', funderName: 'DFG' }),
                createFunding({ id: 'f2', funderName: 'EU' }),
            ];

            render(<FundingReferenceField value={fundings} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            await user.click(screen.getByTestId('remove-funding-0'));

            expect(onChange).toHaveBeenCalledWith([
                expect.objectContaining({ id: 'f2', funderName: 'EU' }),
            ]);
        });

        it('returns to one empty-state add action after the last reference is removed', async () => {
            const user = userEvent.setup();
            const { rerender } = render(
                <FundingReferenceField value={[createFunding({ id: 'f1', funderName: 'DFG' })]} onChange={onChange} />,
            );

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            await user.click(screen.getByTestId('remove-funding-0'));
            expect(onChange).toHaveBeenLastCalledWith([]);

            rerender(<FundingReferenceField value={[]} onChange={onChange} />);

            expect(screen.getByTestId('funding-empty-state')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /^add funding reference$/i })).toBeInTheDocument();
        });
    });

    describe('field changes', () => {
        it('updates funder name via handleFieldChange', async () => {
            const user = userEvent.setup();
            const fundings = [createFunding({ id: 'f1', funderName: 'Old Name' })];

            render(<FundingReferenceField value={fundings} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            await user.click(screen.getByTestId('change-name-0'));

            expect(onChange).toHaveBeenCalledWith([
                expect.objectContaining({ id: 'f1', funderName: 'Updated Funder' }),
            ]);
        });

        it('updates award number via handleFieldChange', async () => {
            const user = userEvent.setup();
            const fundings = [createFunding({ id: 'f1' })];

            render(<FundingReferenceField value={fundings} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            await user.click(screen.getByTestId('change-award-0'));

            expect(onChange).toHaveBeenCalledWith([
                expect.objectContaining({ id: 'f1', awardNumber: 'AWARD-123' }),
            ]);
        });
    });

    describe('ROR auto-fill', () => {
        it('auto-fills funder name from ROR data when funderIdentifier is set', async () => {
            const rorFunders: RorFunder[] = [
                { prefLabel: 'Deutsche Forschungsgemeinschaft', rorId: 'https://ror.org/018mejw64', otherLabel: ['DFG'] },
            ];
            mockLoadRorFunders.mockResolvedValue(rorFunders);
            mockGetFunderByRorId.mockReturnValue(rorFunders[0]);

            const fundings = [
                createFunding({
                    id: 'f1',
                    funderName: '', // empty — should be auto-filled
                    funderIdentifier: 'https://ror.org/018mejw64',
                    funderIdentifierType: 'ROR',
                }),
            ];

            render(<FundingReferenceField value={fundings} onChange={onChange} />);

            await waitFor(() => {
                expect(onChange).toHaveBeenCalledWith([
                    expect.objectContaining({
                        funderName: 'Deutsche Forschungsgemeinschaft',
                        funderIdentifier: 'https://ror.org/018mejw64',
                    }),
                ]);
            });
        });

        it('does not overwrite existing funder names', async () => {
            const rorFunders: RorFunder[] = [
                { prefLabel: 'Deutsche Forschungsgemeinschaft', rorId: 'https://ror.org/018mejw64', otherLabel: [] },
            ];
            mockLoadRorFunders.mockResolvedValue(rorFunders);

            const fundings = [
                createFunding({
                    id: 'f1',
                    funderName: 'Already Set', // Should NOT be overwritten
                    funderIdentifier: 'https://ror.org/018mejw64',
                    funderIdentifierType: 'ROR',
                }),
            ];

            render(<FundingReferenceField value={fundings} onChange={onChange} />);

            // Wait for ROR loading to complete
            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            // onChange should NOT be called for auto-fill since name is already set
            // The only onChange calls would be from auto-fill, and they shouldn't happen
            expect(onChange).not.toHaveBeenCalled();
        });

        it('clears the ROR loading indicator when the lookup fails', async () => {
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            mockLoadRorFunders.mockRejectedValue(new Error('Network error'));

            render(<FundingReferenceField value={[]} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.queryByText(/loading ror data/i)).not.toBeInTheDocument();
            });

            consoleSpy.mockRestore();
        });
    });

    describe('list rendering', () => {
        it('renders funding items when value is provided', async () => {
            const fundings = [
                createFunding({ id: 'f1', funderName: 'DFG', awardNumber: 'ABC-1' }),
                createFunding({ id: 'f2', funderName: 'EU', awardNumber: 'ERC-2' }),
            ];

            render(<FundingReferenceField value={fundings} onChange={onChange} />);

            await waitFor(() => {
                expect(screen.getByTestId('funding-item-0')).toBeInTheDocument();
                expect(screen.getByTestId('funding-item-1')).toBeInTheDocument();
            });

            expect(screen.getByTestId('funder-name-0')).toHaveTextContent('DFG');
            expect(screen.getByTestId('funder-name-1')).toHaveTextContent('EU');
        });
    });
});
