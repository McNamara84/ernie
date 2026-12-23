<?php

declare(strict_types=1);

namespace App\Http\Requests\Batch;

use App\Support\IgsnBulkOperation;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/** Validates the assignment of one or more IGSNs to exactly one community. */
final class AssignIgsnCommunityRequest extends FormRequest
{
    /** The controller checks the update policy for each selected record. */
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    /** @return array<string, list<mixed>> */
    public function rules(): array
    {
        return [
            'ids' => ['required', 'array', 'list', 'min:1', 'max:'.IgsnBulkOperation::MAX_SELECTION],
            'ids.*' => ['required', 'integer', 'distinct', 'min:1'],
            'community_id' => ['required', 'integer', Rule::exists('communities', 'id')],
        ];
    }

    /** @return list<int> */
    public function resourceIds(): array
    {
        /** @var list<int|string> $ids */
        $ids = $this->validated('ids');

        return array_map(intval(...), $ids);
    }
}
