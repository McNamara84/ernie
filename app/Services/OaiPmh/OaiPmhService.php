<?php

declare(strict_types=1);

namespace App\Services\OaiPmh;

use App\Enums\DcatApFormat;
use App\Models\OaiPmhDeletedRecord;
use App\Models\OaiPmhFormatRecord;
use App\Models\OaiPmhHarvest;
use App\Models\Resource;
use App\Services\DataCiteXmlExporter;
use App\Services\DcatAp\DcatApReadinessService;
use App\Services\Iso19115\Iso19115ResourceProfileService;
use App\Services\Iso19115\Iso19115XmlExporter;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Orchestrates all 6 OAI-PMH 2.0 verbs.
 *
 * @see http://www.openarchives.org/OAI/openarchivesprotocol.html
 */
class OaiPmhService
{
    private const VALID_VERBS = [
        'Identify',
        'ListMetadataFormats',
        'ListSets',
        'ListIdentifiers',
        'ListRecords',
        'GetRecord',
    ];

    /**
     * Legal arguments per verb (excluding the 'verb' parameter itself).
     *
     * @var array<string, list<string>>
     */
    private const VERB_ARGUMENTS = [
        'Identify' => [],
        'ListMetadataFormats' => ['identifier'],
        'ListSets' => ['resumptionToken'],
        'ListIdentifiers' => ['metadataPrefix', 'from', 'until', 'set', 'resumptionToken'],
        'ListRecords' => ['metadataPrefix', 'from', 'until', 'set', 'resumptionToken'],
        'GetRecord' => ['identifier', 'metadataPrefix'],
    ];

    /**
     * Required arguments per verb.
     *
     * @var array<string, list<string>>
     */
    private const REQUIRED_ARGUMENTS = [
        'Identify' => [],
        'ListMetadataFormats' => [],
        'ListSets' => [],
        'ListIdentifiers' => ['metadataPrefix'],
        'ListRecords' => ['metadataPrefix'],
        'GetRecord' => ['identifier', 'metadataPrefix'],
    ];

    public function __construct(
        private readonly OaiPmhXmlResponseBuilder $xmlBuilder,
        private readonly DublinCoreMapper $dcMapper,
        private readonly OaiPmhSetService $setService,
        private readonly OaiPmhResumptionTokenService $tokenService,
        private readonly OaiPmhHarvestService $harvestService,
        private readonly DataCiteXmlExporter $dataCiteExporter,
        private readonly Iso19115ResourceProfileService $isoProfile,
        private readonly Iso19115XmlExporter $isoExporter,
        private readonly OaiPmhDcatApService $dcat,
    ) {}

    /**
     * Handle an OAI-PMH request by dispatching to the correct verb handler.
     */
    public function handleRequest(Request $request): string
    {
        $verb = $request->input('verb', '');

        if ($verb === '' || ! in_array($verb, self::VALID_VERBS, true)) {
            return $this->errorResponse('badVerb', 'Illegal OAI verb');
        }

        // Check for illegal/duplicate arguments
        $argumentError = $this->validateArguments($request, $verb);
        if ($argumentError !== null) {
            return $argumentError;
        }

        return match ($verb) {
            'Identify' => $this->identify(),
            'ListMetadataFormats' => $this->listMetadataFormats($request),
            'ListSets' => $this->listSets($request),
            'ListIdentifiers' => $this->listIdentifiers($request),
            'ListRecords' => $this->listRecords($request),
            'GetRecord' => $this->getRecord($request),
        };
    }

    /**
     * Build an OAI-PMH error response.
     *
     * @param  array<string, string>  $requestAttributes
     */
    public function errorResponse(string $code, string $message, string $verb = '', array $requestAttributes = []): string
    {
        return $this->xmlBuilder
            ->createEnvelope($verb, $requestAttributes)
            ->addError($code, $message)
            ->toXml();
    }

    /**
     * Identify verb – Repository information.
     */
    private function identify(): string
    {
        $earliestPublished = Resource::query()
            ->whereNotNull('doi')
            ->join('landing_pages', 'landing_pages.resource_id', '=', 'resources.id')
            ->where('landing_pages.is_published', true)
            ->selectRaw('MIN(CASE WHEN landing_pages.published_at > resources.updated_at THEN landing_pages.published_at ELSE resources.updated_at END) as earliest')
            ->value('earliest');

        $earliestDeleted = OaiPmhDeletedRecord::query()->min('datestamp');
        $prefixes = array_column(DcatApFormat::enabledFormats(), 'value');
        if ($prefixes !== []) {
            $formatEarliest = OaiPmhFormatRecord::whereIn('metadata_prefix', $prefixes)->min('datestamp');
            if ($formatEarliest !== null && ($earliestDeleted === null || $formatEarliest < $earliestDeleted)) {
                $earliestDeleted = $formatEarliest;
            }
        }

        $earliest = match (true) {
            $earliestPublished !== null && $earliestDeleted !== null => min($earliestPublished, $earliestDeleted),
            $earliestPublished !== null => $earliestPublished,
            $earliestDeleted !== null => $earliestDeleted,
            default => null,
        };

        $earliestDatestamp = $earliest !== null
            ? Carbon::parse($earliest)->utc()->format('Y-m-d\TH:i:s\Z')
            : (string) config('oaipmh.earliest_datestamp');

        // Find a sample identifier from the first published resource
        $sampleResource = Resource::query()
            ->whereHas('landingPage', fn (Builder $q) => $q->where('is_published', true))
            ->whereNotNull('doi')
            ->first();

        $sampleId = $sampleResource !== null
            ? $this->buildOaiIdentifier($sampleResource->doi)
            : config('oaipmh.identifier_prefix').':10.5880/example';

        return $this->xmlBuilder
            ->createEnvelope('Identify')
            ->addIdentifyContent($earliestDatestamp, $sampleId)
            ->toXml();
    }

    /**
     * ListMetadataFormats verb.
     */
    private function listMetadataFormats(Request $request): string
    {
        $identifier = $request->input('identifier');
        $formats = $this->metadataFormats();

        if ($identifier !== null) {
            if (! is_string($identifier)) {
                return $this->errorResponse('badArgument', 'The identifier argument must be a single value', 'ListMetadataFormats');
            }

            $doi = $this->extractDoiFromIdentifier($identifier);
            if ($doi === null) {
                return $this->unknownIdentifierResponse('ListMetadataFormats', $identifier);
            }

            $resource = $this->buildHarvestableQuery()
                ->with('resourceType')
                ->where('doi', $doi)
                ->first();
            $deletedRecord = $resource === null
                ? OaiPmhDeletedRecord::query()->where('doi', $doi)->first()
                : null;

            $dcatFormats = DcatApFormat::enabledFormats();
            $historic = $dcatFormats === [] ? [] : OaiPmhFormatRecord::whereIn('metadata_prefix', array_column($dcatFormats, 'value'))
                ->where('oai_identifier', $identifier)->pluck('metadata_prefix')->all();
            if ($resource === null && $deletedRecord === null) {
                if ($historic === []) {
                    return $this->unknownIdentifierResponse('ListMetadataFormats', $identifier);
                }
                $formats = array_intersect_key($formats, array_flip($historic));
            }
            foreach ($dcatFormats as $format) {
                if (! in_array($format->value, $historic, true) && ($resource === null || ! app(DcatApReadinessService::class)->available($resource, $format))) {
                    unset($formats[$format->value]);
                }
            }

            if (
                array_key_exists('iso19115_3', $formats)
                && ! (
                    ($resource !== null && $this->isoProfile->supports($resource))
                    || ($deletedRecord !== null && $this->isoProfile->supportsDeletedRecord($deletedRecord))
                )
            ) {
                unset($formats['iso19115_3']);
            }
        }

        return $this->xmlBuilder
            ->createEnvelope('ListMetadataFormats', $identifier !== null ? ['identifier' => $identifier] : [])
            ->addListMetadataFormatsContent($formats)
            ->toXml();
    }

    /**
     * ListSets verb.
     */
    private function listSets(Request $request): string
    {
        $resumptionToken = $request->input('resumptionToken');

        if ($resumptionToken !== null) {
            $requestAttrs = is_string($resumptionToken) ? ['resumptionToken' => $resumptionToken] : [];

            return $this->errorResponse(
                'badResumptionToken',
                'Resumption tokens are not supported for ListSets',
                'ListSets',
                $requestAttrs,
            );
        }

        $sets = $this->setService->listSets();

        return $this->xmlBuilder
            ->createEnvelope('ListSets')
            ->addListSetsContent($sets)
            ->toXml();
    }

    /**
     * ListIdentifiers verb – Headers only.
     */
    private function listIdentifiers(Request $request): string
    {
        return $this->listItems($request, 'ListIdentifiers', headersOnly: true);
    }

    /**
     * ListRecords verb – Full metadata records.
     */
    private function listRecords(Request $request): string
    {
        return $this->listItems($request, 'ListRecords', headersOnly: false);
    }

    /**
     * GetRecord verb – Single record.
     */
    private function getRecord(Request $request): string
    {
        $rawIdentifier = $request->input('identifier', '');
        $rawMetadataPrefix = $request->input('metadataPrefix', '');

        if (! is_string($rawIdentifier) || ! is_string($rawMetadataPrefix)) {
            return $this->errorResponse('badArgument', 'Arguments must be single values', 'GetRecord');
        }

        $identifier = $rawIdentifier;
        $metadataPrefix = $rawMetadataPrefix;

        $requestAttrs = ['identifier' => $identifier, 'metadataPrefix' => $metadataPrefix];

        if (! $this->isValidMetadataPrefix($metadataPrefix)) {
            return $this->errorResponse(
                'cannotDisseminateFormat',
                "The metadata format '{$metadataPrefix}' is not supported by this repository",
                'GetRecord',
                $requestAttrs,
            );
        }

        $doi = $this->extractDoiFromIdentifier($identifier);

        if ($doi === null) {
            return $this->errorResponse(
                'idDoesNotExist',
                'The identifier does not exist in this repository',
                'GetRecord',
                $requestAttrs,
            );
        }

        if (($format = DcatApFormat::tryFrom($metadataPrefix)) !== null) {
            return $this->dcat->getRecord($format, $doi, $identifier, $requestAttrs);
        }

        // Check for deleted record first
        $deletedRecord = OaiPmhDeletedRecord::where('doi', $doi)->first();
        if ($deletedRecord !== null) {
            if ($this->isIsoMetadataPrefix($metadataPrefix) && ! $this->isoProfile->supportsDeletedRecord($deletedRecord)) {
                return $this->cannotDisseminateForIdentifier($metadataPrefix, $identifier);
            }

            $builder = $this->xmlBuilder->createEnvelope('GetRecord', $requestAttrs);
            $container = $builder->beginGetRecord();
            $builder->addDeletedRecord(
                $container,
                $deletedRecord->oai_identifier,
                $deletedRecord->datestamp->utc()->format('Y-m-d\TH:i:s\Z'),
                $this->setService->getSetsForStoredRecord($deletedRecord),
            );

            return $builder->toXml();
        }

        // Find the published resource
        $resource = $this->findPublishedResource($doi, $metadataPrefix);
        if ($resource === null) {
            return $this->errorResponse(
                'idDoesNotExist',
                'The identifier does not exist in this repository',
                'GetRecord',
                $requestAttrs,
            );
        }

        if ($this->isIsoMetadataPrefix($metadataPrefix) && ! $this->isoProfile->supports($resource)) {
            return $this->cannotDisseminateForIdentifier($metadataPrefix, $identifier);
        }

        $builder = $this->xmlBuilder->createEnvelope('GetRecord', $requestAttrs);
        $container = $builder->beginGetRecord();

        $metadataXml = $this->buildMetadataXml($resource, $metadataPrefix);
        $sets = $this->setService->getSetsForResource($resource);

        $builder->addRecord(
            $container,
            $this->buildOaiIdentifier($resource->doi),
            $this->effectiveDatestamp($resource),
            $sets,
            $metadataXml,
        );

        return $builder->toXml();
    }

    /**
     * Shared logic for ListIdentifiers and ListRecords.
     */
    private function listItems(Request $request, string $verb, bool $headersOnly): string
    {
        $resumptionToken = $request->input('resumptionToken');
        $pageSize = (int) config('oaipmh.page_size', 100);

        // Reject array parameters – OAI-PMH arguments must be single values
        foreach (['resumptionToken', 'metadataPrefix', 'set', 'from', 'until'] as $param) {
            $value = $request->input($param);
            if ($value !== null && ! is_string($value)) {
                return $this->errorResponse('badArgument', "The {$param} argument must be a single value", $verb);
            }
        }

        // Resumption token mode: restore query state from token
        if (is_string($resumptionToken)) {
            $token = $this->tokenService->resolve($resumptionToken);
            if ($token === null) {
                return $this->errorResponse('badResumptionToken', 'Invalid or expired resumption token', $verb, ['resumptionToken' => $resumptionToken]);
            }

            // Verify the token's verb matches the current request verb
            if ($token->verb !== $verb) {
                return $this->errorResponse('badResumptionToken', 'Resumption token was issued for a different verb', $verb, ['resumptionToken' => $resumptionToken]);
            }

            $metadataPrefix = $token->metadata_prefix ?? '';
            $setSpec = $token->set_spec;
            $from = $token->from_date;
            $until = $token->until_date;
            $cursor = $token->cursor;

            if (! $this->isValidMetadataPrefix($metadataPrefix)) {
                return $this->errorResponse(
                    'badResumptionToken',
                    'The metadata format stored in this resumption token is no longer supported',
                    $verb,
                    ['resumptionToken' => $resumptionToken],
                );
            }

            $requestAttrs = ['resumptionToken' => $resumptionToken];
        } else {
            $metadataPrefix = (string) $request->input('metadataPrefix', '');
            $setSpec = $request->input('set');
            $fromStr = $request->input('from');
            $untilStr = $request->input('until');
            $cursor = 0;

            $requestAttrs = ['metadataPrefix' => $metadataPrefix];

            if (! $this->isValidMetadataPrefix($metadataPrefix)) {
                return $this->errorResponse(
                    'cannotDisseminateFormat',
                    "The metadata format '{$metadataPrefix}' is not supported by this repository",
                    $verb,
                    $requestAttrs,
                );
            }

            // Parse and validate date parameters
            $from = null;
            $until = null;
            $fromGranularity = null;
            $untilGranularity = null;

            if ($fromStr !== null) {
                [$from, $fromGranularity] = $this->parseOaiDate($fromStr);
                if ($from === null) {
                    return $this->errorResponse('badArgument', 'Invalid from date: use an existing date as YYYY-MM-DD or YYYY-MM-DDThh:mm:ssZ', $verb, $requestAttrs);
                }
                $requestAttrs['from'] = $fromStr;
            }

            if ($untilStr !== null) {
                [$until, $untilGranularity] = $this->parseOaiDate($untilStr, isUntil: true);
                if ($until === null) {
                    return $this->errorResponse('badArgument', 'Invalid until date: use an existing date as YYYY-MM-DD or YYYY-MM-DDThh:mm:ssZ', $verb, $requestAttrs);
                }
                $requestAttrs['until'] = $untilStr;
            }

            // OAI-PMH requires from and until to have the same granularity
            if ($fromGranularity !== null && $untilGranularity !== null && $fromGranularity !== $untilGranularity) {
                return $this->errorResponse(
                    'badArgument',
                    'The from and until parameters must have the same granularity (both YYYY-MM-DD or both YYYY-MM-DDThh:mm:ssZ)',
                    $verb,
                    $requestAttrs,
                );
            }

            if ($from !== null && $until !== null && $from->greaterThan($until)) {
                return $this->errorResponse('badArgument', 'The from date must be less than or equal to the until date', $verb, $requestAttrs);
            }

            if ($setSpec !== null) {
                if (! $this->setService->isValidSetSpec($setSpec)) {
                    return $this->errorResponse('badArgument', "Invalid set specification: {$setSpec}", $verb, $requestAttrs);
                }
                $requestAttrs['set'] = $setSpec;
            }
        }

        if (($format = DcatApFormat::tryFrom($metadataPrefix)) !== null) {
            return $this->dcat->listItems($format, $verb, $headersOnly, $setSpec, $from, $until, $cursor, $pageSize, $requestAttrs,
                is_string($resumptionToken) ? $token->harvest : null, is_string($resumptionToken),
                is_string($resumptionToken) ? (int) $token->harvest_position : 0);
        }

        // Build query for published resources (join replaces whereHas to avoid redundant EXISTS)
        $query = Resource::query()
            ->whereNotNull('doi')
            ->select('resources.*')
            ->join('landing_pages', 'landing_pages.resource_id', '=', 'resources.id')
            ->where('landing_pages.is_published', true)
            ->when($setSpec !== null, fn (Builder $q) => $this->setService->applySetFilter($q, $setSpec))
            ->when($from !== null, fn (Builder $q) => $q->whereRaw('(CASE WHEN landing_pages.published_at > resources.updated_at THEN landing_pages.published_at ELSE resources.updated_at END) >= ?', [$from]))
            ->when($until !== null, fn (Builder $q) => $q->whereRaw('(CASE WHEN landing_pages.published_at > resources.updated_at THEN landing_pages.published_at ELSE resources.updated_at END) <= ?', [$until]))
            ->orderByRaw('CASE WHEN landing_pages.published_at > resources.updated_at THEN landing_pages.published_at ELSE resources.updated_at END')
            ->orderBy('resources.id');

        if ($this->isIsoMetadataPrefix($metadataPrefix)) {
            $this->isoProfile->applyToResourceQuery($query);
        }

        // Also count deleted records matching the filters
        $deletedQuery = OaiPmhDeletedRecord::query()
            ->when($from !== null, fn ($q) => $q->where('datestamp', '>=', $from))
            ->when($until !== null, fn ($q) => $q->where('datestamp', '<=', $until));

        if ($setSpec !== null) {
            $this->setService->applyStoredSetFilter($deletedQuery, $setSpec);
        }

        if ($this->isIsoMetadataPrefix($metadataPrefix)) {
            $this->isoProfile->applyToDeletedRecordQuery($deletedQuery);
        }

        // Legacy tokens resume against the current results. New requests freeze
        // identities so set exits, deletions and updates cannot shift later pages.
        if (! is_string($resumptionToken) || $token->harvest_id !== null) {
            return $this->listSnapshotItems(
                $query, $deletedQuery, $verb, $headersOnly, $metadataPrefix, $setSpec,
                $from, $until, $cursor, $pageSize, $requestAttrs,
                is_string($resumptionToken) ? $token->harvest : null,
                is_string($resumptionToken),
                is_string($resumptionToken) ? (int) $token->harvest_position : 0,
            );
        }

        $deletedCount = $deletedQuery->count();

        $completeListSize = $token->complete_list_size;

        if ($completeListSize === 0) {
            return $this->errorResponse('noRecordsMatch', 'No records match the given criteria', $verb, $requestAttrs);
        }

        $builder = $this->xmlBuilder->createEnvelope($verb, $requestAttrs);
        $container = $headersOnly ? $builder->beginListIdentifiers() : $builder->beginListRecords();

        $emitted = 0;

        // Deleted records occupy the first $deletedCount positions in the virtual list.
        // If the cursor falls within that range, emit deleted records for this page.
        if ($cursor < $deletedCount) {
            $deletedRecords = $deletedQuery
                ->orderBy('datestamp')
                ->orderBy('id')
                ->skip($cursor)
                ->take($pageSize)
                ->get();

            foreach ($deletedRecords as $deleted) {
                if ($headersOnly) {
                    $builder->addHeader(
                        $container,
                        $deleted->oai_identifier,
                        $deleted->datestamp->utc()->format('Y-m-d\TH:i:s\Z'),
                        $this->setService->getSetsForStoredRecord($deleted),
                        deleted: true,
                    );
                } else {
                    $builder->addDeletedRecord(
                        $container,
                        $deleted->oai_identifier,
                        $deleted->datestamp->utc()->format('Y-m-d\TH:i:s\Z'),
                        $this->setService->getSetsForStoredRecord($deleted),
                    );
                }
                $emitted++;
            }
        }

        // Fill remaining page space with live records
        $remainingSlots = $pageSize - $emitted;
        if ($remainingSlots > 0) {
            $resourceOffset = max(0, $cursor - $deletedCount);

            $resources = $query
                ->skip($resourceOffset)
                ->take($remainingSlots)
                ->get();

            if (! $headersOnly) {
                $resources->loadMissing(['landingPage', 'subjects', ...$this->getRelationsForMetadata($metadataPrefix)]);
            } else {
                $resources->loadMissing(['landingPage', 'resourceType', 'subjects']);
            }

            foreach ($resources as $resource) {
                $oaiId = $this->buildOaiIdentifier($resource->doi);
                $datestamp = $this->effectiveDatestamp($resource);
                $sets = $this->setService->getSetsForResource($resource);

                if ($headersOnly) {
                    $builder->addHeader($container, $oaiId, $datestamp, $sets);
                } else {
                    $metadataXml = $this->buildMetadataXml($resource, $metadataPrefix);
                    $builder->addRecord($container, $oaiId, $datestamp, $sets, $metadataXml);
                }
                $emitted++;
            }
        }

        // The legacy token's count can include records that no longer match the filters.
        if ($emitted === 0) {
            return $this->errorResponse('badResumptionToken', 'No records remain at the stored cursor. Restart the list request.', $verb, $requestAttrs);
        }

        $nextCursor = $cursor + $emitted;

        if ($nextCursor < $completeListSize) {
            $newToken = $this->tokenService->create(
                $verb,
                $metadataPrefix,
                $setSpec,
                $from,
                $until,
                $nextCursor,
                $completeListSize,
            );

            $builder->addResumptionToken(
                $container,
                $newToken->token,
                $completeListSize,
                $cursor,
                $newToken->expires_at->utc()->format('Y-m-d\TH:i:s\Z'),
            );
        } elseif ($resumptionToken !== null) {
            // Last page with a resumption token: emit empty token to signal end
            $builder->addResumptionToken($container, null, $completeListSize, $cursor);
        }

        return $builder->toXml();
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  Builder<OaiPmhDeletedRecord>  $deletedQuery
     * @param  array<string, string>  $requestAttrs
     */
    private function listSnapshotItems(
        Builder $query,
        Builder $deletedQuery,
        string $verb,
        bool $headersOnly,
        string $metadataPrefix,
        ?string $setSpec,
        ?Carbon $from,
        ?Carbon $until,
        int $cursor,
        int $pageSize,
        array $requestAttrs,
        ?OaiPmhHarvest $harvest,
        bool $resuming,
        int $position,
    ): string {
        $harvest ??= $this->harvestService->create($query, $deletedQuery);
        $completeListSize = $harvest->item_count;
        if ($completeListSize === 0) {
            $harvest->delete();

            return $this->errorResponse('noRecordsMatch', 'No records match the given criteria', $verb, $requestAttrs);
        }

        $builder = $this->xmlBuilder->createEnvelope($verb, $requestAttrs);
        $container = $headersOnly ? $builder->beginListIdentifiers() : $builder->beginListRecords();
        $nextPosition = $position;
        $emitted = 0;

        // Keep page boundaries fixed so a retry always includes unchanged records.
        // The snapshot position can exceed the public cursor when items disappear.
        $page = $this->harvestService->page($harvest, $nextPosition, $pageSize);
        $nextPosition += count($page);
        $resourceIds = array_column(array_filter($page, fn (array $item): bool => $item['kind'] === 'resource'), 'id');
        $deletedIds = array_column(array_filter($page, fn (array $item): bool => $item['kind'] === 'deleted'), 'id');
        $resources = (clone $query)->whereKey($resourceIds)->get()->keyBy('id');
        $deletedRecords = (clone $deletedQuery)->whereKey($deletedIds)->get()->keyBy('id');
        $resources->loadMissing($headersOnly
            ? ['landingPage', 'resourceType', 'subjects']
            : ['landingPage', 'subjects', ...$this->getRelationsForMetadata($metadataPrefix)]);

        // A DOI edit can retire the inventory after resolving the token or
        // reading its positions. Check again after loading live resource data.
        if (! OaiPmhHarvest::whereKey($harvest->id)->where('expires_at', '>', now())->exists()) {
            return $this->errorResponse(
                $resuming ? 'badResumptionToken' : 'noRecordsMatch',
                'Resource identities changed during harvesting; restart the list request', $verb, $requestAttrs,
            );
        }

        foreach ($page as $item) {
            if ($item['kind'] === 'deleted') {
                $deleted = $deletedRecords->get($item['id']);
                if ($deleted === null) {
                    continue;
                }
                $identifier = $deleted->oai_identifier;
                $datestamp = $deleted->datestamp->utc()->format('Y-m-d\TH:i:s\Z');
                $sets = $this->setService->getSetsForStoredRecord($deleted);
                if ($headersOnly) {
                    $builder->addHeader($container, $identifier, $datestamp, $sets, deleted: true);
                } else {
                    $builder->addDeletedRecord($container, $identifier, $datestamp, $sets);
                }
            } else {
                $resource = $resources->get($item['id']);
                if ($resource === null) {
                    continue;
                }
                $identifier = $this->buildOaiIdentifier($resource->doi);
                $datestamp = $this->effectiveDatestamp($resource);
                $sets = $this->setService->getSetsForResource($resource);
                if ($headersOnly) {
                    $builder->addHeader($container, $identifier, $datestamp, $sets);
                } else {
                    $builder->addRecord($container, $identifier, $datestamp, $sets, $this->buildMetadataXml($resource, $metadataPrefix));
                }
            }
            $emitted++;
        }

        if ($emitted === 0) {
            if (! $resuming) {
                $harvest->delete();
            }

            return $this->errorResponse(
                $resuming ? 'badResumptionToken' : 'noRecordsMatch',
                'This page changed during harvesting; restart the list request', $verb, $requestAttrs,
            );
        }

        if ($nextPosition < $completeListSize) {
            $newToken = $this->tokenService->create(
                $verb, $metadataPrefix, $setSpec, $from, $until, $cursor + $emitted, $completeListSize, $harvest, $nextPosition,
            );
            $builder->addResumptionToken(
                $container, $newToken->token, $completeListSize, $cursor,
                $newToken->expires_at->utc()->format('Y-m-d\TH:i:s\Z'),
            );
        } elseif ($resuming) {
            $builder->addResumptionToken($container, null, $completeListSize, $cursor);
        } else {
            // A single-page response has no token that could reuse this inventory.
            $harvest->delete();
        }

        return $builder->toXml();
    }

    /**
     * Validate arguments for a given verb.
     *
     * Merges query string and POST body parameters to ensure consistent
     * validation regardless of HTTP method (OAI-PMH supports both GET and POST).
     */
    private function validateArguments(Request $request, string $verb): ?string
    {
        $allParams = array_keys($request->all());
        $legalArgs = self::VERB_ARGUMENTS[$verb] ?? [];
        $requiredArgs = self::REQUIRED_ARGUMENTS[$verb] ?? [];

        // Check for illegal arguments
        foreach ($allParams as $param) {
            if ($param === 'verb') {
                continue;
            }
            if (! in_array($param, $legalArgs, true)) {
                return $this->errorResponse(
                    'badArgument',
                    "Illegal argument '{$param}' for verb '{$verb}'",
                    $verb,
                );
            }
        }

        // If resumptionToken is present, it must be the exclusive argument
        if ($request->has('resumptionToken') && in_array('resumptionToken', $legalArgs, true)) {
            $otherArgs = array_filter($allParams, fn (string $p) => $p !== 'verb' && $p !== 'resumptionToken');
            if ($otherArgs !== []) {
                return $this->errorResponse(
                    'badArgument',
                    'resumptionToken is an exclusive argument and cannot be combined with other arguments',
                    $verb,
                );
            }

            // When resumptionToken is present, skip required argument checks
            return null;
        }

        // Check for required arguments
        foreach ($requiredArgs as $required) {
            if (! $request->has($required) || $request->input($required) === '') {
                return $this->errorResponse(
                    'badArgument',
                    "Missing required argument '{$required}' for verb '{$verb}'",
                    $verb,
                );
            }
        }

        return null;
    }

    /**
     * Build a base query for harvestable (published) resources.
     *
     * @return Builder<Resource>
     */
    private function buildHarvestableQuery(): Builder
    {
        return Resource::query()
            ->whereHas('landingPage', fn (Builder $q) => $q->where('is_published', true))
            ->whereNotNull('doi');
    }

    /**
     * Find a published resource by DOI.
     *
     * Eager-loads only the relations needed for the requested metadata format.
     */
    private function findPublishedResource(string $doi, string $metadataPrefix = 'oai_datacite'): ?Resource
    {
        $resource = $this->buildHarvestableQuery()
            ->where('doi', $doi)
            ->first();

        $resource?->loadMissing(['landingPage', 'subjects', ...$this->getRelationsForMetadata($metadataPrefix)]);

        return $resource;
    }

    /**
     * Build the OAI identifier from a DOI.
     */
    private function buildOaiIdentifier(?string $doi): string
    {
        return config('oaipmh.identifier_prefix').':'.($doi ?? 'unknown');
    }

    /**
     * Compute the effective OAI-PMH datestamp for a resource.
     *
     * Uses the greater of resources.updated_at and landing_pages.published_at
     * so that the datestamp reflects whichever event happened more recently.
     */
    private function effectiveDatestamp(Resource $resource): string
    {
        $updated = $resource->updated_at ?? now();
        $published = $resource->landingPage?->published_at;

        $effective = ($published !== null && $published->greaterThan($updated))
            ? $published
            : $updated;

        return $effective->utc()->format('Y-m-d\TH:i:s\Z');
    }

    /**
     * Extract DOI from an OAI identifier.
     *
     * Format: "oai:ernie.gfz.de:{doi}"
     */
    private function extractDoiFromIdentifier(string $identifier): ?string
    {
        $prefix = config('oaipmh.identifier_prefix').':';

        if (! str_starts_with($identifier, $prefix)) {
            return null;
        }

        $doi = substr($identifier, strlen($prefix));

        return $doi !== '' ? $doi : null;
    }

    /**
     * Build the metadata XML for a resource in the given format.
     */
    private function buildMetadataXml(Resource $resource, string $metadataPrefix): string
    {
        return match ($metadataPrefix) {
            'oai_dc' => $this->buildDublinCoreXml($resource),
            'oai_datacite' => $this->buildDataCiteXml($resource),
            'iso19115_3' => $this->isoExporter->export($resource),
            default => '',
        };
    }

    /**
     * Build Dublin Core XML for a resource.
     */
    private function buildDublinCoreXml(Resource $resource): string
    {
        $dcElements = $this->dcMapper->map($resource);

        return $this->xmlBuilder->buildDublinCoreXml($dcElements);
    }

    /**
     * Build DataCite XML for a resource (reuses the existing DataCiteXmlExporter).
     */
    private function buildDataCiteXml(Resource $resource): string
    {
        return $this->dataCiteExporter->export($resource);
    }

    /**
     * Get the relations that should be loaded for metadata rendering.
     *
     * @return list<string>
     */
    private function getRelationsForMetadata(string $metadataPrefix): array
    {
        return match ($metadataPrefix) {
            'oai_dc' => [
                'resourceType',
                'language',
                'publisher',
                'titles',
                'creators.creatorable',
                'contributors.contributorable',
                'descriptions.descriptionType',
                'subjects',
                'rights',
                'formats',
                'relatedIdentifiers',
                'geoLocations',
            ],
            'oai_datacite' => [
                'resourceType',
                'language',
                'publisher',
                'titles.titleType',
                'creators.creatorable',
                'creators.affiliations',
                'contributors.contributorable',
                'contributors.contributorTypes',
                'contributors.affiliations',
                'descriptions.descriptionType',
                'dates.dateType',
                'subjects',
                'geoLocations',
                'rights',
                'relatedIdentifiers.identifierType',
                'relatedIdentifiers.relationType',
                'fundingReferences.funderIdentifierType',
                'alternateIdentifiers',
                'sizes',
                'formats',
                'igsnMetadata',
                'instruments',
            ],
            'iso19115_3' => $this->isoProfile->requiredRelations(),
            default => ['resourceType'],
        };
    }

    /**
     * Check if a metadata prefix is supported.
     */
    private function isValidMetadataPrefix(string $prefix): bool
    {
        return array_key_exists($prefix, $this->metadataFormats());
    }

    private function isIsoMetadataPrefix(string $prefix): bool
    {
        return $prefix === 'iso19115_3';
    }

    /**
     * Metadata formats currently exposed by the repository.
     *
     * @return array<string, array{schema: string, namespace: string}>
     */
    private function metadataFormats(): array
    {
        return app(OaiPmhMetadataFormatRegistry::class)->formats();
    }

    private function unknownIdentifierResponse(string $verb, string $identifier): string
    {
        return $this->errorResponse(
            'idDoesNotExist',
            'The identifier does not exist in this repository',
            $verb,
            ['identifier' => $identifier],
        );
    }

    private function cannotDisseminateForIdentifier(string $metadataPrefix, string $identifier): string
    {
        return $this->errorResponse(
            'cannotDisseminateFormat',
            "The metadata format '{$metadataPrefix}' is not available for this identifier",
            'GetRecord',
            [
                'identifier' => $identifier,
                'metadataPrefix' => $metadataPrefix,
            ],
        );
    }

    /**
     * Parse an OAI-PMH date string (YYYY-MM-DD or YYYY-MM-DDThh:mm:ssZ).
     *
     * Returns [Carbon, granularity] or [null, null] if the format is invalid
     * or the date does not exist.
     * When $isUntil is true and the granularity is date-only, the time is set
     * to end-of-day (23:59:59) to make the range inclusive per OAI-PMH spec.
     *
     * @return array{0: Carbon|null, 1: string|null}
     */
    private function parseOaiDate(string $dateStr, bool $isUntil = false): array
    {
        // Carbon throws for some impossible dates (2026-13-45) and silently moves
        // others to a different day (2026-02-30), so check the calendar first.
        if (! preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $dateStr, $parts)
            || ! checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1])) {
            return [null, null];
        }

        // Full datetime: YYYY-MM-DDThh:mm:ssZ
        if (preg_match('/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/', $dateStr)) {
            return [Carbon::parse($dateStr)->utc(), 'datetime'];
        }

        // Date only: YYYY-MM-DD
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateStr)) {
            $date = Carbon::parse($dateStr)->utc();

            return [$isUntil ? $date->endOfDay() : $date->startOfDay(), 'date'];
        }

        return [null, null];
    }
}
