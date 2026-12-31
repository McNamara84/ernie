import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { render, screen, waitFor, within } from '@tests/vitest/utils/render';
import { describe, expect, it, vi } from 'vitest';

import ControlledVocabulariesField from '@/components/curation/fields/controlled-vocabularies-field';
import type { SelectedKeyword, VocabularyKeyword } from '@/types/vocabulary';

// Mock useDebounce to return the value immediately
vi.mock('@/hooks/use-debounce', () => ({
    useDebounce: (value: string) => value,
}));

describe('ControlledVocabulariesField - MSL Tab Auto-Switch', () => {
    const mockScienceKeywords: VocabularyKeyword[] = [
        {
            id: 'sci-1',
            text: 'Earth Science',
            language: 'en',
            scheme: 'GCMD Science Keywords',
            schemeURI: 'https://gcmd.nasa.gov/kms/concepts/concept_scheme/sciencekeywords',
            description: 'Science keyword',
            children: [],
        },
    ];

    const mockPlatforms: VocabularyKeyword[] = [
        {
            id: 'plat-1',
            text: 'Satellites',
            language: 'en',
            scheme: 'GCMD Platforms',
            schemeURI: 'https://gcmd.nasa.gov/kms/concepts/concept_scheme/platforms',
            description: 'Platform keyword',
            children: [],
        },
    ];

    const mockInstruments: VocabularyKeyword[] = [
        {
            id: 'inst-1',
            text: 'Spectrometer',
            language: 'en',
            scheme: 'GCMD Instruments',
            schemeURI: 'https://gcmd.nasa.gov/kms/concepts/concept_scheme/instruments',
            description: 'Instrument keyword',
            children: [],
        },
    ];

    const mockMslVocabulary: VocabularyKeyword[] = [
        {
            id: 'msl-1',
            text: 'Rock Physics',
            language: 'en',
            scheme: 'EPOS MSL vocabulary',
            schemeURI: 'https://www.multiscale-laboratories.org/',
            description: 'MSL keyword',
            children: [],
        },
    ];

    const mockSelectedKeywords: SelectedKeyword[] = [];
    const mockOnChange = vi.fn();

    it('does not show MSL tab when showMslTab is false', () => {
        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                mslVocabulary={mockMslVocabulary}
                selectedKeywords={mockSelectedKeywords}
                onChange={mockOnChange}
                showMslTab={false}
            />,
        );

        expect(screen.queryByRole('tab', { name: /MSL Vocabulary/i })).not.toBeInTheDocument();
    });

    it('shows MSL tab when showMslTab is true', () => {
        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                mslVocabulary={mockMslVocabulary}
                selectedKeywords={mockSelectedKeywords}
                onChange={mockOnChange}
                showMslTab={true}
            />,
        );

        expect(screen.getByRole('tab', { name: /MSL Vocabulary/i })).toBeInTheDocument();
    });

    it('automatically switches to MSL tab when autoSwitchToMsl is true', async () => {
        const { rerender } = render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                mslVocabulary={mockMslVocabulary}
                selectedKeywords={mockSelectedKeywords}
                onChange={mockOnChange}
                showMslTab={false}
                autoSwitchToMsl={false}
            />,
        );

        // Initially, Science Keywords tab should be active
        const scienceTab = screen.getByRole('tab', { name: /Science Keywords/i });
        expect(scienceTab).toHaveAttribute('aria-selected', 'true');

        // Trigger MSL tab appearance with auto-switch
        rerender(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                mslVocabulary={mockMslVocabulary}
                selectedKeywords={mockSelectedKeywords}
                onChange={mockOnChange}
                showMslTab={true}
                autoSwitchToMsl={true}
            />,
        );

        // MSL tab should now be active
        await waitFor(() => {
            const mslTab = screen.getByRole('tab', { name: /MSL Vocabulary/i });
            expect(mslTab).toHaveAttribute('aria-selected', 'true');
        });
    });

    it('does not auto-switch if MSL tab was already visible', async () => {
        const { rerender } = render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                mslVocabulary={mockMslVocabulary}
                selectedKeywords={mockSelectedKeywords}
                onChange={mockOnChange}
                showMslTab={true}
                autoSwitchToMsl={false}
            />,
        );

        // MSL tab is visible, switch to it manually
        const mslTab = screen.getByRole('tab', { name: /MSL Vocabulary/i });
        const user = userEvent.setup();
        await user.click(mslTab);

        expect(mslTab).toHaveAttribute('aria-selected', 'true');

        // Now manually switch to Science Keywords
        const scienceTab = screen.getByRole('tab', { name: /Science Keywords/i });
        await user.click(scienceTab);

        expect(scienceTab).toHaveAttribute('aria-selected', 'true');

        // Trigger autoSwitchToMsl without changing showMslTab
        rerender(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                mslVocabulary={mockMslVocabulary}
                selectedKeywords={mockSelectedKeywords}
                onChange={mockOnChange}
                showMslTab={true}
                autoSwitchToMsl={false}
            />,
        );

        // Science Keywords tab should still be active
        expect(scienceTab).toHaveAttribute('aria-selected', 'true');
    });

    it('displays green indicator on MSL tab when it has selected keywords', () => {
        const selectedMslKeywords: SelectedKeyword[] = [
            {
                id: 'msl-1',
                text: 'Rock Physics',
                path: 'Rock Physics',
                language: 'en',
                scheme: 'EPOS MSL vocabulary',
                schemeURI: 'https://www.multiscale-laboratories.org/',
            },
        ];

        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                mslVocabulary={mockMslVocabulary}
                selectedKeywords={selectedMslKeywords}
                onChange={mockOnChange}
                showMslTab={true}
            />,
        );

        const mslTab = screen.getByRole('tab', { name: 'MSL Vocabulary' });
        const indicator = within(mslTab).getByTestId('controlled-vocabulary-keyword-indicator-msl');

        expect(mslTab).toHaveAccessibleDescription('Has keywords');
        expect(indicator).toBeInTheDocument();
        expect(indicator).toHaveAttribute('aria-hidden', 'true');
    });

    it('shows selected MSL keywords in the display area', () => {
        const selectedMslKeywords: SelectedKeyword[] = [
            {
                id: 'msl-1',
                text: 'Rock Physics',
                path: 'Rock Physics',
                language: 'en',
                scheme: 'EPOS MSL vocabulary',
                schemeURI: 'https://www.multiscale-laboratories.org/',
            },
            {
                id: 'msl-2',
                text: 'Geochemistry',
                path: 'Geochemistry',
                language: 'en',
                scheme: 'EPOS MSL vocabulary',
                schemeURI: 'https://www.multiscale-laboratories.org/',
            },
        ];

        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                mslVocabulary={mockMslVocabulary}
                selectedKeywords={selectedMslKeywords}
                onChange={mockOnChange}
                showMslTab={true}
            />,
        );

        // Check that both keywords are displayed. Rock Physics also appears in the active tree.
        expect(screen.getAllByText('Rock Physics').length).toBeGreaterThan(0);
        expect(screen.getByText('Geochemistry')).toBeInTheDocument();
    });
});

describe('ControlledVocabulariesField - Initial selected keywords', () => {
    const mockScienceKeywords: VocabularyKeyword[] = [
        {
            id: 'sci-1',
            text: 'Earth Science',
            language: 'en',
            scheme: 'GCMD Science Keywords',
            schemeURI: 'https://gcmd.nasa.gov/kms/concepts/concept_scheme/sciencekeywords',
            description: 'Science keyword',
            children: [],
        },
    ];

    const mockGemetVocabulary: VocabularyKeyword[] = [
        {
            id: 'gemet-root',
            text: 'Environment',
            language: 'en',
            scheme: 'GEMET - GEneral Multilingual Environmental Thesaurus',
            schemeURI: 'http://www.eionet.europa.eu/gemet/concept/',
            description: 'Root group',
            children: [
                {
                    id: 'gemet-group',
                    text: 'Natural hazards',
                    language: 'en',
                    scheme: 'GEMET - GEneral Multilingual Environmental Thesaurus',
                    schemeURI: 'http://www.eionet.europa.eu/gemet/concept/',
                    description: 'Group',
                    children: [
                        {
                            id: 'gemet-earthquake',
                            text: 'earthquake',
                            language: 'en',
                            scheme: 'GEMET - GEneral Multilingual Environmental Thesaurus',
                            schemeURI: 'http://www.eionet.europa.eu/gemet/concept/',
                            description: 'Concept',
                            children: [],
                        },
                    ],
                },
            ],
        },
    ];

    it('activates the first visible tab with selected keywords and expands the selected tree path', () => {
        const selectedGemetKeywords: SelectedKeyword[] = [
            {
                id: 'gemet-earthquake',
                text: 'earthquake',
                path: 'Environment > Natural hazards > earthquake',
                language: 'en',
                scheme: 'GEMET - GEneral Multilingual Environmental Thesaurus',
                schemeURI: 'http://www.eionet.europa.eu/gemet/concept/',
            },
        ];

        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={[]}
                instruments={[]}
                gemetVocabulary={mockGemetVocabulary}
                selectedKeywords={selectedGemetKeywords}
                onChange={vi.fn()}
                showGemetTab={true}
                enabledThesauri={{
                    science_keywords: true,
                    platforms: true,
                    instruments: true,
                    chronostratigraphy: true,
                    gemet: true,
                    analytical_methods: true,
                    euroscivoc: true,
                    simple_lithology: true,
                }}
            />,
        );

        expect(screen.getByRole('tab', { name: /GEMET/i })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Natural hazards')).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'earthquake' })).toBeChecked();
    });
});

describe('ControlledVocabulariesField - multilingual concept variants', () => {
    const conceptId = 'https://example.test/concepts/earthquake';
    const scheme = 'GCMD Science Keywords';
    const schemeURI = 'https://example.test/schemes/science';
    const scienceKeywords: VocabularyKeyword[] = [
        {
            id: conceptId,
            text: 'Earthquake',
            language: 'en',
            scheme,
            schemeURI,
            description: '',
            children: [],
        },
    ];
    const englishKeyword: SelectedKeyword = {
        id: conceptId,
        text: 'Earthquake',
        path: 'Earthquake',
        language: 'en',
        scheme,
        schemeURI,
    };
    const germanKeyword: SelectedKeyword = {
        id: conceptId,
        text: 'Earthquake',
        path: 'Earthquake',
        language: 'de',
        scheme,
        schemeURI,
    };

    it('removes only the selected language variant from its badge', async () => {
        const onChange = vi.fn();
        const user = userEvent.setup();

        render(
            <ControlledVocabulariesField
                scienceKeywords={scienceKeywords}
                platforms={[]}
                instruments={[]}
                selectedKeywords={[englishKeyword, germanKeyword]}
                onChange={onChange}
            />,
        );

        const removeButtons = screen.getAllByRole('button', { name: 'Remove Earthquake' });
        expect(removeButtons).toHaveLength(2);

        await user.click(removeButtons[1]);

        expect(onChange).toHaveBeenCalledWith([englishKeyword]);
    });

    it('toggles only the exact vocabulary variant when concept ids are shared', async () => {
        const onChange = vi.fn();
        const user = userEvent.setup();

        render(
            <ControlledVocabulariesField
                scienceKeywords={scienceKeywords}
                platforms={[]}
                instruments={[]}
                selectedKeywords={[englishKeyword, germanKeyword]}
                onChange={onChange}
            />,
        );

        await user.click(screen.getByRole('checkbox', { name: 'Earthquake' }));

        expect(onChange).toHaveBeenCalledWith([germanKeyword]);
    });
});

describe('ControlledVocabulariesField - EuroSciVoc Tab', () => {
    const mockScienceKeywords: VocabularyKeyword[] = [
        {
            id: 'sci-1',
            text: 'Earth Science',
            language: 'en',
            scheme: 'GCMD Science Keywords',
            schemeURI: 'https://gcmd.nasa.gov/kms/concepts/concept_scheme/sciencekeywords',
            description: 'Science keyword',
            children: [],
        },
    ];

    const mockPlatforms: VocabularyKeyword[] = [];
    const mockInstruments: VocabularyKeyword[] = [];

    const mockEuroSciVocVocabulary: VocabularyKeyword[] = [
        {
            id: 'http://data.europa.eu/8mn/euroscivoc/concept/c_123',
            text: 'Physical Sciences',
            language: 'en',
            scheme: 'European Science Vocabulary (EuroSciVoc)',
            schemeURI: 'http://data.europa.eu/8mn/euroscivoc/40c0f173-baa3-48a3-9fe6-d6e8fb366a00',
            description: '',
            children: [
                {
                    id: 'http://data.europa.eu/8mn/euroscivoc/concept/c_456',
                    text: 'Astronomy',
                    language: 'en',
                    scheme: 'European Science Vocabulary (EuroSciVoc)',
                    schemeURI: 'http://data.europa.eu/8mn/euroscivoc/40c0f173-baa3-48a3-9fe6-d6e8fb366a00',
                    description: '',
                    children: [],
                },
            ],
        },
    ];

    const mockOnChange = vi.fn();

    it('does not show EuroSciVoc tab when showEuroSciVocTab is false', () => {
        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                euroscivocVocabulary={mockEuroSciVocVocabulary}
                selectedKeywords={[]}
                onChange={mockOnChange}
                showEuroSciVocTab={false}
            />,
        );

        expect(screen.queryByRole('tab', { name: /EuroSciVoc/i })).not.toBeInTheDocument();
    });

    it('shows EuroSciVoc tab when showEuroSciVocTab is true', () => {
        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                euroscivocVocabulary={mockEuroSciVocVocabulary}
                selectedKeywords={[]}
                onChange={mockOnChange}
                showEuroSciVocTab={true}
                enabledThesauri={{
                    science_keywords: true,
                    platforms: true,
                    instruments: true,
                    chronostratigraphy: true,
                    gemet: true,
                    analytical_methods: true,
                    euroscivoc: true,
                    simple_lithology: true,
                }}
            />,
        );

        expect(screen.getByRole('tab', { name: /EuroSciVoc/i })).toBeInTheDocument();
    });

    it('displays green indicator on EuroSciVoc tab when it has selected keywords', () => {
        const selectedEuroSciVocKeywords: SelectedKeyword[] = [
            {
                id: 'http://data.europa.eu/8mn/euroscivoc/concept/c_123',
                text: 'Physical Sciences',
                path: 'Physical Sciences',
                language: 'en',
                scheme: 'European Science Vocabulary (EuroSciVoc)',
                schemeURI: 'http://data.europa.eu/8mn/euroscivoc/40c0f173-baa3-48a3-9fe6-d6e8fb366a00',
            },
        ];

        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                euroscivocVocabulary={mockEuroSciVocVocabulary}
                selectedKeywords={selectedEuroSciVocKeywords}
                onChange={mockOnChange}
                showEuroSciVocTab={true}
                enabledThesauri={{
                    science_keywords: true,
                    platforms: true,
                    instruments: true,
                    chronostratigraphy: true,
                    gemet: true,
                    analytical_methods: true,
                    euroscivoc: true,
                    simple_lithology: true,
                }}
            />,
        );

        const euroSciVocTab = screen.getByRole('tab', { name: 'EuroSciVoc' });
        const indicator = within(euroSciVocTab).getByTestId('controlled-vocabulary-keyword-indicator-euroscivoc');

        expect(euroSciVocTab).toHaveAccessibleDescription('Has keywords');
        expect(indicator).toBeInTheDocument();
        expect(indicator).toHaveAttribute('aria-hidden', 'true');
    });
    it('shows selected EuroSciVoc keywords in the display area', () => {
        const selectedEuroSciVocKeywords: SelectedKeyword[] = [
            {
                id: 'http://data.europa.eu/8mn/euroscivoc/concept/c_123',
                text: 'Physical Sciences',
                path: 'Natural Sciences > Physical Sciences',
                language: 'en',
                scheme: 'European Science Vocabulary (EuroSciVoc)',
                schemeURI: 'http://data.europa.eu/8mn/euroscivoc/40c0f173-baa3-48a3-9fe6-d6e8fb366a00',
            },
        ];

        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                euroscivocVocabulary={mockEuroSciVocVocabulary}
                selectedKeywords={selectedEuroSciVocKeywords}
                onChange={mockOnChange}
                showEuroSciVocTab={true}
                enabledThesauri={{
                    science_keywords: true,
                    platforms: true,
                    instruments: true,
                    chronostratigraphy: true,
                    gemet: true,
                    analytical_methods: true,
                    euroscivoc: true,
                    simple_lithology: true,
                }}
            />,
        );

        expect(screen.getByText('Natural Sciences > Physical Sciences')).toBeInTheDocument();
        // Label "EuroSciVoc:" appears in both the keyword group label and the tab
        const euroSciVocLabels = screen.getAllByText(/EuroSciVoc/);
        expect(euroSciVocLabels.length).toBeGreaterThanOrEqual(1);
    });

    it('switches to EuroSciVoc tab on click', async () => {
        const user = userEvent.setup();

        render(
            <ControlledVocabulariesField
                scienceKeywords={mockScienceKeywords}
                platforms={mockPlatforms}
                instruments={mockInstruments}
                euroscivocVocabulary={mockEuroSciVocVocabulary}
                selectedKeywords={[]}
                onChange={mockOnChange}
                showEuroSciVocTab={true}
                enabledThesauri={{
                    science_keywords: true,
                    platforms: true,
                    instruments: true,
                    chronostratigraphy: true,
                    gemet: true,
                    analytical_methods: true,
                    euroscivoc: true,
                    simple_lithology: true,
                }}
            />,
        );

        const euroSciVocTab = screen.getByRole('tab', { name: /EuroSciVoc/i });
        await user.click(euroSciVocTab);

        expect(euroSciVocTab).toHaveAttribute('aria-selected', 'true');
    });
});

describe('ControlledVocabulariesField - CGI Simple Lithology Tab', () => {
    const simpleLithologyVocabulary: VocabularyKeyword[] = [
        {
            id: 'http://resource.geosciml.org/classifier/cgi/lithology/rock',
            text: 'Rock',
            language: 'en',
            scheme: 'CGI Simple Lithology',
            schemeURI: 'http://resource.geosciml.org/classifierscheme/cgi/2016.01/simplelithology',
            description: '',
            children: [],
        },
    ];

    it('shows the tab only when the vocabulary is enabled and available', () => {
        const props = {
            scienceKeywords: [] as VocabularyKeyword[],
            platforms: [] as VocabularyKeyword[],
            instruments: [] as VocabularyKeyword[],
            simpleLithologyVocabulary,
            selectedKeywords: [] as SelectedKeyword[],
            onChange: vi.fn(),
            enabledThesauri: {
                science_keywords: true,
                platforms: true,
                instruments: true,
                chronostratigraphy: true,
                gemet: true,
                analytical_methods: true,
                euroscivoc: true,
                simple_lithology: true,
            },
        };
        const { rerender } = render(<ControlledVocabulariesField {...props} showSimpleLithologyTab={false} />);

        expect(screen.queryByRole('tab', { name: /Simple Lithology/i })).not.toBeInTheDocument();

        rerender(<ControlledVocabulariesField {...props} showSimpleLithologyTab={true} />);

        expect(screen.getByRole('tab', { name: /Simple Lithology/i })).toBeInTheDocument();
    });

    it('keeps selected legacy keywords visible even when the tab is disabled', () => {
        const selectedKeyword: SelectedKeyword = {
            id: 'legacy:historical-rock',
            text: 'Historical rock',
            path: 'Rock > Historical rock',
            language: 'en',
            scheme: 'CGI Simple Lithology',
            schemeURI: 'http://resource.geosciml.org/classifierscheme/cgi/2016.01/simplelithology',
            isLegacy: true,
        };

        render(
            <ControlledVocabulariesField
                scienceKeywords={[]}
                platforms={[]}
                instruments={[]}
                simpleLithologyVocabulary={simpleLithologyVocabulary}
                selectedKeywords={[selectedKeyword]}
                onChange={vi.fn()}
                showSimpleLithologyTab={false}
            />,
        );

        expect(screen.getByText('Rock > Historical rock')).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: /Simple Lithology/i })).not.toBeInTheDocument();
    });
});

describe('ControlledVocabulariesField - responsive tab metadata', () => {
    const enabledThesauri = {
        science_keywords: true,
        platforms: true,
        instruments: true,
        chronostratigraphy: true,
        gemet: true,
        analytical_methods: true,
        euroscivoc: true,
        simple_lithology: true,
    };
    const expectedTabs = [
        ['science', 'Science Keywords', 'lucide-earth'],
        ['platforms', 'Platforms', 'lucide-satellite'],
        ['instruments', 'Instruments', 'lucide-microscope'],
        ['msl', 'MSL Vocabulary', 'lucide-network'],
        ['chronostratigraphy', 'Chronostratigraphy', 'lucide-layers-3'],
        ['gemet', 'GEMET', 'lucide-leaf'],
        ['analytical_methods', 'Analytical Methods', 'lucide-flask-conical'],
        ['euroscivoc', 'EuroSciVoc', 'lucide-library'],
        ['simple_lithology', 'Simple Lithology', 'lucide-mountain'],
    ] as const;

    function renderAllTabs(selectedKeywords: SelectedKeyword[] = []) {
        return render(
            <ControlledVocabulariesField
                scienceKeywords={[]}
                platforms={[]}
                instruments={[]}
                selectedKeywords={selectedKeywords}
                onChange={vi.fn()}
                showMslTab
                showChronostratTab
                showGemetTab
                showAnalyticalMethodsTab
                showEuroSciVocTab
                showSimpleLithologyTab
                enabledThesauri={enabledThesauri}
            />,
        );
    }

    it('renders a distinct decorative icon and accessible name for every possible tab', () => {
        renderAllTabs();

        const tabList = screen.getByRole('tablist', { name: 'Controlled vocabularies' });
        expect(tabList).toHaveStyle('--vocabulary-tab-count: 9');

        for (const [type, label, iconClass] of expectedTabs) {
            const tab = within(tabList).getByRole('tab', { name: label });
            const icon = within(tab).getByTestId(`controlled-vocabulary-icon-${type}`);

            expect(tab).toHaveAttribute('data-vocabulary-type', type);
            expect(icon).toHaveClass(iconClass);
            expect(icon).toHaveAttribute('aria-hidden', 'true');
        }
    });

    it('keeps the separate narrow-layout label synchronized with mouse tab selection', async () => {
        const user = userEvent.setup();
        renderAllTabs();

        const activeLabel = screen.getByTestId('controlled-vocabulary-active-label');
        expect(activeLabel).toHaveTextContent('Science Keywords');
        expect(within(activeLabel).getByText('Science Keywords')).toBeInTheDocument();

        await user.click(screen.getByRole('tab', { name: 'Analytical Methods' }));

        expect(screen.getByRole('tab', { name: 'Analytical Methods' })).toHaveAttribute('aria-selected', 'true');
        expect(activeLabel).toHaveTextContent('Analytical Methods');
        expect(within(activeLabel).getByText('Analytical Methods')).toBeInTheDocument();
    });

    it('exposes the full inactive tab name as a native pointer tooltip', () => {
        renderAllTabs();

        const platformsTab = screen.getByRole('tab', { name: 'Platforms' });

        expect(platformsTab).toHaveAttribute('title', 'Platforms');
        expect(platformsTab).toHaveAttribute('aria-selected', 'false');
        expect(screen.getByRole('tab', { name: 'Science Keywords' })).toHaveAttribute('aria-selected', 'true');
    });

    it('keeps the selected-keyword marker outside the icon and label flow', () => {
        renderAllTabs([
            {
                id: 'science-1',
                text: 'Earth Science',
                path: 'Earth Science',
                language: 'en',
                scheme: 'GCMD Science Keywords',
                schemeURI: 'https://example.test/science',
            },
        ]);

        const scienceTab = screen.getByRole('tab', { name: 'Science Keywords' });
        const indicator = within(scienceTab).getByTestId('controlled-vocabulary-keyword-indicator-science');
        const statusId = scienceTab.getAttribute('aria-describedby');

        expect(scienceTab).toHaveAccessibleName('Science Keywords');
        expect(scienceTab).toHaveAccessibleDescription('Has keywords');
        expect(statusId).not.toBeNull();
        expect(document.getElementById(statusId!)).toHaveTextContent('Has keywords');
        expect(indicator).toHaveClass('absolute');
        expect(indicator).toHaveClass('h-1.5', 'w-1.5');
        expect(indicator).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByRole('tab', { name: 'Platforms' })).not.toHaveAttribute('aria-describedby');
    });
});

describe('ControlledVocabulariesField - while the vocabularies load', () => {
    const enabledThesauri = {
        science_keywords: true,
        platforms: true,
        instruments: true,
        chronostratigraphy: true,
        gemet: true,
        analytical_methods: true,
        euroscivoc: true,
        simple_lithology: true,
    };
    const scienceKeywords: VocabularyKeyword[] = [
        {
            id: 'sci-1',
            text: 'Earth Science',
            language: 'en',
            scheme: 'GCMD Science Keywords',
            schemeURI: 'https://gcmd.nasa.gov/kms/concepts/concept_scheme/sciencekeywords',
            description: 'Science keyword',
            children: [],
        },
    ];
    const platforms: VocabularyKeyword[] = [
        {
            id: 'plat-1',
            text: 'Research aircraft',
            language: 'en',
            scheme: 'GCMD Platforms',
            schemeURI: 'https://gcmd.nasa.gov/kms/concepts/concept_scheme/platforms',
            description: 'Platform keyword',
            children: [],
        },
    ];
    const emptyProps = {
        scienceKeywords: [] as VocabularyKeyword[],
        platforms: [] as VocabularyKeyword[],
        instruments: [] as VocabularyKeyword[],
        selectedKeywords: [] as SelectedKeyword[],
        onChange: vi.fn(),
        enabledThesauri,
    };
    const searchInput = () => screen.getByPlaceholderText(/^Search all vocabularies/);

    it('shows the tabs, a loading panel and a disabled search until the vocabularies arrive', () => {
        const { rerender } = render(<ControlledVocabulariesField {...emptyProps} loading />);

        expect(screen.getByRole('tablist', { name: 'Controlled vocabularies' })).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('Loading vocabularies...');
        expect(searchInput()).toBeDisabled();

        rerender(<ControlledVocabulariesField {...emptyProps} scienceKeywords={scienceKeywords} loading={false} />);

        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.getByText('Earth Science')).toBeInTheDocument();
        expect(searchInput()).toBeEnabled();
    });

    it('opens a tab with selected keywords that becomes available while loading', () => {
        const props = {
            ...emptyProps,
            selectedKeywords: [
                {
                    id: 'http://resource.geosciml.org/classifier/cgi/lithology/rock',
                    text: 'Rock',
                    path: 'Rock',
                    language: 'en',
                    scheme: 'CGI Simple Lithology',
                    schemeURI: 'http://resource.geosciml.org/classifierscheme/cgi/2016.01/simplelithology',
                },
            ],
        };
        const { rerender } = render(<ControlledVocabulariesField {...props} showSimpleLithologyTab={false} loading />);

        expect(screen.getByRole('tab', { name: 'Science Keywords' })).toHaveAttribute('aria-selected', 'true');

        rerender(<ControlledVocabulariesField {...props} showSimpleLithologyTab loading />);
        expect(screen.getByRole('tab', { name: 'Simple Lithology' })).toHaveAttribute('aria-selected', 'true');

        rerender(<ControlledVocabulariesField {...props} showSimpleLithologyTab loading={false} />);
        expect(screen.getByRole('tab', { name: 'Simple Lithology' })).toHaveAttribute('aria-selected', 'true');
    });

    it('keeps a tab chosen while loading', async () => {
        const user = userEvent.setup();
        const { rerender } = render(<ControlledVocabulariesField {...emptyProps} loading />);

        await user.click(screen.getByRole('tab', { name: 'Platforms' }));
        rerender(<ControlledVocabulariesField {...emptyProps} scienceKeywords={scienceKeywords} platforms={platforms} loading={false} />);

        expect(screen.getByRole('tab', { name: 'Platforms' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Research aircraft')).toBeInTheDocument();
    });
});

describe('ControlledVocabulariesField - vocabularies without data', () => {
    it('does not blame the search when the vocabulary has not been downloaded', async () => {
        const user = userEvent.setup();
        render(
            <ControlledVocabulariesField
                scienceKeywords={[]}
                platforms={[]}
                instruments={[]}
                selectedKeywords={[]}
                onChange={vi.fn()}
                problems={{ science: 'needs-download' }}
            />,
        );

        await user.type(screen.getByPlaceholderText(/search all vocabularies/i), 'ocean');

        expect(screen.getByText(/^This vocabulary has not been downloaded yet\./)).toBeInTheDocument();
        expect(screen.queryByText('No keywords match your search')).not.toBeInTheDocument();

        await user.clear(screen.getByPlaceholderText(/search all vocabularies/i));
        await user.click(screen.getByRole('tab', { name: 'Platforms' }));

        expect(screen.getByText('No keywords available')).toBeInTheDocument();
    });

    it('says that nothing matches the search when the vocabulary has data', async () => {
        const user = userEvent.setup();
        render(
            <ControlledVocabulariesField
                scienceKeywords={[{ id: 'science-1', text: 'Earth science', language: 'en', scheme: '', schemeURI: '', description: '', children: [] }]}
                platforms={[]}
                instruments={[]}
                selectedKeywords={[]}
                onChange={vi.fn()}
                problems={{ platforms: 'needs-download' }}
            />,
        );

        await user.type(screen.getByPlaceholderText(/search all vocabularies/i), 'no such keyword');

        expect(await screen.findByText('No keywords match your search')).toBeInTheDocument();
        expect(screen.queryByText(/^This vocabulary has not been downloaded yet\./)).not.toBeInTheDocument();
    });
});
