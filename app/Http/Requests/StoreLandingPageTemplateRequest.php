<?php

declare(strict_types=1);

namespace App\Http\Requests;

use App\Models\LandingPageTemplate;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreLandingPageTemplateRequest extends FormRequest
{
    /**
     * Determine if the user is authorized to make this request.
     */
    public function authorize(): bool
    {
        return true; // Authorization handled by policy in controller
    }

    /**
     * Get the validation rules that apply to the request.
     *
     * @return array<string, ValidationRule|array<mixed>|string>
     */
    public function rules(): array
    {
        return [
            'card_titles' => ['missing'],
            'igsn_field_layout' => ['missing'],
            'show_missing_values' => ['missing'],
            'name' => ['required', 'filled', 'string', 'max:255', 'unique:landing_page_templates,name'],
            'template_type' => ['sometimes', 'string', Rule::in(LandingPageTemplate::TEMPLATE_TYPES)],
            'community_ids' => ['sometimes', 'array'],
            'community_ids.*' => ['integer', 'distinct', Rule::exists('communities', 'id')],
        ];
    }

    /**
     * Prepare the data for validation.
     */
    protected function prepareForValidation(): void
    {
        if (! $this->has('community_ids') && $this->has('datacenter_ids')) {
            $this->merge(['community_ids' => $this->input('datacenter_ids')]);
        }

        if ($this->has('name') && is_string($this->input('name'))) {
            $this->merge(['name' => trim($this->input('name'))]);
        }
    }
}
