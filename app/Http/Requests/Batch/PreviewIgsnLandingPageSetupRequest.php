<?php

declare(strict_types=1);

namespace App\Http\Requests\Batch;

use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Support\IgsnBulkOperation;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

final class PreviewIgsnLandingPageSetupRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user()?->can('create', LandingPage::class) === true;
    }

    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'ids' => ['required', 'array', 'list', 'min:1', 'max:'.IgsnBulkOperation::MAX_SELECTION],
            'ids.*' => ['required', 'integer', 'distinct', 'min:1'],
            'status' => ['sometimes', Rule::in(['draft', 'published'])],
            'landing_page_template_id' => ['nullable', 'integer', Rule::exists('landing_page_templates', 'id')
                ->where('template_type', LandingPageTemplate::TEMPLATE_TYPE_IGSN)->where('is_default', false)],
            'template' => ['missing'],
        ];
    }
}
