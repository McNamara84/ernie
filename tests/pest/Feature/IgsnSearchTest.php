<?php

declare(strict_types=1);

/**
 * IGSN Search Feature Tests
 *
 * Tests for the search functionality on the IGSN list page (/igsns).
 * Search filters on DOI (where IGSN is stored) and title values.
 */

use App\Models\IgsnMetadata;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\TitleType;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;

uses(RefreshDatabase::class);

beforeEach(function () {
    $this->artisan('db:seed', ['--class' => 'TitleTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'ResourceTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'DateTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'DescriptionTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'ContributorTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'IdentifierTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'RelationTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'FunderIdentifierTypeSeeder']);

    $this->user = User::factory()->admin()->create();
});

/**
 * Helper to create an IGSN resource with a given DOI and title.
 */
function createSearchableIgsn(string $igsn, string $title = 'Untitled'): Resource
{
    $physicalObjectType = ResourceType::where('slug', 'physical-object')->first();
    $mainTitleType = TitleType::where('slug', 'MainTitle')->first();

    $resource = Resource::create([
        'doi' => $igsn,
        'publication_year' => '2025',
        'version' => '1.0',
        'resource_type_id' => $physicalObjectType->id,
    ]);

    $resource->titles()->create([
        'value' => $title,
        'title_type_id' => $mainTitleType->id,
    ]);

    IgsnMetadata::create([
        'resource_id' => $resource->id,
        'sample_type' => 'rock core',
        'material' => 'granite',
        'upload_status' => 'pending',
    ]);

    return $resource;
}

describe('IGSN Search', function () {
    it('returns all IGSNs when no search parameter is provided', function () {
        createSearchableIgsn('IGSN-ALPHA-001', 'Alpha Sample');
        createSearchableIgsn('IGSN-BETA-002', 'Beta Sample');
        createSearchableIgsn('IGSN-GAMMA-003', 'Gamma Sample');

        $response = $this->actingAs($this->user)->get('/igsns');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 3)
            ->where('search', '')
        );
    });

    it('returns all IGSNs when search parameter is empty', function () {
        createSearchableIgsn('IGSN-ALPHA-001', 'Alpha Sample');
        createSearchableIgsn('IGSN-BETA-002', 'Beta Sample');

        $response = $this->actingAs($this->user)->get('/igsns?search=');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 2)
        );
    });

    it('ignores search terms shorter than 3 characters', function () {
        createSearchableIgsn('IGSN-AB-001', 'AB Sample');
        createSearchableIgsn('IGSN-CD-002', 'CD Sample');

        $response = $this->actingAs($this->user)->get('/igsns?search=AB');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 2)
            ->where('search', '')
        );
    });

    it('filters IGSNs by DOI search', function () {
        createSearchableIgsn('IGSN-ALPHA-001', 'Alpha Sample');
        createSearchableIgsn('IGSN-BETA-002', 'Beta Sample');
        createSearchableIgsn('IGSN-GAMMA-003', 'Gamma Sample');

        $response = $this->actingAs($this->user)->get('/igsns?search=BETA');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('igsns.0.igsn', 'IGSN-BETA-002')
            ->where('search', 'BETA')
        );
    });

    it('filters IGSNs by title search', function () {
        createSearchableIgsn('IGSN-001', 'Sediment Core from Lake Constance');
        createSearchableIgsn('IGSN-002', 'Rock Sample from Alps');
        createSearchableIgsn('IGSN-003', 'Soil Sample from Black Forest');

        $response = $this->actingAs($this->user)->get('/igsns?'.http_build_query(['search' => 'Lake Constance']));

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('igsns.0.title', 'Sediment Core from Lake Constance')
        );
    });

    it('is case-insensitive when searching', function () {
        createSearchableIgsn('IGSN-UPPER-001', 'Granite Core');
        createSearchableIgsn('IGSN-LOWER-002', 'Basalt Sample');

        // Search with lowercase for uppercase DOI
        $response = $this->actingAs($this->user)->get('/igsns?search=upper');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('igsns.0.igsn', 'IGSN-UPPER-001')
        );
    });

    it('returns no results when search matches nothing', function () {
        createSearchableIgsn('IGSN-001', 'Some Sample');

        $response = $this->actingAs($this->user)->get('/igsns?search=nonexistent');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 0)
        );
    });

    it('preserves sort parameters when searching', function () {
        createSearchableIgsn('IGSN-AAA', 'Zebra Sample');
        createSearchableIgsn('IGSN-ZZZ', 'Alpha Sample');

        $response = $this->actingAs($this->user)->get('/igsns?search=Sample&sort=title&direction=asc');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 2)
            ->where('sort.key', 'title')
            ->where('sort.direction', 'asc')
            ->where('search', 'Sample')
            ->where('igsns.0.title', 'Alpha Sample')
            ->where('igsns.1.title', 'Zebra Sample')
        );
    });

    it('matches partial DOI strings', function () {
        createSearchableIgsn('10.12345/IGSN.SAMPLE.001', 'First Sample');
        createSearchableIgsn('10.67890/IGSN.SAMPLE.002', 'Second Sample');

        $response = $this->actingAs($this->user)->get('/igsns?search=12345');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('igsns.0.igsn', '10.12345/IGSN.SAMPLE.001')
        );
    });

    it('finds a sample by every form of its IGSN', function (string $storedIgsn, string $search) {
        createSearchableIgsn($storedIgsn);
        createSearchableIgsn('10.60510/GFOTHER0002');
        $this->actingAs($this->user);

        foreach (['list', 'hierarchy'] as $view) {
            $this->get('/igsns?'.http_build_query(['view' => $view, 'search' => $search]))
                ->assertOk()
                ->assertInertia(fn ($page) => $page
                    ->has('igsns', 1)
                    ->where('igsns.0.igsn', $storedIgsn)
                    ->where('search', $search)
                );
        }

        $this->getJson('/igsns/count?'.http_build_query(['search' => $search]))
            ->assertOk()
            ->assertJsonPath('filtered_total', 1);
    })->with([
        'registered' => '10.60510/GFABC0001',
        'not registered yet' => 'GFABC0001',
    ])->with([
        'GFABC0001',
        'igsn:GFABC0001',
        '10.60510/GFABC0001',
        'doi:10.60510/gfabc0001',
        'https://doi.org/10.60510/GFABC0001',
        'http://dx.doi.org/10.60510/GFABC0001',
        'https://igsn.org/GFABC0001',
        'https://igsn.org/10.60510/GFABC0001',
        'https://hdl.handle.net/10273/GFABC0001',
    ]);

    it('compares a full IGSN DOI with the start of an unregistered IGSN', function () {
        createSearchableIgsn('ABC_0001');
        createSearchableIgsn('XABC_0001');
        createSearchableIgsn('ABC-0001');
        createSearchableIgsn('10.12345/ABC_0001');

        $this->actingAs($this->user)->get('/igsns?'.http_build_query(['search' => '10.60510/ABC_0001']))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->has('igsns', 1)
                ->where('igsns.0.igsn', 'ABC_0001')
            );

        $this->get('/igsns?'.http_build_query(['search' => '10.60510/1']))
            ->assertOk()
            ->assertInertia(fn ($page) => $page->has('igsns', 0));
    });

    it('finds samples that contain all words in any order, distance and field', function (string $search) {
        createSearchableIgsn('10.60510/GFABC0001', 'Rock from Ornavasso');
        createSearchableIgsn('10.60510/GFABC0002', 'Rock from Potsdam');
        createSearchableIgsn('10.60510/GFOTHER0003', 'Marble of Ornavasso');
        $this->actingAs($this->user);

        foreach (['list', 'hierarchy'] as $view) {
            $this->get('/igsns?'.http_build_query(['view' => $view, 'search' => $search]))
                ->assertOk()
                ->assertInertia(fn ($page) => $page
                    ->has('igsns', 1)
                    ->where('igsns.0.igsn', '10.60510/GFABC0001')
                    ->where('search', $search)
                );
        }

        $this->getJson('/igsns/count?'.http_build_query(['search' => $search]))
            ->assertOk()
            ->assertJsonPath('filtered_total', 1);
    })->with([
        'distance' => 'Rock Ornavasso',
        'order' => 'ornavasso ROCK',
        'phrase' => '"Rock from Ornavasso"',
        'phrase and word' => 'Ornavasso "Rock from"',
        'title and part of the IGSN' => 'Ornavasso GFABC',
        'title and IGSN link' => 'Rock https://igsn.org/GFABC0001',
    ]);

    it('finds a quoted phrase only if its words are next to each other', function () {
        createSearchableIgsn('IGSN-001', 'Rock from Ornavasso');

        $this->actingAs($this->user)->get('/igsns?'.http_build_query(['search' => '"Rock Ornavasso"']))
            ->assertOk()
            ->assertInertia(fn ($page) => $page->has('igsns', 0));
    });

    it('passes search prop back to frontend', function () {
        createSearchableIgsn('IGSN-001', 'Test Sample');

        $response = $this->actingAs($this->user)->get('/igsns?search=Test');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->where('search', 'Test')
        );
    });

    it('escapes SQL LIKE wildcards so they match literally', function () {
        createSearchableIgsn('10.5%/IGSN.SPECIAL', 'Percent Sample');
        createSearchableIgsn('10.500/IGSN.NORMAL', 'Normal Sample');
        createSearchableIgsn('IGSN_v2_CORE', 'Underscore Sample');
        createSearchableIgsn('IGSN-v2-CORE', 'Dash Sample');

        // "10.5%" should match only the literal percent, not act as a wildcard
        $response = $this->actingAs($this->user)->get('/igsns?'.http_build_query(['search' => '10.5%']));

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('igsns.0.igsn', '10.5%/IGSN.SPECIAL')
        );

        // "_v2_" should match only the literal underscore, not any single character
        $response = $this->actingAs($this->user)->get('/igsns?'.http_build_query(['search' => '_v2_']));

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('igsns.0.igsn', 'IGSN_v2_CORE')
        );
    });

    it('returns correct totalCount when search is active', function () {
        createSearchableIgsn('IGSN-ALPHA-001', 'Alpha Sample');
        createSearchableIgsn('IGSN-BETA-002', 'Beta Sample');
        createSearchableIgsn('IGSN-GAMMA-003', 'Gamma Sample');

        // Search matches only 1 of 3 IGSNs — totalCount should be 3
        $response = $this->actingAs($this->user)->get('/igsns?search=ALPHA');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('totalCount', null)
            ->where('pagination.total', null)
        );

        $this->actingAs($this->user)
            ->getJson('/igsns/count?search=ALPHA')
            ->assertOk()
            ->assertJsonPath('filtered_total', 1)
            ->assertJsonPath('inventory_total', 3);
    });
});
