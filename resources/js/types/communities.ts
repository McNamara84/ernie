/** Public content contract; independent of the repository or future admin storage. */
export interface Community {
    slug: string;
    communityName: string;
    displayName: string;
    shortName: string;
    logo: { src: string; width: number; height: number } | null;
    description: string[];
    links: { label: string; href: string }[];
}

export interface CommunitiesPageProps {
    communities: Community[];
}
