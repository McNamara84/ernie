<?php

declare(strict_types=1);

namespace App\Services\Xml;

use App\Services\Imports\Subjects\SubjectImportResult;

/**
 * Result of parsing a DataCite XML upload into the editor session payload.
 *
 * @phpstan-import-type NotImportedRelatedIdentifier from OriginalDataCiteRelatedIdentifierExtractionService
 */
final readonly class DataCiteXmlImportResult
{
    /**
     * @param  array<int, array{title: mixed, titleType: string, language: string|null}>  $titles
     * @param  array<int, string>  $licenses
     * @param  array<int, array<string, mixed>>  $rawRights
     * @param  array<int, array<string, mixed>>  $authors
     * @param  array<int, array<string, mixed>>  $contributors
     * @param  array<int, array<string, mixed>>  $descriptions
     * @param  array<int, array<string, mixed>>  $dates
     * @param  array<int, array<string, mixed>>  $coverages
     * @param  array<int, array<string, mixed>>  $relatedWorks
     * @param  array<int, array<string, mixed>>  $instruments
     * @param  array<int, array<string, mixed>>  $controlledKeywords
     * @param  array<int, string>  $freeKeywords
     * @param  array<int, array<string, mixed>>  $fundingReferences
     * @param  array<int, array<string, string|null>>  $mslLaboratories
     * @param  array<int, array<string, mixed>>  $relatedItems
     * @param  list<array<string, mixed>>  $formats
     * @param  list<array<string, mixed>>  $sizes
     * @param  list<NotImportedRelatedIdentifier>  $relatedIdentifiersNotImported
     */
    public function __construct(
        public ?string $doi,
        public ?string $year,
        public ?string $version,
        public ?string $language,
        public ?string $resourceType,
        public array $titles,
        public array $licenses,
        public array $rawRights,
        public array $authors,
        public array $contributors,
        public array $descriptions,
        public array $dates,
        public array $coverages,
        public array $relatedWorks,
        public array $instruments,
        public array $controlledKeywords,
        public array $freeKeywords,
        public array $fundingReferences,
        public array $mslLaboratories,
        public array $relatedItems,
        public array $formats = [],
        public array $sizes = [],
        public array $relatedIdentifiersNotImported = [],
    ) {}

    /**
     * Tell the curator which related identifiers need attention after the import.
     *
     * @return array{relatedIdentifiersWithoutType: int, relatedIdentifiersNotImported: list<NotImportedRelatedIdentifier>}
     */
    public function relatedIdentifierReport(): array
    {
        return [
            'relatedIdentifiersWithoutType' => count(array_filter(
                $this->relatedWorks,
                static fn (array $relatedWork): bool => $relatedWork['identifier_type'] === '',
            )),
            'relatedIdentifiersNotImported' => $this->relatedIdentifiersNotImported,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function toSessionPayload(): array
    {
        $keywordResult = new SubjectImportResult(
            array_values($this->freeKeywords),
            array_values($this->controlledKeywords),
        );

        return [
            'doi' => $this->doi,
            'year' => $this->year,
            'version' => $this->version,
            'language' => $this->language,
            'resourceType' => $this->resourceType,
            'titles' => $this->titles,
            'licenses' => $this->licenses,
            'rawRights' => $this->rawRights,
            'authors' => $this->authors,
            'contributors' => $this->contributors,
            'descriptions' => $this->descriptions,
            'dates' => $this->dates,
            'coverages' => $this->coverages,
            'relatedWorks' => $this->relatedWorks,
            'instruments' => $this->instruments,
            'controlledKeywords' => $this->controlledKeywords,
            'freeKeywords' => $this->freeKeywords,
            ...$keywordResult->legacyKeywordPayload(),
            'fundingReferences' => $this->fundingReferences,
            'mslLaboratories' => $this->mslLaboratories,
            'relatedItems' => $this->relatedItems,
            'formats' => $this->formats,
            'sizes' => $this->sizes,
        ];
    }
}
