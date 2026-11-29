/**
 * @vitest-environment jsdom
 */

import userEvent from '@testing-library/user-event';
import { cleanup, render, screen, waitFor, waitForElementToBeRemoved } from '@tests/vitest/utils/render';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ContributorItem, { buildContributorRoleOptions } from '@/components/curation/fields/contributor/contributor-item';
import type { ContributorEntry } from '@/components/curation/fields/contributor/types';

interface RoleTagifyInput extends HTMLInputElement {
    tagify?: {
        addTags: (tags: Array<{ value: string }>) => void;
        value: Array<{ value?: string }>;
        whitelist: Array<string | { value?: string }>;
    };
}

const getTagifyValues = (input: RoleTagifyInput) => input.tagify?.value.map((role) => role.value) ?? [];

const getWhitelistValues = (input: RoleTagifyInput) =>
    input.tagify?.whitelist.map((role) => (typeof role === 'string' ? role : role.value)).filter((role): role is string => Boolean(role)) ?? [];

// Mock ORCID Service
vi.mock('@/services/orcid', () => ({
    OrcidService: {
        isValidFormat: vi.fn((orcid: string) => /^\d{4}-\d{4}-\d{4}-\d{3}[0-9X]$/.test(orcid)),
        validateOrcid: vi.fn(() => Promise.resolve(true)),
        fetchOrcidRecord: vi.fn(() => Promise.resolve({
            'given-names': 'Jane',
            'family-name': 'Smith',
            'employment-summary': [
                { 'organization': { 'name': 'Research Institute' } }
            ],
        })),
        searchOrcid: vi.fn(() => Promise.resolve([])),
    },
}));

// Mock Drag & Drop
vi.mock('@dnd-kit/sortable', () => ({
    useSortable: () => ({
        attributes: {},
        listeners: {},
        setNodeRef: vi.fn(),
        transform: null,
        transition: null,
        isDragging: false,
    }),
}));

vi.mock('@dnd-kit/utilities', () => ({
    CSS: {
        Transform: {
            toString: () => '',
        },
    },
}));

describe('ContributorItem Component', () => {
    const mockPersonContributor: ContributorEntry = {
        id: 'contributor-1',
        type: 'person',
        orcid: '',
        firstName: 'Jane',
        lastName: 'Smith',
        email: '',
        website: '',
        roles: [{ value: 'DataCollector' }],
        rolesInput: 'DataCollector',
        orcidVerified: false,
        affiliations: [],
        affiliationsInput: '',
    };

    const mockInstitutionContributor: ContributorEntry = {
        id: 'contributor-2',
        type: 'institution',
        institutionName: 'Research Institute',
        roles: [{ value: 'Sponsor' }],
        rolesInput: 'Sponsor',
        affiliations: [],
        affiliationsInput: '',
    };

    const mockProps = {
        index: 0,
        onTypeChange: vi.fn(),
        onRolesChange: vi.fn(),
        onPersonFieldChange: vi.fn(),
        onInstitutionNameChange: vi.fn(),
        onAffiliationsChange: vi.fn(),
        onContributorChange: vi.fn(),
        onRemove: vi.fn(),
        canRemove: true,
        affiliationSuggestions: [],
        personRoleOptions: ['DataCollector', 'DataCurator', 'Editor'] as const,
        institutionRoleOptions: ['Sponsor', 'Funder'] as const,
    };


    afterEach(() => {
        cleanup();
    });

    it('renders person contributor correctly', () => {
        render(<ContributorItem contributor={mockPersonContributor} {...mockProps} />);
        
        expect(screen.getByText('Contributor 1')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Jane')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Smith')).toBeInTheDocument();
    });

    it('renders institution contributor correctly', () => {
        render(<ContributorItem contributor={mockInstitutionContributor} {...mockProps} />);
        
        expect(screen.getByText('Contributor 1')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Research Institute')).toBeInTheDocument();
    });

    it('shows remove button when canRemove is true', () => {
        render(<ContributorItem contributor={mockPersonContributor} {...mockProps} canRemove={true} />);
        
        expect(screen.getByLabelText('Remove contributor 1')).toBeInTheDocument();
    });

    it('hides remove button when canRemove is false', () => {
        render(<ContributorItem contributor={mockPersonContributor} {...mockProps} canRemove={false} />);
        
        expect(screen.queryByLabelText('Remove contributor 1')).not.toBeInTheDocument();
    });

    it('calls onRemove when remove button is clicked', async () => {
        const user = userEvent.setup();
        render(<ContributorItem contributor={mockPersonContributor} {...mockProps} />);
        
        const removeButton = screen.getByLabelText('Remove contributor 1');
        await user.click(removeButton);
        
        expect(mockProps.onRemove).toHaveBeenCalledTimes(1);
    });

    it('displays contributor roles', () => {
        render(<ContributorItem contributor={mockPersonContributor} {...mockProps} />);
        
        // Roles are shown in tag input
        expect(screen.getByDisplayValue('DataCollector')).toBeInTheDocument();
    });

    it.each(['Data Collector', 'Data Manager'])('preserves the existing institution role %s outside the institution category', async (role) => {
        const legacyInstitution: ContributorEntry = {
            ...mockInstitutionContributor,
            roles: [{ value: role }],
            rolesInput: role,
        };

        render(
            <ContributorItem
                contributor={legacyInstitution}
                {...mockProps}
                institutionRoleOptions={['Hosting Institution']}
            />,
        );

        const input = screen.getByTestId('contributor-0-roles-input') as RoleTagifyInput;

        await waitFor(() => {
            expect(input).toHaveValue(role);
            expect(getTagifyValues(input)).toContain(role);
            expect(getWhitelistValues(input)).toEqual(['Hosting Institution', role]);
        });
    });

    it('keeps only regular institution roles available after a legacy role is removed', async () => {
        const legacyInstitution: ContributorEntry = {
            ...mockInstitutionContributor,
            roles: [{ value: 'Data Collector' }],
            rolesInput: 'Data Collector',
        };
        const { container, rerender } = render(
            <ContributorItem
                contributor={legacyInstitution}
                {...mockProps}
                institutionRoleOptions={['Hosting Institution']}
            />,
        );
        const input = screen.getByTestId('contributor-0-roles-input') as RoleTagifyInput;

        await waitFor(() => expect(getWhitelistValues(input)).toEqual(['Hosting Institution', 'Data Collector']));

        rerender(
            <ContributorItem
                contributor={{ ...legacyInstitution, roles: [], rolesInput: '' }}
                {...mockProps}
                institutionRoleOptions={['Hosting Institution']}
            />,
        );

        await waitFor(() => {
            expect(getWhitelistValues(input)).toEqual(['Hosting Institution']);
            expect(getTagifyValues(input)).toEqual([]);
        });

        input.tagify?.addTags([{ value: 'Data Collector' }]);
        expect(getTagifyValues(input)).not.toContain('Data Collector');
        await waitForElementToBeRemoved(() => container.querySelector('.tagify--notAllowed'), { timeout: 3000 });
    });

    it('trims and deduplicates regular and entry-specific role options', () => {
        expect(
            buildContributorRoleOptions(
                ['Hosting Institution', ''],
                [{ value: ' hosting institution ' }, { value: ' Data Collector ' }, { value: 'data collector' }],
            ),
        ).toEqual([{ value: 'Hosting Institution' }, { value: 'Data Collector' }]);
    });

    it('renders drag handle with correct aria-label', () => {
        render(<ContributorItem contributor={mockPersonContributor} {...mockProps} />);
        
        expect(screen.getByLabelText('Reorder contributor 1')).toBeInTheDocument();
    });

    it('shows ORCID field for person type', () => {
        render(<ContributorItem contributor={mockPersonContributor} {...mockProps} />);
        
        // Use getAllByLabelText since there's both an input and a button with ORCID text
        const orcidElements = screen.getAllByLabelText(/ORCID/i);
        expect(orcidElements.length).toBeGreaterThan(0);
    });

    it('does not show ORCID field for institution type', () => {
        render(<ContributorItem contributor={mockInstitutionContributor} {...mockProps} />);
        
        expect(screen.queryByLabelText(/ORCID/i)).not.toBeInTheDocument();
    });

    it('displays ORCID verified badge when orcidVerified is true', () => {
        const verifiedContributor = { ...mockPersonContributor, orcidVerified: true };
        render(<ContributorItem contributor={verifiedContributor} {...mockProps} />);
        
        expect(screen.getByText('Verified')).toBeInTheDocument();
        expect(screen.getByLabelText('Re-verify ORCID')).toBeInTheDocument();
    });

    it('shows email and website fields when Contact Person role is assigned', () => {
        const contactPersonContributor: ContributorEntry = {
            ...mockPersonContributor,
            roles: [{ value: 'Contact Person' }],
            rolesInput: 'Contact Person',
            email: 'contact@example.org',
            website: 'https://example.org',
        };
        render(<ContributorItem contributor={contactPersonContributor} {...mockProps} />);
        
        expect(screen.getByDisplayValue('contact@example.org')).toBeInTheDocument();
        expect(screen.getByDisplayValue('https://example.org')).toBeInTheDocument();
    });

    it('does not show email and website fields without Contact Person role', () => {
        render(<ContributorItem contributor={mockPersonContributor} {...mockProps} />);
        
        expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Website')).not.toBeInTheDocument();
    });

    it('shows email and website fields when ContactPerson slug role is used', () => {
        const contactPersonContributor: ContributorEntry = {
            ...mockPersonContributor,
            roles: [{ value: 'ContactPerson' }],
            rolesInput: 'ContactPerson',
            email: 'slug@example.org',
            website: 'https://slug.example.org',
        };
        render(<ContributorItem contributor={contactPersonContributor} {...mockProps} />);
        
        expect(screen.getByDisplayValue('slug@example.org')).toBeInTheDocument();
        expect(screen.getByDisplayValue('https://slug.example.org')).toBeInTheDocument();
    });

    it('forwards orcid, firstName, lastName, email and website changes via onPersonFieldChange', async () => {
        const user = userEvent.setup();
        const contactPerson: ContributorEntry = {
            ...mockPersonContributor,
            firstName: '',
            lastName: '',
            orcid: '',
            roles: [{ value: 'ContactPerson' }],
            rolesInput: 'ContactPerson',
            email: '',
            website: '',
        };
        render(<ContributorItem contributor={contactPerson} {...mockProps} />);

        // First name / last name / ORCID flip the interaction gate (true branch).
        await user.type(screen.getByLabelText(/^first name/i), 'A');
        await user.type(screen.getByLabelText(/^last name/i), 'B');
        await user.type(screen.getByLabelText(/^orcid/i), '0');

        // Email + website hit the false branch of the `field === 'orcid' || ...` gate.
        await user.type(screen.getByLabelText(/^email/i), 'x');
        await user.type(screen.getByLabelText(/^website/i), 'y');

        // The callback fires for every keystroke; assert each field produced at least one call.
        const calls = mockProps.onPersonFieldChange.mock.calls.map((c: unknown[]) => c[0]);
        expect(calls).toContain('firstName');
        expect(calls).toContain('lastName');
        expect(calls).toContain('orcid');
        expect(calls).toContain('email');
        expect(calls).toContain('website');
    });
});
