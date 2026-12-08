<?php

declare(strict_types=1);

namespace App\Http\Requests\Batch;

use App\Models\LandingPage;
use Illuminate\Foundation\Http\FormRequest;

final class StartIgsnLandingPageSetupRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user()?->can('create', LandingPage::class) === true;
    }

    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'preview_id' => ['required', 'uuid'],
            'confirm_publish' => ['sometimes', 'boolean'],
            'ids' => ['missing'],
            'status' => ['missing'],
            'template' => ['missing'],
            'landing_page_template_id' => ['missing'],
        ];
    }
}
