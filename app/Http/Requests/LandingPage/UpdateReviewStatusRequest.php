<?php

declare(strict_types=1);

namespace App\Http\Requests\LandingPage;

use Illuminate\Foundation\Http\FormRequest;

final class UpdateReviewStatusRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user()?->can('send-review-links') === true;
    }

    /** @return array<string, list<string>> */
    public function rules(): array
    {
        return [
            'landing_page_id' => ['required', 'integer', 'min:1'],
            'enabled' => ['required', 'boolean'],
        ];
    }
}
