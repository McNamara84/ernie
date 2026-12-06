<?php

declare(strict_types=1);

namespace App\Http\Requests\Concerns;

trait ValidatesUrlLabelUpdates
{
    /** @return array<string, list<string>> */
    private function urlLabelUpdateRules(string $intent): array
    {
        return [
            'relatedWorkLabelUpdates' => ['sometimes', 'prohibited_unless:intent,'.$intent, 'array', 'list', 'max:10000'],
            'relatedWorkLabelUpdates.*' => ['required', 'array:token,sourceIndex'],
            'relatedWorkLabelUpdates.*.token' => ['required', 'string', 'max:2048'],
            'relatedWorkLabelUpdates.*.sourceIndex' => ['required', 'integer', 'min:0'],
        ];
    }
}
