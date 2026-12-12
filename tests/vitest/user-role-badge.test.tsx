import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { UserRoleBadge } from '@/components/user-role-badge';

describe('UserRoleBadge', () => {
    it('shows the label and distinct variant for every role displayed together', () => {
        const roles = [
            ['admin', 'Admin', 'destructive'],
            ['group_leader', 'Group Leader', 'default'],
            ['curator', 'Curator', 'secondary'],
            ['beginner', 'Beginner', 'outline'],
        ];
        render(<div>{roles.map(([role, label]) => <UserRoleBadge key={role} role={role} label={label} />)}</div>);

        expect(screen.getAllByText(/^(Admin|Group Leader|Curator|Beginner)$/)).toHaveLength(4);
        for (const [, label, variant] of roles) {
            const badge = screen.getByText(label);
            expect(badge).toHaveAttribute('data-slot', 'badge');
            expect(badge).toHaveAttribute('data-variant', variant);
        }
    });

    it('updates the variant and falls back to the role when the label is absent', () => {
        const { rerender } = render(<UserRoleBadge role="admin" />);
        expect(screen.getByText('admin')).toHaveAttribute('data-variant', 'destructive');

        rerender(<UserRoleBadge role="curator" />);
        expect(screen.getByText('curator')).toHaveAttribute('data-variant', 'secondary');

        rerender(<UserRoleBadge role="unknown_role" label="Unknown" />);
        expect(screen.getByText('Unknown')).toHaveAttribute('data-variant', 'outline');
    });
});
