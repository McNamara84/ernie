<?php

declare(strict_types=1);

namespace App\Http\Requests\Concerns;

use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

trait ResolvesCommunityAssignment
{
    /** @return array<string, list<mixed>> */
    protected function communityAssignmentRules(bool $draft): array
    {
        $id = ['integer', Rule::exists('communities', 'id')];
        $list = $draft ? ['sometimes', 'nullable', 'array', 'max:1'] : ['sometimes', 'array', 'max:1'];

        return [
            'community_id' => [$draft ? 'nullable' : 'required', ...$id],
            'datacenter_id' => ['sometimes', 'nullable', ...$id],
            'communities' => $list,
            'communities.*' => ['distinct', ...$id],
            'datacenters' => $list,
            'datacenters.*' => ['distinct', ...$id],
        ];
    }

    protected function normalizeCommunityAssignment(): void
    {
        if ($this->has('community_id')) {
            return;
        }

        if ($this->has('datacenter_id')) {
            $this->merge(['community_id' => $this->input('datacenter_id')]);

            return;
        }

        foreach (['communities', 'datacenters'] as $field) {
            $ids = $this->input($field);
            if (is_array($ids) && count($ids) === 1) {
                $this->merge(['community_id' => array_values($ids)[0]]);

                return;
            }
        }
    }

    protected function validateCommunityAssignment(Validator $validator): void
    {
        $canonical = $this->input('community_id');
        $provided = $this->has('datacenter_id') ? [$this->input('datacenter_id')] : [];
        foreach (['communities', 'datacenters'] as $field) {
            $ids = $this->input($field);
            if (is_array($ids) && count($ids) === 1) {
                $provided[] = array_values($ids)[0];
            }
        }

        foreach ($provided as $id) {
            if (($id === null) !== ($canonical === null) || (is_numeric($id) && is_numeric($canonical) && (int) $id !== (int) $canonical)) {
                $validator->errors()->add('community_id', '[Resource Information] The community fields contain conflicting values.');

                return;
            }
        }
    }
}
