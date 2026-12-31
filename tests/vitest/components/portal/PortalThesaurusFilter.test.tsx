/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PortalThesaurusFilter } from '@/components/portal/PortalThesaurusFilter';
import type { PortalThesaurusFacet } from '@/types/portal';
import type { VocabularyKeyword } from '@/types/vocabulary';

const defaultFacets: PortalThesaurusFacet[] = [
    {
        scheme: 'Science Keywords',
        roots: [
            {
                id: 'science-keywords',
                text: 'Science Keywords',
                language: 'en',
                scheme: 'Science Keywords',
                schemeURI: 'https://example.test/science',
                description: '',
                children: [
                    {
                        id: 'earth-science',
                        text: 'EARTH SCIENCE',
                        language: 'en',
                        scheme: 'Science Keywords',
                        schemeURI: 'https://example.test/science',
                        description: '',
                        children: [],
                    },
                ],
            },
        ],
    },
];

const nestedFacets: PortalThesaurusFacet[] = [
    {
        scheme: 'Science Keywords',
        roots: [
            {
                id: 'science-keywords',
                text: 'Science Keywords',
                language: 'en',
                scheme: 'Science Keywords',
                schemeURI: 'https://example.test/science',
                description: '',
                children: [
                    {
                        id: 'earth-science',
                        text: 'EARTH SCIENCE',
                        language: 'en',
                        scheme: 'Science Keywords',
                        schemeURI: 'https://example.test/science',
                        description: '',
                        children: [
                            {
                                id: 'bedrock',
                                text: 'BEDROCK',
                                language: 'en',
                                scheme: 'Science Keywords',
                                schemeURI: 'https://example.test/science',
                                description: '',
                                children: [],
                            },
                        ],
                    },
                ],
            },
        ],
    },
];

const gemetScheme = 'GEMET - GEneral Multilingual Environmental Thesaurus';

function gemetNode(id: string, text: string, children: VocabularyKeyword[] = []): VocabularyKeyword {
    return { id, text, language: 'en', scheme: gemetScheme, schemeURI: 'https://example.test/gemet', description: '', children };
}

const gemetFacet: PortalThesaurusFacet = {
    scheme: gemetScheme,
    roots: [
        gemetNode('human-activities', 'HUMAN ACTIVITIES AND PRODUCTS, EFFECTS ON THE ENVIRONMENT'),
        gemetNode('natural-environment', 'NATURAL ENVIRONMENT, ANTHROPIC ENVIRONMENT', [
            gemetNode('hydrosphere', 'HYDROSPHERE (freshwater, marine water, waters)'),
        ]),
    ],
};

describe('PortalThesaurusFilter', () => {
    const defaultProps = {
        facets: defaultFacets,
        selectedNodeIds: [] as string[],
        onSelectionChange: vi.fn(),
    };


    it('renders all roots in one shared thesaurus card', () => {
        render(<PortalThesaurusFilter {...defaultProps} />);

        expect(screen.getByText('Thesaurus Keywords')).toBeInTheDocument();
        expect(screen.getByText('Science Keywords')).toBeInTheDocument();
        expect(screen.getAllByRole('tree')).toHaveLength(1);
    });

    it('renders an empty state when no facets are available', () => {
        render(<PortalThesaurusFilter facets={[]} selectedNodeIds={[]} onSelectionChange={vi.fn()} />);

        expect(screen.getByText('No thesaurus keywords available.')).toBeInTheDocument();
    });

    it('calls onSelectionChange when a node checkbox is selected', async () => {
        const user = userEvent.setup();
        const onSelectionChange = vi.fn();

        render(
            <PortalThesaurusFilter
                {...defaultProps}
                onSelectionChange={onSelectionChange}
            />,
        );

        await user.click(screen.getByLabelText('Select thesaurus keyword Science Keywords'));

        expect(onSelectionChange).toHaveBeenCalledWith(['science-keywords']);
    });

    it('removes a selected node through the chip action', async () => {
        const user = userEvent.setup();
        const onSelectionChange = vi.fn();

        render(
            <PortalThesaurusFilter
                {...defaultProps}
                selectedNodeIds={['science-keywords']}
                onSelectionChange={onSelectionChange}
            />,
        );

        await user.click(screen.getByLabelText('Remove thesaurus keyword Science Keywords'));

        expect(onSelectionChange).toHaveBeenCalledWith([]);
    });

    it('toggles nested branches open and closed', async () => {
        const user = userEvent.setup();

        render(
            <PortalThesaurusFilter
                facets={nestedFacets}
                selectedNodeIds={[]}
                onSelectionChange={vi.fn()}
            />,
        );

        expect(screen.queryByText('BEDROCK')).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Expand Science Keywords' }));
        await user.click(screen.getByRole('button', { name: 'Expand EARTH SCIENCE' }));
        expect(screen.getByText('BEDROCK')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Collapse EARTH SCIENCE' }));
        expect(screen.queryByText('BEDROCK')).not.toBeInTheDocument();
    });

    it('exposes tree semantics with hierarchy and expanded state metadata', async () => {
        const user = userEvent.setup();

        render(
            <PortalThesaurusFilter
                facets={nestedFacets}
                selectedNodeIds={['bedrock']}
                onSelectionChange={vi.fn()}
            />,
        );

        const tree = screen.getByRole('tree', { name: 'Thesaurus keyword hierarchies' });
        expect(tree).toBeInTheDocument();
        expect(tree).toHaveAttribute('aria-multiselectable', 'true');

        const scienceKeywordsItem = screen.getByRole('button', { name: 'Science Keywords' }).closest('[role="treeitem"]');
        const earthScienceItem = screen.getByRole('button', { name: 'EARTH SCIENCE' }).closest('[role="treeitem"]');
        const bedrockItem = screen.getByRole('button', { name: 'BEDROCK' }).closest('[role="treeitem"]');

        expect(scienceKeywordsItem).toHaveAttribute('aria-level', '1');
        expect(scienceKeywordsItem).toHaveAttribute('aria-expanded', 'true');
        expect(earthScienceItem).toHaveAttribute('aria-level', '2');
        expect(earthScienceItem).toHaveAttribute('aria-expanded', 'true');
        expect(bedrockItem).toHaveAttribute('aria-level', '3');
        expect(bedrockItem).toHaveAttribute('aria-selected', 'true');

        await user.click(screen.getByRole('button', { name: 'Collapse EARTH SCIENCE' }));

        expect(earthScienceItem).toHaveAttribute('aria-expanded', 'false');
    });

    it('auto-expands ancestors of selected descendants and shows the selected chip', () => {
        render(
            <PortalThesaurusFilter
                facets={nestedFacets}
                selectedNodeIds={['bedrock']}
                onSelectionChange={vi.fn()}
            />,
        );

        expect(screen.getByRole('button', { name: 'BEDROCK' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Collapse EARTH SCIENCE' })).toBeInTheDocument();
        expect(screen.getByLabelText('Remove thesaurus keyword BEDROCK')).toBeInTheDocument();
    });

    it('toggles a node when its label button is clicked', async () => {
        const user = userEvent.setup();
        const onSelectionChange = vi.fn();

        render(
            <PortalThesaurusFilter
                {...defaultProps}
                onSelectionChange={onSelectionChange}
            />,
        );

        await user.click(screen.getByRole('button', { name: 'Science Keywords' }));

        expect(onSelectionChange).toHaveBeenCalledWith(['science-keywords']);
    });

    it('falls back to the raw node id when a selected label is missing from the tree', () => {
        render(
            <PortalThesaurusFilter
                {...defaultProps}
                selectedNodeIds={['missing-node']}
            />,
        );

        expect(screen.getByText('missing-node')).toBeInTheDocument();
        expect(screen.getByLabelText('Remove thesaurus keyword missing-node')).toBeInTheDocument();
    });

    it('supports omitted optional props without crashing', async () => {
        const user = userEvent.setup();

        render(<PortalThesaurusFilter facets={defaultFacets} />);

        await user.click(screen.getByRole('button', { name: 'Science Keywords' }));

        expect(screen.getByText('Thesaurus Keywords')).toBeInTheDocument();
    });

    describe('vocabulary groups', () => {
        const treeItemNames = () => screen.getAllByRole('treeitem').map((item) => document.getElementById(item.getAttribute('aria-labelledby') ?? '')?.textContent);

        it('groups entries under the name of their vocabulary', async () => {
            const user = userEvent.setup();

            render(<PortalThesaurusFilter facets={[...defaultFacets, gemetFacet]} />);

            expect(treeItemNames()).toEqual(['Science Keywords', 'GEMET Thesaurus']);

            const group = screen.getByRole('treeitem', { name: 'GEMET Thesaurus' });
            expect(group).toHaveAttribute('aria-level', '1');
            expect(group).toHaveAttribute('aria-expanded', 'false');

            await user.click(screen.getByRole('button', { name: 'GEMET Thesaurus' }));

            expect(group).toHaveAttribute('aria-expanded', 'true');
            const entries = within(group).getAllByRole('treeitem');
            expect(entries).toHaveLength(2);
            entries.forEach((entry) => expect(entry).toHaveAttribute('aria-level', '2'));

            await user.click(screen.getByRole('button', { name: 'GEMET Thesaurus' }));

            expect(group).toHaveAttribute('aria-expanded', 'false');
            expect(within(group).queryAllByRole('treeitem')).toHaveLength(0);
        });

        it.each([
            ['EPOS MSL vocabulary', 'MSL Vocabularies'],
            ['International Chronostratigraphic Chart', 'ICS Chronostratigraphy'],
            ['Analytical Methods for Geochemistry and Cosmochemistry', 'Analytical Methods'],
            ['European Science Vocabulary (EuroSciVoc)', 'EuroSciVoc'],
            ['CGI Simple Lithology', 'Simple Lithology'],
        ])('groups a single root of %s that does not name the vocabulary', (scheme, label) => {
            render(<PortalThesaurusFilter facets={[{ scheme, roots: [{ ...gemetNode('root', 'Material'), scheme }] }]} />);

            expect(treeItemNames()).toEqual([label]);
        });

        it.each(['Science Keywords', 'Platforms', 'Instruments'])('does not repeat the name of %s above its own root', (scheme) => {
            render(<PortalThesaurusFilter facets={[{ scheme, roots: [{ ...gemetNode('root', scheme), scheme }] }]} />);

            expect(treeItemNames()).toEqual([scheme]);
            expect(screen.getByLabelText(`Select thesaurus keyword ${scheme}`)).toBeInTheDocument();
        });

        it('does not offer the vocabulary name itself as a filter', async () => {
            const user = userEvent.setup();
            const onSelectionChange = vi.fn();

            render(<PortalThesaurusFilter facets={[gemetFacet]} onSelectionChange={onSelectionChange} />);

            expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
            expect(screen.getByRole('treeitem', { name: 'GEMET Thesaurus' })).not.toHaveAttribute('aria-selected');

            await user.click(screen.getByRole('button', { name: 'GEMET Thesaurus' }));
            expect(onSelectionChange).not.toHaveBeenCalled();

            await user.click(screen.getByLabelText('Select thesaurus keyword NATURAL ENVIRONMENT, ANTHROPIC ENVIRONMENT'));
            expect(onSelectionChange).toHaveBeenCalledWith(['natural-environment']);
        });

        it.each([
            ['a top entry', 'human-activities'],
            ['a nested entry', 'hydrosphere'],
        ])('opens the vocabulary when %s is selected', (_, nodeId) => {
            const { rerender } = render(<PortalThesaurusFilter facets={[gemetFacet]} />);
            expect(screen.getByRole('treeitem', { name: 'GEMET Thesaurus' })).toHaveAttribute('aria-expanded', 'false');

            rerender(<PortalThesaurusFilter facets={[gemetFacet]} selectedNodeIds={[nodeId]} />);

            expect(screen.getByRole('treeitem', { name: 'GEMET Thesaurus' })).toHaveAttribute('aria-expanded', 'true');
            expect(screen.getByRole('treeitem', { selected: true })).toBeInTheDocument();
        });
    });
});
