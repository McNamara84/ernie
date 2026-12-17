<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use stdClass;

/**
 * Normalizes IGSN description payloads without changing their order.
 *
 * @phpstan-type DescriptionEntry array{value: string, scheme: string|null}
 * @phpstan-type DescriptionGroups list<array{entries: list<DescriptionEntry>}>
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
        if (! is_array($payload)) {
            return [];
        }

        if (isset($payload['description_groups']) && is_array($payload['description_groups'])) {
            return $this->normalizeGroups($payload['description_groups']);
        }

        if (isset($payload['descriptions']) && is_array($payload['descriptions'])) {
            return $this->normalizeGroups([['entries' => $payload['descriptions']]]);
        }

        if (! array_is_list($payload)) {
            return [];
        }

        $groups = $this->normalizeGroups($payload);
        if ($groups !== []) {
            return $groups;
        }

        $entries = $this->normalizeEntries($payload);

        return $entries === [] ? [] : [['entries' => $entries]];
    }

    /**
     * @param  array<mixed>|stdClass  $payload
     * @return DescriptionGroups|null Null means invalid structure, while an empty list is valid.
     */
    public function normalizeImportedJson(array|stdClass $payload): ?array
    {
        if ($payload instanceof stdClass && isset($payload->description_groups)) {
            return $this->normalizeImportedGroups($payload->description_groups);
        }

        if (is_array($payload) && array_any($payload, static fn (mixed $item): bool => $item instanceof stdClass
            && (property_exists($item, 'entries') || property_exists($item, 'descriptions') || property_exists($item, 'decriptions')))) {
            return $this->normalizeImportedGroups($payload);
        }

        $entries = $payload instanceof stdClass ? ($payload->descriptions ?? $payload->decriptions ?? null) : $payload;
        $entries = $this->normalizeImportedEntries($entries);
        if ($entries === null || $entries === []) {
            return $entries;
        }

        return [['entries' => $entries]];
    }

    /** @return list<string> */
    public function splitCsvText(string $text, bool $skipEmptyPairs = false): array
    {
        $values = [];
        foreach (preg_split('~(?<!\\\\);~', $text) ?: [] as $part) {
            $value = $this->normalizeText(str_replace('\;', ';', $part));
            if ($value === null) {
                continue;
            }
            if ($skipEmptyPairs && str_contains($value, ':') && $this->normalizeText(explode(':', $value, 2)[1]) === null) {
                continue;
            }
            $values[] = $value;
        }

        return $values;
    }

    /**
     * Keep keys with missing values for identifying the DIVE summary before
     * dropping those entries. Repeated keys and their order are significant.
     *
     * @return array{keys: list<string>, entries: list<DescriptionEntry>, invalid: bool}
     */
    public function parseSection(string $text): array
    {
        $keys = [];
        $entries = [];
        $invalid = false;
        foreach ($this->splitCsvText($text) as $part) {
            $pair = explode(':', $part, 2);
            $key = $this->normalizeText($pair[0]);
            if ($key === null || ! isset($pair[1])) {
                $invalid = true;

                continue;
            }
            $keys[] = $key;
            $value = $this->normalizeText($pair[1]);
            if ($value !== null) {
                $entries[] = ['value' => $value, 'scheme' => $key];
            }
        }

        return ['keys' => $keys, 'entries' => $entries, 'invalid' => $invalid];
    }

    /** @return DescriptionGroups|null */
    private function normalizeImportedGroups(mixed $groups): ?array
    {
        if (! is_array($groups)) {
            return null;
        }

        $normalized = [];
        foreach ($groups as $group) {
            if (! $group instanceof stdClass) {
                return null;
            }

            $entries = $this->normalizeImportedEntries($this->groupEntries((array) $group, allowCsvAlias: true));
            if ($entries === null) {
                return null;
            }

            if ($entries !== []) {
                $normalized[] = ['entries' => $entries];
            }
        }

        return $normalized;
    }

    /** @return list<DescriptionEntry>|null */
    private function normalizeImportedEntries(mixed $entries): ?array
    {
        if (! is_array($entries)) {
            return null;
        }

        $validated = [];
        foreach ($entries as $entry) {
            if (! $entry instanceof stdClass || (! property_exists($entry, 'value') && ! property_exists($entry, 'description'))) {
                return null;
            }

            $value = $entry->value ?? $entry->description ?? null;
            $scheme = $entry->scheme ?? $entry->descriptionScheme ?? null;
            if (($value !== null && ! is_string($value)) || ($scheme !== null && ! is_string($scheme))) {
                return null;
            }

            $validated[] = ['value' => $value, 'scheme' => $scheme];
        }

        return $this->normalizeEntries($validated);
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
     * @return list<DescriptionEntry>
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
