<?php

declare(strict_types=1);

namespace App\Services\Xml\Sections;

use App\Services\Citations\RelatedIdentifierCitationLabelService;
use App\Services\InstrumentNameResolutionService;
use App\Services\InstrumentReferenceClassifierService;
use App\Services\Xml\OriginalDataCiteRelatedIdentifierExtractionService;
use Saloon\XmlWrangler\XmlReader;

/**
 * Parses `<relatedIdentifiers>/<relatedIdentifier>` from a DataCite XML
 * document and separates legacy Handles and explicitly typed or locally known
 * instrument DOIs with relationType="IsCollectedBy" into the editor's
 * "Used Instruments" form section.
 *
 * @phpstan-import-type NotImportedRelatedIdentifier from OriginalDataCiteRelatedIdentifierExtractionService
 */
final readonly class RelatedWorkAndInstrumentSectionParser
{
    public function __construct(
        private OriginalDataCiteRelatedIdentifierExtractionService $relatedIdentifierExtractor,
        private RelatedIdentifierCitationLabelService $citationLabelService,
        private InstrumentNameResolutionService $instrumentResolver,
        private InstrumentReferenceClassifierService $instrumentClassifier,
    ) {}

    /**
     * @return array{
     *     relatedWorks: array<int, array{identifier: string, identifier_type: string, relation_type: string, relation_type_information: string|null, citation_label: string|null, citation_proof?: string|null, position: int}>,
     *     instruments: array<int, array{pid: string, pidType: string, name: string}>,
     *     notImported: list<NotImportedRelatedIdentifier>,
     * }
     */
    public function parse(XmlReader $reader, string $filename): array
    {
        ['relatedIdentifiers' => $relatedIdentifiers, 'notImported' => $notImported] =
            $this->relatedIdentifierExtractor->extractFromReader($reader, $filename);

        $relatedWorks = [];
        $instruments = [];
        $citationResolutionDeadline = microtime(true) + RelatedIdentifierCitationLabelService::DEFAULT_AGGREGATE_TIMEOUT_SECONDS;

        $instrumentReferences = $this->instrumentClassifier->classify($relatedIdentifiers);
        foreach ($relatedIdentifiers as $index => $relatedIdentifier) {
            $identifier = $relatedIdentifier['relatedIdentifier'];
            $identifierType = $relatedIdentifier['relatedIdentifierType'];
            $relationType = $relatedIdentifier['relationType'];

            if ($instrumentReferences[$index]) {
                $instruments[] = [
                    'pid' => $identifier,
                    'pidType' => $identifierType,
                    'name' => $identifier,
                ];

                continue;
            }

            $citation = $this->citationLabelService->lookupBestEffort($identifier, $identifierType, $citationResolutionDeadline);
            $relatedWorks[] = [
                'identifier' => $identifier,
                'identifier_type' => $identifierType,
                'relation_type' => $relationType,
                'relation_type_information' => $relatedIdentifier['relationTypeInformation'] ?? null,
                'citation_label' => $citation?->text,
                ...($citation?->parts !== null ? ['citation_proof' => $citation->proof()] : []),
                'position' => count($relatedWorks),
            ];
        }

        return [
            'relatedWorks' => $relatedWorks,
            'instruments' => $this->instrumentResolver->resolve($instruments),
            'notImported' => $notImported,
        ];
    }
}
