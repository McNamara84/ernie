<?php

declare(strict_types=1);

namespace App\Services;

use App\Models\Affiliation;
use App\Models\ContributorType;
use App\Models\Description;
use App\Models\DescriptionType;
use App\Models\IdentifierType;
use App\Models\IgsnClassification;
use App\Models\IgsnMeasurement;
use App\Models\IgsnMetadata;
use App\Models\IgsnMetadataValue;
use App\Models\Institution;
use App\Models\Person;
use App\Models\RelatedIdentifier;
use App\Models\RelatedItem;
use App\Models\RelatedItemContributor;
use App\Models\RelatedItemContributorAffiliation;
use App\Models\RelatedItemCreator;
use App\Models\RelatedItemCreatorAffiliation;
use App\Models\RelatedItemTitle;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\ResourceDate;
use App\Models\ResourceRight;
use App\Models\Right;
use App\Models\Subject;
use App\Models\Title;
use App\Services\Creators\ResourceCreatorNameResolverService;
use App\Services\Igsn\Export\IgsnParentExportService;
use App\Services\Igsn\IgsnDescriptionNormalizerService;
use App\Services\Rights\CustomRightCatalogService;
use App\Services\Subjects\SubjectEquivalenceService;
use App\Support\IgsnIdentifier;
use App\Support\PortalSubjectNormalizer;
use App\Support\SubjectBreadcrumbPath;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Collection as SupportCollection;

final class LandingPageResourceTransformer
{
    private readonly IgsnSampleFamilyService $sampleFamilyService;

    private readonly IgsnDescriptionNormalizerService $igsnDescriptionNormalizer;

    private readonly IgsnRepositoryContactService $repositoryContactService;

    private readonly LandingPagePersonIdentityResolverService $personIdentityResolver;

    private readonly ResourceCreatorNameResolverService $creatorNameResolver;

    public function __construct(
        ?IgsnSampleFamilyService $sampleFamilyService = null,
        ?IgsnDescriptionNormalizerService $igsnDescriptionNormalizer = null,
        ?IgsnRepositoryContactService $repositoryContactService = null,
        ?LandingPagePersonIdentityResolverService $personIdentityResolver = null,
        ?ResourceCreatorNameResolverService $creatorNameResolver = null,
    ) {
        $this->sampleFamilyService = $sampleFamilyService ?? new IgsnSampleFamilyService;
        $this->igsnDescriptionNormalizer = $igsnDescriptionNormalizer ?? new IgsnDescriptionNormalizerService;
        $this->repositoryContactService = $repositoryContactService ?? new IgsnRepositoryContactService;
        $this->personIdentityResolver = $personIdentityResolver ?? new LandingPagePersonIdentityResolverService;
        $this->creatorNameResolver = $creatorNameResolver ?? new ResourceCreatorNameResolverService;
    }

    /**
     * @return array<int, string>
     */
    public function requiredRelations(): array
    {
        return [
            'creators.creatorable',
            'creators.affiliations',
            'contributors.contributorable',
            'contributors.contributorTypes',
            'contributors.affiliations',
            'titles.titleType',
            'descriptions.descriptionType',
            'resourceRights.right',
            'subjects',
            'geoLocations',
            'dates.dateType',
            'relatedIdentifiers.identifierType',
            'relatedIdentifiers.relationType',
            'relatedItems.relationType',
            'relatedItems.titles',
            'relatedItems.creators.affiliations',
            'relatedItems.contributors.affiliations',
            'fundingReferences.funderIdentifierType',
            'resourceType',
            'language',
            'publisher',
            'community',
            'igsnMetadata.parentResource.landingPage.externalDomain',
            'igsnClassifications',
            'igsnGeologicalAges',
            'igsnGeologicalUnits',
            'igsnOperators',
            'igsnMethods',
            'igsnMeasurements',
            'igsnMetadataValues',
            'alternateIdentifiers',
            'sizes',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function transform(Resource $resource): array
    {
        $resourceData = $resource->toArray();
        if ($resource->isIgsn()) {
            $resourceData['doi'] = $resource->assignedIgsnDoi();
        }

        $resourceData['community'] = $resource->community === null ? null : [
            'id' => $resource->community->id,
            'name' => $resource->community->name,
        ];

        // Publisher metadata is used server-side for CSL formatting. Keep the
        // relation object out of the stable, scalar frontend resource contract.
        unset($resourceData['publisher'], $resourceData['rights'], $resourceData['resource_rights'], $resourceData['landing_page']);

        $resourceData['titles'] = $resource->titles
            ->map(static fn (Title $title): array => [
                'id' => $title->id,
                'title' => $title->value,
                // Use null-safe operator for legacy data where titleType may be null
                /** @phpstan-ignore nullsafe.neverNull (titleType may be null in legacy data before migration) */
                'title_type' => $title->titleType?->slug ?? 'MainTitle',
                'language' => $title->language,
            ])
            ->all();

        $relationships = app(IgsnParentExportService::class)->relationships($resource);
        $resourceData['related_identifiers'] = $relationships['related']->values()
            ->map(static function (RelatedIdentifier $relatedId): array {
                /** @var IdentifierType|null $identifierType */
                $identifierType = $relatedId->identifierType;
                /** @var RelationType|null $relationType */
                $relationType = $relatedId->relationType;

                return [
                    'id' => $relatedId->id,
                    'identifier' => $relatedId->identifier,
                    'identifier_type' => $identifierType !== null ? $identifierType->slug : null,
                    'relation_type' => $relationType !== null ? $relationType->slug : null,
                    'citation_label' => $relatedId->citation_label,
                    'citation_label_parts' => $relatedId->citation_label_parts,
                    'source' => $relatedId->source,
                    'is_repository_curation' => $relatedId->isRepositoryCuration(),
                    'position' => $relatedId->position,
                    'igsn' => $identifierType?->slug === 'DOI'
                        ? IgsnIdentifier::handleFromDoi($relatedId->identifier)
                        : null,
                ];
            })
            ->all();

        $relatedItems = $resource->relationLoaded('relatedItems')
            ? $resource->relatedItems
            : new Collection;

        $resourceData['related_items'] = $relatedItems
            ->sortBy('position')
            ->values()
            ->map(static function (RelatedItem $item): array {
                /** @var RelationType|null $relationType */
                $relationType = $item->relationType;

                return [
                    'id' => $item->id,
                    'related_item_type' => $item->related_item_type,
                    'relation_type' => $relationType?->name,
                    'relation_type_slug' => $relationType?->slug,
                    'publication_year' => $item->publication_year,
                    'volume' => $item->volume,
                    'issue' => $item->issue,
                    'number' => $item->number,
                    'number_type' => $item->number_type,
                    'first_page' => $item->first_page,
                    'last_page' => $item->last_page,
                    'publisher' => $item->publisher,
                    'edition' => $item->edition,
                    'identifier' => $item->identifier,
                    'identifier_type' => $item->identifier_type,
                    'related_metadata_scheme' => $item->related_metadata_scheme,
                    'scheme_uri' => $item->scheme_uri,
                    'scheme_type' => $item->scheme_type,
                    'position' => $item->position,
                    'igsn' => $item->identifier_type === 'DOI' && $item->identifier !== null
                        ? IgsnIdentifier::handleFromDoi($item->identifier)
                        : null,
                    'titles' => $item->titles
                        ->map(static fn (RelatedItemTitle $title): array => [
                            'id' => $title->id,
                            'title' => $title->title,
                            'title_type' => $title->title_type,
                            'language' => $title->language,
                        ])
                        ->all(),
                    'creators' => $item->creators
                        ->sortBy('position')
                        ->values()
                        ->map(static fn (RelatedItemCreator $creator): array => [
                            'id' => $creator->id,
                            'name_type' => $creator->name_type,
                            'name' => $creator->name,
                            'given_name' => $creator->given_name,
                            'family_name' => $creator->family_name,
                            'name_identifier' => $creator->name_identifier,
                            'name_identifier_scheme' => $creator->name_identifier_scheme,
                            'scheme_uri' => $creator->scheme_uri,
                            'position' => $creator->position,
                            'affiliations' => $creator->affiliations
                                ->map(static fn (RelatedItemCreatorAffiliation $affiliation): array => [
                                    'id' => $affiliation->id,
                                    'name' => $affiliation->name,
                                    'affiliation_identifier' => $affiliation->affiliation_identifier,
                                    'scheme' => $affiliation->scheme,
                                ])
                                ->all(),
                        ])
                        ->all(),
                    'contributors' => $item->contributors
                        ->sortBy('position')
                        ->values()
                        ->map(static fn (RelatedItemContributor $contributor): array => [
                            'id' => $contributor->id,
                            'contributor_type' => $contributor->contributor_type,
                            'name_type' => $contributor->name_type,
                            'name' => $contributor->name,
                            'given_name' => $contributor->given_name,
                            'family_name' => $contributor->family_name,
                            'name_identifier' => $contributor->name_identifier,
                            'name_identifier_scheme' => $contributor->name_identifier_scheme,
                            'scheme_uri' => $contributor->scheme_uri,
                            'position' => $contributor->position,
                            'affiliations' => $contributor->affiliations
                                ->map(static fn (RelatedItemContributorAffiliation $affiliation): array => [
                                    'id' => $affiliation->id,
                                    'name' => $affiliation->name,
                                    'affiliation_identifier' => $affiliation->affiliation_identifier,
                                    'scheme' => $affiliation->scheme,
                                ])
                                ->all(),
                        ])
                        ->all(),
                ];
            })
            ->all();

        $descriptionFormattingService = new DescriptionFormattingService;

        $displayIdentityKeys = $this->personIdentityResolver->resolve($resource);

        $resourceData['descriptions'] = $resource->descriptions
            ->map(function (Description $desc) use ($descriptionFormattingService): array {
                /** @var DescriptionType|null $descriptionType */
                $descriptionType = $desc->descriptionType;

                return [
                    'id' => $desc->id,
                    'value' => $desc->value,
                    'landing_page_html' => $this->sanitizeLandingPageHtml($desc->landing_page_html, $descriptionFormattingService),
                    'description_type' => $descriptionType !== null ? $descriptionType->name : null,
                    'language' => $desc->language,
                ];
            })
            ->all();

        $unresolvedCollector = $resource->igsnMetadata?->unresolvedCollectorName();
        $legacyCreator = $resource->igsnMetadata?->collector['legacy_creator_id'] ?? null;
        $resourceData['creators'] = $resource->creators
            ->reject(fn (ResourceCreator $creator): bool => $unresolvedCollector !== null && $creator->id === $legacyCreator)
            ->map(function (ResourceCreator $creator) use ($displayIdentityKeys): array {
                /** @var Person|Institution|null $creatorable */
                $creatorable = $creator->creatorable;
                $resolvedName = $creatorable instanceof Person
                    ? $this->creatorNameResolver->resolve($creator, $creatorable)
                    : null;

                return [
                    'id' => $creator->id,
                    'position' => $creator->position,
                    'display_identity_key' => $displayIdentityKeys['creators'][$creator->id] ?? null,
                    'affiliations' => $creator->affiliations
                        ->map(static fn (Affiliation $affiliation): array => [
                            'id' => $affiliation->id,
                            'name' => $affiliation->name,
                            'affiliation_identifier' => $affiliation->identifier,
                            'affiliation_identifier_scheme' => $affiliation->identifier_scheme,
                        ])
                        ->all(),
                    'creatorable' => [
                        'type' => class_basename($creator->creatorable_type),
                        'id' => $creatorable?->id,
                        'given_name' => $resolvedName['given_name'] ?? null,
                        'family_name' => $resolvedName['family_name'] ?? null,
                        'name_identifier' => $creatorable?->name_identifier,
                        'name_identifier_scheme' => $creatorable?->name_identifier_scheme,
                        'name' => $creatorable instanceof Institution ? $creatorable->name : ($resolvedName['name'] ?? null),
                    ],
                ];
            })
            ->values()->all();

        if ($unresolvedCollector !== null) {
            array_unshift($resourceData['creators'], [
                'id' => 0,
                'position' => 0,
                'affiliations' => [],
                'creatorable' => [
                    'type' => 'Literal',
                    'id' => null,
                    'given_name' => null,
                    'family_name' => null,
                    'name_identifier' => null,
                    'name_identifier_scheme' => null,
                    'name' => $unresolvedCollector,
                ],
            ]);
        }

        $resourceData['contributors'] = $resource->contributors
            ->map(static function (ResourceContributor $contributor) use ($displayIdentityKeys): array {
                /** @var Person|Institution|null $contributorable */
                $contributorable = $contributor->contributorable;

                return [
                    'id' => $contributor->id,
                    'position' => $contributor->position,
                    'display_identity_key' => $displayIdentityKeys['contributors'][$contributor->id] ?? null,
                    'contributor_types' => $contributor->contributorTypes->map(
                        static fn (ContributorType $type): string => $type->name
                    )->values()->all(),
                    'affiliations' => $contributor->affiliations
                        ->map(static fn (Affiliation $affiliation): array => [
                            'id' => $affiliation->id,
                            'name' => $affiliation->name,
                            'affiliation_identifier' => $affiliation->identifier,
                            'affiliation_identifier_scheme' => $affiliation->identifier_scheme,
                        ])
                        ->all(),
                    'contributorable' => [
                        'type' => class_basename($contributor->contributorable_type),
                        'id' => $contributorable?->id,
                        'given_name' => $contributorable instanceof Person ? $contributorable->given_name : null,
                        'family_name' => $contributorable instanceof Person ? $contributorable->family_name : null,
                        'name_identifier' => $contributorable?->name_identifier,
                        'name_identifier_scheme' => $contributorable?->name_identifier_scheme,
                        'name' => $contributorable instanceof Institution ? $contributorable->name : null,
                    ],
                ];
            })
            ->all();

        $resourceData['funding_references'] = $resource->fundingReferences
            ->map(static fn ($funding): array => [
                'id' => $funding->id,
                'funder_name' => $funding->funder_name,
                'funder_identifier' => $funding->funder_identifier,
                'funder_identifier_type' => $funding->funderIdentifierType?->name,
                'award_number' => $funding->award_number,
                'award_uri' => $funding->award_uri,
                'award_title' => $funding->award_title,
                'position' => $funding->position,
            ])
            ->all();

        $resourceData['subjects'] = app(SubjectEquivalenceService::class)->forDisplay($resource->subjects)
            ->map(function (Subject $subject): array {
                $breadcrumbPath = SubjectBreadcrumbPath::preferredPath($subject->breadcrumb_path, $subject->value);

                return [
                    'id' => $subject->id,
                    'subject' => SubjectBreadcrumbPath::leaf($breadcrumbPath, $subject->value) ?? $subject->value,
                    'subject_scheme' => PortalSubjectNormalizer::normalizeScheme($subject->subject_scheme),
                    'source_subject_scheme' => $subject->subject_scheme,
                    'scheme_uri' => $subject->scheme_uri,
                    'value_uri' => $subject->value_uri,
                    'classification_code' => $subject->classification_code,
                    'breadcrumb_path' => $breadcrumbPath,
                ];
            })
            ->all();

        $resourceData['geo_locations'] = $resource->geoLocations
            ->map(fn ($geo): array => [
                'id' => $geo->id,
                'place' => $geo->place,
                'geo_type' => $geo->geo_type,
                'point_longitude' => $geo->point_longitude !== null ? (float) $geo->point_longitude : null,
                'point_latitude' => $geo->point_latitude !== null ? (float) $geo->point_latitude : null,
                'west_bound_longitude' => $geo->west_bound_longitude !== null ? (float) $geo->west_bound_longitude : null,
                'east_bound_longitude' => $geo->east_bound_longitude !== null ? (float) $geo->east_bound_longitude : null,
                'south_bound_latitude' => $geo->south_bound_latitude !== null ? (float) $geo->south_bound_latitude : null,
                'north_bound_latitude' => $geo->north_bound_latitude !== null ? (float) $geo->north_bound_latitude : null,
                'polygon_points' => $this->normalizeGeoLocationPath($geo->polygon_points),
                'elevation' => $geo->elevation !== null ? (float) $geo->elevation : null,
                'elevation_unit' => $geo->elevation_unit,
                'location_type' => $geo->location_type,
                'location_description' => $geo->location_description,
                'locality_description' => $geo->locality_description,
                'country' => $geo->country,
                'province' => $geo->province,
                'county' => $geo->county,
                'city' => $geo->city,
            ])
            ->all();

        $resourceData['licenses'] = $this->transformLicenses($resource);

        $creatorEntitiesByIdentity = [];
        $creatorNamesByIdentity = [];

        foreach ($resource->creators as $creator) {
            $identityKey = $displayIdentityKeys['creators'][$creator->id] ?? null;
            $creatorable = $creator->getRelation('creatorable');

            if ($identityKey !== null
                && ! isset($creatorEntitiesByIdentity[$identityKey])
                && ($creatorable instanceof Person || $creatorable instanceof Institution)) {
                $creatorEntitiesByIdentity[$identityKey] = $creatorable;
                if ($creatorable instanceof Person) {
                    $creatorNamesByIdentity[$identityKey] = $this->creatorNameResolver->resolve($creator, $creatorable);
                }
            }
        }

        // 1. Collect creator contact persons (is_contact flag + has email)
        $creatorContactPersons = $resource->creators
            ->filter(static fn (ResourceCreator $creator): bool => $creator->is_contact && $creator->email !== null && $creator->email !== '')
            ->sortBy('position')
            ->unique(static fn (ResourceCreator $creator): string => $displayIdentityKeys['creators'][$creator->id]
                ?? $creator->creatorable_type.'|'.$creator->creatorable_id)
            ->values();

        // 2. Track resolved creator display identities for contact deduplication.
        $creatorIdentityKeys = $creatorContactPersons
            ->map(static fn (ResourceCreator $creator): string => $displayIdentityKeys['creators'][$creator->id]
                ?? $creator->creatorable_type.'|'.$creator->creatorable_id)
            ->all();

        $seenContactIdentityKeys = array_fill_keys($creatorIdentityKeys, true);

        // 3. Collect contributor contact persons (ContributorType "ContactPerson" + has email, deduplicated)
        $contributorContactPersons = $resource->contributors
            ->filter(static function (ResourceContributor $contributor) use ($displayIdentityKeys, &$seenContactIdentityKeys): bool {
                // Must have a non-empty email
                if ($contributor->email === null || $contributor->email === '') {
                    return false;
                }

                // Must have ContributorType with slug "ContactPerson"
                $hasContactPersonType = $contributor->contributorTypes
                    ->contains(static fn (ContributorType $type): bool => $type->slug === 'ContactPerson');

                if (! $hasContactPersonType) {
                    return false;
                }

                // Skip if the same resolved person already exists as a contact.
                $identityKey = $displayIdentityKeys['contributors'][$contributor->id]
                    ?? $contributor->contributorable_type.'|'.$contributor->contributorable_id;

                if (isset($seenContactIdentityKeys[$identityKey])) {
                    return false;
                }

                $seenContactIdentityKeys[$identityKey] = true;

                return true;
            })
            ->sortBy('position')
            ->values();

        // Helper to build display name from a Person or Institution entity
        $buildEntityName = static function (Person|Institution|null $entity): string {
            if ($entity instanceof Person) {
                return trim(implode(' ', array_filter([$entity->given_name, $entity->family_name]))) ?: 'Contact Person';
            }

            if ($entity instanceof Institution) {
                return $entity->name ?? 'Contact Person';
            }

            return 'Contact Person';
        };

        $extractOrcid = static function (Person|Institution|null $entity): ?string {
            if ($entity === null) {
                return null;
            }

            $identifier = trim((string) ($entity->name_identifier ?? ''));
            $scheme = trim((string) ($entity->name_identifier_scheme ?? ''));

            return $identifier !== '' && strcasecmp($scheme, 'ORCID') === 0
                ? $identifier
                : null;
        };

        // Helper to map a contact person entry (shared between creators and contributors)
        $mapContactEntry = static function (
            int $id,
            Person|Institution|null $entity,
            string $morphType,
            string $source,
            array $affiliations,
            ?string $website,
            Person|Institution|null $displayEntity = null,
            ?array $resolvedPersonName = null,
        ) use ($buildEntityName, $extractOrcid): array {
            $visibleEntity = $displayEntity ?? $entity;
            $isPerson = $visibleEntity instanceof Person;
            $givenName = $isPerson
                ? ($resolvedPersonName !== null ? $resolvedPersonName['given_name'] : $visibleEntity->given_name)
                : null;
            $familyName = $isPerson
                ? ($resolvedPersonName !== null ? $resolvedPersonName['family_name'] : $visibleEntity->family_name)
                : null;
            $orcid = $extractOrcid($visibleEntity) ?? $extractOrcid($entity);
            $resolvedDisplayName = $resolvedPersonName !== null && $isPerson
                ? $resolvedPersonName['name']
                : null;

            return [
                'id' => $id,
                'name' => $resolvedDisplayName ?? $buildEntityName($visibleEntity),
                'given_name' => $givenName,
                'family_name' => $familyName,
                'type' => $visibleEntity !== null ? class_basename($visibleEntity) : class_basename($morphType),
                'source' => $source,
                'affiliations' => $affiliations,
                'orcid' => $orcid,
                'website' => $website,
                'has_email' => true,
            ];
        };

        // 4. Map creator contact persons
        $mappedCreators = $creatorContactPersons
            ->map(fn (ResourceCreator $creator): array => $mapContactEntry(
                $creator->id,
                $creator->creatorable,
                $creator->creatorable_type,
                'creator',
                $creator->affiliations->map(static fn (Affiliation $aff): array => [
                    'name' => $aff->name,
                    'identifier' => $aff->identifier,
                    'scheme' => $aff->identifier_scheme,
                ])->all(),
                $creator->website,
                resolvedPersonName: $creator->creatorable instanceof Person
                    ? $this->creatorNameResolver->resolve($creator, $creator->creatorable)
                    : null,
            ));

        // 5. Map contributor contact persons
        $mappedContributors = $contributorContactPersons
            ->map(static function (ResourceContributor $contributor) use (
                $creatorEntitiesByIdentity,
                $creatorNamesByIdentity,
                $displayIdentityKeys,
                $mapContactEntry,
            ): array {
                $identityKey = $displayIdentityKeys['contributors'][$contributor->id] ?? null;

                return $mapContactEntry(
                    $contributor->id,
                    $contributor->contributorable,
                    $contributor->contributorable_type,
                    'contributor',
                    $contributor->affiliations->map(static fn (Affiliation $aff): array => [
                        'name' => $aff->name,
                        'identifier' => $aff->identifier,
                        'scheme' => $aff->identifier_scheme,
                    ])->all(),
                    $contributor->website,
                    $identityKey !== null ? ($creatorEntitiesByIdentity[$identityKey] ?? null) : null,
                    $identityKey !== null ? ($creatorNamesByIdentity[$identityKey] ?? null) : null,
                );
            });

        // 6. Merge: creators first, then contributors
        $resourceData['contact_persons'] = $mappedCreators->concat($mappedContributors)->values()->all();

        // Transform dates to a flat shape (date_type as string).
        // Defensive: relation may not be eager-loaded in unit tests.
        $dates = $resource->relationLoaded('dates')
            ? $resource->dates
            : new Collection;

        $resourceData['dates'] = $dates
            ->map(static function (ResourceDate $date): array {
                $dateType = $date->relationLoaded('dateType') ? $date->dateType : null;

                return [
                    'id' => $date->id,
                    'date_type' => $dateType?->name,
                    'date_type_slug' => $dateType?->slug,
                    'date_value' => $date->date_value,
                    'start_date' => $date->start_date,
                    'end_date' => $date->end_date,
                    'date_information' => $date->date_information,
                ];
            })
            ->all();

        // IGSN-specific metadata (only present for PhysicalObject resources)
        if ($resource->relationLoaded('igsnMetadata') && $resource->igsnMetadata !== null) {
            /** @var IgsnMetadata $meta */
            $meta = $resource->igsnMetadata;
            $parent = $meta->parentResource;
            $parentLandingPage = $parent?->landingPage;
            $descriptionJson = $meta->description_json ?? [];
            $storedOperator = is_string($meta->operator) ? trim($meta->operator) : '';
            $operators = ($resource->relationLoaded('igsnOperators')
                ? $resource->igsnOperators->sortBy('position')->pluck('value')->values()->all()
                : []);
            if ($operators === [] && $storedOperator !== '') {
                $operators = [$storedOperator];
            }
            /** @var SupportCollection<string, Collection<int, IgsnMetadataValue>> $metadataValues */
            $metadataValues = new SupportCollection($resource->relationLoaded('igsnMetadataValues')
                ? $resource->igsnMetadataValues->groupBy(static fn (IgsnMetadataValue $value): string => $value->type->value)->all()
                : []);
            /** @var SupportCollection<string, Collection<int, IgsnMeasurement>> $measurements */
            $measurements = new SupportCollection($resource->relationLoaded('igsnMeasurements')
                ? $resource->igsnMeasurements->groupBy(static fn (IgsnMeasurement $measurement): string => $measurement->type->value)->all()
                : []);
            $legacyDescriptions = array_values(array_filter(
                is_array($descriptionJson['material_descriptions'] ?? null) ? $descriptionJson['material_descriptions'] : [],
                static fn (mixed $description): bool => is_string($description) && trim($description) !== '' && strcasecmp(trim($description), 'N/A') !== 0,
            ));
            $igsn = $resource->doi !== null ? IgsnIdentifier::handleFromDoi($resource->doi) : null;
            $parentReference = $relationships['parent'];
            $parentDoi = ($parentReference['type'] ?? null) === 'DOI' ? $parentReference['identifier'] : null;
            $parentIgsn = $parentReference['core'] ?? null;

            $alternateIdentifiers = $resource->relationLoaded('alternateIdentifiers')
                ? $resource->alternateIdentifiers
                : new Collection;
            $sizes = $resource->relationLoaded('sizes') ? $resource->sizes : new Collection;
            $geologicalUnits = $resource->relationLoaded('igsnGeologicalUnits')
                ? $resource->igsnGeologicalUnits
                : new Collection;
            $geologicalAges = $resource->relationLoaded('igsnGeologicalAges')
                ? $resource->igsnGeologicalAges
                : new Collection;
            $name = $alternateIdentifiers
                ->sortBy('position')
                ->first(static fn ($identifier): bool => strcasecmp($identifier->type, 'Local accession number') === 0)
                ?->value;
            $originalArchive = $meta->original_archive ?? ($descriptionJson['original_archive'] ?? null);
            $originalArchiveContact = $meta->original_archive_contact ?? ($descriptionJson['original_archive_contact'] ?? null);
            $currentRepositoryContact = $this->repositoryContactService->publicDescriptor(
                IgsnRepositoryContactService::TYPE_CURRENT,
                $meta->current_archive_contact,
                $meta->current_archive,
            );
            $originalRepositoryContact = $this->repositoryContactService->publicDescriptor(
                IgsnRepositoryContactService::TYPE_ORIGINAL,
                is_string($originalArchiveContact) ? $originalArchiveContact : null,
                is_string($originalArchive) ? $originalArchive : null,
            );
            $repositoryContacts = array_values(array_filter([$currentRepositoryContact, $originalRepositoryContact]));
            $sampleImageUrl = $meta->sampleImageUrl();
            $sampleImageHosting = $meta->sampleImageHosting();

            $resourceData['igsn_metadata'] = [
                'igsn' => $igsn,
                'name' => $name,
                'user_code' => $meta->user_code,
                'sample_type' => $meta->sample_type,
                'material' => $meta->material,
                'cruise_field_program' => $meta->cruise_field_program,
                'sample_purpose' => $meta->sample_purpose,
                'sample_requests' => $this->igsnMetadataValueList($metadataValues, 'sample_request'),
                'sampled_by' => $this->igsnMetadataValueList($metadataValues, 'sampled_by'),
                'depth_min' => $meta->depth_min,
                'depth_max' => $meta->depth_max,
                'depth_scale' => $meta->depth_scale,
                'collection_method' => $meta->collection_method,
                'collection_method_description' => $meta->collection_method_description,
                'collection_date_precision' => $meta->collection_date_precision,
                'coordinate_system' => $meta->coordinate_system,
                'sample_access' => $meta->sample_access,
                'description_groups' => $this->igsnDescriptionGroups($resource, $descriptionJson, $legacyDescriptions),
                'material_descriptions' => $legacyDescriptions,
                'comments' => array_values(array_filter(
                    is_array($descriptionJson['comments'] ?? null) ? $descriptionJson['comments'] : [],
                    static fn (mixed $comment): bool => is_string($comment) && trim($comment) !== '',
                )),
                'current_archive' => $meta->current_archive,
                'current_archive_contact' => $currentRepositoryContact['label'] ?? null,
                'original_archive' => $originalArchive,
                'original_archive_contact' => $originalRepositoryContact['label'] ?? null,
                'repository_contacts' => $repositoryContacts,
                'sample_image' => $sampleImageUrl !== null && $sampleImageHosting !== null ? [
                    'url' => $sampleImageUrl,
                    'hosting' => $sampleImageHosting,
                ] : null,
                'platform_type' => $meta->platform_type,
                'platform_name' => $meta->platform_name,
                'platform_description' => $meta->platform_description,
                'launch_platform_names' => $this->igsnMetadataValueList($metadataValues, 'launch_platform_name'),
                'launch_type_names' => $this->igsnMetadataValueList($metadataValues, 'launch_type_name'),
                'navigation_types' => $this->igsnMetadataValueList($metadataValues, 'navigation_type'),
                'field_names' => $this->igsnMetadataValueList($metadataValues, 'field_name'),
                'classification_comments' => $this->igsnMetadataValueList($metadataValues, 'classification_comment'),
                'operators' => $operators,
                'methods' => ($resource->relationLoaded('igsnMethods') ? $resource->igsnMethods : new Collection)
                    ->sortBy('position')
                    ->values()
                    ->map(static fn ($method): array => ['scheme' => $method->scheme, 'value' => $method->value])
                    ->all(),
                'total_lengths' => $this->igsnMeasurementList($measurements, 'total_length', totalLength: true),
                'age_ranges' => $this->igsnMeasurementList($measurements, 'age_range'),
                'elevation_ranges' => $this->igsnMeasurementList($measurements, 'elevation_range'),
                'sizes' => $sizes->map(static fn ($size): array => [
                    'id' => $size->id,
                    'numeric_value' => $size->numeric_value,
                    'unit' => $size->unit,
                    'type' => $size->type,
                    'label' => $size->export_string,
                ])->all(),
                'geological_units' => $geologicalUnits->sortBy('position')->values()->map(static fn ($unit): array => [
                    'id' => $unit->id,
                    'value' => $unit->value,
                ])->all(),
                'geological_ages' => $geologicalAges->sortBy('position')->values()->map(static fn ($age): array => [
                    'id' => $age->id,
                    'value' => $age->value,
                ])->all(),
                'parent' => $parentIgsn === null ? null : [
                    'igsn' => $parentIgsn,
                    'doi' => $parentDoi,
                    'landing_page' => ($parentLandingPage !== null && $parentLandingPage->status === 'published')
                        ? ['public_url' => $parentLandingPage->public_url]
                        : null,
                ],
            ];

            $resourceData['igsn_classifications'] = ($resource->relationLoaded('igsnClassifications')
                ? $resource->igsnClassifications
                : new Collection)
                ->sortBy('position')
                ->values()
                ->map(static fn (IgsnClassification $classification): array => [
                    'id' => $classification->id,
                    'value' => $classification->value,
                    'classification_type' => $classification->classification_type?->value,
                ])
                ->all();

            $resourceData['igsn_sample_family'] = $this->sampleFamilyService->forResource($resource);
        } else {
            $resourceData['igsn_metadata'] = null;
            $resourceData['igsn_classifications'] = [];
            $resourceData['igsn_sample_family'] = null;
        }

        return $resourceData;
    }

    /**
     * @param  array<mixed>  $metadata
     * @param  list<string>  $legacy
     * @return list<array{entries: list<array{value: string, scheme: string|null}>, kind?: 'lithology'}>
     */
    private function igsnDescriptionGroups(Resource $resource, array $metadata, array $legacy): array
    {
        $groups = $this->igsnDescriptionNormalizer->normalizeCsvPayload($metadata);
        if ($groups !== [] && $resource->hasCoreSectionCsvDescriptions()) {
            $groups = array_map(static fn (array $group): array => $group + ['kind' => 'lithology'], $groups);
        } elseif ($groups === [] && $legacy !== []) {
            $groups = [['entries' => array_map(static fn (string $text): array => ['value' => trim($text), 'scheme' => null], $legacy)]];
        }

        $general = $metadata['datacite_descriptions'] ?? null;
        if (! is_array($general) || ! $resource->isIgsn()) {
            return $groups;
        }

        $groupedIndices = $metadata['grouped_description_indices'] ?? null;
        $legacyCopies = [];
        if (is_array($groupedIndices)) {
            foreach ($groupedIndices as $index) {
                if (is_int($index)) {
                    unset($general[$index]);
                }
            }
        } else {
            // Older imports lack source positions. Keep their previous best-effort match per JSON entry.
            foreach ($groups as $group) {
                if (isset($group['kind'])) {
                    continue;
                }
                foreach ($group['entries'] as $entry) {
                    $text = $entry['scheme'] === null ? $entry['value'] : $entry['scheme'].': '.$entry['value'];
                    $legacyCopies[$text] = ($legacyCopies[$text] ?? 0) + 1;
                }
            }
        }

        $lines = [];
        foreach ($general as $text) {
            if (! is_string($text)) {
                continue;
            }
            $text = trim($text);
            if ($text === '' || strcasecmp($text, 'N/A') === 0) {
                continue;
            }
            if (($legacyCopies[$text] ?? 0) > 0) {
                $legacyCopies[$text]--;

                continue;
            }
            $lines[] = $text;
        }
        if ($lines !== []) {
            array_unshift($groups, ['entries' => [['value' => implode("\n", $lines), 'scheme' => null]]]);
        }

        return $groups;
    }

    /**
     * Include both trusted catalog rights and unresolved imported statements.
     *
     * `resource_rights` is the source of truth because every row represents one
     * DataCite rights statement. Keeping the row boundary prevents a linked
     * statement from also being emitted as an unresolved duplicate.
     *
     * @return list<array<string, int|string|null>>
     */
    private function transformLicenses(Resource $resource): array
    {
        if (! $resource->relationLoaded('resourceRights')) {
            // Preserve compatibility for direct transformer callers that still
            // preload only the historical belongs-to-many relation.
            return array_values($resource->rights
                ->map(static fn (Right $right): array => [
                    'id' => $right->id,
                    'resource_right_id' => null,
                    'name' => $right->name,
                    'spdx_id' => CustomRightCatalogService::isSpdxRight($right) ? $right->identifier : null,
                    'reference' => $right->uri,
                    'scheme_uri' => $right->scheme_uri,
                    'source' => 'catalog',
                ])
                ->all());
        }

        return array_values($resource->resourceRights
            ->map(function (ResourceRight $resourceRight): ?array {
                $right = $resourceRight->right;

                if ($right instanceof Right) {
                    return [
                        'id' => $right->id,
                        'resource_right_id' => $resourceRight->id,
                        'name' => $right->name,
                        'spdx_id' => CustomRightCatalogService::isSpdxRight($right) ? $right->identifier : null,
                        'reference' => $right->uri,
                        'scheme_uri' => $right->scheme_uri,
                        'source' => 'catalog',
                    ];
                }

                $name = $this->firstNonEmptyString(
                    $resourceRight->rights_text,
                    $resourceRight->rights_identifier,
                    $resourceRight->rights_uri,
                );

                if ($name === null) {
                    return null;
                }

                return [
                    'id' => null,
                    'resource_right_id' => $resourceRight->id,
                    'name' => $name,
                    'spdx_id' => null,
                    'reference' => $this->normalizedString($resourceRight->rights_uri),
                    'scheme_uri' => $this->normalizedString($resourceRight->scheme_uri),
                    'source' => 'raw',
                ];
            })
            ->filter()
            ->all());
    }

    private function firstNonEmptyString(?string ...$values): ?string
    {
        foreach ($values as $value) {
            $normalized = $this->normalizedString($value);

            if ($normalized !== null) {
                return $normalized;
            }
        }

        return null;
    }

    private function normalizedString(?string $value): ?string
    {
        if ($value === null) {
            return null;
        }

        $value = trim($value);

        return $value === '' ? null : $value;
    }

    /** @param SupportCollection<string, Collection<int, IgsnMetadataValue>> $values
     * @return list<string>
     */
    private function igsnMetadataValueList(SupportCollection $values, string $type): array
    {
        $group = $values->get($type);
        if (! $group instanceof Collection) {
            return [];
        }

        return array_values($group
            ->sortBy('position')
            ->map(static fn (IgsnMetadataValue $value): string => (string) $value->value)
            ->values()
            ->all());
    }

    /** @param SupportCollection<string, Collection<int, IgsnMeasurement>> $measurements
     * @return list<array<string, string|null>>
     */
    private function igsnMeasurementList(SupportCollection $measurements, string $type, bool $totalLength = false): array
    {
        $group = $measurements->get($type);
        if (! $group instanceof Collection) {
            return [];
        }

        return array_values($group
            ->sortBy('position')
            ->values()
            ->map(static fn (IgsnMeasurement $measurement): array => $totalLength
                ? ['numeric_value' => is_string($measurement->start_value) ? $measurement->start_value : null, 'unit' => is_string($measurement->unit) ? $measurement->unit : null]
                : [
                    'start' => is_string($measurement->start_value) ? $measurement->start_value : null,
                    'end' => is_string($measurement->end_value) ? $measurement->end_value : null,
                    'unit' => is_string($measurement->unit) ? $measurement->unit : null,
                    'end_unit' => is_string($measurement->end_unit) ? $measurement->end_unit : null,
                ])
            ->all());
    }

    private function normalizeGeoLocationPath(mixed $points): mixed
    {
        if (! is_array($points)) {
            return $points;
        }

        return array_map(static function (mixed $point): mixed {
            if (! is_array($point)) {
                return $point;
            }
            foreach (['latitude' => 90, 'longitude' => 180] as $field => $limit) {
                $value = $point[$field] ?? null;
                if (is_string($value) && is_numeric($value)) {
                    $coordinate = (float) $value;
                    if (is_finite($coordinate) && abs($coordinate) <= $limit) {
                        $point[$field] = $coordinate;
                    }
                }
            }

            return $point;
        }, $points);
    }

    private function sanitizeLandingPageHtml(?string $html, DescriptionFormattingService $descriptionFormattingService): ?string
    {
        if ($html === null || trim($html) === '') {
            return null;
        }

        $sanitizedHtml = $descriptionFormattingService->sanitizeHtml($html);

        return $sanitizedHtml !== '' ? $sanitizedHtml : null;
    }
}
