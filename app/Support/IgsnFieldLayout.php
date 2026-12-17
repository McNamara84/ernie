<?php

declare(strict_types=1);

namespace App\Support;

use App\Models\LandingPageTemplate;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;

/** @phpstan-type Layout array<string, list<string>> */
final class IgsnFieldLayout
{
    /** @return Layout */
    public static function defaults(): array
    {
        static $defaults = null;
        if ($defaults !== null) {
            return $defaults;
        }

        /** @var array<string, array<string, string>> $catalog */
        $catalog = json_decode((string) file_get_contents(resource_path('data/igsn-landing-page-fields.json')), true, flags: JSON_THROW_ON_ERROR);

        $defaults = array_map(array_keys(...), $catalog);

        return $defaults;
    }

    /** @return Layout|null */
    public static function forTemplate(LandingPageTemplate $template): ?array
    {
        if ($template->isDefault() || $template->template_type !== LandingPageTemplate::TEMPLATE_TYPE_IGSN) {
            return null;
        }

        $stored = $template->getAttribute('igsn_field_layout');
        if ($stored === null) {
            return null;
        }

        try {
            if (! is_array($stored)) {
                throw ValidationException::withMessages(['igsn_field_layout' => 'Expected an object containing field lists.']);
            }

            return self::normalize($stored, allowNewFields: true);
        } catch (ValidationException $exception) {
            Log::warning('Invalid IGSN field layout. Using the default order.', [
                'template_id' => $template->id,
                'errors' => $exception->errors(),
            ]);

            return null;
        }
    }

    /**
     * A hidden card may lose fields, but its remaining fields must be an
     * ordered subsequence of the original. Check the final zones, even on reset.
     *
     * @param  array<string, mixed>|null  $submitted
     * @param  array<int, string>  $hidden
     * @return Layout|null
     */
    public static function forUpdate(LandingPageTemplate $template, ?array $submitted, array $hidden): ?array
    {
        if ($template->template_type !== LandingPageTemplate::TEMPLATE_TYPE_IGSN) {
            throw ValidationException::withMessages(['igsn_field_layout' => 'Only IGSN templates support metadata fields.']);
        }

        $defaults = self::defaults();
        $previous = self::forTemplate($template) ?? $defaults;
        $next = $submitted === null ? $defaults : self::normalize($submitted);
        foreach (array_intersect($hidden, array_keys($defaults)) as $card) {
            if (array_values(array_intersect($previous[$card], $next[$card])) !== $next[$card]) {
                $name = $card === 'igsn_methods' ? 'IGSN Methods' : ucfirst(str_replace('igsn_', '', $card));
                throw ValidationException::withMessages(["igsn_field_layout.$card" => "Show $name under Cards & titles before adding or reordering fields there."]);
            }
        }

        return $next === $defaults ? null : $next;
    }

    /**
     * Canonicalize card keys (MySQL may reorder JSON object keys). The order
     * inside each list belongs to the user. Only stored layouts can predate a field.
     *
     * @param  array<string, mixed>  $layout
     * @return Layout
     */
    private static function normalize(array $layout, bool $allowNewFields = false): array
    {
        $defaults = self::defaults();
        if (array_diff_key($layout, $defaults) !== []) {
            throw ValidationException::withMessages(['igsn_field_layout' => 'Unknown metadata card.']);
        }

        $remaining = array_fill_keys(array_merge(...array_values($defaults)), true);
        $result = [];
        foreach ($defaults as $card => $fields) {
            $entries = $layout[$card] ?? null;
            if (! is_array($entries) || ! array_is_list($entries)) {
                throw ValidationException::withMessages(["igsn_field_layout.$card" => 'Provide an ordered list for this card.']);
            }

            $result[$card] = [];
            foreach ($entries as $index => $field) {
                if (! is_string($field) || ! isset($remaining[$field])) {
                    throw ValidationException::withMessages(["igsn_field_layout.$card.$index" => 'Unknown or duplicate metadata field.']);
                }
                unset($remaining[$field]);
                $result[$card][] = $field;
            }
        }

        if ($remaining !== []) {
            if (! $allowNewFields) {
                throw ValidationException::withMessages(['igsn_field_layout' => 'Missing metadata fields: '.implode(', ', array_keys($remaining)).'.']);
            }
            foreach ($defaults as $card => $fields) {
                array_push($result[$card], ...array_intersect($fields, array_keys($remaining)));
            }
        }

        return $result;
    }
}
