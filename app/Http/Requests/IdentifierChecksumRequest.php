<?php

declare(strict_types=1);

namespace App\Http\Requests;

use App\Support\Identifiers\IdentifierChecksum;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/**
 * Batch of identifiers the editor wants checked for a correct check digit.
 */
class IdentifierChecksumRequest extends FormRequest
{
    /** One related-work CSV import is checked in a single request. */
    public const MAX_ITEMS = 500;

    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, list<mixed>>
     */
    public function rules(): array
    {
        return [
            'items' => ['required', 'array', 'list', 'min:1', 'max:'.self::MAX_ITEMS],
            'items.*' => ['required', 'array:type,value'],
            'items.*.type' => ['required', 'string', Rule::in(IdentifierChecksum::SUPPORTED_TYPES)],
            'items.*.value' => ['required', 'string', 'max:2183'],
        ];
    }

    /**
     * @return list<array{type: string, value: string}>
     */
    public function items(): array
    {
        /** @var list<array{type: string, value: string}> $items */
        $items = $this->validated('items');

        return $items;
    }
}
