import userEvent from '@testing-library/user-event';
import { render, screen } from '@tests/vitest/utils/render';
import { describe, expect, it } from 'vitest';

import { metadata, SampleCard } from './igsn-card-fixture';

describe('RepositoriesSection', () => {
    it('uses placeholders without creating contact actions when repository values are empty', () => {
        render(<SampleCard card="repositories" igsn={metadata({ current_archive_contact: '  ', original_archive_contact: ' n/a ' })} />);

        expect(screen.getAllByText('N/A')).toHaveLength(5);
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('renders the approved GFLMU repository and sample-access values', () => {
        render(
            <SampleCard
                card="repositories"
                igsn={metadata({
                    current_archive: 'GFZ German Research Centre for Geosciences, Potsdam, Germany',
                    current_archive_contact: 'Lena Muhl',
                    original_archive: 'GFZ German Research Centre for Geosciences, Potsdam, Germany',
                    original_archive_contact: 'Guido Blöcher',
                    sample_access: 'Private',
                })}
                datasetTitle="Sample"
            />,
        );

        expect(screen.getByRole('heading', { name: 'Repositories' })).toBeInTheDocument();
        expect(screen.getByText('Lena Muhl')).toBeInTheDocument();
        expect(screen.getByText('Guido Blöcher')).toBeInTheDocument();
        expect(screen.getByText('Private')).toBeInTheDocument();
    });

    it('opens independent protected forms without rendering an email address', async () => {
        const user = userEvent.setup();
        render(
            <SampleCard
                card="repositories"
                datasetTitle="Sensitive sample"
                igsn={metadata({
                    current_archive: 'BGR Berlin',
                    current_archive_contact: 'Tina Kollaske',
                    original_archive: 'Legacy Archive',
                    original_archive_contact: 'Legacy Archive',
                    repository_contacts: [
                        { type: 'current', label: 'Tina Kollaske', has_email: true },
                        { type: 'original', label: 'Legacy Archive', has_email: true },
                    ],
                })}
            />,
        );

        expect(document.body).not.toHaveTextContent('Tina.Kollaske@bgr.de');
        expect(screen.getByRole('button', { name: 'Contact current repository' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Contact original repository' })).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Contact current repository' }));

        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(screen.getByText('Sensitive sample')).toBeInTheDocument();
        expect(screen.getAllByText('Tina Kollaske')).toHaveLength(2);
    });

    it('renders a repository-name fallback without a redundant contact suffix', () => {
        const repositoryName = "Sawyer's Bay Repository, University of Otago, Dunedin, New Zealand";

        render(
            <SampleCard
                card="repositories"
                datasetTitle="Sample"
                igsn={metadata({
                    current_archive: repositoryName,
                    current_archive_contact: repositoryName,
                    repository_contacts: [{ type: 'current', label: repositoryName, has_email: true }],
                })}
            />,
        );

        expect(screen.getAllByText(repositoryName)).toHaveLength(2);
        expect(screen.queryByText(`${repositoryName} contact`)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Contact current repository' })).toBeInTheDocument();
    });

    it('enables a protected legacy contact only for a complete email address', () => {
        render(
            <SampleCard
                card="repositories"
                igsn={metadata({ current_archive_contact: 'Archive Team <archive@example.org>', original_archive_contact: 'original@example.org' })}
                datasetTitle="Sample"
            />,
        );

        expect(screen.getByText('Current repository contact')).toBeInTheDocument();
        expect(screen.getByText('Original repository contact')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Contact current repository' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Contact original repository' })).toBeInTheDocument();
        expect(document.body).not.toHaveTextContent('archive@example.org');
        expect(document.body).not.toHaveTextContent('original@example.org');
    });

    it.each(['broken@address', 'victim@example.org@attacker.com'])('does not expose or enable malformed legacy contact %s', (contact) => {
        render(<SampleCard card="repositories" igsn={metadata({ current_archive_contact: contact })} datasetTitle="Sample" />);

        expect(screen.getByText('Current repository contact')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Contact current repository' })).not.toBeInTheDocument();
        expect(document.body).not.toHaveTextContent(contact);
    });
});
