<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use App\Enums\Igsn\IgsnClassificationType;
use App\Enums\Igsn\IgsnMaterial;
use App\Support\IgsnCsvDataCiteMapping;
use InvalidArgumentException;

/**
 * @phpstan-import-type TaxonReference from WfoTaxonLookupService
 * @phpstan-import-type CsvSubject from IgsnCsvDataCiteMapping
 *
 * @phpstan-type NormalizedClassification array{value: string, taxon_reference: TaxonReference|null, classification_type?: value-of<IgsnClassificationType>|null, ambiguous_vocabulary?: true}
 */
class IgsnVocabularyNormalizerService
{
    public function __construct(
        private readonly IgsnClassificationVocabularyService $classifications = new IgsnClassificationVocabularyService,
    ) {}

    public function normalizeMaterial(?string $value): ?string
    {
        if ($value === null || trim($value) === '' || strcasecmp(trim($value), 'N/A') === 0) {
            return null;
        }

        $material = IgsnMaterial::fromImportValue($value);
        if ($material === null) {
            throw new InvalidArgumentException('Unsupported IGSN material: '.trim($value));
        }

        return $material->value;
    }

    public function classificationType(?string $material): ?IgsnClassificationType
    {
        return IgsnMaterial::fromImportValue($material)?->classificationType();
    }

    /**
     * @param  list<string>  $values
     * @return list<string>
     */
    public function normalizeClassifications(?string $material, array $values): array
    {
        $normalized = $this->partitionClassifications($material, $values);
        if ($normalized['rejected'] !== []) {
            $type = $this->classificationType($material);
            if ($type === null) {
                throw new \LogicException('Rejected IGSN classification without a controlled material type.');
            }

            throw new InvalidArgumentException(
                sprintf('Unsupported IGSN %s classification: %s', $type->value, $normalized['rejected'][0]),
            );
        }

        return $normalized['values'];
    }

    /**
     * Legacy DIF documents can contain classifications predating the controlled
     * vocabularies. Keep valid values while reporting unknown raw values to the
     * caller so the rest of the enrichment remains usable.
     *
     * @param  list<string>  $values
     * @return array{values: list<string>, rejected: list<string>}
     */
    public function partitionClassifications(?string $material, array $values): array
    {
        $type = $this->classificationType($material);
        $result = [];
        $rejected = [];
        $seen = [];

        foreach ($values as $value) {
            $trimmed = preg_replace('/\s+/u', ' ', trim($value)) ?? trim($value);
            if ($trimmed === '' || strcasecmp($trimmed, 'N/A') === 0) {
                continue;
            }

            try {
                $canonical = $type === null
                    ? $trimmed
                    : $this->classifications->normalize($type, $trimmed);
            } catch (InvalidArgumentException) {
                $rejected[] = $trimmed;

                continue;
            }

            if ($canonical === null) {
                continue;
            }

            $key = mb_strtolower($canonical);
            if (! isset($seen[$key])) {
                $seen[$key] = true;
                $result[] = $canonical;
            }
        }

        return ['values' => $result, 'rejected' => $rejected];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public function normalizeImportData(array $data, ?WfoTaxonLookupService $taxa = null): array
    {
        // The parser already normalized these rows against its pinned release.
        // CSV cells are strings and cannot supply this structured field.
        if (is_array($data['_normalized_classifications'] ?? null)) {
            return $data;
        }

        $material = $this->normalizeMaterial(is_string($data['material'] ?? null) ? $data['material'] : null);
        $classifications = is_array($data['classification'] ?? null)
            ? array_values(array_filter($data['classification'], 'is_string'))
            : [];

        $normalized = $this->normalizeClassificationsForImport($material, $classifications, $taxa);

        $data['material'] = $material;
        $data['classification'] = array_column($normalized, 'value');
        $data['_normalized_classifications'] = $normalized;

        return $data;
    }

    /**
     * Build DataCite subjects from the original CSV tokens before normalizing the local metadata.
     *
     * @param  array<string, mixed>  $data
     * @param  list<string>  $materials
     * @param  list<string>  $classifications
     * @return array<string, mixed>
     */
    public function normalizeDataCiteImportData(array $data, array $materials, array $classifications, WfoTaxonLookupService $taxa): array
    {
        $canonicalMaterials = [];
        $classificationTypes = [];
        $notApplicable = null;
        /** @var list<CsvSubject> $subjects */
        $subjects = [];

        foreach ($materials as $raw) {
            $material = $this->normalizeMaterial($raw);
            if ($material === null) {
                continue;
            }
            if ($material === IgsnMaterial::NOT_APPLICABLE->value) {
                $notApplicable = $material;

                continue;
            }

            $canonicalMaterials[] = $material;
            $type = $this->classificationType($material);
            if ($type !== null) {
                $classificationTypes[$material] = $type;
            }

            $subjects[] = preg_match('~^https?://vocabulary\.odm2\.org/medium/~i', $raw) === 1
                ? ['subject' => $material, 'lang' => 'en', 'valueUri' => $raw]
                : ['subject' => $raw, 'lang' => 'en'];
        }

        $classifications = array_values(array_filter($classifications, static fn (string $value): bool => ! IgsnCsvDataCiteMapping::isMissing($value)));
        foreach ($classifications as $classification) {
            $subjects[] = ['subject' => $classification, 'lang' => 'en'];
        }

        $canonicalMaterials = array_values(array_unique($canonicalMaterials));
        $normalized = $this->normalizeCsvClassifications($classifications, $classificationTypes, $taxa);
        $data['material'] = count($canonicalMaterials) > 1 ? null : ($canonicalMaterials[0] ?? $notApplicable);
        $data['classification'] = array_column($normalized, 'value');
        $data['_normalized_classifications'] = $normalized;
        $data['_datacite_csv_metadata'] = ['subjects' => collect($subjects)->uniqueStrict()->values()->all()];

        return $data;
    }

    /**
     * @param  list<string>  $classifications
     * @param  array<string, IgsnClassificationType>  $types
     * @return list<NormalizedClassification>
     */
    private function normalizeCsvClassifications(array $classifications, array $types, WfoTaxonLookupService $taxa): array
    {
        if (count($types) <= 1) {
            $material = array_key_first($types);
            $type = $material === null ? null : $types[$material]->value;

            return array_map(
                static fn (array $entry): array => $entry + ['classification_type' => $type],
                $this->normalizeClassificationsForImport($material, $classifications, $taxa),
            );
        }

        $normalized = [];
        $usesBiology = in_array(IgsnClassificationType::BIOLOGY, $types, true);
        foreach ($classifications as $classification) {
            $matches = [];
            foreach ($types as $type) {
                $canonical = $this->classifications->find($type, $classification);
                if ($canonical !== null) {
                    $matches[] = ['value' => $canonical, 'taxon_reference' => null, 'classification_type' => $type->value];
                }
            }

            if (count($matches) > 1) {
                $entry = ['value' => $classification, 'taxon_reference' => null, 'classification_type' => null, 'ambiguous_vocabulary' => true];
            } elseif ($matches !== []) {
                $entry = $matches[0];
            } else {
                $taxon = $usesBiology ? $taxa->resolve($classification) : null;
                if ($taxon === null) {
                    throw new InvalidArgumentException(
                        sprintf('Unsupported IGSN classification for %s: %s', implode(', ', array_keys($types)), $classification),
                    );
                }
                $entry = $taxon + ['classification_type' => IgsnClassificationType::BIOLOGY->value];
            }

            $normalized[WfoPlantListService::nameKey($entry['value'])] ??= $entry;
        }

        return array_values($normalized);
    }

    /**
     * @param  list<string>  $classifications
     * @return list<array{value: string, taxon_reference: TaxonReference|null}>
     */
    private function normalizeClassificationsForImport(?string $material, array $classifications, ?WfoTaxonLookupService $taxa): array
    {
        if ($material === IgsnMaterial::BIOLOGY->value) {
            return $this->normalizeBiologyImport($classifications, $taxa ?? new WfoTaxonLookupService);
        }

        return array_map(
            static fn (string $value): array => ['value' => $value, 'taxon_reference' => null],
            $this->normalizeClassifications($material, $classifications),
        );
    }

    /**
     * @param  list<string>  $classifications
     * @return list<array{value: string, taxon_reference: TaxonReference|null}>
     */
    private function normalizeBiologyImport(array $classifications, WfoTaxonLookupService $taxa): array
    {
        $normalized = [];
        foreach ($classifications as $classification) {
            try {
                $value = $this->classifications->normalize(IgsnClassificationType::BIOLOGY, $classification);
                if ($value === null) {
                    continue;
                }
                $entry = ['value' => $value, 'taxon_reference' => null];
            } catch (InvalidArgumentException $exception) {
                $entry = $taxa->resolve($classification) ?? throw $exception;
            }

            $normalized[WfoPlantListService::nameKey($entry['value'])] ??= $entry;
        }

        return array_values($normalized);
    }
}
