/**
 * @vitest-environment jsdom
 */
import { render, screen } from '@tests/vitest/utils/render';
import { describe, expect, it } from 'vitest';

import { DescriptionSection } from '@/pages/LandingPages/components/DescriptionSection';

describe('DescriptionSection', () => {
    it.each([
        ['Abstract', 'abstract'],
        ['Methods', 'methods'],
        ['TechnicalInfo', 'technical_info'],
        ['SeriesInformation', 'series_information'],
        ['TableOfContents', 'table_of_contents'],
        ['Other', 'other'],
    ] as const)('renders %s with its language in the markup and no language badge', (descriptionType, sectionKey) => {
        const description = { id: 1, value: 'Descrição do recurso.', description_type: descriptionType, language: ' pt_BR ' };

        render(<DescriptionSection descriptions={[description]} sectionKey={sectionKey} />);

        const article = screen.getByRole('article');
        expect(article.textContent).toBe(description.value);
        expect(article).toHaveAttribute('lang', 'pt-br');
        expect(article).toHaveAttribute('data-description-language', 'pt-br');
        expect(screen.getByRole('region').querySelector('[data-slot="badge"]')).toBeNull();
    });

    it('renders normalized comparison symbols as text', () => {
        const descriptions = [{ id: 1, value: 'Concentrations >500 and <0.5.', description_type: 'Abstract' }];

        render(<DescriptionSection descriptions={descriptions} sectionKey="abstract" />);

        expect(screen.getByTestId('abstract-text')).toHaveTextContent('Concentrations >500 and <0.5.');
        expect(screen.getByTestId('abstract-text')).not.toHaveTextContent('&gt;500');
    });

    it('returns null when no matching description type exists', () => {
        const descriptions = [{ id: 1, value: 'Some methods.', description_type: 'Methods' }];
        const { container } = render(<DescriptionSection descriptions={descriptions} sectionKey="abstract" />);
        expect(container.innerHTML).toBe('');
    });

    it('renders methods section when available', () => {
        const descriptions = [
            { id: 1, value: 'Abstract text.', description_type: 'Abstract' },
            { id: 2, value: 'Methods description.', description_type: 'Methods' },
        ];
        render(<DescriptionSection descriptions={descriptions} sectionKey="methods" />);
        expect(screen.getByTestId('methods-text')).toHaveTextContent('Methods description.');
    });

    it('renders DataCite Other descriptions as Additional Information', () => {
        const descriptions = [{ id: 1, value: 'Supplementary context.', description_type: 'Other' }];

        render(<DescriptionSection descriptions={descriptions} sectionKey="other" />);

        expect(screen.getByRole('heading', { level: 3, name: 'Additional Information' })).toBeInTheDocument();
        expect(screen.getByTestId('other-text')).toHaveTextContent('Supplementary context.');
    });

    it('linkifies HTTPS URLs in plain text but leaves HTTP URLs as text', () => {
        const descriptions = [
            {
                id: 1,
                value: 'Current: https://example.org/data?q=1, legacy: http://legacy.example.org/data.',
                description_type: 'Abstract',
            },
        ];

        render(<DescriptionSection descriptions={descriptions} sectionKey="abstract" />);

        const link = screen.getByRole('link', { name: 'https://example.org/data?q=1' });
        expect(link).toHaveAttribute('href', 'https://example.org/data?q=1');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        expect(screen.getByTestId('abstract-text')).toHaveTextContent(
            'Current: https://example.org/data?q=1, legacy: http://legacy.example.org/data.',
        );
        expect(screen.queryByRole('link', { name: 'http://legacy.example.org/data' })).not.toBeInTheDocument();
    });

    it('renders HTML-looking plain text safely', () => {
        const descriptions = [{ id: 1, value: '<script>alert("unsafe")</script> https://example.org', description_type: 'Abstract' }];

        render(<DescriptionSection descriptions={descriptions} sectionKey="abstract" />);

        const block = screen.getByTestId('abstract-text');
        expect(block).toHaveTextContent('<script>alert("unsafe")</script> https://example.org');
        expect(block.querySelector('script')).toBeNull();
        expect(screen.getByRole('link', { name: 'https://example.org' })).toBeInTheDocument();
    });

    it('renders multiple descriptions of the same type in data order', () => {
        const descriptions = [
            { id: 1, value: 'First technical block.', description_type: 'TechnicalInfo' },
            { id: 2, value: 'Second technical block.', description_type: 'Technical Info' },
        ];

        render(<DescriptionSection descriptions={descriptions} sectionKey="technical_info" />);

        const paragraphs = screen.getAllByText(/technical block\./i);
        expect(paragraphs).toHaveLength(2);
        expect(paragraphs[0]).toHaveTextContent('First technical block.');
        expect(paragraphs[1]).toHaveTextContent('Second technical block.');
    });

    it('renders translations in data order with each language on its article', () => {
        const descriptions = [
            { id: 1, value: 'Deutscher Abstract.', description_type: 'Abstract', language: 'de' },
            { id: 2, value: 'English abstract.', description_type: 'Abstract', language: 'en' },
        ];

        render(<DescriptionSection descriptions={descriptions} sectionKey="abstract" />);

        const articles = screen.getAllByRole('article');
        expect(articles.map((article) => article.textContent)).toEqual(descriptions.map((description) => description.value));
        expect(articles[0]).toHaveAttribute('lang', 'de');
        expect(articles[1]).toHaveAttribute('lang', 'en');
    });

    it.each([null, undefined, '', '  '])('omits language markup for an unspecified language (%j)', (language) => {
        const descriptions = [{ id: 1, value: 'Unspecified abstract.', description_type: 'Abstract', language }];

        render(<DescriptionSection descriptions={descriptions} sectionKey="abstract" />);

        const article = screen.getByRole('article');
        expect(article.textContent).toBe('Unspecified abstract.');
        expect(article).not.toHaveAttribute('lang');
        expect(article).not.toHaveAttribute('data-description-language');
    });

    it('matches abstract case-insensitively', () => {
        const descriptions = [{ id: 1, value: 'Lowercase abstract.', description_type: 'abstract' }];
        render(<DescriptionSection descriptions={descriptions} sectionKey="abstract" />);
        expect(screen.getByTestId('abstract-text')).toBeInTheDocument();
    });

    it('renders stored landing page html instead of plain text fallback', () => {
        const descriptions = [
            {
                id: 1,
                value: 'Plain text fallback',
                landing_page_html: '<p>Formatted <strong>abstract</strong> with <a href="https://example.org">link</a>.</p>',
                description_type: 'Abstract',
                language: 'en',
            },
        ];

        render(<DescriptionSection descriptions={descriptions} sectionKey="abstract" />);

        const block = screen.getByTestId('abstract-text');
        expect(block.querySelector('strong')).toHaveTextContent('abstract');
        expect(block.querySelector('a')).toHaveAttribute('href', 'https://example.org');
        expect(block.querySelectorAll('a')).toHaveLength(1);
        expect(screen.getByRole('article').textContent).toBe('Formatted abstract with link.');
        expect(block).not.toHaveTextContent('Plain text fallback');
    });
});
