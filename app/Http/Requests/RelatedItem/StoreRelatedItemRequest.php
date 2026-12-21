<?php

declare(strict_types=1);

namespace App\Http\Requests\RelatedItem;

use App\Http\Requests\Concerns\ValidatesIdentifierChecksums;
use App\Models\RelatedItem;
use App\Models\ResourceType;
use App\Rules\HasMainTitle;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

class StoreRelatedItemRequest extends FormRequest
{
    use ValidatesIdentifierChecksums;

    public function authorize(): bool
    {
        // Authorization handled by ResourcePolicy@update in the controller.
        return true;
    }

    /**
     * @return array<string, ValidationRule|array<mixed>|string>
     */
    public function rules(): array
    {
        $currentYear = (int) date('Y');

        return [
            // `related_item_type` is the canonical DataCite 4.7
            // `resourceTypeGeneral` enum value (PascalCase, no spaces — e.g.
            // `JournalArticle`). The XML parser, vocabularies endpoint, and
            // DataCite exporters all agree on this representation; see
            // `ResourceType::slugToDataciteResourceTypeGeneral()` (and the
            // matching instance helper `dataciteResourceTypeGeneral()`).
            'related_item_type' => ['required', 'string', Rule::in(ResourceType::activeDataciteResourceTypesGeneral())],
            'relation_type_id' => ['required', 'integer', Rule::exists('relation_types', 'id')],

            'titles' => ['required', 'array', 'min:1', new HasMainTitle],
            'titles.*.title' => ['required', 'string', 'max:512'],
            'titles.*.title_type' => ['required', Rule::in(RelatedItem::TITLE_TYPES)],
            'titles.*.language' => ['nullable', 'string', 'max:8'],

            'publication_year' => ['nullable', 'integer', 'between:1000,'.($currentYear + 5)],
            'volume' => ['nullable', 'string', 'max:64'],
            'issue' => ['nullable', 'string', 'max:64'],
            'number' => ['nullable', 'string', 'max:64'],
            'number_type' => ['nullable', Rule::in(RelatedItem::NUMBER_TYPES)],
            'first_page' => ['nullable', 'string', 'max:32'],
            'last_page' => ['nullable', 'string', 'max:32'],
            'publisher' => ['nullable', 'string', 'max:255'],
            'edition' => ['nullable', 'string', 'max:64'],

            'identifier' => ['nullable', 'required_with:identifier_type', 'string', 'max:2183'],
            'identifier_type' => ['nullable', 'required_with:identifier', Rule::in(RelatedItem::IDENTIFIER_TYPES)],

            // Item-level scheme metadata (DataCite 4.7 relatedItem attributes).
            // Required so XML/DataCite-imported citations round-trip through the
            // Related Item Manager modal without losing these values on update.
            'related_metadata_scheme' => ['nullable', 'string', 'max:255'],
            'relation_type_information' => ['nullable', 'string'],
            'scheme_uri' => ['nullable', 'string', 'max:512'],
            'scheme_type' => ['nullable', 'string', 'max:64'],

            'creators' => ['nullable', 'array'],
            'creators.*.name_type' => ['required_with:creators', Rule::in(RelatedItem::NAME_TYPES)],
            'creators.*.name' => ['required_with:creators', 'string', 'max:255'],
            'creators.*.given_name' => ['nullable', 'string', 'max:255'],
            'creators.*.family_name' => ['nullable', 'string', 'max:255'],
            'creators.*.name_identifier' => ['nullable', 'string', 'max:255'],
            'creators.*.name_identifier_scheme' => ['nullable', Rule::in(RelatedItem::NAME_IDENTIFIER_SCHEMES)],
            'creators.*.scheme_uri' => ['nullable', 'string', 'max:512'],
            'creators.*.affiliations' => ['nullable', 'array'],
            'creators.*.affiliations.*.name' => ['required_with:creators.*.affiliations', 'string', 'max:255'],
            'creators.*.affiliations.*.affiliation_identifier' => ['nullable', 'string', 'max:255'],
            'creators.*.affiliations.*.scheme' => ['nullable', 'string', 'max:32'],
            'creators.*.affiliations.*.scheme_uri' => ['nullable', 'string', 'max:512'],

            'contributors' => ['nullable', 'array'],
            'contributors.*.contributor_type' => ['required_with:contributors', 'string', 'max:64'],
            'contributors.*.name_type' => ['required_with:contributors', Rule::in(RelatedItem::NAME_TYPES)],
            'contributors.*.name' => ['required_with:contributors', 'string', 'max:255'],
            'contributors.*.given_name' => ['nullable', 'string', 'max:255'],
            'contributors.*.family_name' => ['nullable', 'string', 'max:255'],
            'contributors.*.name_identifier' => ['nullable', 'string', 'max:255'],
            'contributors.*.name_identifier_scheme' => ['nullable', Rule::in(RelatedItem::NAME_IDENTIFIER_SCHEMES)],
            'contributors.*.scheme_uri' => ['nullable', 'string', 'max:512'],
            'contributors.*.affiliations' => ['nullable', 'array'],
            'contributors.*.affiliations.*.name' => ['required_with:contributors.*.affiliations', 'string', 'max:255'],
            'contributors.*.affiliations.*.affiliation_identifier' => ['nullable', 'string', 'max:255'],
            'contributors.*.affiliations.*.scheme' => ['nullable', 'string', 'max:32'],
            'contributors.*.affiliations.*.scheme_uri' => ['nullable', 'string', 'max:512'],
        ];
    }

    /**
     * The citation manager saves each related item directly, so a wrong
     * check digit is rejected here like on the final resource save.
     *
     * @return array<int, callable(Validator): void>
     */
    public function after(): array
    {
        return [
            $this->validateRelatedItemIdentifierChecksums(...),
        ];
    }
}
