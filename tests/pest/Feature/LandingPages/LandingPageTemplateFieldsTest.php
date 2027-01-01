<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use App\Http\Controllers\LandingPageTemplateController;
use App\Http\Requests\UpdateLandingPageTemplateRequest;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\User;
use App\Support\IgsnFieldLayout;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;

covers(IgsnFieldLayout::class, LandingPageTemplate::class, LandingPageTemplateController::class, UpdateLandingPageTemplateRequest::class);

uses()->group('landing-page-templates');

/** @return array<string, list<string>> */
function movedPurposeLayout(): array
{
    $fields = IgsnFieldLayout::defaults();
    array_splice($fields['general'], 8, 1);
    array_splice($fields['acquisition'], 2, 0, ['purpose']);

    return $fields;
}

it('shares a unique catalog with all six cards, including empty Drilling', function (): void {
    $cards = IgsnFieldLayout::defaults();
    $fields = array_merge(...array_values($cards));
    expect(array_keys($cards))->toBe(['general', 'acquisition', 'repositories', 'location', 'igsn_methods', 'igsn_drilling'])
        ->and(array_diff_key($cards, array_flip(LandingPageTemplate::IGSN_SECTIONS)))->toBe([])
        ->and(array_map('count', array_values($cards)))->toBe([10, 28, 5, 18, 1, 0])
        ->and($cards['general'][8])->toBe('purpose')
        ->and($cards['acquisition'][15])->toBe('collection_method')
        ->and(array_unique($fields))->toHaveCount(62);
});

it('persists and independently resets titles and the ordered layout for managers', function (string $role): void {
    $this->actingAs(User::factory()->$role()->create());
    $template = LandingPageTemplate::factory()->igsn()->create();
    $other = LandingPageTemplate::factory()->igsn()->create();
    $url = "/landing-pages/{$template->id}";
    $page = LandingPage::factory()->published()->create(['landing_page_template_id' => $template->id]);
    $cache = Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags());
    $key = CacheKey::LANDING_PAGE_RENDER_DATA->key($page->id);

    $cache->put($key, ['props' => []], 600);
    $this->putJson($url, ['card_titles' => ['repositories' => '  Storage  ', 'general' => ' ', 'map' => '0']])
        ->assertOk()->assertJsonPath('template.card_titles', ['repositories' => 'Storage', 'map' => '0']);
    expect($cache->has($key))->toBeFalse();

    $cache->put($key, ['props' => []], 600);
    $this->putJson($url, ['igsn_field_layout' => array_reverse(movedPurposeLayout(), true)])
        ->assertOk()->assertJsonPath('template.igsn_field_layout.acquisition.2', 'purpose')
        ->assertJsonPath('template.card_titles.repositories', 'Storage');
    expect($cache->has($key))->toBeFalse()
        ->and($template->refresh()->igsn_field_layout)->toEqual(movedPurposeLayout())
        ->and($other->refresh()->igsn_field_layout)->toBeNull()
        ->and($other->card_titles)->toBeNull();
    $titles = array_fill_keys(array_diff(LandingPageTemplate::IGSN_SECTIONS, ['version_notice']), str_repeat('ä', 120));
    $this->putJson($url, ['card_titles' => $titles])->assertOk()->assertJsonPath('template.card_titles', $titles);
    $this->putJson($url, ['card_titles' => null])->assertOk()->assertJsonPath('template.card_titles', null);
    expect($template->refresh()->igsn_field_layout)->toEqual(movedPurposeLayout());
    $this->putJson($url, ['igsn_field_layout' => IgsnFieldLayout::defaults()])->assertOk();
    expect($template->refresh()->igsn_field_layout)->toBeNull();
})->with(['admin', 'groupLeader']);

it('stores the N/A switch per IGSN template and refreshes published pages only when it changes', function (string $role): void {
    $this->actingAs(User::factory()->$role()->create());
    $template = LandingPageTemplate::factory()->igsn()->create();
    $other = LandingPageTemplate::factory()->igsn()->create();
    $url = "/landing-pages/{$template->id}";
    $page = LandingPage::factory()->published()->create(['landing_page_template_id' => $template->id]);
    $cache = Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags());
    $key = CacheKey::LANDING_PAGE_RENDER_DATA->key($page->id);
    expect($template->refresh()->showsMissingValues())->toBeTrue();

    $cache->put($key, ['props' => []], 600);
    $this->putJson($url, ['show_missing_values' => true])->assertOk()->assertJsonPath('template.show_missing_values', true);
    expect($cache->has($key))->toBeTrue();

    $this->putJson($url, ['show_missing_values' => false])->assertOk()->assertJsonPath('template.show_missing_values', false);
    expect($cache->has($key))->toBeFalse()
        ->and($template->refresh()->showsMissingValues())->toBeFalse()
        ->and($other->refresh()->showsMissingValues())->toBeTrue();

    // Other settings, including a reset of the field layout, leave the switch alone.
    $this->putJson($url, ['creator_display_limit' => 17, 'igsn_field_layout' => null])
        ->assertOk()->assertJsonPath('template.show_missing_values', false);
    $this->putJson($url, ['show_missing_values' => true])->assertOk()->assertJsonPath('template.show_missing_values', true);
})->with(['admin', 'groupLeader']);

it('rejects invalid N/A switches and refuses them on resource templates without partial changes', function (): void {
    $this->actingAs(User::factory()->admin()->create());
    $igsn = LandingPageTemplate::factory()->igsn()->create();
    $resource = LandingPageTemplate::factory()->create();
    foreach ([null, '', 'sometimes', []] as $invalid) {
        $this->putJson("/landing-pages/{$igsn->id}", ['show_missing_values' => $invalid, 'creator_display_limit' => 99])
            ->assertUnprocessable()->assertJsonValidationErrors('show_missing_values');
    }
    $this->putJson("/landing-pages/{$resource->id}", ['show_missing_values' => false, 'creator_display_limit' => 99])
        ->assertUnprocessable()->assertJsonValidationErrors('show_missing_values');
    expect($igsn->refresh()->creator_display_limit)->not->toBe(99)
        ->and($igsn->showsMissingValues())->toBeTrue()
        ->and($resource->refresh()->creator_display_limit)->not->toBe(99);
});

it('rejects new keys on either copy even when empty, mixed or spoofed', function (string $type): void {
    $this->actingAs(User::factory()->groupLeader()->create());
    $copy = LandingPageTemplate::defaultForType($type);
    foreach ([['card_titles' => null], ['igsn_field_layout' => []], ['card_titles' => ['usage' => 'Stats']], ['show_missing_values' => false]] as $input) {
        $this->putJson("/landing-pages/{$copy->id}", $input + ['is_default' => false, 'creator_display_limit' => 17])
            ->assertForbidden()->assertJsonPath('error', 'default_template_immutable');
    }
    expect($copy->refresh()->creator_display_limit)->not->toBe(17);
    $this->postJson('/landing-pages', ['template_type' => $type, 'name' => 'Cloned', 'card_titles' => [], 'igsn_field_layout' => null, 'show_missing_values' => false])
        ->assertUnprocessable()->assertJsonValidationErrors(['card_titles', 'igsn_field_layout', 'show_missing_values']);
    $this->postJson('/landing-pages', ['template_type' => $type, 'name' => 'Cloned'])
        ->assertCreated()->assertJsonPath('template.card_titles', null)->assertJsonPath('template.igsn_field_layout', null)
        ->assertJsonPath('template.show_missing_values', true);
})->with(['resource', 'igsn']);

it('ignores and repairs stray copy settings', function (): void {
    $copy = LandingPageTemplate::ensureIgsnDefaultTemplateExists();
    $copy->update(['card_titles' => ['general' => 'Stray'], 'igsn_field_layout' => movedPurposeLayout(), 'show_missing_values' => false]);
    expect($copy->customTitles())->toBeNull()->and(IgsnFieldLayout::forTemplate($copy))->toBeNull()->and($copy->showsMissingValues())->toBeTrue();
    LandingPageTemplate::ensureSystemTemplatesExist();
    expect($copy->refresh()->card_titles)->toBeNull()->and($copy->igsn_field_layout)->toBeNull()->and($copy->show_missing_values)->toBeTrue();
});

it('denies these edits to non managers', function (string $role): void {
    $template = LandingPageTemplate::factory()->igsn()->create();
    $this->actingAs(User::factory()->$role()->create())->putJson("/landing-pages/{$template->id}", [
        'card_titles' => ['general' => 'Sample'], 'igsn_field_layout' => movedPurposeLayout(),
    ])->assertForbidden();
    $this->putJson("/landing-pages/{$template->id}", ['show_missing_values' => false])->assertForbidden();
    expect($template->refresh()->showsMissingValues())->toBeTrue();
})->with(['curator', 'beginner']);

it('allows grouped resource titles but rejects IGSN data and invalid headings atomically', function (string $role): void {
    $this->actingAs(User::factory()->$role()->create());
    $template = LandingPageTemplate::factory()->create();
    $url = "/landing-pages/{$template->id}";
    $titles = array_fill_keys([...LandingPageTemplate::RESOURCE_SECTIONS, 'data_request', 'dataset_description', 'key_publication'], 'Label');
    $this->putJson($url, ['card_titles' => $titles])->assertOk()->assertJsonPath('template.card_titles', $titles);
    foreach ([null, [], movedPurposeLayout()] as $layout) {
        $this->putJson($url, ['template_type' => 'igsn', 'igsn_field_layout' => $layout, 'card_titles' => null])
            ->assertUnprocessable()->assertJsonValidationErrors('igsn_field_layout');
    }
    foreach ([['general' => 'A'], ['version_notice' => 'B'], ['contact' => 42], ['contact' => "Two\nLines"], ['usage' => str_repeat('ä', 121)]] as $invalid) {
        $this->putJson($url, ['card_titles' => $invalid])->assertUnprocessable();
    }
    expect($template->refresh()->card_titles)->toEqual($titles);
    $this->putJson($url, ['card_titles' => []])->assertOk()->assertJsonPath('template.card_titles', null);
})->with(['admin', 'groupLeader']);

it('rejects duplicate, missing, malformed and unknown fields and system titles without partial changes', function (): void {
    $this->actingAs(User::factory()->admin()->create());
    $template = LandingPageTemplate::factory()->igsn()->create();
    $default = IgsnFieldLayout::defaults();
    $url = "/landing-pages/{$template->id}";
    foreach ([
        ['unexpected' => []] + $default,
        array_diff_key($default, ['location' => []]),
        ['general' => 'purpose'] + $default,
        ['general' => ['one' => 'purpose']] + $default,
        ['general' => []] + $default,
        ['general' => [null]] + $default,
        ['general' => ['unknown']] + $default,
        ['general' => ['material']] + $default,
    ] as $invalid) {
        $this->putJson($url, ['igsn_field_layout' => $invalid, 'creator_display_limit' => 99])->assertUnprocessable();
    }
    $this->putJson($url, ['card_titles' => ['version_notice' => 'Hide']])->assertUnprocessable();
    expect($template->refresh()->creator_display_limit)->not->toBe(99);
});

it('uses final visibility on moves, reorders and resets and allows removal from hidden cards', function (): void {
    $this->actingAs(User::factory()->admin()->create());
    $template = LandingPageTemplate::factory()->igsn()->create();
    $url = "/landing-pages/{$template->id}";
    $layout = IgsnFieldLayout::defaults();
    $layout['igsn_drilling'][] = array_shift($layout['igsn_methods']);
    $this->putJson($url, ['igsn_field_layout' => $layout])->assertUnprocessable()->assertJsonValidationErrors('igsn_field_layout.igsn_drilling');
    $this->putJson($url, [
        'igsn_field_layout' => $layout,
        'left_column_order' => [...$template->left_column_order, 'igsn_drilling'],
        'right_column_order' => $template->right_column_order,
        'hidden_sections' => array_values(array_diff($template->hidden_sections, ['igsn_drilling'])),
    ])->assertOk();
    $this->putJson($url, ['igsn_field_layout' => null])->assertUnprocessable()->assertJsonValidationErrors('igsn_field_layout.igsn_methods');
    $layout['general'] = array_reverse($layout['general']);
    $this->putJson($url, [
        'igsn_field_layout' => $layout,
        'left_column_order' => array_values(array_diff($template->left_column_order, ['general'])),
        'right_column_order' => $template->right_column_order,
        'hidden_sections' => [...$template->hidden_sections, 'general'],
    ])->assertUnprocessable()->assertJsonValidationErrors('igsn_field_layout.general');
    $this->putJson($url, ['igsn_field_layout' => $layout])->assertOk();
    $this->putJson($url, [
        'igsn_field_layout' => null,
        'left_column_order' => [...$template->left_column_order, 'igsn_methods'],
        'right_column_order' => $template->right_column_order,
        'hidden_sections' => array_values(array_diff($template->hidden_sections, ['igsn_methods'])),
    ])->assertOk();
    expect($template->refresh()->igsn_field_layout)->toBeNull();
});

it('extends older layouts and falls back on corrupt metadata', function (): void {
    $template = LandingPageTemplate::factory()->igsn()->make();
    $layout = movedPurposeLayout();
    array_pop($layout['location']);
    $template->igsn_field_layout = $layout;
    expect(IgsnFieldLayout::forTemplate($template))->toBe(movedPurposeLayout());
    $template->igsn_field_layout = ['general' => ['invalid']] + $layout;
    Log::shouldReceive('warning')->twice();
    expect(IgsnFieldLayout::forTemplate($template))->toBeNull();
    $template->setAttribute('igsn_field_layout', 'invalid');
    $template->setAttribute('card_titles', ['general' => ['invalid'], 'usage' => ' ', 'version_notice' => 'Invalid', 'dates' => 'Timeline']);
    expect($template->customTitles())->toBe(['dates' => 'Timeline']);
    expect(IgsnFieldLayout::forTemplate($template))->toBeNull();
});
