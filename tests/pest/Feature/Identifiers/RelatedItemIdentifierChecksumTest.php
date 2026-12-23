<?php

declare(strict_types=1);

use App\Http\Requests\RelatedItem\StoreRelatedItemRequest;
use App\Http\Requests\RelatedItem\UpdateRelatedItemRequest;
use App\Models\RelatedItem;
use App\Models\RelatedItemTitle;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;

covers(StoreRelatedItemRequest::class, UpdateRelatedItemRequest::class);

beforeEach(function (): void {
    ResourceType::firstOrCreate(['slug' => 'JournalArticle'], ['name' => 'Journal Article', 'is_active' => true, 'is_elmo_active' => true]);
    $this->relationType = RelationType::firstOrCreate(['slug' => 'Cites'], ['name' => 'Cites', 'is_active' => true]);
    $this->user = User::factory()->create();
    $this->resource = Resource::factory()->create();
    $this->item = [
        'related_item_type' => 'JournalArticle',
        'relation_type_id' => $this->relationType->id,
        'titles' => [['title' => 'A Book', 'title_type' => 'MainTitle']],
        'identifier' => '978-0-306-40615-7',
        'identifier_type' => 'ISBN',
        'creators' => [[
            'name_type' => 'Personal', 'name' => 'Carberry, Josiah',
            'name_identifier' => 'https://orcid.org/0000-0002-1825-0097', 'name_identifier_scheme' => 'ORCID',
            'affiliations' => [['name' => 'GFZ', 'affiliation_identifier' => 'https://ror.org/04z8jg394', 'scheme' => 'ROR']],
        ]],
        'contributors' => [[
            'contributor_type' => 'Editor', 'name_type' => 'Organizational', 'name' => 'Funding agency',
            'name_identifier' => '0000 0001 2103 2683', 'name_identifier_scheme' => 'ISNI',
            'affiliations' => [['name' => 'Agency parent', 'affiliation_identifier' => 'https://ror.org/03wd9za21', 'scheme' => 'ROR']],
        ]],
    ];
});

it('stores a related item whose identifiers are correct or unchecked', function (): void {
    $item = $this->item;
    $item['creators'][] = ['name_type' => 'Personal', 'name' => 'Free, Text', 'name_identifier' => '118540238', 'name_identifier_scheme' => 'GND'];

    $this->actingAs($this->user)
        ->postJson("/resources/{$this->resource->id}/related-items", $item)
        ->assertCreated();

    expect(RelatedItem::where('resource_id', $this->resource->id)->sole()->identifier)->toBe('978-0-306-40615-7');
});

it('rejects a related item with a wrong check digit', function (string $path, string $value, string $key, string $message): void {
    $item = $this->item;
    data_set($item, $path, $value);

    $this->actingAs($this->user)
        ->postJson("/resources/{$this->resource->id}/related-items", $item)
        ->assertUnprocessable()
        ->assertJsonValidationErrors([$key => $message]);

    expect(RelatedItem::count())->toBe(0);
})->with([
    'item ISBN' => ['identifier', '978-0-306-40615-8', 'identifier', 'The ISBN check digit is wrong. Please verify the ISBN.'],
    'creator ORCID' => ['creators.0.name_identifier', '0000-0002-1825-0098', 'creators.0.name_identifier', 'The ORCID iD check digit is wrong. Please verify the ORCID iD.'],
    'creator affiliation ROR' => ['creators.0.affiliations.0.affiliation_identifier', 'https://ror.org/03j7hsg31', 'creators.0.affiliations.0.affiliation_identifier', 'The ROR ID check digits are wrong. Please verify the ROR ID.'],
    'contributor ISNI' => ['contributors.0.name_identifier', '0000 0001 2103 2684', 'contributors.0.name_identifier', 'The ISNI check digit is wrong. Please verify the ISNI.'],
    'contributor affiliation ROR' => ['contributors.0.affiliations.0.affiliation_identifier', '04z8jg39', 'contributors.0.affiliations.0.affiliation_identifier', 'The ROR ID must have 9 characters, for example 04z8jg394.'],
]);

it('applies the same check when a related item is updated', function (): void {
    $relatedItem = RelatedItem::factory()->create(['resource_id' => $this->resource->id, 'relation_type_id' => $this->relationType->id]);
    RelatedItemTitle::factory()->create(['related_item_id' => $relatedItem->id, 'title_type' => 'MainTitle']);
    $item = array_replace($this->item, ['identifier' => '0378-5954', 'identifier_type' => 'ISSN']);

    $this->actingAs($this->user)
        ->putJson("/resources/{$this->resource->id}/related-items/{$relatedItem->id}", $item)
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['identifier' => 'The ISSN check digit is wrong. Please verify the ISSN.']);

    $item['identifier'] = '0378-5955';

    $this->actingAs($this->user)
        ->putJson("/resources/{$this->resource->id}/related-items/{$relatedItem->id}", $item)
        ->assertOk();

    expect($relatedItem->fresh()?->identifier)->toBe('0378-5955');
});
