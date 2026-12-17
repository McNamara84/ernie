import { Link } from '@inertiajs/react';

import { buildCommunitySearchUrl } from '@/lib/portal-filter-url';
import type { Community } from '@/types/communities';

export function CommunityGrid({ communities }: { communities: Community[] }) {
    return (
        <ul className="community-grid" aria-label="Communities">
            {communities.map((community) => (
                <li key={community.slug} className="community-cell">
                    <Link href={buildCommunitySearchUrl(community.communityName)} className="community-link">
                        <span className="community-hexagon" aria-hidden="true">
                            {community.logo ? (
                                <img
                                    src={community.logo.src}
                                    width={community.logo.width}
                                    height={community.logo.height}
                                    alt=""
                                    loading="lazy"
                                    decoding="async"
                                />
                            ) : (
                                <span className="community-monogram">{community.shortName}</span>
                            )}
                            <span className="community-overlay">
                                <span>{community.shortName}</span>
                            </span>
                        </span>
                        <span className="community-label">
                            <span className="sr-only">View publications:</span> {community.shortName}{' '}
                            <span className="sr-only">— {community.displayName}</span>
                        </span>
                    </Link>
                    <Link
                        href={`/communities/description#${community.slug}`}
                        className="community-description-link"
                        aria-label={`About this community: ${community.displayName}`}
                    >
                        About this community
                    </Link>
                </li>
            ))}
        </ul>
    );
}
