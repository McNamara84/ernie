<?php

declare(strict_types=1);

namespace App\Http\Requests;

use App\Models\ResourceCreator;
use App\Support\OrcidNormalizer;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class UpdateIgsnCollectorRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user()?->can('curate-igsn-collector') ?? false;
    }

    /** @return array<string, list<mixed>> */
    public function rules(): array
    {
        $nameLength = $this->input('type') === 'Organizational' ? 255 : ResourceCreator::MAX_NAME_SNAPSHOT_LENGTH;

        return [
            'type' => ['required', Rule::in(['Personal', 'Organizational'])],
            'name' => ['required', 'string', 'max:'.$nameLength],
            'given_name' => ['nullable', 'string', 'max:'.ResourceCreator::MAX_STRUCTURED_NAME_SNAPSHOT_LENGTH],
            'family_name' => ['nullable', 'string', 'max:'.ResourceCreator::MAX_STRUCTURED_NAME_SNAPSHOT_LENGTH],
            'orcid' => ['nullable', 'string', 'max:255'],
        ];
    }

    /** @return array{type: string, name: string, given_name?: ?string, family_name?: ?string, orcid?: ?string} */
    public function collector(): array
    {
        /** @var array{type: string, name: string, given_name?: ?string, family_name?: ?string, orcid?: ?string} $data */
        $data = $this->validated();
        if (isset($data['orcid'])) {
            $bare = OrcidNormalizer::extractBareId($data['orcid']);
            if ($data['type'] !== 'Personal' || ! OrcidNormalizer::isValid($bare)) {
                throw ValidationException::withMessages(['orcid' => 'Enter a valid ORCID for a personal collector.']);
            }
            $data['orcid'] = OrcidNormalizer::toUrl($bare);
        }

        return $data;
    }
}
