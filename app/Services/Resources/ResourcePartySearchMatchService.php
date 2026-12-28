<?php

declare(strict_types=1);

namespace App\Services\Resources;

use App\Models\ContributorType;
use App\Models\Institution;
use App\Models\Person;
use App\Models\Resource;
use App\Models\Title;
use App\Services\Creators\ResourceCreatorNameResolverService;
use App\Services\LandingPagePersonIdentityResolverService;
use App\Support\SearchQueryTerms;
use Closure;
use Illuminate\Database\Eloquent\Collection;

final readonly class ResourcePartySearchMatchService
{
    private const ROLE_ORDER = ['contact_person', 'author', 'contributor'];

    public function __construct(
        private ResourcePartySearchNormalizerService $normalizer,
        private LandingPagePersonIdentityResolverService $identityResolver,
        private ResourceCreatorNameResolverService $creatorNameResolver,
    ) {}

    /**
     * @param  Collection<int, Resource>  $resources
     * @return array<int, list<array{display_value:string, matched_field:'name'|'email', roles:list<string>}>>
     */
    public function resolve(Collection $resources, ?string $query): array
    {
        return $this->resolveMatches($resources, $query, includeEmailMatches: true, allowWildcard: false);
    }

    /**
     * Resolve public-safe party matches without considering or exposing emails.
     *
     * @param  Collection<int, Resource>  $resources
     * @return array<int, list<array{display_value:string, matched_field:'name', roles:list<string>}>>
     */
    public function resolveNames(Collection $resources, ?string $query, bool $allowWildcard = false): array
    {
        /** @var array<int, list<array{display_value:string, matched_field:'name', roles:list<string>}>> $matches */
        $matches = $this->resolveMatches($resources, $query, includeEmailMatches: false, allowWildcard: $allowWildcard);

        return $matches;
    }

    /**
     * A party that contains all search terms explains the result best. Without such
     * a party, those are returned that contain a term missing in the DOI and titles.
     *
     * @param  Collection<int, Resource>  $resources
     * @return array<int, list<array{display_value:string, matched_field:'name'|'email', roles:list<string>}>>
     */
    private function resolveMatches(
        Collection $resources,
        ?string $query,
        bool $includeEmailMatches,
        bool $allowWildcard,
    ): array {
        $terms = SearchQueryTerms::parse((string) $query);
        if ($terms === [] || $resources->isEmpty()) {
            return [];
        }

        $resources->load([
            'contributors' => fn ($contributorQuery) => $contributorQuery
                ->with([
                    'contributorable',
                    'contributorTypes:id,slug',
                ])
                ->orderBy('position')
                ->orderBy('id'),
        ]);

        $matches = [];
        foreach ($resources as $resource) {
            $identityGroups = $this->identityResolver->resolve($resource);
            $matches[$resource->id] = $this->resourceMatches(
                $resource,
                $identityGroups,
                static fn (Closure $containsTerm): bool => array_all($terms, $containsTerm),
                $includeEmailMatches,
                $allowWildcard,
            );
            if ($matches[$resource->id] !== [] || count($terms) === 1) {
                continue;
            }

            $otherTerms = SearchQueryTerms::missingIn(
                $terms,
                [(string) $resource->doi, ...$resource->titles->map(static fn (Title $title): string => $title->value)->all()],
                $allowWildcard,
            );
            $matches[$resource->id] = $this->resourceMatches(
                $resource,
                $identityGroups,
                static fn (Closure $containsTerm): bool => array_any($otherTerms, $containsTerm),
                $includeEmailMatches,
                $allowWildcard,
            );
        }

        return $matches;
    }

    /**
     * @param  array{creators: array<int, string>, contributors: array<int, string>}  $identityGroups
     * @param  Closure(Closure(string): bool): bool  $matches
     * @return list<array{display_value:string, matched_field:'name'|'email', roles:list<string>}>
     */
    private function resourceMatches(
        Resource $resource,
        array $identityGroups,
        Closure $matches,
        bool $includeEmailMatches,
        bool $allowWildcard,
    ): array {
        /**
         * @var array<string, array{
         *     display_value:string,
         *     name_matched:bool,
         *     matched_email:?string,
         *     roles:array<string, bool>,
         *     sort:list<int>
         * }> $groups
         */
        $groups = [];

        foreach ($resource->creators as $creator) {
            $groupKey = $identityGroups['creators'][$creator->id] ?? "creator-row:{$creator->id}";
            $party = $this->searchableParty($creator->creatorable);
            $sort = [(int) $creator->position, 0, (int) $creator->id];
            $groups[$groupKey] ??= $this->emptyGroup($sort);
            $groups[$groupKey]['sort'] = min($groups[$groupKey]['sort'], $sort);
            $groups[$groupKey]['roles']['author'] = true;

            if ($creator->is_contact) {
                $groups[$groupKey]['roles']['contact_person'] = true;
            }

            if ($party !== null) {
                if ($party instanceof Person) {
                    $resolvedName = $this->creatorNameResolver->resolve($creator, $party);
                    $this->addResolvedPersonMatch($groups[$groupKey], $resolvedName, $matches, $allowWildcard);
                } else {
                    $this->addPartyMatch($groups[$groupKey], $party, $matches, $allowWildcard);
                }
            }
            if ($includeEmailMatches) {
                $this->addEmailMatch($groups[$groupKey], $creator->email, $matches);
            }
        }

        foreach ($resource->contributors as $contributor) {
            $groupKey = $identityGroups['contributors'][$contributor->id] ?? "contributor-row:{$contributor->id}";
            $party = $this->searchableParty($contributor->contributorable);
            $sort = [(int) $contributor->position, 1, (int) $contributor->id];
            $groups[$groupKey] ??= $this->emptyGroup($sort);
            $groups[$groupKey]['sort'] = min($groups[$groupKey]['sort'], $sort);

            $hasContactPersonRole = $contributor->contributorTypes->contains(
                static fn (ContributorType $type): bool => $type->slug === 'ContactPerson',
            );
            $hasContributorRole = $contributor->contributorTypes->contains(
                static fn (ContributorType $type): bool => $type->slug !== 'ContactPerson',
            );
            if ($hasContactPersonRole) {
                $groups[$groupKey]['roles']['contact_person'] = true;
            }
            if ($hasContributorRole) {
                $groups[$groupKey]['roles']['contributor'] = true;
            }

            if ($party !== null) {
                $this->addPartyMatch($groups[$groupKey], $party, $matches, $allowWildcard);
            }
            if ($includeEmailMatches) {
                $this->addEmailMatch($groups[$groupKey], $contributor->email, $matches);
            }
        }

        uasort($groups, static fn (array $left, array $right): int => $left['sort'] <=> $right['sort']);

        $resourceMatches = [];
        foreach ($groups as $group) {
            if (! $group['name_matched'] && $group['matched_email'] === null) {
                continue;
            }

            $roles = array_values(array_filter(
                self::ROLE_ORDER,
                static fn (string $role): bool => isset($group['roles'][$role]),
            ));
            if ($roles === []) {
                continue;
            }

            $matchedField = $group['name_matched'] ? 'name' : 'email';
            $displayValue = $group['name_matched']
                ? $group['display_value']
                : (string) $group['matched_email'];

            if ($displayValue !== '') {
                $resourceMatches[] = [
                    'display_value' => $displayValue,
                    'matched_field' => $matchedField,
                    'roles' => $roles,
                ];
            }
        }

        return $resourceMatches;
    }

    /**
     * @param  list<int>  $sort
     * @return array{display_value:string, name_matched:bool, matched_email:?string, roles:array<string, bool>, sort:list<int>}
     */
    private function emptyGroup(array $sort): array
    {
        return [
            'display_value' => '',
            'name_matched' => false,
            'matched_email' => null,
            'roles' => [],
            'sort' => $sort,
        ];
    }

    /**
     * @param  array{display_value:string, name_matched:bool, matched_email:?string, roles:array<string, bool>, sort:list<int>}  $group
     * @param  Closure(Closure(string): bool): bool  $matches
     */
    private function addPartyMatch(array &$group, Person|Institution $party, Closure $matches, bool $allowWildcard): void
    {
        $displayName = $party instanceof Person ? $party->full_name : $party->name;
        if ($group['display_value'] === '') {
            $group['display_value'] = $displayName;
        }

        if (! $group['name_matched'] && $matches(
            fn (string $term): bool => $this->normalizer->partyMatches($party, $term, $allowWildcard),
        )) {
            $group['name_matched'] = true;
            $group['display_value'] = $displayName;
        }
    }

    /**
     * @param  array{display_value:string, name_matched:bool, matched_email:?string, roles:array<string, bool>, sort:list<int>}  $group
     * @param  array{name:string, given_name:string|null, family_name:string|null, source:'snapshot'|'person'}  $resolvedName
     * @param  Closure(Closure(string): bool): bool  $matches
     */
    private function addResolvedPersonMatch(array &$group, array $resolvedName, Closure $matches, bool $allowWildcard): void
    {
        if ($group['display_value'] === '') {
            $group['display_value'] = $resolvedName['name'];
        }

        if (! $group['name_matched'] && $matches(fn (string $term): bool => $this->normalizer->personNameMatches(
            $resolvedName['given_name'],
            $resolvedName['family_name'],
            $resolvedName['name'],
            $term,
            $allowWildcard,
        ))) {
            $group['name_matched'] = true;
            $group['display_value'] = $resolvedName['name'];
        }
    }

    /**
     * @param  array{display_value:string, name_matched:bool, matched_email:?string, roles:array<string, bool>, sort:list<int>}  $group
     * @param  Closure(Closure(string): bool): bool  $matches
     */
    private function addEmailMatch(array &$group, ?string $email, Closure $matches): void
    {
        if ($group['matched_email'] === null && $matches(
            fn (string $term): bool => $this->normalizer->emailMatches($email, $term),
        )) {
            $group['matched_email'] = trim((string) $email);
        }
    }

    private function searchableParty(mixed $party): Person|Institution|null
    {
        return $party instanceof Person || $party instanceof Institution ? $party : null;
    }
}
