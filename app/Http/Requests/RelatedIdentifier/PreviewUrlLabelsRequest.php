<?php

declare(strict_types=1);

namespace App\Http\Requests\RelatedIdentifier;

use Illuminate\Foundation\Http\FormRequest;

class PreviewUrlLabelsRequest extends FormRequest
{
    /** @return array<string, list<string>> */
    public function rules(): array
    {
        return [
            'urls' => ['required', 'array', 'list', 'min:1', 'max:100'],
            'urls.*' => ['required', 'string', 'max:2183', 'distinct:strict'],
            'after' => ['sometimes', 'integer', 'min:0'],
        ];
    }
}
