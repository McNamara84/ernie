import { fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@tests/vitest/utils/render';
import { describe, expect, it, vi } from 'vitest';

import RelatedWorkItem from '@/components/curation/fields/related-work/related-work-item';
import type { RelatedIdentifier } from '@/types';

describe('RelatedWorkItem', () => {
    const mockOnChange = vi.fn();
    const mockOnIdentifierBlur = vi.fn();
    const mockOnRemove = vi.fn();

    const defaultItem: RelatedIdentifier = {
        identifier: '10.5880/test.2024.001',
        identifier_type: 'DOI',
        relation_type: 'References',
    };

    const defaultProps = {
        item: defaultItem,
        index: 0,
        onChange: mockOnChange,
        onIdentifierBlur: mockOnIdentifierBlur,
        onRemove: mockOnRemove,
    };

    it('renders the card heading and current select values', () => {
        render(<RelatedWorkItem {...defaultProps} />);

        expect(screen.getByRole('heading', { name: /related work 1/i })).toBeInTheDocument();
        expect(screen.getByRole('combobox', { name: /relation type/i })).toHaveTextContent('References');
        expect(screen.getByTestId('identifier-type-badge')).toHaveTextContent('DOI');
    });

    it('marks an imported entry without a type as incomplete and lets a curator choose it', async () => {
        const user = userEvent.setup();
        const item = { ...defaultItem, identifier: 'hdl:20.500.12345/abc', identifier_type: '' };
        render(<RelatedWorkItem {...defaultProps} item={item} />);

        expect(screen.getByTestId('identifier-type-badge')).toHaveTextContent('Incomplete: type missing');
        const type = screen.getByRole('combobox', { name: 'Type' });
        expect(type).toHaveTextContent('Choose type');
        expect(type).toBeInvalid();
        expect(type).toHaveAccessibleDescription(/choose the type of this identifier/i);

        await user.click(type);
        await user.click(await screen.findByRole('option', { name: 'Handle' }));
        expect(mockOnChange).toHaveBeenCalledWith({ ...item, identifier_type: 'Handle', identifier_type_manually_selected: true });
    });

    it('does not mark typed or empty cards as incomplete', () => {
        const { rerender } = render(<RelatedWorkItem {...defaultProps} />);
        expect(screen.getByRole('combobox', { name: 'Type' })).toBeValid();
        rerender(<RelatedWorkItem {...defaultProps} item={{ ...defaultItem, identifier: '', identifier_type: '' }} />);
        expect(screen.queryByText('Incomplete: type missing')).not.toBeInTheDocument();
    });

    it('gives every identifier input an index-scoped test id', () => {
        render(
            <>
                <RelatedWorkItem {...defaultProps} index={0} />
                <RelatedWorkItem {...defaultProps} index={1} />
            </>,
        );

        expect(screen.getByTestId('related-work-0-identifier-input')).toBeInTheDocument();
        expect(screen.getByTestId('related-work-1-identifier-input')).toBeInTheDocument();
        expect(screen.queryByTestId('related-work-identifier-input')).not.toBeInTheDocument();
    });

    it('displays stored types and the relation description after those choices have been deactivated', () => {
        render(<RelatedWorkItem {...defaultProps} activeIdentifierTypes={['Handle']} activeRelationTypes={['Cites']} />);

        expect(screen.getByRole('combobox', { name: 'Type' })).toHaveTextContent('DOI');
        const relation = screen.getByRole('combobox', { name: 'Relation type' });
        expect(relation).toHaveTextContent('References');
        expect(relation).toHaveTextContent('This resource references another resource');
    });

    it('puts the two-line citation field first and displays the identifier only in the input', () => {
        render(<RelatedWorkItem {...defaultProps} />);

        const citation = screen.getByRole('textbox', { name: 'Citation label' });
        const identifier = screen.getByRole('textbox', { name: 'Identifier' });
        expect(screen.getAllByRole('textbox')).toEqual([citation, identifier]);
        expect(citation).toHaveAttribute('rows', '2');
        expect(citation).toHaveValue('');
        expect(identifier).toHaveValue(defaultItem.identifier);
        expect(screen.queryByText('Preview')).not.toBeInTheDocument();
        expect(screen.queryByText(defaultItem.identifier)).not.toBeInTheDocument();
    });

    it('opens the DOI from an accessible icon link', () => {
        render(<RelatedWorkItem {...defaultProps} />);

        const link = screen.getByRole('link', { name: 'Open 10.5880/test.2024.001 in a new tab' });
        expect(link).toHaveAttribute('href', 'https://doi.org/10.5880/test.2024.001');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('links directly to an HTTP(S) URL', () => {
        render(
            <RelatedWorkItem
                {...defaultProps}
                item={{
                    identifier: 'https://example.com/resource',
                    identifier_type: 'URL',
                    relation_type: 'IsCitedBy',
                }}
            />,
        );

        const link = screen.getByRole('link', { name: 'Open https://example.com/resource in a new tab' });
        expect(link).toHaveAttribute('href', 'https://example.com/resource');
        expect(screen.getByRole('combobox', { name: /relation type/i })).toHaveTextContent('Is Cited By');
    });

    it.each([
        ['DOI', ''],
        ['DOI', 'invalid DOI'],
        ['URL', 'javascript:alert(1)'],
        ['ISBN', '978-3-16-148410-0'],
    ])('keeps %s value "%s" editable without an external link', (identifierType, identifier) => {
        render(<RelatedWorkItem {...defaultProps} item={{ ...defaultItem, identifier_type: identifierType, identifier }} />);

        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Identifier' })).toHaveValue(identifier);
    });

    it('calls onRemove with the item index', async () => {
        const user = userEvent.setup();
        render(<RelatedWorkItem {...defaultProps} index={2} />);

        await user.click(screen.getByRole('button', { name: /remove related work/i }));

        expect(mockOnRemove).toHaveBeenCalledWith(2);
    });

    it('calls onChange when the identifier is edited', async () => {
        render(<RelatedWorkItem {...defaultProps} />);

        const identifierInput = screen.getByLabelText('Identifier');
        fireEvent.change(identifierInput, { target: { value: '10.5880/updated.2024.001' } });

        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({
                identifier: '10.5880/updated.2024.001',
            }),
        );
    });

    it('auto-detects the identifier type while editing a new card', () => {
        render(
            <RelatedWorkItem
                {...defaultProps}
                item={{
                    identifier: '',
                    identifier_type: 'DOI',
                    identifier_type_manually_selected: false,
                    relation_type: 'Cites',
                }}
            />,
        );

        fireEvent.change(screen.getByLabelText('Identifier'), { target: { value: 'https://example.org/resource' } });

        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({
                identifier: 'https://example.org/resource',
                identifier_type: 'URL',
                identifier_type_manually_selected: false,
            }),
        );
    });

    it('does not infer a manual override from a type mismatch when the explicit flag is missing', () => {
        render(
            <RelatedWorkItem
                {...defaultProps}
                item={{
                    identifier: '10.5880/original',
                    identifier_type: 'URL',
                    relation_type: 'Cites',
                }}
                activeIdentifierTypes={['DOI', 'URL']}
            />,
        );

        fireEvent.change(screen.getByLabelText('Identifier'), { target: { value: '10.5880/updated' } });

        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({
                identifier: '10.5880/updated',
                identifier_type: 'DOI',
                identifier_type_manually_selected: false,
            }),
        );
    });

    it('keeps an active fallback type auto-detectable when the explicit flag is missing', () => {
        render(
            <RelatedWorkItem
                {...defaultProps}
                item={{
                    identifier: '10.5880/original',
                    identifier_type: 'URL',
                    relation_type: 'Cites',
                }}
                activeIdentifierTypes={['URL']}
            />,
        );

        fireEvent.change(screen.getByLabelText('Identifier'), { target: { value: '10.5880/updated' } });

        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({
                identifier: '10.5880/updated',
                identifier_type: 'URL',
                identifier_type_manually_selected: false,
            }),
        );
    });

    it('preserves a manually selected identifier type while editing', () => {
        render(
            <RelatedWorkItem
                {...defaultProps}
                item={{
                    identifier: 'ambiguous',
                    identifier_type: 'DOI',
                    identifier_type_manually_selected: true,
                    relation_type: 'Cites',
                }}
            />,
        );

        fireEvent.change(screen.getByLabelText('Identifier'), { target: { value: 'https://example.org/resource' } });

        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({
                identifier_type: 'DOI',
                identifier_type_manually_selected: true,
            }),
        );
    });

    it('keeps the existing type while editing the identifier when no type is active', () => {
        render(<RelatedWorkItem {...defaultProps} activeIdentifierTypes={[]} />);
        fireEvent.change(screen.getByLabelText('Identifier'), { target: { value: 'https://example.org/resource' } });
        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({ identifier_type: 'DOI', identifier: 'https://example.org/resource' }),
        );
    });

    it('resets the manual identifier type override without changing the type after clearing the identifier', () => {
        render(
            <RelatedWorkItem
                {...defaultProps}
                item={{
                    identifier: 'ambiguous',
                    identifier_type: 'DOI',
                    identifier_type_manually_selected: true,
                    relation_type: 'Cites',
                }}
            />,
        );

        fireEvent.change(screen.getByLabelText('Identifier'), { target: { value: '' } });

        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({
                identifier: '',
                identifier_type: 'DOI',
                identifier_type_manually_selected: false,
            }),
        );
    });

    it('notifies the parent when the identifier field loses focus', () => {
        render(<RelatedWorkItem {...defaultProps} />);

        fireEvent.blur(screen.getByLabelText('Identifier'));

        expect(mockOnIdentifierBlur).toHaveBeenCalledTimes(1);
    });

    it('calls onChange when the identifier type is edited', async () => {
        const user = userEvent.setup();
        render(<RelatedWorkItem {...defaultProps} />);

        await user.click(screen.getByRole('combobox', { name: /^type$/i }));
        await user.click(screen.getByRole('option', { name: 'URL' }));

        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({
                identifier_type: 'URL',
            }),
        );
    });

    it('preserves line breaks and clears the lookup proof when editing a citation', () => {
        render(<RelatedWorkItem {...defaultProps} item={{ ...defaultItem, citation_proof: 'previous-proof' }} />);

        const citationLabel = screen.getByLabelText('Citation label');
        const citation = 'Smith, J. (2024).\nTest Dataset.';
        fireEvent.change(citationLabel, { target: { value: citation } });

        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({
                citation_label: citation,
                citation_proof: undefined,
            }),
        );
    });

    it('announces citation resolution progress and outcomes', () => {
        const { rerender } = render(<RelatedWorkItem {...defaultProps} citationResolutionStatus="resolving" />);

        expect(screen.getByText('Resolving citation label…')).toBeInTheDocument();
        expect(screen.getByText('Resolving citation label…').parentElement).toHaveAttribute('aria-live', 'polite');

        rerender(
            <RelatedWorkItem {...defaultProps} item={{ ...defaultItem, citation_label: 'Resolved citation' }} citationResolutionStatus="resolved" />,
        );
        expect(screen.getByText('Citation label resolved automatically.')).toBeInTheDocument();

        rerender(
            <RelatedWorkItem {...defaultProps} citationResolutionStatus="unavailable" citationResolutionMessage="No cached URL citation found." />,
        );
        expect(screen.getByText('No cached URL citation found.')).toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Citation label' })).toHaveAccessibleDescription('No cached URL citation found.');

        rerender(<RelatedWorkItem {...defaultProps} citationResolutionStatus="unavailable" />);
        expect(screen.getByRole('textbox', { name: 'Citation label' })).toHaveAccessibleDescription('No automatic citation label found.');

        rerender(<RelatedWorkItem {...defaultProps} />);
        expect(screen.getByRole('textbox', { name: 'Citation label' })).not.toHaveAccessibleDescription();
    });

    it('does not render the removed resolved title helper UI', () => {
        render(<RelatedWorkItem {...defaultProps} />);

        expect(screen.queryByText('Resolved title')).not.toBeInTheDocument();
        expect(screen.queryByText('No resolved title available yet.')).not.toBeInTheDocument();
    });

    it('renders validation tooltips for valid items', async () => {
        const user = userEvent.setup();
        render(<RelatedWorkItem {...defaultProps} validationStatus="valid" />);

        const validIcon = screen.getByLabelText('Valid');
        await user.hover(validIcon);

        expect((await screen.findAllByText('Identifier validated successfully')).length).toBeGreaterThan(0);
    });

    it.each([
        ['DOI not found', 'DOI not found'],
        [undefined, 'Validation failed'],
    ] as const)('renders the invalid identifier tooltip with message %s', async (message, expected) => {
        const user = userEvent.setup();
        render(<RelatedWorkItem {...defaultProps} validationStatus="invalid" validationMessage={message} />);

        const invalidIcon = screen.getByLabelText('Invalid');
        await user.hover(invalidIcon);

        expect((await screen.findAllByText(expected)).length).toBeGreaterThan(0);
    });

    it('renders warning tooltips with the default message when no warning text is provided', async () => {
        const user = userEvent.setup();
        render(<RelatedWorkItem {...defaultProps} validationStatus="warning" />);

        const warningIcon = screen.getByLabelText('Warning');
        await user.hover(warningIcon);

        expect((await screen.findAllByText('Validation warning')).length).toBeGreaterThan(0);
    });

    it('does not surface related_title metadata in the editor card', () => {
        render(
            <RelatedWorkItem
                {...defaultProps}
                item={{
                    ...defaultItem,
                    related_title: 'Related Research Paper Title',
                }}
            />,
        );

        expect(screen.queryByText('Resolved title')).not.toBeInTheDocument();
        expect(screen.queryByText('Related Research Paper Title')).not.toBeInTheDocument();
        expect(screen.getByLabelText('Citation label')).toBeInTheDocument();
    });

    it.each([
        ['Custom relation', 'Custom relation'],
        [null, ''],
    ])('shows the stored explanation for Other when it is %s', (information, expected) => {
        render(
            <RelatedWorkItem
                {...defaultProps}
                item={{
                    ...defaultItem,
                    relation_type: 'Other',
                    relation_type_information: information,
                }}
            />,
        );

        expect(screen.getByLabelText('Relation type information')).toHaveValue(expected);
    });

    it.each([
        ['Imported note', 'Imported note'],
        [null, ''],
    ])('initializes the explanation when selecting Other with existing information %s', async (information, expected) => {
        const user = userEvent.setup();
        render(<RelatedWorkItem {...defaultProps} item={{ ...defaultItem, relation_type_information: information }} />);
        await user.click(screen.getByRole('combobox', { name: 'Relation type' }));
        await user.click(screen.getByRole('option', { name: /^Other/i }));
        expect(mockOnChange).toHaveBeenLastCalledWith(expect.objectContaining({ relation_type: 'Other', relation_type_information: expected }));
    });

    it('clears relation type information when switching away from Other', async () => {
        const user = userEvent.setup();
        render(
            <RelatedWorkItem
                {...defaultProps}
                item={{
                    ...defaultItem,
                    relation_type: 'Other',
                    relation_type_information: 'Custom relation',
                }}
            />,
        );

        await user.click(screen.getByRole('combobox', { name: /relation type/i }));
        await user.click(screen.getByRole('option', { name: /cites/i }));

        expect(mockOnChange).toHaveBeenLastCalledWith(
            expect.objectContaining({
                relation_type: 'Cites',
                relation_type_information: null,
            }),
        );
    });

    it('filters identifier and relation type options when active sets are provided', async () => {
        const user = userEvent.setup();
        render(<RelatedWorkItem {...defaultProps} activeIdentifierTypes={['DOI', 'URL']} activeRelationTypes={['Cites', 'Documents']} />);

        await user.click(screen.getByRole('combobox', { name: /^type$/i }));

        expect(screen.getByRole('option', { name: 'DOI' })).toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'URL' })).toBeInTheDocument();
        expect(screen.queryByRole('option', { name: 'Handle' })).not.toBeInTheDocument();

        await user.keyboard('{Escape}');
        await user.click(screen.getByRole('combobox', { name: /relation type/i }));

        expect(screen.getByText('Most Used')).toBeInTheDocument();
        expect(screen.getByText('All relation types')).toBeInTheDocument();
        expect(screen.getByRole('option', { name: /cites/i })).toBeInTheDocument();
        expect(screen.getByRole('option', { name: /documents/i })).toBeInTheDocument();
        expect(screen.queryByRole('option', { name: /references/i })).not.toBeInTheDocument();
    });
});
