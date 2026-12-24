<?php

declare(strict_types=1);

namespace App\Http\Requests;

use App\Enums\BackgroundJobStatus;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

final class BackgroundJobOverviewRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /** @return array<string, ValidationRule|array<mixed>|string> */
    public function rules(): array
    {
        return [
            'status' => ['sometimes', Rule::enum(BackgroundJobStatus::class)->only(BackgroundJobStatus::terminalCases())],
            'type' => ['sometimes', 'string', 'max:60'],
            'page' => ['sometimes', 'integer', 'min:1'],
        ];
    }

    public function status(): ?BackgroundJobStatus
    {
        return BackgroundJobStatus::tryFrom((string) $this->validated('status', ''));
    }

    public function type(): ?string
    {
        $type = $this->validated('type');

        return is_string($type) ? $type : null;
    }

    public function page(): int
    {
        return (int) $this->validated('page', 1);
    }
}
