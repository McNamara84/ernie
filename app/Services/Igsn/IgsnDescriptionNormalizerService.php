<?php

declare(strict_types=1);

namespace App\Services\Igsn;

/**
 * Normalizes IGSN description payloads without changing their order.
 *
 * @phpstan-type DescriptionGroups list<array{entries: list<array{value: string, scheme: string|null}>}>
 */
class IgsnDescriptionNormalizerService
{
    /**
     * @param  array<mixed>  $groups
     * @return DescriptionGroups
     */
    public function normalizeGroups(array $groups, bool $allowCsvAlias = false): array
    {
        $normalized = [];

        foreach ($groups as $group) {
            if (! is_array($group)) {
                continue;
            }

            $entries = $this->groupEntries($group, $allowCsvAlias);
            if ($entries === null) {
                continue;
            }

            $normalizedEntries = $this->normalizeEntries($entries);
            if ($normalizedEntries !== []) {
                $normalized[] = ['entries' => $normalizedEntries];
            }
        }

        return $normalized;
    }

    /**
     * Normalize the description JSON variants found in legacy CSV exports.
     *
     * @return DescriptionGroups
     */
    public function normalizeCsvPayload(mixed $payload): array
    {
        return is_array($payload) ? $this->normalizePayload($payload, allowCsvAlias: false) ?? [] : [];
    }

    /**
     * @param  array<mixed>  $payload
     * @return DescriptionGroups|null Null means the JSON has an unsupported structure.
     */
    public function normalizeImportedJson(array $payload): ?array
    {
        return $this->normalizePayload($payload, allowCsvAlias: true);
    }

    /** @return list<string> */
    public function splitCsvText(string $text): array
    {
        $values = [];
        foreach (preg_split('~(?<!\\\\);~', $text) ?: [] as $part) {
            $value = $this->normalizeText(str_replace('\;', ';', $part));
            if ($value !== null) {
                $values[] = $value;
            }
        }

        return $values;
    }

    /**
     * @param  array<mixed>  $payload
     * @return DescriptionGroups|null
     */
    private function normalizePayload(array $payload, bool $allowCsvAlias): ?array
    {
        if (isset($payload['description_groups']) && is_array($payload['description_groups'])) {
            return $this->normalizeGroups($payload['description_groups'], $allowCsvAlias);
        }

        $entries = $payload['descriptions'] ?? ($allowCsvAlias ? $payload['decriptions'] ?? null : null);
        if (is_array($entries)) {
            return $this->normalizeGroups([['entries' => $entries]]);
        }

        if (! array_is_list($payload)) {
            return null;
        }

        $groups = $this->normalizeGroups($payload, $allowCsvAlias);
        if ($groups !== [] || $payload === []) {
            return $groups;
        }

        $entries = $this->normalizeEntries($payload);
        if ($entries !== []) {
            return [['entries' => $entries]];
        }

        $hasDescriptionObjects = array_any($payload, fn (mixed $item): bool => is_array($item)
            && ($this->groupEntries($item, $allowCsvAlias) !== null || array_key_exists('value', $item) || array_key_exists('description', $item)));

        return $hasDescriptionObjects ? [] : null;
    }

    /**
     * @param  array<mixed>  $group
     * @return array<mixed>|null
     */
    private function groupEntries(array $group, bool $allowCsvAlias): ?array
    {
        $entries = $group['entries'] ?? $group['descriptions'] ?? ($allowCsvAlias ? $group['decriptions'] ?? null : null);

        return is_array($entries) ? $entries : null;
    }

    /**
     * Produce the transitional flat representation used by older deployments.
     *
     * @param  DescriptionGroups  $groups
     * @return list<string>
     */
    public function legacyValues(array $groups): array
    {
        $values = [];
        $seen = [];

        foreach ($groups as $group) {
            foreach ($group['entries'] as $entry) {
                $key = mb_strtolower($entry['value']);
                if (! isset($seen[$key])) {
                    $seen[$key] = true;
                    $values[] = $entry['value'];
                }
            }
        }

        return $values;
    }

    /**
     * @param  array<mixed>  $entries
     * @return list<array{value: string, scheme: string|null}>
     */
    private function normalizeEntries(array $entries): array
    {
        $normalized = [];

        foreach ($entries as $entry) {
            if (! is_array($entry)) {
                continue;
            }

            $value = $this->normalizeText($entry['value'] ?? $entry['description'] ?? null);
            if ($value === null) {
                continue;
            }

            $normalized[] = [
                'value' => $value,
                'scheme' => $this->normalizeText($entry['scheme'] ?? $entry['descriptionScheme'] ?? null),
            ];
        }

        return $normalized;
    }

    private function normalizeText(mixed $value): ?string
    {
        if (! is_string($value)) {
            return null;
        }

        $value = trim($value);

        return $value !== '' && strcasecmp($value, 'N/A') !== 0 ? $value : null;
    }
}
