<?php

declare(strict_types=1);

namespace App\Enums;

/** Result orders that visitors of the public portals can choose. The values are part of shared links. */
enum PortalSort: string
{
    case RELEVANCE = 'relevance';
    case RECENT = 'recent';
    case YEAR_DESC = 'year-desc';
    case YEAR_ASC = 'year-asc';
    case TITLE_ASC = 'title-asc';
    case TITLE_DESC = 'title-desc';

    /** @return list<self> */
    public static function options(bool $hasSearchText): array
    {
        return $hasSearchText
            ? self::cases()
            : array_values(array_filter(self::cases(), static fn (self $sort): bool => $sort !== self::RELEVANCE));
    }

    /** Without a search text, no record is more relevant than another. */
    public static function resolve(?string $requested, bool $hasSearchText): self
    {
        $sort = self::tryFrom($requested ?? '') ?? self::RELEVANCE;

        return $sort === self::RELEVANCE && ! $hasSearchText ? self::RECENT : $sort;
    }
}
