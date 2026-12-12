import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { CommunityField } from '@/components/curation/fields/community-field';

const options = [
    { id: 1, name: 'Community One' },
    { id: 2, name: 'Community Two' },
];

describe('CommunityField', () => {
    it('selects a community by ID and clears its required-field feedback on update', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        const props = { id: 'community', label: 'Community', required: true, options, onChange };
        const { rerender } = render(<CommunityField {...props} selected={null} hasError errorMessage="Choose a community." />);
        const trigger = screen.getByRole('combobox', { name: /Community/ });
        expect(trigger).toBeRequired();
        expect(trigger).toBeInvalid();
        expect(screen.getByText('Choose a community.')).toBeVisible();

        await user.click(trigger);
        await user.click(screen.getByRole('option', { name: 'Community Two' }));
        expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
        expect(trigger).toHaveAttribute('aria-expanded', 'false');

        rerender(<CommunityField {...props} selected={2} />);
        expect(trigger).toHaveTextContent('Community Two');
        expect(trigger).not.toBeInvalid();
        expect(screen.queryByText('Choose a community.')).not.toBeInTheDocument();
    });

    it('clears the selected community and closes the popover', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();

        render(<CommunityField id="community" label="Community" options={options} selected={1} onChange={onChange} />);

        await user.click(screen.getByTestId('community-select'));
        await user.click(screen.getByText('Clear selection'));

        expect(onChange).toHaveBeenCalledOnce();
        expect(onChange).toHaveBeenCalledWith(null);
        expect(screen.queryByText('Clear selection')).not.toBeInTheDocument();
    });

    it('does not offer the clear action without a selection', async () => {
        const user = userEvent.setup();

        render(<CommunityField id="community" label="Community" options={options} selected={null} onChange={vi.fn()} />);

        await user.click(screen.getByTestId('community-select'));

        expect(screen.queryByText('Clear selection')).not.toBeInTheDocument();
    });
});
