<?php

declare(strict_types=1);

namespace App\Services\Xml;

use App\Services\RelatedIdentifierTypeResolverService;
use App\Support\Xml\XmlElementHelpers;
use Illuminate\Support\Facades\Log;
use Saloon\XmlWrangler\XmlReader;

/**
 * Extracts related identifiers from DataCite XML documents.
 *
 * An entry without a recognised identifier type is kept with an empty type, so
 * that a curator can choose it. Entries that cannot be kept are reported.
 *
 * @phpstan-type NotImportedRelatedIdentifier array{entry: int, identifier: string, reason: string}
 */
final readonly class OriginalDataCiteRelatedIdentifierExtractionService
{
    public function __construct(
        private RelatedIdentifierTypeResolverService $typeResolver,
        private OriginalDataCiteXmlDecoderService $xmlDecoder,
    ) {}

    public function decode(mixed $value): ?string
    {
        return $this->xmlDecoder->decode($value);
    }

    /**
     * @return list<array<string, string>>
     */
    public function extract(string $xml, ?string $context = null): array
    {
        try {
            return $this->extractFromReader(XmlReader::fromString($xml), $context)['relatedIdentifiers'];
        } catch (\Throwable $exception) {
            Log::warning('Could not parse XML related identifiers.', [
                'context' => $context,
                'error' => $exception->getMessage(),
            ]);

            return [];
        }
    }

    /**
     * @return array{relatedIdentifiers: list<array<string, string>>, notImported: list<NotImportedRelatedIdentifier>}
     */
    public function extractFromReader(XmlReader $reader, ?string $context = null): array
    {
        try {
            $elements = $reader
                ->xpathElement('//*[local-name()="resource"]/*[local-name()="relatedIdentifiers"]/*[local-name()="relatedIdentifier"]')
                ->get();
        } catch (\Throwable $exception) {
            Log::warning('Could not read XML related identifiers.', [
                'context' => $context,
                'error' => $exception->getMessage(),
            ]);

            return ['relatedIdentifiers' => [], 'notImported' => []];
        }

        $relatedIdentifiers = [];
        $notImported = [];

        foreach (array_values($elements) as $index => $element) {
            $identifier = trim((string) (XmlElementHelpers::stringValue($element) ?? ''));
            $identifierTypeRaw = $element->getAttribute('relatedIdentifierType');
            $relationTypeRaw = $element->getAttribute('relationType');
            $identifierType = $this->typeResolver->resolveIdentifierType($identifierTypeRaw);
            $relationType = $this->typeResolver->resolveRelationType($relationTypeRaw);

            if ($identifier === '' || $relationType === null) {
                Log::warning('Skipping invalid XML related identifier.', [
                    'context' => $context,
                    'index' => $index,
                    'identifier' => $identifier,
                    'relatedIdentifierType' => $identifierTypeRaw,
                    'relationType' => $relationTypeRaw,
                ]);
                $notImported[] = [
                    'entry' => $index + 1,
                    'identifier' => $identifier,
                    'reason' => $this->notImportedReason($identifier, $relationTypeRaw),
                ];

                continue;
            }

            $relatedIdentifier = [
                'relatedIdentifier' => $identifier,
                'relatedIdentifierType' => $identifierType ?? '',
                'relationType' => $relationType,
            ];

            $this->copyAttribute($relatedIdentifier, 'resourceTypeGeneral', $element->getAttribute('resourceTypeGeneral'));
            $this->copyAttribute($relatedIdentifier, 'relationTypeInformation', $element->getAttribute('relationTypeInformation'));
            $this->copyAttribute($relatedIdentifier, 'relatedMetadataScheme', $element->getAttribute('relatedMetadataScheme'));
            $this->copyAttribute($relatedIdentifier, 'schemeUri', $element->getAttribute('schemeURI'));
            $this->copyAttribute($relatedIdentifier, 'schemeType', $element->getAttribute('schemeType'));

            $relatedIdentifiers[] = $relatedIdentifier;
        }

        return ['relatedIdentifiers' => $relatedIdentifiers, 'notImported' => $notImported];
    }

    private function notImportedReason(string $identifier, mixed $relationType): string
    {
        if ($identifier === '') {
            return 'The identifier is empty.';
        }

        return is_string($relationType) && trim($relationType) !== ''
            ? 'The relation type "'.trim($relationType).'" is not supported.'
            : 'The relation type is missing.';
    }

    /**
     * @param  array<string, string>  $relatedIdentifier
     */
    private function copyAttribute(array &$relatedIdentifier, string $key, mixed $value): void
    {
        if (! is_string($value) || trim($value) === '') {
            return;
        }

        $relatedIdentifier[$key] = trim($value);
    }
}
