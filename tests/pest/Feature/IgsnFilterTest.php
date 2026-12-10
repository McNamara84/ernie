<?php

declare(strict_types=1);

/**
 * IGSN Filter Feature Tests
 *
 * Tests for prefix and status filter functionality on the IGSN list page (/igsns).
 * Prefix filters on the DOI part before the slash, status filters on the projected workflow status.
 */

use App\Http\Requests\IndexIgsnsRequest;
use App\Models\Community;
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
 * Helper to create an IGSN resource with a given DOI, title, and status.
 */
function createFilterableIgsn(
    string $igsn,
    string $title = 'Untitled',
    string $status = 'curation',
    string $sampleType = 'rock core',
    string $material = 'granite',
    ?int $communityId = null,
): Resource {
    $physicalObjectType = ResourceType::where('slug', 'physical-object')->first();
    $mainTitleType = TitleType::where('slug', 'MainTitle')->first();

    $resource = Resource::create([
        'doi' => $igsn,
        'publication_year' => '2025',
        'version' => '1.0',
        'resource_type_id' => $physicalObjectType->id,
        'community_id' => $communityId,
        'force_review_status' => $status === 'review',
    ]);

    $resource->titles()->create([
        'value' => $title,
        'title_type_id' => $mainTitleType->id,
    ]);

    IgsnMetadata::create([
        'resource_id' => $resource->id,
        'sample_type' => $sampleType,
        'material' => $material,
        'upload_status' => 'uploaded',
    ]);

    return $resource;
}

// ============================================================================
// Pagination
// ============================================================================

describe('IGSN Pagination', function () {
    it('uses 100 IGSNs per page by default', function () {
        $this->actingAs($this->user)
            ->get('/igsns')
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('igsns/index')
                ->where('pagination.per_page', 100)
                ->where('pagination.current_page', 1)
            );
    });

    it('accepts every selectable page size in the URL ahead of the cookie', function (int $perPage) {
        $this->actingAs($this->user)
            ->withUnencryptedCookie(IndexIgsnsRequest::PAGE_SIZE_COOKIE, $perPage === 10 ? '1000' : '10')
            ->get('/igsns?per_page='.$perPage)
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('igsns/index')
                ->where('pagination.per_page', $perPage)
            );
    })->with([10, 100, 1000]);

    it('uses only supported page sizes from the cookie on a bare visit', function (string $cookie, int $perPage) {
        $this->actingAs($this->user)
            ->withUnencryptedCookie(IndexIgsnsRequest::PAGE_SIZE_COOKIE, $cookie)
            ->get('/igsns')
            ->assertOk()
            ->assertInertia(fn ($page) => $page->where('pagination.per_page', $perPage));
    })->with([
        '10' => ['10', 10],
        '100' => ['100', 100],
        '1000' => ['1000', 1000],
        'legacy size' => ['25', 100],
        'noncanonical' => ['010', 100],
        'unsupported' => ['11', 100],
        'malformed' => ['10rows', 100],
    ]);

    it('normalizes unsupported legacy page sizes to the default', function (int $perPage) {
        $this->actingAs($this->user)
            ->withUnencryptedCookie(IndexIgsnsRequest::PAGE_SIZE_COOKIE, '10')
            ->get('/igsns?per_page='.$perPage)
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('igsns/index')
                ->where('pagination.per_page', 100)
            );
    })->with([25, 50]);

    it('rejects unsupported page sizes in the URL with a valid cookie', function (int $perPage) {
        $this->actingAs($this->user)
            ->withCredentials()
            ->withUnencryptedCookie(IndexIgsnsRequest::PAGE_SIZE_COOKIE, '10')
            ->getJson('/igsns?per_page='.$perPage)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['per_page']);
    })->with([0, 11, 1001]);

    it('returns the requested page', function () {
        foreach (range(1, 11) as $index) {
            createFilterableIgsn('10.60516/PAGE'.$index, 'Sample '.$index);
        }

        $this->actingAs($this->user)
            ->get('/igsns?per_page=10&page=2')
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('igsns/index')
                ->has('igsns', 1)
                ->where('pagination.current_page', 2)
                ->where('pagination.last_page', null)
                ->where('pagination.per_page', 10)
                ->where('pagination.total', null)
                ->where('pagination.has_more', false)
            );

        $this->actingAs($this->user)
            ->getJson('/igsns/count?per_page=10')
            ->assertOk()
            ->assertJsonPath('filtered_total', 11)
            ->assertJsonPath('last_page', 2);
    });
});

// ============================================================================
// Filter Options Endpoint
// ============================================================================

describe('IGSN Filter Options', function () {
    it('returns available prefixes and statuses', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A', 'curation');
        createFilterableIgsn('10.60516/AU1102', 'Sample B', 'review');
        createFilterableIgsn('10.58052/SSH001', 'Sample C', 'curation');

        $response = $this->actingAs($this->user)->get('/igsns/filter-options');

        $response->assertStatus(200);
        $response->assertJsonCount(2, 'prefixes');
        $response->assertJsonFragment(['prefixes' => ['10.58052', '10.60516']]);
        $response->assertJsonCount(2, 'statuses');
        $response->assertJson(['statuses' => ['curation', 'review']]);
        $response->assertJson(['communities' => []]);
    });

    it('returns empty arrays when no IGSNs exist', function () {
        $response = $this->actingAs($this->user)->get('/igsns/filter-options');

        $response->assertStatus(200);
        $response->assertJson([
            'prefixes' => [],
            'statuses' => [],
            'communities' => [],
        ]);
    });

    it('excludes DOIs without a slash from prefixes', function () {
        createFilterableIgsn('IGSN-NO-SLASH', 'No Slash Sample');
        createFilterableIgsn('10.60516/AU1101', 'Valid Sample');

        $response = $this->actingAs($this->user)->get('/igsns/filter-options');

        $response->assertStatus(200);
        $response->assertJsonCount(1, 'prefixes');
        $response->assertJsonFragment(['prefixes' => ['10.60516']]);
    });

    it('returns sorted prefixes', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A');
        createFilterableIgsn('10.58052/SSH001', 'Sample B');
        createFilterableIgsn('10.58095/MBCR001', 'Sample C');

        $response = $this->actingAs($this->user)->get('/igsns/filter-options');

        $response->assertStatus(200);
        $prefixes = $response->json('prefixes');
        expect($prefixes)->toBe(['10.58052', '10.58095', '10.60516']);
    });

    it('returns only sorted communities assigned to IGSNs', function () {
        $alphaCommunity = Community::factory()->create(['name' => 'Alpha Samples']);
        $betaCommunity = Community::factory()->create(['name' => 'Beta Samples']);
        $regularResourceCommunity = Community::factory()->create(['name' => 'Regular Resources']);
        Community::factory()->create(['name' => 'Unused Community']);

        createFilterableIgsn('10.60516/AU1101', 'Beta Sample', communityId: $betaCommunity->id);
        createFilterableIgsn('10.60516/AU1102', 'Alpha Sample', communityId: $alphaCommunity->id);

        $datasetType = ResourceType::where('slug', 'dataset')->firstOrFail();
        Resource::factory()->create([
            'resource_type_id' => $datasetType->id,
            'community_id' => $regularResourceCommunity->id,
        ]);

        $this->actingAs($this->user)
            ->get('/igsns/filter-options')
            ->assertOk()
            ->assertJsonPath('communities', [
                ['id' => $alphaCommunity->id, 'name' => 'Alpha Samples'],
                ['id' => $betaCommunity->id, 'name' => 'Beta Samples'],
            ]);
    });

    it('requires authentication', function () {
        $response = $this->get('/igsns/filter-options');

        $response->assertRedirect('/login');
    });
});

// ============================================================================
// Prefix Filter
// ============================================================================

describe('IGSN Prefix Filter', function () {
    it('filters IGSNs by prefix', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A');
        createFilterableIgsn('10.60516/AU1102', 'Sample B');
        createFilterableIgsn('10.58052/SSH001', 'Sample C');

        $response = $this->actingAs($this->user)->get('/igsns?prefix=10.60516');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 2)
            ->where('filters.prefix', '10.60516')
        );
    });

    it('returns all IGSNs when prefix is empty', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A');
        createFilterableIgsn('10.58052/SSH001', 'Sample B');

        $response = $this->actingAs($this->user)->get('/igsns?prefix=');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 2)
            ->where('filters.prefix', '')
        );
    });

    it('returns no results for non-existent prefix', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A');

        $response = $this->actingAs($this->user)->get('/igsns?prefix=10.99999');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 0)
        );
    });
});

// ============================================================================
// Status Filter
// ============================================================================

describe('IGSN Status Filter', function () {
    it('filters IGSNs by status', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A', 'curation');
        createFilterableIgsn('10.60516/AU1102', 'Sample B', 'review');
        createFilterableIgsn('10.58052/SSH001', 'Sample C', 'curation');

        $response = $this->actingAs($this->user)->get('/igsns?status=curation');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 2)
            ->where('filters.status', 'curation')
        );
    });

    it('returns all IGSNs when status is empty', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A', 'curation');
        createFilterableIgsn('10.60516/AU1102', 'Sample B', 'review');

        $response = $this->actingAs($this->user)->get('/igsns?status=');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 2)
            ->where('filters.status', '')
        );
    });

    it('ignores invalid status values', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A', 'curation');
        createFilterableIgsn('10.60516/AU1102', 'Sample B', 'review');

        $response = $this->actingAs($this->user)->get('/igsns?status=invalid_status');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 2)
            ->where('filters.status', '')
        );
    });
});

// ============================================================================
// Community Filter
// ============================================================================

describe('IGSN Community Filter', function () {
    it('filters IGSNs by one community', function (string $key): void {
        $selectedCommunity = Community::factory()->create();
        $otherCommunity = Community::factory()->create();

        $selectedIgsn = createFilterableIgsn('10.60516/AU1101', 'Selected Sample', communityId: $selectedCommunity->id);
        createFilterableIgsn('10.60516/AU1102', 'Other Sample', communityId: $otherCommunity->id);
        createFilterableIgsn('10.60516/AU1103', 'Unassigned Sample');

        $this->actingAs($this->user)
            ->get('/igsns?'.$key.'='.$selectedCommunity->id)
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('igsns/index')
                ->has('igsns', 1)
                ->where('igsns.0.id', $selectedIgsn->id)
                ->where('filters.community_id', $selectedCommunity->id)
                ->missing('filters.without_community')
                ->where('pagination.total', null)
                ->where('totalCount', null)
            );

        $this->actingAs($this->user)
            ->getJson('/igsns/count?'.$key.'='.$selectedCommunity->id)
            ->assertOk()
            ->assertJsonPath('filtered_total', 1)
            ->assertJsonPath('inventory_total', 3);
    })->with(['community_id', 'datacenter_id']);

    it('filters IGSNs without a community', function (string $key): void {
        $community = Community::factory()->create();

        createFilterableIgsn('10.60516/AU1101', 'Assigned Sample', communityId: $community->id);
        $unassignedIgsn = createFilterableIgsn('10.60516/AU1102', 'Unassigned Sample');

        $this->actingAs($this->user)
            ->get('/igsns?'.$key.'=1')
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('igsns/index')
                ->has('igsns', 1)
                ->where('igsns.0.id', $unassignedIgsn->id)
                ->where('filters.without_community', true)
                ->missing('filters.community_id')
                ->where('pagination.total', null)
                ->where('totalCount', null)
            );

        $this->actingAs($this->user)
            ->getJson('/igsns/count?'.$key.'=1')
            ->assertOk()
            ->assertJsonPath('filtered_total', 1)
            ->assertJsonPath('inventory_total', 2);
    })->with(['without_community', 'without_datacenter']);

    it('combines community, prefix, status, and search filters', function () {
        $selectedCommunity = Community::factory()->create();
        $otherCommunity = Community::factory()->create();

        $match = createFilterableIgsn(
            '10.60516/AU1101',
            'Granite Match',
            'curation',
            communityId: $selectedCommunity->id,
        );
        createFilterableIgsn('10.60516/AU1102', 'Basalt', 'curation', communityId: $selectedCommunity->id);
        createFilterableIgsn('10.60516/AU1103', 'Granite Registered', 'review', communityId: $selectedCommunity->id);
        createFilterableIgsn('10.58052/SSH001', 'Granite Other Prefix', 'curation', communityId: $selectedCommunity->id);
        createFilterableIgsn('10.60516/AU1104', 'Granite Other Community', 'curation', communityId: $otherCommunity->id);

        $this->actingAs($this->user)
            ->get('/igsns?community_id='.$selectedCommunity->id.'&prefix=10.60516&status=curation&search=Granite')
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('igsns/index')
                ->has('igsns', 1)
                ->where('igsns.0.id', $match->id)
                ->where('filters.community_id', $selectedCommunity->id)
                ->where('filters.prefix', '10.60516')
                ->where('filters.status', 'curation')
                ->where('search', 'Granite')
                ->where('pagination.total', null)
                ->where('totalCount', null)
            );

        $this->actingAs($this->user)
            ->getJson('/igsns/count?community_id='.$selectedCommunity->id.'&prefix=10.60516&status=curation&search=Granite')
            ->assertOk()
            ->assertJsonPath('filtered_total', 1)
            ->assertJsonPath('inventory_total', 5);
    });

    it('rejects unknown and mutually exclusive community filters', function () {
        $community = Community::factory()->create();

        $this->actingAs($this->user)
            ->getJson('/igsns?community_id=999999')
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['community_id']);

        $this->actingAs($this->user)
            ->getJson('/igsns?community_id='.$community->id.'&without_community=1')
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['community_id']);
    });
});

// ============================================================================
// Combined Filters
// ============================================================================

describe('IGSN Combined Filters', function () {
    it('combines prefix and status filters', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A', 'curation');
        createFilterableIgsn('10.60516/AU1102', 'Sample B', 'review');
        createFilterableIgsn('10.58052/SSH001', 'Sample C', 'curation');
        createFilterableIgsn('10.58052/SSH002', 'Sample D', 'review');

        $response = $this->actingAs($this->user)->get('/igsns?prefix=10.60516&status=curation');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('igsns.0.igsn', '10.60516/AU1101')
            ->where('filters.prefix', '10.60516')
            ->where('filters.status', 'curation')
        );
    });

    it('combines prefix filter with search', function () {
        createFilterableIgsn('10.60516/AU1101', 'Alpha Sample', 'curation');
        createFilterableIgsn('10.60516/AU1102', 'Beta Sample', 'curation');
        createFilterableIgsn('10.58052/SSH001', 'Alpha Sample SSH', 'curation');

        $response = $this->actingAs($this->user)->get('/igsns?prefix=10.60516&search=Alpha');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('igsns.0.igsn', '10.60516/AU1101')
        );
    });

    it('combines all filters together', function () {
        createFilterableIgsn('10.60516/AU1101', 'Alpha Sample', 'curation');
        createFilterableIgsn('10.60516/AU1102', 'Alpha Registered', 'review');
        createFilterableIgsn('10.58052/SSH001', 'Alpha SSH', 'curation');
        createFilterableIgsn('10.60516/AU1103', 'Beta Sample', 'curation');

        $response = $this->actingAs($this->user)->get('/igsns?prefix=10.60516&status=curation&search=Alpha');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 1)
            ->where('igsns.0.igsn', '10.60516/AU1101')
        );
    });

    it('returns correct totalCount with active filters', function () {
        createFilterableIgsn('10.60516/AU1101', 'Sample A', 'curation');
        createFilterableIgsn('10.60516/AU1102', 'Sample B', 'review');
        createFilterableIgsn('10.58052/SSH001', 'Sample C', 'curation');

        $response = $this->actingAs($this->user)->get('/igsns?prefix=10.60516');

        $response->assertStatus(200);
        $response->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->has('igsns', 2)
            ->where('totalCount', null)
            ->where('pagination.total', null)
        );

        $this->actingAs($this->user)
            ->getJson('/igsns/count?status=curation')
            ->assertOk()
            ->assertJsonPath('filtered_total', 2)
            ->assertJsonPath('inventory_total', 3);
    });
});
