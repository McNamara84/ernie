<?php

declare(strict_types=1);

namespace App\Http\Requests\Batch;

use App\Http\Requests\RegisterIgsnRequest;
use App\Support\IgsnBulkOperation;

/**
 * Authorizes and validates batch registration of IGSNs at DataCite.
 */
class RegisterIgsnsRequest extends RegisterIgsnRequest
{
    /**
     * Maximum number of IGSNs that can be registered in a single batch.
     */
    public const MAX_BATCH_SIZE = IgsnBulkOperation::MAX_SELECTION;

    /** @return array<string, list<string>> */
    #[\Override]
    public function rules(): array
    {
        return [
            'ids' => ['required', 'array', 'min:1', 'max:'.self::MAX_BATCH_SIZE],
            'ids.*' => ['required', 'integer', 'distinct'],
            ...parent::rules(),
        ];
    }

    /** @return list<int> */
    public function resourceIds(): array
    {
        /** @var array<int, int|string> $ids */
        $ids = $this->validated('ids');

        return array_values(array_map(intval(...), $ids));
    }
}
