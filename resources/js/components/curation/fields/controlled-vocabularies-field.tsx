import { Earth, FlaskConical, Layers3, Leaf, Library, type LucideIcon, Microscope, Mountain, Network, Satellite, Search, X } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useDebounce } from '@/hooks/use-debounce';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { SelectedKeyword, VocabularyKeyword, VocabularyProblem, VocabularyType } from '@/types/vocabulary';
import { getVocabularyTypeFromScheme } from '@/types/vocabulary';

import { GCMDTree } from './gcmd-tree';

/**
 * Minimum number of characters required before triggering vocabulary search.
 *
 * Rationale: Short search queries (1-2 characters) produce too many results in hierarchical
 * GCMD vocabularies, degrading user experience. Three characters provides a good balance:
 * - Reduces result set to manageable size
 * - Allows meaningful abbreviations (e.g., "CO2", "GPS", "SAR")
 * - Prevents UI lag from rendering thousands of tree nodes
 */
const MIN_SEARCH_LENGTH = 3;

interface VocabularyTabDefinition {
    label: string;
    icon: LucideIcon;
}

const VOCABULARY_TAB_DEFINITIONS = {
    science: { label: 'Science Keywords', icon: Earth },
    platforms: { label: 'Platforms', icon: Satellite },
    instruments: { label: 'Instruments', icon: Microscope },
    msl: { label: 'MSL Vocabulary', icon: Network },
    chronostratigraphy: { label: 'Chronostratigraphy', icon: Layers3 },
    gemet: { label: 'GEMET', icon: Leaf },
    analytical_methods: { label: 'Analytical Methods', icon: FlaskConical },
    euroscivoc: { label: 'EuroSciVoc', icon: Library },
    simple_lithology: { label: 'Simple Lithology', icon: Mountain },
} satisfies Record<VocabularyType, VocabularyTabDefinition>;

const PROBLEM_MESSAGES: Record<VocabularyProblem, string> = {
    'needs-download':
        'This vocabulary has not been downloaded yet. An Admin or Group Leader can download it under Thesauri in the Data Editor Settings.',
    failed: 'This vocabulary could not be loaded. Please try again later.',
};

/**
 * Identifies the persisted Subject represented by a selected keyword.
 * A concept URI alone is not unique because DataCite permits multilingual and
 * otherwise metadata-distinct variants of the same controlled concept.
 */
function selectedKeywordIdentity(keyword: SelectedKeyword): string {
    const filled = (value: string | undefined): string | null => {
        const normalized = value?.trim() ?? '';

        return normalized !== '' ? normalized : null;
    };

    return JSON.stringify({
        valueUriOrCode: filled(keyword.id),
        value: filled(keyword.text),
        language: filled(keyword.language) ?? 'en',
        subjectScheme: filled(keyword.scheme),
        schemeUri: filled(keyword.schemeURI),
        classificationCode: filled(keyword.classificationCode),
        breadcrumbPath: filled(keyword.path),
    });
}

interface ThesauriAvailability {
    science_keywords: boolean;
    platforms: boolean;
    instruments: boolean;
    chronostratigraphy: boolean;
    gemet: boolean;
    analytical_methods: boolean;
    euroscivoc: boolean;
    simple_lithology: boolean;
}

interface ControlledVocabulariesFieldProps {
    scienceKeywords: VocabularyKeyword[];
    platforms: VocabularyKeyword[];
    instruments: VocabularyKeyword[];
    mslVocabulary?: VocabularyKeyword[]; // Optional MSL vocabulary
    chronostratVocabulary?: VocabularyKeyword[]; // Optional ICS Chronostratigraphy vocabulary
    gemetVocabulary?: VocabularyKeyword[]; // Optional GEMET vocabulary
    analyticalMethodsVocabulary?: VocabularyKeyword[]; // Optional Analytical Methods vocabulary
    euroscivocVocabulary?: VocabularyKeyword[]; // Optional EuroSciVoc vocabulary
    simpleLithologyVocabulary?: VocabularyKeyword[]; // Optional CGI Simple Lithology vocabulary
    selectedKeywords: SelectedKeyword[];
    onChange: (keywords: SelectedKeyword[]) => void;
    showMslTab?: boolean; // Control MSL tab visibility
    showChronostratTab?: boolean; // Control Chronostratigraphy tab visibility
    showGemetTab?: boolean; // Control GEMET tab visibility
    showAnalyticalMethodsTab?: boolean; // Control Analytical Methods tab visibility
    showEuroSciVocTab?: boolean; // Control EuroSciVoc tab visibility
    showSimpleLithologyTab?: boolean; // Control CGI Simple Lithology tab visibility
    autoSwitchToMsl?: boolean; // Auto-switch to MSL tab when it becomes available
    enabledThesauri?: ThesauriAvailability; // Which thesauri are enabled in settings
    loading?: boolean; // The vocabularies and their availability are still loading
    problems?: Partial<Record<VocabularyType, VocabularyProblem>>; // Why a vocabulary without keywords has none
}

/**
 * Recursively searches for keywords matching a search query
 * Optimized with early exit and pre-lowercased query
 */
function searchKeywords(keywords: VocabularyKeyword[], query: string): VocabularyKeyword[] {
    if (!query) return keywords;

    const results: VocabularyKeyword[] = [];
    const lowerQuery = query.toLowerCase();

    function searchNode(keyword: VocabularyKeyword): void {
        const textMatch = keyword.text.toLowerCase().includes(lowerQuery);
        const descMatch = keyword.description?.toLowerCase().includes(lowerQuery) ?? false;
        const notationMatch = keyword.notation?.toLowerCase().includes(lowerQuery) ?? false;

        if (textMatch || descMatch || notationMatch) {
            results.push(keyword);
        }

        // Continue searching in children even if parent matches
        // This ensures all matching descendants are found
        if (keyword.children && keyword.children.length > 0) {
            keyword.children.forEach(searchNode);
        }
    }

    keywords.forEach(searchNode);
    return results;
}

/**
 * Main component for controlled vocabularies selection
 */
export default function ControlledVocabulariesField({
    scienceKeywords,
    platforms,
    instruments,
    mslVocabulary = [],
    chronostratVocabulary = [],
    gemetVocabulary = [],
    analyticalMethodsVocabulary = [],
    euroscivocVocabulary = [],
    simpleLithologyVocabulary = [],
    selectedKeywords,
    onChange,
    showMslTab = false,
    showChronostratTab = false,
    showGemetTab = false,
    showAnalyticalMethodsTab = false,
    showEuroSciVocTab = false,
    showSimpleLithologyTab = false,
    autoSwitchToMsl = false,
    enabledThesauri = {
        science_keywords: true,
        platforms: true,
        instruments: true,
        chronostratigraphy: true,
        gemet: true,
        analytical_methods: true,
        euroscivoc: true,
        simple_lithology: false,
    },
    loading = false,
    problems = {},
}: ControlledVocabulariesFieldProps) {
    const keywordStatusIdPrefix = useId();

    // Determine which tabs are available based on enabled thesauri
    const showScienceTab = enabledThesauri.science_keywords;
    const showPlatformsTab = enabledThesauri.platforms;
    const showInstrumentsTab = enabledThesauri.instruments;
    const showChronostrat = showChronostratTab && enabledThesauri.chronostratigraphy;
    const showGemet = showGemetTab && enabledThesauri.gemet;
    const showAnalyticalMethods = showAnalyticalMethodsTab && enabledThesauri.analytical_methods;
    const showEuroSciVoc = showEuroSciVocTab && enabledThesauri.euroscivoc;
    const showSimpleLithology = showSimpleLithologyTab && enabledThesauri.simple_lithology;

    const visibleVocabularyTypes = useMemo(
        () =>
            [
                ...(showScienceTab ? ['science' as const] : []),
                ...(showPlatformsTab ? ['platforms' as const] : []),
                ...(showInstrumentsTab ? ['instruments' as const] : []),
                ...(showMslTab ? ['msl' as const] : []),
                ...(showChronostrat ? ['chronostratigraphy' as const] : []),
                ...(showGemet ? ['gemet' as const] : []),
                ...(showAnalyticalMethods ? ['analytical_methods' as const] : []),
                ...(showEuroSciVoc ? ['euroscivoc' as const] : []),
                ...(showSimpleLithology ? ['simple_lithology' as const] : []),
            ] as VocabularyType[],
        [
            showScienceTab,
            showPlatformsTab,
            showInstrumentsTab,
            showMslTab,
            showChronostrat,
            showGemet,
            showAnalyticalMethods,
            showEuroSciVoc,
            showSimpleLithology,
        ],
    );

    // Group selected keywords by vocabulary type (based on scheme)
    const keywordsByVocabulary = useMemo(() => {
        const grouped: Record<VocabularyType, SelectedKeyword[]> = {
            science: [],
            platforms: [],
            instruments: [],
            msl: [],
            chronostratigraphy: [],
            gemet: [],
            analytical_methods: [],
            euroscivoc: [],
            simple_lithology: [],
        };

        for (const keyword of selectedKeywords) {
            const type = getVocabularyTypeFromScheme(keyword.scheme);
            grouped[type].push(keyword);
        }

        return grouped;
    }, [selectedKeywords]);

    const preferredInitialTab =
        visibleVocabularyTypes.find((type) => keywordsByVocabulary[type].length > 0) ?? visibleVocabularyTypes[0] ?? 'science';

    // The tabs appear before the thesauri availability is known. Until the
    // vocabularies have loaded, follow the preferred tab unless one was chosen.
    const [chosenTab, setChosenTab] = useState<VocabularyType | null>(loading ? null : preferredInitialTab);
    if (!loading && chosenTab === null) {
        setChosenTab(preferredInitialTab);
    }
    const activeTab = chosenTab ?? preferredInitialTab;
    const [searchQuery, setSearchQuery] = useState('');

    // Track if auto-switch has already occurred to prevent interference with manual tab changes
    const hasAutoSwitched = useRef(false);

    // Auto-switch to MSL tab when it becomes available (triggered by parent notification logic)
    useEffect(() => {
        if (autoSwitchToMsl && showMslTab && !hasAutoSwitched.current) {
            hasAutoSwitched.current = true;
            setChosenTab('msl');
        }

        // Reset flag when MSL tab is hidden
        if (!showMslTab) {
            hasAutoSwitched.current = false;
        }
    }, [autoSwitchToMsl, showMslTab]);

    // Switch to an available tab if the current tab becomes unavailable
    useEffect(() => {
        if (!visibleVocabularyTypes.includes(activeTab)) {
            setChosenTab(preferredInitialTab);
        }
    }, [activeTab, preferredInitialTab, visibleVocabularyTypes]);

    // Debounce search query to avoid excessive re-renders
    // Only trigger search after user stops typing for 300ms
    const debouncedSearchQuery = useDebounce(searchQuery, 300);

    // Apply minimum search length threshold (defined at module level)
    const effectiveSearchQuery = debouncedSearchQuery.trim().length >= MIN_SEARCH_LENGTH ? debouncedSearchQuery.trim() : '';

    // Show loading state while debouncing
    const isSearching = searchQuery.trim().length >= MIN_SEARCH_LENGTH && searchQuery !== debouncedSearchQuery;

    // Get the appropriate keyword tree based on active tab
    const currentKeywords = useMemo(() => {
        switch (activeTab) {
            case 'science':
                return scienceKeywords;
            case 'platforms':
                return platforms;
            case 'instruments':
                return instruments;
            case 'msl':
                return mslVocabulary;
            case 'chronostratigraphy':
                return chronostratVocabulary;
            case 'gemet':
                return gemetVocabulary;
            case 'analytical_methods':
                return analyticalMethodsVocabulary;
            case 'euroscivoc':
                return euroscivocVocabulary;
            case 'simple_lithology':
                return simpleLithologyVocabulary;
            default:
                return [];
        }
    }, [
        activeTab,
        scienceKeywords,
        platforms,
        instruments,
        mslVocabulary,
        chronostratVocabulary,
        gemetVocabulary,
        analyticalMethodsVocabulary,
        euroscivocVocabulary,
        simpleLithologyVocabulary,
    ]);

    // Filter keywords based on search query
    // Only search if query is at least MIN_SEARCH_LENGTH characters
    const filteredKeywords = useMemo(() => {
        if (!effectiveSearchQuery) {
            return currentKeywords;
        }
        return searchKeywords(currentKeywords, effectiveSearchQuery);
    }, [currentKeywords, effectiveSearchQuery]);

    // Get selected keyword IDs for current vocabulary
    const selectedIdsForCurrentVocabulary = useMemo(() => {
        return new Set(selectedKeywords.filter((k) => getVocabularyTypeFromScheme(k.scheme) === activeTab).map((k) => k.id));
    }, [selectedKeywords, activeTab]);

    // Handle keyword toggle (select/deselect)
    const handleToggle = useCallback(
        (keyword: VocabularyKeyword, path: string[]) => {
            const newKeyword: SelectedKeyword = {
                id: keyword.id,
                text: keyword.text,
                path: path.join(' > '),
                language: keyword.language,
                scheme: keyword.scheme,
                schemeURI: keyword.schemeURI,
            };
            const identity = selectedKeywordIdentity(newKeyword);
            const matchingIndex = selectedKeywords.findIndex((selected) => selectedKeywordIdentity(selected) === identity);
            const selectedIndex = matchingIndex >= 0 ? matchingIndex : selectedKeywords.findIndex((selected) => selected.id === keyword.id);

            if (selectedIndex >= 0) {
                // Remove only the matching persisted variant of this concept.
                onChange(selectedKeywords.filter((_, index) => index !== selectedIndex));
            } else {
                onChange([...selectedKeywords, newKeyword]);
            }
        },
        [selectedKeywords, onChange],
    );

    // Handle keyword removal from badge
    const handleRemove = useCallback(
        (identity: string) => {
            const selectedIndex = selectedKeywords.findIndex((keyword) => selectedKeywordIdentity(keyword) === identity);

            if (selectedIndex >= 0) {
                onChange(selectedKeywords.filter((_, index) => index !== selectedIndex));
            }
        },
        [selectedKeywords, onChange],
    );

    // Check if a vocabulary type has selected keywords
    const hasKeywords = useCallback(
        (type: VocabularyType): boolean => {
            return keywordsByVocabulary[type].length > 0;
        },
        [keywordsByVocabulary],
    );

    // Check if any thesauri are available
    const hasAnyThesaurus = visibleVocabularyTypes.length > 0;
    const activeTabDefinition = VOCABULARY_TAB_DEFINITIONS[activeTab];
    const ActiveTabIcon = activeTabDefinition.icon;
    const activeProblem = currentKeywords.length === 0 ? problems[activeTab] : undefined;
    const problemMessage = activeProblem && PROBLEM_MESSAGES[activeProblem];

    return (
        <div className="space-y-4">
            {/* Show message if no thesauri are enabled */}
            {!hasAnyThesaurus && (
                <div className="rounded-md border border-muted bg-muted/50 p-4 text-center text-sm text-muted-foreground">
                    No controlled vocabularies are currently enabled. Contact an administrator to enable vocabularies in the settings.
                </div>
            )}

            {/* Selected Keywords Display */}
            {selectedKeywords.length > 0 && (
                <div className="space-y-3">
                    {(Object.keys(keywordsByVocabulary) as VocabularyType[]).map((type) => {
                        const keywords = keywordsByVocabulary[type];
                        if (keywords.length === 0) return null;

                        // Check if there are any legacy keywords
                        const legacyKeywords = keywords.filter((kw) => kw.isLegacy);
                        const hasLegacyKeywords = legacyKeywords.length > 0;

                        return (
                            <div key={type}>
                                <Label className="mb-2 block text-xs font-medium text-muted-foreground">
                                    {VOCABULARY_TAB_DEFINITIONS[type].label}:
                                    {hasLegacyKeywords && (
                                        <span
                                            className="ml-2 text-xs font-semibold text-amber-600 dark:text-amber-400"
                                            title="Some keywords are from the old database and don't exist in the current vocabulary. Please review and replace with current keywords."
                                        >
                                            ⚠️ {legacyKeywords.length} Legacy Keyword{legacyKeywords.length > 1 ? 's' : ''} - Please Review
                                        </span>
                                    )}
                                </Label>
                                <div className="flex flex-wrap gap-2">
                                    {keywords.map((keyword) => (
                                        <Badge
                                            key={selectedKeywordIdentity(keyword)}
                                            variant={keyword.isLegacy ? 'destructive' : 'secondary'}
                                            className={cn(
                                                'gap-1.5 pr-1.5',
                                                keyword.isLegacy &&
                                                    'border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-100',
                                            )}
                                            title={
                                                keyword.isLegacy
                                                    ? `⚠️ Legacy controlled keyword: "${keyword.path}"\nThis keyword could not be resolved in the current vocabulary.\nPlease review and select a current replacement if appropriate.`
                                                    : keyword.path
                                            }
                                        >
                                            {keyword.isLegacy && <span className="text-amber-600 dark:text-amber-400">⚠️</span>}
                                            <span className="max-w-md truncate">{keyword.path}</span>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className="h-4 w-4 p-0 hover:bg-transparent"
                                                onClick={() => handleRemove(selectedKeywordIdentity(keyword))}
                                                aria-label={`Remove ${keyword.path}`}
                                            >
                                                <X className="h-3 w-3" />
                                            </Button>
                                        </Badge>
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Search and Tabs - only show if at least one thesaurus is available */}
            {hasAnyThesaurus && (
                <>
                    {/* Search Input - searches across all vocabulary types */}
                    <div className="relative">
                        <Search
                            className={cn(
                                'absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 transform',
                                isSearching ? 'animate-pulse text-primary' : 'text-muted-foreground',
                            )}
                        />
                        <Input
                            type="text"
                            placeholder={`Search all vocabularies (min. ${MIN_SEARCH_LENGTH} characters)...`}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="pl-9"
                            disabled={loading}
                        />
                        {searchQuery && (
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="absolute top-1/2 right-1 h-7 w-7 -translate-y-1/2 transform p-0"
                                onClick={() => setSearchQuery('')}
                                aria-label="Clear search"
                            >
                                <X className="h-4 w-4" />
                            </Button>
                        )}
                    </div>

                    {/* Tabs for vocabulary types */}
                    <Tabs value={activeTab} onValueChange={(val) => setChosenTab(val as VocabularyType)} className="controlled-vocabulary-tabs">
                        <TabsList
                            className="controlled-vocabulary-tabs-list w-full"
                            aria-label="Controlled vocabularies"
                            style={{ '--vocabulary-tab-count': visibleVocabularyTypes.length } as CSSProperties}
                        >
                            {visibleVocabularyTypes.map((type) => {
                                const { label, icon: Icon } = VOCABULARY_TAB_DEFINITIONS[type];
                                const hasSelectedKeywords = hasKeywords(type);
                                const keywordStatusId = `${keywordStatusIdPrefix}-${type}-has-keywords`;

                                return (
                                    <TabsTrigger
                                        key={type}
                                        value={type}
                                        className="controlled-vocabulary-tab relative min-w-0"
                                        aria-label={label}
                                        aria-describedby={hasSelectedKeywords ? keywordStatusId : undefined}
                                        title={label}
                                        data-vocabulary-type={type}
                                    >
                                        <Icon
                                            className="controlled-vocabulary-tab-icon h-4 w-4 shrink-0"
                                            aria-hidden="true"
                                            data-testid={`controlled-vocabulary-icon-${type}`}
                                        />
                                        <span className="controlled-vocabulary-tab-label">{label}</span>
                                        {hasSelectedKeywords && (
                                            <>
                                                <span id={keywordStatusId} className="sr-only">
                                                    Has keywords
                                                </span>
                                                <span
                                                    className="absolute top-1 right-1 inline-block h-1.5 w-1.5 rounded-full bg-green-500"
                                                    aria-hidden="true"
                                                    title="This vocabulary has selected keywords"
                                                    data-testid={`controlled-vocabulary-keyword-indicator-${type}`}
                                                />
                                            </>
                                        )}
                                    </TabsTrigger>
                                );
                            })}
                        </TabsList>

                        <div className="controlled-vocabulary-active-label" aria-hidden="true" data-testid="controlled-vocabulary-active-label">
                            <ActiveTabIcon className="h-4 w-4 shrink-0" />
                            <span>{activeTabDefinition.label}</span>
                        </div>

                        <TabsContent value={activeTab} className="mt-4 space-y-4">
                            {/* Tree View */}
                            {effectiveSearchQuery ? (
                                <div>
                                    <p className="mb-2 text-xs text-muted-foreground">
                                        {isSearching ? (
                                            <span className="italic">Searching...</span>
                                        ) : (
                                            <>
                                                {formatNumber(filteredKeywords.length)} result
                                                {filteredKeywords.length !== 1 ? 's' : ''} found
                                            </>
                                        )}
                                    </p>
                                    <GCMDTree
                                        keywords={filteredKeywords}
                                        selectedIds={selectedIdsForCurrentVocabulary}
                                        onToggle={handleToggle}
                                        emptyMessage={problemMessage ?? 'No keywords match your search'}
                                        searchQuery={effectiveSearchQuery}
                                    />
                                </div>
                            ) : (
                                <GCMDTree
                                    keywords={currentKeywords}
                                    selectedIds={selectedIdsForCurrentVocabulary}
                                    onToggle={handleToggle}
                                    emptyMessage={problemMessage ?? 'No keywords available'}
                                    loading={loading}
                                />
                            )}
                        </TabsContent>
                    </Tabs>
                </>
            )}
        </div>
    );
}
