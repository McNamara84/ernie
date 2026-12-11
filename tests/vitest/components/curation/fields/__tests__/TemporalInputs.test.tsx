import '@testing-library/jest-dom/vitest';

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import TemporalInputs from '@/components/curation/fields/spatial-temporal-coverage/TemporalInputs';

describe('TemporalInputs', () => {
    const mockOnChange = vi.fn();

    const defaultProps = {
        startDate: '',
        endDate: '',
        startTime: '',
        endTime: '',
        timezone: 'UTC',
        onChange: mockOnChange,
    };

    beforeEach(() => {
        mockOnChange.mockClear();
    });

    describe('Rendering', () => {
        test('renders all temporal input fields', () => {
            render(<TemporalInputs {...defaultProps} />);

            expect(screen.getByLabelText(/^Date \(optional\)$/i, { selector: '#start-date' })).toBeInTheDocument();
            expect(screen.getByLabelText(/^Time \(optional\)$/i, { selector: '#start-time' })).toBeInTheDocument();
            expect(screen.getByLabelText(/^Date \(optional\)$/i, { selector: '#end-date' })).toBeInTheDocument();
            expect(screen.getByLabelText(/^Time \(optional\)$/i, { selector: '#end-time' })).toBeInTheDocument();
            expect(screen.getByLabelText(/^Timezone \(optional\)$/i)).toBeInTheDocument();
        });

        test('renders with labels when showLabels is true', () => {
            render(<TemporalInputs {...defaultProps} showLabels={true} />);

            expect(screen.getByText(/^Temporal Information$/i)).toBeInTheDocument();
            expect(screen.getByText(/^Start$/i)).toBeInTheDocument();
            expect(screen.getByText(/^End$/i)).toBeInTheDocument();
        });

        test('hides labels when showLabels is false', () => {
            render(<TemporalInputs {...defaultProps} showLabels={false} />);

            expect(screen.queryByText(/^Temporal Information$/i)).not.toBeInTheDocument();
        });

        test('displays existing values', () => {
            const props = {
                ...defaultProps,
                startDate: '2024-01-01',
                endDate: '2024-12-31',
                startTime: '10:30:00',
                endTime: '15:45:00',
                timezone: 'Europe/Berlin',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.getByDisplayValue('2024-01-01')).toBeInTheDocument();
            expect(screen.getByDisplayValue('2024-12-31')).toBeInTheDocument();
            expect(screen.getByDisplayValue('10:30:00')).toBeInTheDocument();
            expect(screen.getByDisplayValue('15:45:00')).toBeInTheDocument();
        });
    });

    describe('User Input', () => {
        test('calls onChange when start date is entered', async () => {
            render(<TemporalInputs {...defaultProps} />);

            const startDateInput = screen.getByLabelText(/^Date \(optional\)$/i, { selector: '#start-date' });

            fireEvent.change(startDateInput, { target: { value: '2024-01-01' } });

            expect(mockOnChange).toHaveBeenCalledWith('startDate', '2024-01-01');
        });

        test('calls onChange when end date is entered', async () => {
            render(<TemporalInputs {...defaultProps} />);

            const endDateInput = screen.getByLabelText(/^Date \(optional\)$/i, { selector: '#end-date' });

            fireEvent.change(endDateInput, { target: { value: '2024-12-31' } });

            expect(mockOnChange).toHaveBeenCalledWith('endDate', '2024-12-31');
        });

        test('calls onChange when start time is entered', async () => {
            const user = userEvent.setup();
            render(<TemporalInputs {...defaultProps} />);

            const startTimeInput = screen.getByLabelText(/^Time \(optional\)$/i, { selector: '#start-time' }) as HTMLInputElement;

            await user.clear(startTimeInput);
            await user.type(startTimeInput, '1030'); // Type as 4 digits for time input

            // Check that onChange was called with the time value (may be '10:30' or partial during typing)
            expect(mockOnChange).toHaveBeenCalledWith('startTime', expect.stringContaining('10'));
        });

        test('calls onChange when end time is entered', async () => {
            const user = userEvent.setup();
            render(<TemporalInputs {...defaultProps} />);

            const endTimeInput = screen.getByLabelText(/^Time \(optional\)$/i, { selector: '#end-time' }) as HTMLInputElement;

            await user.clear(endTimeInput);
            await user.type(endTimeInput, '1545'); // Type as 4 digits for time input

            // Check that onChange was called with the time value
            expect(mockOnChange).toHaveBeenCalledWith('endTime', expect.stringContaining('15'));
        });

        test('calls onChange when timezone is selected', async () => {
            const user = userEvent.setup();
            render(<TemporalInputs {...defaultProps} />);

            const timezoneSelect = screen.getByRole('combobox');

            await user.click(timezoneSelect);

            const berlinOption = await screen.findByText(/Europe\/Berlin/);
            await user.click(berlinOption);

            expect(mockOnChange).toHaveBeenCalledWith('timezone', 'Europe/Berlin');
        });
    });

    describe('Timezone Selection', () => {
        test('displays UTC as default timezone', () => {
            render(<TemporalInputs {...defaultProps} />);

            // The selected value should be UTC
            expect(screen.getByText(/UTC \(Coordinated Universal Time\)/i)).toBeInTheDocument();
        });

        test('displays common timezone options', async () => {
            const user = userEvent.setup();
            render(<TemporalInputs {...defaultProps} />);

            const timezoneSelect = screen.getByRole('combobox');
            await user.click(timezoneSelect);

            // Check for some common timezones (use underscores as per IANA standard)
            expect(await screen.findByText(/Europe\/Berlin/)).toBeInTheDocument();
            expect(screen.getByText(/America\/New_York/)).toBeInTheDocument();
            expect(screen.getByText(/Asia\/Tokyo/)).toBeInTheDocument();
        });
    });

    describe('Date Validation', () => {
        test('shows error when start date is after end date', () => {
            const props = {
                ...defaultProps,
                startDate: '2024-12-31',
                endDate: '2024-01-01',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.getByText(/start date must be before or equal to end date/i)).toBeInTheDocument();
        });

        test('allows same start and end date', () => {
            const props = {
                ...defaultProps,
                startDate: '2024-01-01',
                endDate: '2024-01-01',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/start date must be before/i)).not.toBeInTheDocument();
        });

        test('does not show error for valid date range', () => {
            const props = {
                ...defaultProps,
                startDate: '2024-01-01',
                endDate: '2024-12-31',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/start date must be before/i)).not.toBeInTheDocument();
        });

        test('displays and accepts reduced-precision dates', () => {
            render(<TemporalInputs {...defaultProps} startDate="2024" endDate="2024-12" />);

            expect(screen.getByDisplayValue('2024')).toBeInTheDocument();
            expect(screen.getByDisplayValue('2024-12')).toBeInTheDocument();
            expect(screen.queryByText(/date must use/i)).not.toBeInTheDocument();
        });

        test('shows an error for invalid calendar dates', () => {
            render(<TemporalInputs {...defaultProps} startDate="2024-02-30" />);

            expect(screen.getByText(/date must use YYYY/i)).toBeInTheDocument();
        });
    });

    describe('Time Validation', () => {
        test('requires a complete date for a time', () => {
            render(<TemporalInputs {...defaultProps} startDate="2024-01" startTime="10:30" />);

            expect(screen.getByText(/start time requires a complete start date/i)).toBeInTheDocument();
        });
        test('shows error for invalid time format', () => {
            const props = {
                ...defaultProps,
                startTime: '25:00',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.getByText(/time must be in HH:MM or HH:MM:SS format/i)).toBeInTheDocument();
        });

        test('accepts HH:MM format', () => {
            const props = {
                ...defaultProps,
                startTime: '10:30',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/time must be in HH:MM or HH:MM:SS format/i)).not.toBeInTheDocument();
        });

        test('accepts HH:MM:SS format', () => {
            const props = {
                ...defaultProps,
                startTime: '10:30:45',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/time must be in HH:MM or HH:MM:SS format/i)).not.toBeInTheDocument();
        });

        test('shows error when start time is after end time on same date', () => {
            const props = {
                ...defaultProps,
                startDate: '2024-01-01',
                endDate: '2024-01-01',
                startTime: '15:00',
                endTime: '10:00',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.getByText(/start time must be before or equal to end time when dates are the same/i)).toBeInTheDocument();
        });

        test('allows equal start and end times on the same date', () => {
            const props = {
                ...defaultProps,
                startDate: '2024-01-01',
                endDate: '2024-01-01',
                startTime: '15:00',
                endTime: '15:00',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/start time must be before or equal to end time/i)).not.toBeInTheDocument();
        });

        test('allows start time after end time on different dates', () => {
            const props = {
                ...defaultProps,
                startDate: '2024-01-01',
                endDate: '2024-01-02',
                startTime: '15:00',
                endTime: '10:00',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/start time must be before end time/i)).not.toBeInTheDocument();
        });

        test('accepts empty time values', () => {
            const props = {
                ...defaultProps,
                startTime: '',
                endTime: '',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/time must be in/i)).not.toBeInTheDocument();
        });
    });

    describe('Edge Cases', () => {
        test('accepts midnight as 00:00', () => {
            const props = {
                ...defaultProps,
                startTime: '00:00',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/time must be in/i)).not.toBeInTheDocument();
        });

        test('accepts 23:59 as the last minute of the day', () => {
            const props = {
                ...defaultProps,
                endTime: '23:59:59',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/time must be in/i)).not.toBeInTheDocument();
        });

        test('allows only end date without start date', () => {
            const props = {
                ...defaultProps,
                startDate: '',
                endDate: '2024-12-31',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/start date must be before/i)).not.toBeInTheDocument();
        });

        test('allows only start date without end date', () => {
            const props = {
                ...defaultProps,
                startDate: '2024-01-01',
                endDate: '',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.queryByText(/start date must be before/i)).not.toBeInTheDocument();
        });
    });

    describe('Imported Timezone Offset', () => {
        test('shows imported offset timezone with UTC prefix', () => {
            const props = {
                ...defaultProps,
                timezone: '+02:00',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.getByText(/UTC\+02:00 \(imported\)/)).toBeInTheDocument();
        });

        test('shows imported IANA timezone without UTC prefix', () => {
            const props = {
                ...defaultProps,
                timezone: 'Africa/Cairo',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.getByText(/Africa\/Cairo \(imported\)/)).toBeInTheDocument();
        });

        test('does not add duplicate option for known IANA timezone', () => {
            const props = {
                ...defaultProps,
                timezone: 'Europe/Berlin',
            };

            render(<TemporalInputs {...props} />);

            expect(screen.getByText(/Europe\/Berlin \(CET\/CEST\)/)).toBeInTheDocument();
            expect(screen.queryByText(/\(imported\)/)).not.toBeInTheDocument();
        });
    });

    describe('Dates and times without a supplied timezone', () => {
        const props = { ...defaultProps, timezone: '' };

        test('renders all temporal input fields', () => {
            const { container } = render(<TemporalInputs {...props} />);

            expect(container.querySelector('#start-date')).toBeInTheDocument();
            expect(container.querySelector('#end-date')).toBeInTheDocument();
            expect(container.querySelector('#start-time')).toBeInTheDocument();
            expect(container.querySelector('#end-time')).toBeInTheDocument();
            expect(screen.getByRole('combobox', { name: /timezone/i })).toBeInTheDocument();
        });

        test('displays values', () => {
            render(
                <TemporalInputs
                    {...props}
                    startDate="2024-01-01"
                    startTime="09:00"
                    endDate="2024-12-31"
                    endTime="17:00"
                    timezone="Europe/Berlin"
                />,
            );

            expect(screen.getByDisplayValue('2024-01-01')).toBeInTheDocument();
            expect(screen.getByDisplayValue('2024-12-31')).toBeInTheDocument();
            expect(screen.getByDisplayValue('09:00')).toBeInTheDocument();
            expect(screen.getByDisplayValue('17:00')).toBeInTheDocument();
        });

        test('calls onChange when start date is changed', () => {
            const { container } = render(<TemporalInputs {...props} />);

            const startDateInput = container.querySelector('#start-date') as HTMLInputElement;

            fireEvent.change(startDateInput, { target: { value: '2024-06-15' } });

            expect(mockOnChange).toHaveBeenCalledWith('startDate', '2024-06-15');
        });

        test('start and end dates are optional', () => {
            const { container } = render(<TemporalInputs {...props} />);

            const startDateInput = container.querySelector('#start-date') as HTMLInputElement;
            const endDateInput = container.querySelector('#end-date') as HTMLInputElement;

            expect(startDateInput).not.toBeRequired();
            expect(endDateInput).not.toBeRequired();
        });

        test('renders timezone selector as optional', () => {
            render(<TemporalInputs {...props} />);

            const timezoneSelect = screen.getByRole('combobox', { name: /timezone/i });
            expect(timezoneSelect).toBeInTheDocument();
            expect(timezoneSelect).not.toHaveAttribute('aria-required', 'true');
        });

        test('shows validation error when start date is after end date', () => {
            render(<TemporalInputs {...props} startDate="2024-12-31" endDate="2024-01-01" />);

            expect(screen.getByText(/Start date must be before or equal to end date/i)).toBeInTheDocument();
        });

        test('shows validation error when start time is after end time on same date', () => {
            render(<TemporalInputs {...props} startDate="2024-01-01" endDate="2024-01-01" startTime="17:00" endTime="09:00" />);

            expect(screen.getByText(/Start time must be before or equal to end time when dates are the same/i)).toBeInTheDocument();
        });

        test('time inputs are optional', () => {
            const { container } = render(<TemporalInputs {...props} />);

            const startTimeInput = container.querySelector('#start-time') as HTMLInputElement;
            const endTimeInput = container.querySelector('#end-time') as HTMLInputElement;

            expect(startTimeInput).not.toBeRequired();
            expect(endTimeInput).not.toBeRequired();
        });

        test('displays section labels', () => {
            render(<TemporalInputs {...props} />);

            expect(screen.getByText(/^Temporal Information$/i)).toBeInTheDocument();
            expect(screen.getByText(/^Start$/i)).toBeInTheDocument();
            expect(screen.getByText(/^End$/i)).toBeInTheDocument();
        });
    });
});
