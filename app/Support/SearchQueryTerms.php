<?php

declare(strict_types=1);

namespace App\Support;

/** Splits a search query into the words and quoted phrases that all have to occur. */
final class SearchQueryTerms
{
    /** Each term adds conditions to the query of a public page. Further terms are ignored. */
    public const int MAX_TERMS = 30;

    private const string QUOTATION_MARKS = '"“”„';

    /** A phrase has to start like a word, so that 5" and 6" are not read as a phrase. */
    private const string PHRASE = '(?<!\S)["“”„]([^"“”„]+)["“”„]';

    private const string TERM_PATTERN = '/'.self::PHRASE.'|\S+/u';

    /** @return list<string> */
    public static function parse(string $query): array
    {
        $query = IdentifierSearchQuery::withoutPrefix($query);
        if ($query === '') {
            return [];
        }

        preg_match_all(self::TERM_PATTERN, $query, $matches, PREG_SET_ORDER);

        $terms = [];
        foreach ($matches as $match) {
            $term = IdentifierSearchQuery::withoutPrefix(mb_trim($match[1] ?? $match[0], ' '.self::QUOTATION_MARKS));

            // Punctuation between words, such as a dash, is not a word that has to occur.
            if (preg_match('/[\p{L}\p{N}]/u', $term) === 1) {
                $terms[mb_strtolower($term)] ??= $term;
            }
        }

        return $terms === [] ? [$query] : array_slice(array_values($terms), 0, self::MAX_TERMS);
    }

    /** The whole query as one text, without the quotation marks of phrases and repeated spaces. */
    public static function phrase(string $query): string
    {
        $phrase = preg_replace(['/'.self::PHRASE.'/u', '/\s+/u'], ['$1', ' '], $query);

        return IdentifierSearchQuery::withoutPrefix(trim($phrase ?? $query));
    }

    /**
     * @param  list<string>  $terms
     * @param  list<string>  $texts
     * @return list<string> Terms that none of the texts contains.
     */
    public static function missingIn(array $terms, array $texts, bool $allowWildcard = false): array
    {
        return array_values(array_filter($terms, static fn (string $term): bool => ! array_any(
            $texts,
            static fn (string $text): bool => $allowWildcard
                ? (new PortalIgsnSearchPattern($term))->matches($text)
                : str_contains(mb_strtolower($text), mb_strtolower($term)),
        )));
    }
}
