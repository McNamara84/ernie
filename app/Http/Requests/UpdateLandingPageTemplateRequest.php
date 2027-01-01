<?php

declare(strict_types=1);

namespace App\Http\Requests;

use App\Models\LandingPageTemplate;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

class UpdateLandingPageTemplateRequest extends FormRequest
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
        /** @var LandingPageTemplate $template */
        $template = $this->route('landingPageTemplate');
        $isIgsn = $template->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN;
        $allowedSections = $isIgsn
            ? LandingPageTemplate::IGSN_SECTIONS
            : LandingPageTemplate::RESOURCE_SECTIONS;

        if ($template->isDefault() && $this->hasAny(['card_titles', 'igsn_field_layout', 'show_missing_values'])) {
            throw new HttpResponseException(response()->json([
                'message' => 'Only display settings and community assignments can be updated on built-in copy templates.',
                'error' => 'default_template_immutable',
            ], 403));
        }

        return [
            'card_titles' => ['sometimes', 'nullable', Rule::array($template->editableTitleKeys())],
            'card_titles.*' => ['nullable', 'string', 'max:120', 'not_regex:/[\p{Cc}\p{Zl}\p{Zp}]/u'],
            'igsn_field_layout' => $isIgsn ? ['sometimes', 'nullable', 'array'] : ['missing'],
            'show_missing_values' => $isIgsn ? ['sometimes', 'required', 'boolean'] : ['missing'],
            'name' => ['sometimes', 'filled', 'string', 'min:1', 'max:255', Rule::unique('landing_page_templates', 'name')->ignore($template->id)],
            'right_column_order' => ['sometimes', 'array'],
            'right_column_order.*' => ['required', 'string', Rule::in($allowedSections)],
            'left_column_order' => ['sometimes', 'array'],
            'left_column_order.*' => ['required', 'string', Rule::in($allowedSections)],
            'hidden_sections' => ['sometimes', 'array'],
            'hidden_sections.*' => ['required', 'string', Rule::in($allowedSections)],
            'creator_display_limit' => ['sometimes', 'required', 'integer', 'min:'.LandingPageTemplate::MIN_DISPLAY_LIMIT, 'max:'.LandingPageTemplate::MAX_DISPLAY_LIMIT],
            'contributor_display_limit' => ['sometimes', 'required', 'integer', 'min:'.LandingPageTemplate::MIN_DISPLAY_LIMIT, 'max:'.LandingPageTemplate::MAX_DISPLAY_LIMIT],
            'citation_author_display_limit' => ['sometimes', 'required', 'integer', 'min:'.LandingPageTemplate::MIN_DISPLAY_LIMIT, 'max:'.LandingPageTemplate::MAX_DISPLAY_LIMIT],
            'excluded_date_type_ids' => ['sometimes', 'array'],
            'excluded_date_type_ids.*' => ['required', 'integer', 'distinct', Rule::exists('date_types', 'id')],
            'excluded_relation_type_ids' => ['sometimes', 'array'],
            'excluded_relation_type_ids.*' => ['required', 'integer', 'distinct', Rule::exists('relation_types', 'id')],
            'community_ids' => ['sometimes', 'array'],
            'community_ids.*' => ['integer', 'distinct', Rule::exists('communities', 'id')],
        ];
    }

    /**
     * Configure the validator instance.
     */
    public function withValidator(Validator $validator): void
    {
        $validator->after(function (Validator $validator): void {
            /** @var LandingPageTemplate $template */
            $template = $this->route('landingPageTemplate');

            if ($this->hasAny(['right_column_order', 'left_column_order', 'hidden_sections'])) {
                if (! $this->has('right_column_order')) {
                    $validator->errors()->add(
                        'right_column_order',
                        'The right column order is required when changing a landing page template layout.'
                    );
                }

                if (! $this->has('left_column_order')) {
                    $validator->errors()->add(
                        'left_column_order',
                        'The left column order is required when changing a landing page template layout.'
                    );
                }

                if ($template->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN
                    && ! $this->has('hidden_sections')) {
                    $validator->errors()->add(
                        'hidden_sections',
                        'The hidden sections are required when changing an IGSN landing page template layout.'
                    );
                }

                $rightOrder = $this->input('right_column_order', []);
                $leftOrder = $this->input('left_column_order', []);
                $hiddenSections = $this->input('hidden_sections', $template->hidden_sections ?? []);
                if (! is_array($rightOrder)
                    || ! is_array($leftOrder)
                    || ! is_array($hiddenSections)
                    || $validator->errors()->hasAny([
                        'right_column_order',
                        'right_column_order.*',
                        'left_column_order',
                        'left_column_order.*',
                        'hidden_sections',
                        'hidden_sections.*',
                    ])) {
                    return;
                }

                if ($template->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN
                    && ! LandingPageTemplate::isValidIgsnSectionLayout($leftOrder, $rightOrder, $hiddenSections)) {
                    $validator->errors()->add(
                        'hidden_sections',
                        'IGSN layout zones must contain every valid section exactly once, and the Version Notice must remain visible.'
                    );
                }

                if ($template->template_type === LandingPageTemplate::TEMPLATE_TYPE_RESOURCE
                    && ! LandingPageTemplate::isValidResourceSectionLayout($leftOrder, $rightOrder, $hiddenSections)) {
                    $validator->errors()->add(
                        'right_column_order',
                        'Resource layout zones must contain every valid resource section exactly once and keep visible metadata sections grouped within each column.'
                    );
                }
            }
        });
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
