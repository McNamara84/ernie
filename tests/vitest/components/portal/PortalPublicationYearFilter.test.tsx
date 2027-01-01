import '@testing-library/jest-dom/vitest';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PortalPublicationYearFilter } from '@/components/portal/PortalPublicationYearFilter';

const from = () => screen.getByRole('textbox', { name: 'From' });
const to = () => screen.getByRole('textbox', { name: 'To' });
const apply = () => screen.getByRole('button', { name: 'Apply' });

describe('PortalPublicationYearFilter', () => {
    it('applies a range only after confirmation', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<PortalPublicationYearFilter years={null} onChange={onChange} />);

        await user.type(from(), '2019');
        await user.type(to(), '2021');
        expect(onChange).not.toHaveBeenCalled();

        await user.click(apply());
        expect(onChange).toHaveBeenCalledExactlyOnceWith({ from: 2019, to: 2021 });
    });

    it.each([
        { field: 'From', expected: { from: 2020, to: null } },
        { field: 'To', expected: { from: null, to: 2020 } },
    ])('accepts only the year in $field and applies it with Enter', async ({ field, expected }) => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<PortalPublicationYearFilter years={null} onChange={onChange} />);

        await user.type(screen.getByRole('textbox', { name: field }), ' 2020{Enter}');
        expect(onChange).toHaveBeenCalledExactlyOnceWith(expected);
    });

    it('shows the years of the link and removes them', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        const { rerender } = render(<PortalPublicationYearFilter years={{ from: 2019, to: 2021 }} onChange={onChange} />);
        expect(from()).toHaveValue('2019');
        expect(to()).toHaveValue('2021');

        await user.click(screen.getByRole('button', { name: 'Clear publication years' }));
        expect(onChange).toHaveBeenLastCalledWith(null);

        rerender(<PortalPublicationYearFilter years={null} onChange={onChange} />);
        expect(from()).toHaveValue('');
        expect(to()).toHaveValue('');
        expect(screen.queryByRole('button', { name: 'Clear publication years' })).not.toBeInTheDocument();
    });

    it('removes the filter when both fields are emptied', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<PortalPublicationYearFilter years={{ from: 2019, to: null }} onChange={onChange} />);

        await user.clear(from());
        await user.click(apply());
        expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
    });

    it('does not search again when the years did not change', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        const { rerender } = render(<PortalPublicationYearFilter years={{ from: 2019, to: null }} onChange={onChange} />);
        await user.click(apply());
        rerender(<PortalPublicationYearFilter years={null} onChange={onChange} />);
        await user.click(apply());

        expect(onChange).not.toHaveBeenCalled();
    });

    it.each([
        { name: 'a reversed range', input: ['2025', '2020'], message: 'From must not be later than To.' },
        { name: 'text', input: ['abc', '2020'], message: 'Enter each year as a number, for example 2020.' },
        { name: 'the year 0', input: ['0', '2020'], message: 'Enter each year as a number, for example 2020.' },
        { name: 'a decimal number', input: ['2020', '20.5'], message: 'Enter each year as a number, for example 2020.' },
    ])('explains $name instead of searching', async ({ input, message }) => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<PortalPublicationYearFilter years={null} onChange={onChange} />);

        await user.type(from(), input[0]);
        await user.type(to(), input[1]);
        await user.click(apply());
        expect(screen.getByRole('alert')).toHaveTextContent(message);
        expect(from()).toHaveAccessibleDescription(message);
        expect(onChange).not.toHaveBeenCalled();

        await user.clear(from());
        await user.clear(to());
        await user.type(to(), '2020');
        await user.click(apply());
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(onChange).toHaveBeenCalledExactlyOnceWith({ from: null, to: 2020 });
    });
});
