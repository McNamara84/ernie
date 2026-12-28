<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use App\Enums\Igsn\IgsnClassificationType;
use JsonException;
use RuntimeException;

class IgsnClassificationVocabularyService
{
    /** @var array<string, array<string, string>> */
    private array $lookups = [];

    public function normalize(IgsnClassificationType $type, string $value): ?string
    {
        $trimmed = self::clean($value);
        if ($trimmed === '' || strcasecmp($trimmed, 'N/A') === 0) {
            return null;
        }

        $canonical = $this->find($type, $trimmed);
        if ($canonical === null) {
            throw new \InvalidArgumentException(
                sprintf('Unsupported IGSN %s classification: %s', $type->value, $trimmed),
            );
        }

        return $canonical;
    }

    public function contains(IgsnClassificationType $type, string $value): bool
    {
        return $this->find($type, $value) !== null;
    }

    public function find(IgsnClassificationType $type, string $value): ?string
    {
        return $this->lookup($type)[self::key($value)] ?? $this->findByLevels($type, $value);
    }

    public function uniqueTypeFor(string $value): ?IgsnClassificationType
    {
        $matches = array_values(array_filter(
            IgsnClassificationType::cases(),
            fn (IgsnClassificationType $type): bool => $this->contains($type, $value),
        ));

        return count($matches) === 1 ? $matches[0] : null;
    }

    /** @return list<string> */
    public function values(IgsnClassificationType $type): array
    {
        return array_values($this->lookup($type));
    }

    /**
     * Some sources write a dash instead of ">" between the levels. Names can contain
     * hyphens themselves, such as "Metamorphic>Calc-Silicate", so compare against the
     * vocabulary instead of replacing characters, and only accept a single match.
     */
    private function findByLevels(IgsnClassificationType $type, string $value): ?string
    {
        $key = self::levelKey($value);
        if (! str_contains($key, '>')) {
            return null;
        }

        $matches = array_values(array_filter(
            $this->lookup($type),
            static fn (string $canonical): bool => str_contains($canonical, '>') && self::levelKey($canonical) === $key,
        ));

        return count($matches) === 1 ? $matches[0] : null;
    }

    /** @return array<string, string> */
    private function lookup(IgsnClassificationType $type): array
    {
        return $this->lookups[$type->value] ??= $this->load($type);
    }

    /** @return array<string, string> */
    private function load(IgsnClassificationType $type): array
    {
        $path = resource_path("data/igsn/classification-{$type->value}.json");
        $contents = file_get_contents($path);
        if ($contents === false) {
            throw new RuntimeException("Unable to read IGSN classification vocabulary: {$path}");
        }

        try {
            $data = json_decode($contents, true, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException $exception) {
            throw new RuntimeException("Invalid IGSN classification vocabulary: {$path}", previous: $exception);
        }

        if (! is_array($data) || ! is_array($data['values'] ?? null)) {
            throw new RuntimeException("Invalid IGSN classification vocabulary structure: {$path}");
        }

        $lookup = [];
        foreach ($data['values'] as $entry) {
            $value = is_array($entry) ? ($entry['value'] ?? null) : $entry;
            if (! is_string($value) || self::clean($value) === '') {
                continue;
            }

            $canonical = self::clean($value);
            $key = self::key($canonical);
            if (isset($lookup[$key]) && $lookup[$key] !== $canonical) {
                throw new RuntimeException("Duplicate IGSN classification value after normalization: {$canonical}");
            }

            $lookup[$key] = $canonical;
        }

        return $lookup;
    }

    private static function clean(string $value): string
    {
        return preg_replace('/\s+/u', ' ', trim($value)) ?? trim($value);
    }

    private static function key(string $value): string
    {
        return mb_strtolower(self::clean($value));
    }

    private static function levelKey(string $value): string
    {
        $key = self::key($value);

        return preg_replace('/\s*[\p{Pd}>]\s*/u', '>', $key) ?? $key;
    }
}
