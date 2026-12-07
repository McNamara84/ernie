<?php

declare(strict_types=1);

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

final class IndexIgsnsRequest extends FormRequest
{
    public const DEFAULT_PER_PAGE = 100;

    public const PER_PAGE_OPTIONS = [10, 100, 1000];

    public const LEGACY_PER_PAGE_OPTIONS = [25, 50];

    public function authorize(): bool
    {
        return ! $this->filled('contact') || ($this->user()?->can('access-contact-persons') ?? false);
    }

    /**
     * @return array<string, array<int, mixed>>
     */
    public function rules(): array
    {
        return [
            'contact' => ['nullable', 'string', 'regex:/^[a-f0-9]{64}$/D'],
            'view' => ['nullable', 'string', Rule::in(['list', 'hierarchy'])],
            'per_page' => ['nullable', 'integer', Rule::in([...self::PER_PAGE_OPTIONS, ...self::LEGACY_PER_PAGE_OPTIONS])],
            'community_id' => [
                'nullable',
                'integer',
                Rule::exists('communities', 'id'),
                Rule::prohibitedIf(fn (): bool => $this->boolean('without_community')),
            ],
            'without_community' => ['nullable', 'boolean'],
        ];
    }

    public function perPage(): int
    {
        $perPage = (int) ($this->validated('per_page') ?? self::DEFAULT_PER_PAGE);

        return in_array($perPage, self::PER_PAGE_OPTIONS, true)
            ? $perPage
            : self::DEFAULT_PER_PAGE;
    }

    public function isHierarchy(): bool
    {
        return $this->validated('view') === 'hierarchy';
    }

    public function communityId(): ?int
    {
        $communityId = $this->validated('community_id');

        return $communityId === null || $communityId === ''
            ? null
            : (int) $communityId;
    }

    public function withoutCommunity(): bool
    {
        return $this->boolean('without_community');
    }
}
