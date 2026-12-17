import { abbreviateGivenName } from './abbreviateGivenName';

interface Creatorable {
    type: string;
    given_name?: string | null;
    family_name?: string | null;
    name?: string | null;
}

interface Creator {
    creatorable?: Creatorable;
    given_name?: string;
    family_name?: string;
    institution_name?: string;
}

interface Title {
    title: string;
    /**
     * @deprecated Use 'title' instead. This field is only kept for backward
     * compatibility with legacy data structures and will be removed in a future version.
     */
    value?: string;
    title_type?: string | null;
}

interface Resource {
    creators?: Creator[];
    titles?: Title[];
    publisher?: string;
    doi?: string | null;
    publication_year?: number;
    version?: string | null;
    year?: number; // Actual database field name
}

interface BuildCitationOptions {
    creatorLimit?: number;
    /**
     * Omit the complete DOI segment when a DOI is not available.
     *
     * Defaults to false so the existing ResourceHero citation continues to
     * show its historic DOI-unavailable placeholder.
     */
    omitDoiWhenMissing?: boolean;
}

export interface CitationPresentation {
    compact: string;
    expanded: string;
    isTruncated: boolean;
    compactPrefix: string;
    compactSuffix: string;
}

function formatCreatorName(creator: Creator): string | null {
    // Check if creatorable data exists (new structure)
    if (creator.creatorable) {
        if (creator.creatorable.type === 'Institution' || creator.creatorable.type === 'Literal') {
            return creator.creatorable.name ?? null;
        }
        if (creator.creatorable.type === 'Person') {
            if (creator.creatorable.family_name && creator.creatorable.given_name) {
                return `${creator.creatorable.family_name}, ${abbreviateGivenName(creator.creatorable.given_name)}`;
            }
            if (creator.creatorable.family_name) {
                return creator.creatorable.family_name;
            }
        }
    }

    // Fallback to old structure (for backward compatibility)
    if (creator.institution_name) {
        return creator.institution_name;
    }
    if (creator.family_name && creator.given_name) {
        return `${creator.family_name}, ${abbreviateGivenName(creator.given_name)}`;
    }
    if (creator.family_name) {
        return creator.family_name;
    }

    return null;
}

function getCreatorNames(creators: Creator[] | undefined): string[] {
    return creators?.map(formatCreatorName).filter((name): name is string => Boolean(name)) ?? [];
}

function getCreatorLimit(creatorLimit?: number): number | null {
    return typeof creatorLimit === 'number' && Number.isInteger(creatorLimit) && creatorLimit > 0 ? creatorLimit : null;
}

function formatCreatorList(creators: Creator[] | undefined, creatorLimit?: number): string {
    const creatorNames = getCreatorNames(creators);

    if (creatorNames.length === 0) {
        return 'Unknown Creator';
    }

    const limit = getCreatorLimit(creatorLimit);
    const shouldLimit = limit !== null && creatorNames.length > limit;
    const visibleCreatorNames = shouldLimit ? creatorNames.slice(0, limit) : creatorNames;

    return shouldLimit ? `${visibleCreatorNames.join('; ')}; et al.` : visibleCreatorNames.join('; ');
}

function formatVersion(version: string | null | undefined): string {
    const normalizedVersion = version?.trim();

    return normalizedVersion ? ` V. ${normalizedVersion}.` : '';
}

function buildCitationSuffix(resource: Resource, options: BuildCitationOptions): string {
    // Extract year (check both field names for compatibility)
    const year = resource.year || resource.publication_year || 'n.d.';

    // Extract main title (check both field names for compatibility)
    const mainTitleObj = resource.titles?.find((t) => !t.title_type || t.title_type === 'MainTitle');
    const mainTitle = mainTitleObj?.title || mainTitleObj?.value || 'Untitled';

    // Extract publisher (default to GFZ Data Services)
    const publisher = resource.publisher || 'GFZ Data Services';

    const citationSuffixWithoutDoi = ` (${year}): ${mainTitle}.${formatVersion(resource.version)} ${publisher}.`;

    if (!resource.doi && options.omitDoiWhenMissing) {
        return citationSuffixWithoutDoi;
    }

    // Build citation in format: [Creators] ([Year]): [Title]. [Publisher]. [DOI URL]
    const doi = resource.doi ? `https://doi.org/${resource.doi}` : 'DOI not available';

    return `${citationSuffixWithoutDoi} ${doi}`;
}

export function buildCitation(resource: Resource, options: BuildCitationOptions = {}): string {
    return `${formatCreatorList(resource.creators, options.creatorLimit)}${buildCitationSuffix(resource, options)}`;
}

/**
 * Builds both ResourceHero citation variants without requiring the component
 * to parse an arbitrary citation string to locate the interactive `et al.`.
 */
export function buildCitationPresentation(resource: Resource, options: BuildCitationOptions = {}): CitationPresentation {
    const creatorNames = getCreatorNames(resource.creators);
    const limit = getCreatorLimit(options.creatorLimit);
    const isTruncated = limit !== null && creatorNames.length > limit;

    if (!isTruncated || limit === null) {
        const citation = buildCitation(resource, options);

        return {
            compact: citation,
            expanded: citation,
            isTruncated: false,
            compactPrefix: citation,
            compactSuffix: '',
        };
    }

    const compactPrefix = `${creatorNames.slice(0, limit).join('; ')}; `;
    const compactSuffix = buildCitationSuffix(resource, options);

    return {
        compact: `${compactPrefix}et al.${compactSuffix}`,
        expanded: `${creatorNames.join('; ')}${compactSuffix}`,
        isTruncated: true,
        compactPrefix,
        compactSuffix,
    };
}
