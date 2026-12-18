<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use App\Http\Controllers\LandingPageTemplateController;
use App\Http\Requests\LandingPageTemplate\UploadLandingPageTemplateLogoRequest;
use App\Http\Requests\StoreLandingPageTemplateRequest;
use App\Http\Requests\UpdateLandingPageTemplateRequest;
use App\Models\Community;
use App\Models\DateType;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\Title;
use App\Models\User;
use App\Policies\LandingPageTemplatePolicy;
use App\Services\PortalCacheInvalidationService;
use Database\Factories\LandingPageTemplateFactory;
use Database\Seeders\LandingPageTemplateSeeder;
use Illuminate\Contracts\Filesystem\Filesystem;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Storage;

covers(
    LandingPageTemplateController::class,
    UploadLandingPageTemplateLogoRequest::class,
    LandingPageTemplate::class,
    LandingPageTemplatePolicy::class,
    StoreLandingPageTemplateRequest::class,
    UpdateLandingPageTemplateRequest::class,
    LandingPageTemplateFactory::class,
    LandingPageTemplateSeeder::class,
);

uses()->group('landing-page-templates');

beforeEach(function (): void {
    $this->admin = User::factory()->admin()->create();
    $this->groupLeader = User::factory()->groupLeader()->create();
    $this->curator = User::factory()->curator()->create();
    $this->beginner = User::factory()->beginner()->create();

    // Ensure both system-owned default templates exist using production self-heal logic.
    $systemTemplates = LandingPageTemplate::ensureSystemTemplatesExist();
    $this->defaultTemplate = $systemTemplates[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE];
    $this->igsnDefaultTemplate = $systemTemplates[LandingPageTemplate::TEMPLATE_TYPE_IGSN];
});

it('maps each template type to its community assignment column', function (): void {
    expect(LandingPageTemplate::communityAssignmentColumnForType(LandingPageTemplate::TEMPLATE_TYPE_RESOURCE))
        ->toBe('landing_page_template_id')
        ->and(LandingPageTemplate::communityAssignmentColumnForType(LandingPageTemplate::TEMPLATE_TYPE_IGSN))
        ->toBe('igsn_landing_page_template_id')
        ->and(fn () => LandingPageTemplate::communityAssignmentColumnForType('unsupported'))
        ->toThrow(InvalidArgumentException::class, 'Unsupported landing-page template type [unsupported].');
});

describe('Flexible IGSN layout zones', function (): void {
    it('accepts every IGSN module in either visible column or the hidden zone', function (): void {
        expect(LandingPageTemplate::isValidIgsnSectionLayout(
            LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS,
            LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
            LandingPageTemplate::IGSN_HIDDEN_SECTIONS,
        ))->toBeTrue()
            ->and(LandingPageTemplate::isValidIgsnSectionLayout([], LandingPageTemplate::IGSN_SECTIONS, []))->toBeTrue()
            ->and(LandingPageTemplate::isValidIgsnSectionLayout(LandingPageTemplate::IGSN_SECTIONS, [], []))->toBeTrue();
    });

    it('rejects missing duplicate unknown and hidden version-notice modules across zones', function (): void {
        $withoutImage = array_values(array_filter(
            LandingPageTemplate::IGSN_HIDDEN_SECTIONS,
            static fn (string $key): bool => $key !== 'sample_image',
        ));

        expect(LandingPageTemplate::isValidIgsnSectionLayout(
            LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS,
            LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
            $withoutImage,
        ))->toBeFalse()
            ->and(LandingPageTemplate::isValidIgsnSectionLayout(
                [...LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS, 'location'],
                LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
                LandingPageTemplate::IGSN_HIDDEN_SECTIONS,
            ))->toBeFalse()
            ->and(LandingPageTemplate::isValidIgsnSectionLayout(
                [...LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS, 'unknown'],
                LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
                LandingPageTemplate::IGSN_HIDDEN_SECTIONS,
            ))->toBeFalse()
            ->and(LandingPageTemplate::isValidIgsnSectionLayout(
                LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS,
                array_values(array_filter(
                    LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
                    static fn (string $key): bool => $key !== 'version_notice',
                )),
                ['version_notice', ...LandingPageTemplate::IGSN_HIDDEN_SECTIONS],
            ))->toBeFalse();
    });

    it('persists a three-zone IGSN layout and requires all zones together', function (): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        $left = ['sample_image', 'location'];
        $right = array_values(array_filter(
            LandingPageTemplate::IGSN_SECTIONS,
            static fn (string $key): bool => ! in_array($key, ['sample_image', 'location'], true),
        ));

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => $left,
                'right_column_order' => $right,
                'hidden_sections' => [],
            ])
            ->assertOk();

        expect($template->fresh()->left_column_order)->toBe($left)
            ->and($template->fresh()->right_column_order)->toBe($right)
            ->and($template->fresh()->hidden_sections)->toBe([]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", ['left_column_order' => LandingPageTemplate::IGSN_SECTIONS])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['right_column_order', 'hidden_sections']);
    });
});

describe('Flexible Resource template columns', function (): void {
    it('accepts every Resource module in either column including an empty column', function (): void {
        expect(LandingPageTemplate::isValidResourceSectionLayout(
            LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
            LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
        ))->toBeTrue()
            ->and(LandingPageTemplate::isValidResourceSectionLayout([], LandingPageTemplate::RESOURCE_SECTIONS))->toBeTrue()
            ->and(LandingPageTemplate::isValidResourceSectionLayout(LandingPageTemplate::RESOURCE_SECTIONS, []))->toBeTrue();
    });

    it('rejects incomplete duplicate foreign and regrouped Resource layouts', function (): void {
        $withoutLocation = array_values(array_filter(
            LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
            static fn (string $key): bool => $key !== 'location',
        ));
        $splitMetadata = [
            'abstract',
            'location',
            ...array_values(array_filter(
                LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
                static fn (string $key): bool => ! in_array($key, ['abstract', 'location'], true),
            )),
        ];

        expect(LandingPageTemplate::isValidResourceSectionLayout(
            LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
            $withoutLocation,
        ))->toBeFalse()
            ->and(LandingPageTemplate::isValidResourceSectionLayout(
                [...LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS, 'location'],
                LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
            ))->toBeFalse()
            ->and(LandingPageTemplate::isValidResourceSectionLayout(
                [...LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS, 'sample_image'],
                LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
            ))->toBeFalse()
            ->and(LandingPageTemplate::isValidResourceSectionLayout(
                LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
                $splitMetadata,
            ))->toBeFalse();
    });

    it('normalizes legacy Resource layouts while preserving known cross-column ownership', function (): void {
        $orders = LandingPageTemplate::normalizeResourceSectionOrders(
            ['location', 'descriptions', 'files', 'files', 'unknown'],
            ['contact', 'abstract'],
        );
        $combined = [...$orders['left'], ...$orders['right']];

        expect(LandingPageTemplate::isValidResourceSectionLayout($orders['left'], $orders['right']))->toBeTrue()
            ->and($combined)->toHaveCount(count(LandingPageTemplate::RESOURCE_SECTIONS))
            ->and(collect($combined)->duplicates()->all())->toBe([])
            ->and($orders['left'][0])->toBe('location')
            ->and($orders['right'][0])->toBe('contact');
    });

    it('persists a cross-column Resource layout and requires both columns together', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $left = array_values(array_filter(
            LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
            static fn (string $key): bool => $key !== 'files',
        ));
        $right = ['files', ...LandingPageTemplate::RIGHT_COLUMN_SECTIONS];

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => $left,
                'right_column_order' => $right,
            ])
            ->assertOk();

        expect($template->fresh()->left_column_order)->toBe($left)
            ->and($template->fresh()->right_column_order)->toBe($right);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", ['left_column_order' => LandingPageTemplate::RESOURCE_SECTIONS])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('right_column_order');
    });

    it('rejects IGSN-only modules and metadata block splitting in Resource layouts', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => [...LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS, 'general'],
                'right_column_order' => LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('left_column_order.6');

        $splitRight = [
            'abstract',
            'location',
            ...array_values(array_filter(
                LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
                static fn (string $key): bool => ! in_array($key, ['abstract', 'location'], true),
            )),
        ];

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
                'right_column_order' => $splitRight,
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('right_column_order');
    });
});

function locationFirstRightColumnOrder(): array
{
    return [
        'location',
        ...array_values(array_filter(
            LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
            static fn (string $key): bool => $key !== 'location',
        )),
    ];
}

// ─── Authorization ───────────────────────────────────────────────────────────

describe('Authorization', function (): void {
    it('allows admins to view template index', function (): void {
        $this->actingAs($this->admin)
            ->get('/landing-pages')
            ->assertOk();
    });

    it('allows group leaders to view template index', function (): void {
        $this->actingAs($this->groupLeader)
            ->get('/landing-pages')
            ->assertOk();
    });

    it('denies curators access to template index', function (): void {
        $this->actingAs($this->curator)
            ->get('/landing-pages')
            ->assertForbidden();
    });

    it('denies beginners access to template index', function (): void {
        $this->actingAs($this->beginner)
            ->get('/landing-pages')
            ->assertForbidden();
    });

    it('denies curator from creating templates', function (): void {
        $this->actingAs($this->curator)
            ->postJson('/landing-pages', ['name' => 'Test'])
            ->assertForbidden();
    });

    it('denies curator from updating templates', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->curator)
            ->putJson("/landing-pages/{$template->id}", ['name' => 'Updated'])
            ->assertForbidden();
    });

    it('denies curator from deleting templates', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->curator)
            ->deleteJson("/landing-pages/{$template->id}")
            ->assertForbidden();
    });
});

// ─── Index Page ──────────────────────────────────────────────────────────────

describe('Index', function (): void {
    it('returns template list via Inertia', function (): void {
        LandingPageTemplate::factory()->count(2)->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->get('/landing-pages')
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('landing-page-templates')
                ->has('templates', 4) // resource default + IGSN default + 2 custom
                ->where('templates.0.hidden_sections', [])
                ->where('templates.1.hidden_sections', LandingPageTemplate::IGSN_HIDDEN_SECTIONS)
                ->where('logoUploadConstraints', [
                    'minWidth' => 1080,
                    'minHeight' => 120,
                    'recommendedWidth' => 1800,
                    'recommendedHeight' => 200,
                    'maxWidth' => 2700,
                    'maxHeight' => 300,
                    'aspectRatio' => '9:1',
                    'aspectRatioValue' => 9,
                    'maxSizeKb' => 2048,
                    'formats' => ['PNG', 'JPG', 'JPEG', 'WebP'],
                ])
            );
    });

    it('returns every type including inactive options and serialized exclusions', function (): void {
        $activeDate = DateType::factory()->create([
            'name' => 'Alpha Date',
            'slug' => 'AlphaDate',
            'is_active' => true,
        ]);
        $inactiveDate = DateType::factory()->inactive()->create([
            'name' => 'Beta Date',
            'slug' => 'BetaDate',
        ]);
        $activeRelation = RelationType::query()->create([
            'name' => 'Alpha Relation',
            'slug' => 'AlphaRelation',
            'is_active' => true,
        ]);
        $inactiveRelation = RelationType::query()->create([
            'name' => 'Beta Relation',
            'slug' => 'BetaRelation',
            'is_active' => false,
        ]);
        $template = LandingPageTemplate::factory()->create(['name' => 'Visibility Template']);
        $template->excludedDateTypes()->attach($inactiveDate->id);
        $template->excludedRelationTypes()->attach($inactiveRelation->id);

        $this->actingAs($this->admin)
            ->get('/landing-pages')
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->has('dateTypes', 2)
                ->where('dateTypes.0.id', $activeDate->id)
                ->where('dateTypes.1.id', $inactiveDate->id)
                ->where('dateTypes.1.is_active', false)
                ->has('relationTypes', 2)
                ->where('relationTypes.0.id', $activeRelation->id)
                ->where('relationTypes.1.id', $inactiveRelation->id)
                ->where('relationTypes.1.is_active', false)
                ->where('templates.2.excluded_date_type_ids', [$inactiveDate->id])
                ->where('templates.2.excluded_relation_type_ids', [$inactiveRelation->id])
            );
    });

    it('orders defaults first and keeps resource templates ahead of igsn templates', function (): void {
        LandingPageTemplate::factory()->create([
            'name' => 'Zulu Resource Clone',
            'template_type' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
            'created_by' => $this->admin->id,
        ]);

        LandingPageTemplate::factory()->create([
            'name' => 'Alpha Resource Clone',
            'template_type' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
            'created_by' => $this->admin->id,
        ]);

        LandingPageTemplate::factory()->igsn()->create([
            'name' => 'Zulu IGSN Clone',
            'created_by' => $this->admin->id,
        ]);

        LandingPageTemplate::factory()->igsn()->create([
            'name' => 'Alpha IGSN Clone',
            'created_by' => $this->admin->id,
        ]);

        $this->actingAs($this->admin)
            ->get('/landing-pages')
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('templates.0.name', LandingPageTemplate::DEFAULT_TEMPLATE_NAME)
                ->where('templates.1.name', LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_NAME)
                ->where('templates.2.name', 'Alpha Resource Clone')
                ->where('templates.3.name', 'Zulu Resource Clone')
                ->where('templates.4.name', 'Alpha IGSN Clone')
                ->where('templates.5.name', 'Zulu IGSN Clone')
            );
    });
});

// ─── Clone (Store) ───────────────────────────────────────────────────────────

describe('Clone', function (): void {
    it('clones the default template with a new name', function (): void {
        $response = $this->actingAs($this->admin)
            ->postJson('/landing-pages', ['name' => 'My Custom Template']);

        $response->assertCreated();

        $template = LandingPageTemplate::where('name', 'My Custom Template')->first();

        expect($template)->not->toBeNull()
            ->and($template->is_default)->toBeFalse()
            ->and($template->created_by)->toBe($this->admin->id)
            ->and($template->right_column_order)->toBe(LandingPageTemplate::RIGHT_COLUMN_SECTIONS)
            ->and($template->left_column_order)->toBe(LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS)
            ->and($template->creator_display_limit)->toBe(LandingPageTemplate::DEFAULT_DISPLAY_LIMIT)
            ->and($template->contributor_display_limit)->toBe(LandingPageTemplate::DEFAULT_DISPLAY_LIMIT)
            ->and($template->citation_author_display_limit)->toBe(LandingPageTemplate::DEFAULT_DISPLAY_LIMIT)
            ->and($template->excludedDateTypes()->exists())->toBeFalse()
            ->and($template->excludedRelationTypes()->exists())->toBeFalse();
    });

    it('copies display limits from the selected default template when cloning', function (): void {
        $this->defaultTemplate->update([
            'creator_display_limit' => 25,
            'contributor_display_limit' => 75,
            'citation_author_display_limit' => 11,
        ]);

        $response = $this->actingAs($this->admin)
            ->postJson('/landing-pages', ['name' => 'Limited Clone']);

        $response->assertCreated();

        $template = LandingPageTemplate::where('name', 'Limited Clone')->first();

        expect($template)->not->toBeNull()
            ->and($template?->creator_display_limit)->toBe(25)
            ->and($template?->contributor_display_limit)->toBe(75)
            ->and($template?->citation_author_display_limit)->toBe(11);
    });

    it('rejects duplicate names', function (): void {
        LandingPageTemplate::factory()->create([
            'name' => 'Existing Template',
            'created_by' => $this->admin->id,
        ]);

        $this->actingAs($this->admin)
            ->postJson('/landing-pages', ['name' => 'Existing Template'])
            ->assertJsonValidationErrors(['name']);
    });

    it('rejects empty name', function (): void {
        $this->actingAs($this->admin)
            ->postJson('/landing-pages', ['name' => ''])
            ->assertJsonValidationErrors(['name']);
    });

    it('generates a unique slug', function (): void {
        $this->actingAs($this->admin)
            ->postJson('/landing-pages', ['name' => 'My Template']);

        $template = LandingPageTemplate::where('name', 'My Template')->first();

        expect($template->slug)->toStartWith('my-template');
    });

    it('self-heals when the default template is missing and still clones successfully', function (): void {
        LandingPageTemplate::query()->delete();

        $response = $this->actingAs($this->admin)
            ->postJson('/landing-pages', ['name' => 'Template Without Default']);

        $response->assertCreated();

        $clonedTemplate = LandingPageTemplate::where('name', 'Template Without Default')->first();
        $restoredDefaultTemplate = LandingPageTemplate::where('slug', LandingPageTemplate::DEFAULT_TEMPLATE_SLUG)->first();

        expect($clonedTemplate)->not->toBeNull()
            ->and($clonedTemplate?->is_default)->toBeFalse()
            ->and($restoredDefaultTemplate)->not->toBeNull()
            ->and($restoredDefaultTemplate?->is_default)->toBeTrue();
    });

    it('restores is_default=true when default template slug row exists but is not marked as default', function (): void {
        LandingPageTemplate::query()->delete();

        $staleDefault = LandingPageTemplate::factory()->create([
            'slug' => LandingPageTemplate::DEFAULT_TEMPLATE_SLUG,
            'name' => 'Stale Default Template',
            'is_default' => false,
            'created_by' => $this->admin->id,
        ]);

        $this->actingAs($this->admin)
            ->postJson('/landing-pages', ['name' => 'Recovered Clone'])
            ->assertCreated();

        expect($staleDefault->fresh()->is_default)->toBeTrue();
    });

    it('restores default template even when preferred default name is already taken', function (): void {
        LandingPageTemplate::query()->delete();

        LandingPageTemplate::factory()->create([
            'slug' => 'custom-template-slug',
            'name' => LandingPageTemplate::DEFAULT_TEMPLATE_NAME,
            'is_default' => false,
            'created_by' => $this->admin->id,
        ]);

        $this->actingAs($this->admin)
            ->postJson('/landing-pages', ['name' => 'Clone With Name Collision'])
            ->assertCreated();

        $restoredDefault = LandingPageTemplate::query()
            ->where('slug', LandingPageTemplate::DEFAULT_TEMPLATE_SLUG)
            ->first();

        expect($restoredDefault)->not->toBeNull()
            ->and($restoredDefault?->is_default)->toBeTrue()
            ->and($restoredDefault?->name)->not->toBe(LandingPageTemplate::DEFAULT_TEMPLATE_NAME)
            ->and($restoredDefault?->name)->toStartWith(LandingPageTemplate::DEFAULT_TEMPLATE_NAME);
    });

    it('creates canonical default slug and demotes other default rows', function (): void {
        LandingPageTemplate::query()->delete();

        $wrongDefault = LandingPageTemplate::factory()->create([
            'slug' => 'custom-default-candidate',
            'name' => 'Wrong Default Candidate',
            'is_default' => true,
            'created_by' => $this->admin->id,
        ]);

        $this->actingAs($this->admin)
            ->postJson('/landing-pages', ['name' => 'Clone After Wrong Default'])
            ->assertCreated();

        $canonicalDefault = LandingPageTemplate::query()
            ->where('slug', LandingPageTemplate::DEFAULT_TEMPLATE_SLUG)
            ->first();

        expect($canonicalDefault)->not->toBeNull()
            ->and($canonicalDefault?->is_default)->toBeTrue()
            ->and($wrongDefault->fresh()->is_default)->toBeFalse();
    });

    it('clones the IGSN default template when template_type=igsn is provided', function (): void {
        $response = $this->actingAs($this->admin)
            ->postJson('/landing-pages', [
                'name' => 'My IGSN Template',
                'template_type' => 'igsn',
            ]);

        $response->assertCreated();

        $template = LandingPageTemplate::where('name', 'My IGSN Template')->first();

        expect($template)->not->toBeNull()
            ->and($template?->is_default)->toBeFalse()
            ->and($template?->template_type)->toBe(LandingPageTemplate::TEMPLATE_TYPE_IGSN)
            ->and($template?->left_column_order)->toBe(LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS)
            ->and($template?->right_column_order)->toBe(LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS)
            ->and($template?->hidden_sections)->toBe(LandingPageTemplate::IGSN_HIDDEN_SECTIONS);
    });

    it('rejects invalid template_type values', function (): void {
        $this->actingAs($this->admin)
            ->postJson('/landing-pages', [
                'name' => 'Bad Type',
                'template_type' => 'unknown',
            ])
            ->assertJsonValidationErrors(['template_type']);
    });

    it('does not demote IGSN default when restoring resource default', function (): void {
        // Both system templates already exist via beforeEach.
        $igsnDefaultId = $this->igsnDefaultTemplate->id;

        // Trigger restore of resource default by demoting it manually.
        LandingPageTemplate::query()
            ->where('id', $this->defaultTemplate->id)
            ->update(['is_default' => false]);

        LandingPageTemplate::ensureDefaultTemplateExists();

        expect($this->defaultTemplate->fresh()?->is_default)->toBeTrue()
            ->and(LandingPageTemplate::find($igsnDefaultId)?->is_default)->toBeTrue();
    });
});

// ─── Update ──────────────────────────────────────────────────────────────────

describe('Update', function (): void {
    it('persists and clears date and relation type exclusions', function (): void {
        $dateTypes = [
            DateType::factory()->create(['name' => 'Visible Date One', 'slug' => 'VisibleDateOne']),
            DateType::factory()->create(['name' => 'Visible Date Two', 'slug' => 'VisibleDateTwo']),
        ];
        $relationTypes = [
            RelationType::query()->create(['name' => 'Visible Relation One', 'slug' => 'VisibleRelationOne', 'is_active' => true]),
            RelationType::query()->create(['name' => 'Visible Relation Two', 'slug' => 'VisibleRelationTwo', 'is_active' => false]),
        ];
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'excluded_date_type_ids' => [$dateTypes[1]->id, $dateTypes[0]->id],
                'excluded_relation_type_ids' => [$relationTypes[1]->id],
            ])
            ->assertOk()
            ->assertJsonPath('template.excluded_date_type_ids', [$dateTypes[0]->id, $dateTypes[1]->id])
            ->assertJsonPath('template.excluded_relation_type_ids', [$relationTypes[1]->id]);

        expect($template->excludedDateTypes()->pluck('date_types.id')->sort()->values()->all())
            ->toBe([$dateTypes[0]->id, $dateTypes[1]->id])
            ->and($template->excludedRelationTypes()->pluck('relation_types.id')->all())
            ->toBe([$relationTypes[1]->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'excluded_date_type_ids' => [],
                'excluded_relation_type_ids' => [],
            ])
            ->assertOk()
            ->assertJsonPath('template.excluded_date_type_ids', [])
            ->assertJsonPath('template.excluded_relation_type_ids', []);

        expect($template->excludedDateTypes()->exists())->toBeFalse()
            ->and($template->excludedRelationTypes()->exists())->toBeFalse();
    });

    it('validates type exclusion ids and rejects duplicates', function (): void {
        $dateType = DateType::factory()->create(['name' => 'Validation Date', 'slug' => 'ValidationDate']);
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'excluded_date_type_ids' => [$dateType->id, $dateType->id],
                'excluded_relation_type_ids' => [999999],
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors([
                'excluded_date_type_ids.0',
                'excluded_date_type_ids.1',
                'excluded_relation_type_ids.0',
            ]);
    });

    it('keeps type visibility immutable on built-in copy templates', function (): void {
        $dateType = DateType::factory()->create(['name' => 'Default Date', 'slug' => 'DefaultDate']);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$this->defaultTemplate->id}", [
                'excluded_date_type_ids' => [$dateType->id],
            ])
            ->assertForbidden()
            ->assertJsonPath('error', 'default_template_immutable');

        expect($this->defaultTemplate->excludedDateTypes()->exists())->toBeFalse();
    });

    it('updates template name and section order', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $newRightOrder = locationFirstRightColumnOrder();
        $newLeftOrder = ['contact', 'files', 'licenses', 'citation', 'dates', 'related_work'];

        $response = $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'name' => 'Updated Name',
                'right_column_order' => $newRightOrder,
                'left_column_order' => $newLeftOrder,
                'creator_display_limit' => 40,
                'contributor_display_limit' => 60,
                'citation_author_display_limit' => 70,
            ]);

        $response->assertOk();

        $template->refresh();

        expect($template->name)->toBe('Updated Name')
            ->and($template->right_column_order)->toBe($newRightOrder)
            ->and($template->left_column_order)->toBe($newLeftOrder)
            ->and($template->creator_display_limit)->toBe(40)
            ->and($template->contributor_display_limit)->toBe(60)
            ->and($template->citation_author_display_limit)->toBe(70);
    });

    it('allows a group leader to move Drilling into the hidden zone on a custom IGSN template', function (): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        $left = [...LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS, 'igsn_drilling'];
        $hidden = array_values(array_filter(
            LandingPageTemplate::IGSN_HIDDEN_SECTIONS,
            static fn (string $key): bool => $key !== 'igsn_drilling',
        ));
        $template->update(['left_column_order' => $left, 'hidden_sections' => $hidden]);

        $this->actingAs($this->groupLeader)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS,
                'right_column_order' => LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
                'hidden_sections' => LandingPageTemplate::IGSN_HIDDEN_SECTIONS,
            ])
            ->assertOk()
            ->assertJsonPath('template.hidden_sections', LandingPageTemplate::IGSN_HIDDEN_SECTIONS);

        expect($template->fresh()?->hidden_sections)->toBe(LandingPageTemplate::IGSN_HIDDEN_SECTIONS);
    });

    it('keeps the built-in IGSN layout immutable', function (): void {
        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$this->igsnDefaultTemplate->id}", [
                'left_column_order' => [...LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS, 'igsn_drilling'],
                'right_column_order' => LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
                'hidden_sections' => array_values(array_filter(
                    LandingPageTemplate::IGSN_HIDDEN_SECTIONS,
                    static fn (string $key): bool => $key !== 'igsn_drilling',
                )),
            ])
            ->assertForbidden()
            ->assertJsonPath('error', 'default_template_immutable');
    });

    it('rejects hiding the mandatory IGSN Version Notice', function (): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        $right = array_values(array_filter(
            LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
            static fn (string $key): bool => $key !== 'version_notice',
        ));

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS,
                'right_column_order' => $right,
                'hidden_sections' => ['version_notice', ...LandingPageTemplate::IGSN_HIDDEN_SECTIONS],
            ])
            ->assertUnprocessable()
            ->assertJsonPath(
                'errors.hidden_sections.0',
                'IGSN layout zones must contain every valid section exactly once, and the Version Notice must remain visible.',
            );
    });

    it('accepts the hidden zone for Resource templates', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
                'right_column_order' => LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
                'hidden_sections' => [],
            ])
            ->assertOk()
            ->assertJsonPath('template.hidden_sections', []);
    });

    it('requires hidden sections to be an array', function (mixed $value): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS,
                'right_column_order' => LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
                'hidden_sections' => $value,
            ])
            ->assertJsonValidationErrors('hidden_sections');
    })->with(['hidden', 2, null]);

    it('rejects a standalone module that splits the shared Resource metadata block', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $submittedRightOrder = [
            'abstract',
            'location',
            'methods',
            'technical_info',
            'series_information',
            'table_of_contents',
            'other',
            'creators',
            'contributors',
            'funders',
            'keywords',
            'metadata_download',
        ];

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
                'right_column_order' => $submittedRightOrder,
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('right_column_order');
    });

    it('prevents updating the default template', function (): void {
        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$this->defaultTemplate->id}", ['name' => 'Hacked'])
            ->assertForbidden()
            ->assertJson([
                'message' => 'Only display settings and community assignments can be updated on built-in copy templates.',
                'error' => 'default_template_immutable',
            ]);
    });

    it('allows updating display limits on default templates', function (): void {
        $this->actingAs($this->groupLeader)
            ->putJson("/landing-pages/{$this->defaultTemplate->id}", [
                'creator_display_limit' => 35,
                'contributor_display_limit' => 45,
                'citation_author_display_limit' => 55,
            ])
            ->assertOk()
            ->assertJsonPath('template.creator_display_limit', 35)
            ->assertJsonPath('template.contributor_display_limit', 45)
            ->assertJsonPath('template.citation_author_display_limit', 55);

        $fresh = $this->defaultTemplate->fresh();

        expect($fresh?->creator_display_limit)->toBe(35)
            ->and($fresh?->contributor_display_limit)->toBe(45)
            ->and($fresh?->citation_author_display_limit)->toBe(55);
    });

    it('rejects display limits outside the supported range', function (mixed $value): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'creator_display_limit' => $value,
                'contributor_display_limit' => $value,
                'citation_author_display_limit' => $value,
            ])
            ->assertJsonValidationErrors(['creator_display_limit', 'contributor_display_limit', 'citation_author_display_limit']);
    })->with([0, -1, 501, 'abc', 10.5]);

    it('forgets affected cached public landing page render data after a Resource column change', function (): void {
        Cache::flush();

        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $resource = Resource::factory()->create();
        $landingPage = LandingPage::factory()->published()->create([
            'resource_id' => $resource->id,
            'landing_page_template_id' => $template->id,
        ]);

        $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);
        Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->put($cacheKey, ['template' => 'default_gfz', 'props' => []], 600);

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeTrue();

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => array_values(array_filter(
                    LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
                    static fn (string $key): bool => $key !== 'files',
                )),
                'right_column_order' => ['files', ...LandingPageTemplate::RIGHT_COLUMN_SECTIONS],
            ])
            ->assertOk();

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeFalse();
    });

    it('forgets affected cached public landing page render data after hidden sections change', function (): void {
        Cache::flush();

        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        $landingPage = LandingPage::factory()->published()->create([
            'resource_id' => Resource::factory()->create()->id,
            'landing_page_template_id' => $template->id,
        ]);
        $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);
        Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->put($cacheKey, ['template' => 'default_gfz_igsn', 'props' => []], 600);

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeTrue();

        $visibleDrilling = array_values(array_filter(
            LandingPageTemplate::IGSN_HIDDEN_SECTIONS,
            static fn (string $key): bool => $key !== 'igsn_drilling',
        ));

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => [...LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS, 'igsn_drilling'],
                'right_column_order' => LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS,
                'hidden_sections' => $visibleDrilling,
            ])
            ->assertOk();

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeFalse();
    });

    it('forgets affected cached render data after only type exclusions change', function (): void {
        Cache::flush();

        $dateType = DateType::factory()->create(['name' => 'Cached Date', 'slug' => 'CachedDate']);
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $resource = Resource::factory()->create();
        $landingPage = LandingPage::factory()->published()->create([
            'resource_id' => $resource->id,
            'landing_page_template_id' => $template->id,
        ]);
        $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);
        Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->put($cacheKey, ['template' => 'default_gfz', 'props' => []], 600);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", ['excluded_date_type_ids' => [$dateType->id]])
            ->assertOk();

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeFalse();
    });

    it('does not forget cached public landing page render data for empty template updates', function (): void {
        Cache::flush();

        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $resource = Resource::factory()->create();
        $landingPage = LandingPage::factory()->published()->create([
            'resource_id' => $resource->id,
            'landing_page_template_id' => $template->id,
        ]);

        $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);
        Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->put($cacheKey, ['template' => 'default_gfz', 'props' => []], 600);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [])
            ->assertOk();

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeTrue();
    });

    it('does not forget cached public landing page render data when submitted template values are unchanged', function (): void {
        Cache::flush();

        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->admin->id,
            'creator_display_limit' => 45,
            'contributor_display_limit' => 55,
            'citation_author_display_limit' => 65,
        ]);
        $resource = Resource::factory()->create();
        $landingPage = LandingPage::factory()->published()->create([
            'resource_id' => $resource->id,
            'landing_page_template_id' => $template->id,
        ]);

        $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);
        Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->put($cacheKey, ['template' => 'default_gfz', 'props' => []], 600);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'creator_display_limit' => 45,
                'contributor_display_limit' => 55,
                'citation_author_display_limit' => 65,
                'excluded_date_type_ids' => [],
                'excluded_relation_type_ids' => [],
            ])
            ->assertOk();

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeTrue();
    });

    it('flushes the portal payload cache when the citation author limit changes', function (): void {
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->admin->id,
            'citation_author_display_limit' => 50,
        ]);
        $portalCache = Mockery::mock(PortalCacheInvalidationService::class);
        $portalCache->shouldReceive('schedule')->once();
        app()->instance(PortalCacheInvalidationService::class, $portalCache);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", ['citation_author_display_limit' => 12])
            ->assertOk();
    });

    it('does not flush the portal payload cache for unchanged or unrelated template values', function (): void {
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->admin->id,
            'creator_display_limit' => 40,
            'citation_author_display_limit' => 50,
        ]);
        $portalCache = Mockery::mock(PortalCacheInvalidationService::class);
        $portalCache->shouldNotReceive('schedule');
        app()->instance(PortalCacheInvalidationService::class, $portalCache);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'creator_display_limit' => 41,
                'citation_author_display_limit' => 50,
            ])
            ->assertOk();
    });

    it('rejects invalid section keys in right column', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'name' => 'Valid Name',
                'left_column_order' => LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
                'right_column_order' => ['abstract', 'invalid_section'],
            ])
            ->assertOnlyJsonValidationErrors(['right_column_order.1']);
    });

    it('rejects right column with missing sections', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        // Missing some sections
        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'name' => 'Valid Name',
                'left_column_order' => LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS,
                'right_column_order' => ['abstract', 'creators'],
            ])
            ->assertJsonValidationErrors(['right_column_order']);
    });

    it('rejects left column with invalid sections', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'name' => 'Valid Name',
                'left_column_order' => ['files', 'nonexistent'],
                'right_column_order' => LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
            ])
            ->assertOnlyJsonValidationErrors(['left_column_order.1']);
    });

    it('rejects files in the left column for igsn templates', function (): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'name' => 'Valid Name',
                'left_column_order' => ['files', 'contact', 'model_description', 'related_work', 'general'],
            ])
            ->assertJsonValidationErrors(['left_column_order.0', 'right_column_order']);
    });

    it('requires citation exactly once when a left-column order is submitted', function (array $leftOrder): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => $leftOrder,
                'right_column_order' => LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
            ])
            ->assertJsonValidationErrors(['right_column_order']);
    })->with([
        'missing citation' => [['files', 'dates', 'contact', 'related_work']],
        'duplicate citation' => [
            ['files', 'citation', 'citation', 'dates', 'contact', 'related_work'],
        ],
    ]);
});

// ─── Delete ──────────────────────────────────────────────────────────────────

describe('Delete', function (): void {
    it('deletes a custom template', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $response = $this->actingAs($this->admin)
            ->deleteJson("/landing-pages/{$template->id}");

        $response->assertOk();

        expect(LandingPageTemplate::find($template->id))->toBeNull();
    });

    it('prevents deleting the default template', function (): void {
        $this->actingAs($this->admin)
            ->deleteJson("/landing-pages/{$this->defaultTemplate->id}")
            ->assertForbidden();
    });

    it('rejects deletion when template is in use', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        // Create a landing page using this template
        $resource = Resource::factory()->create();
        LandingPage::factory()->create([
            'resource_id' => $resource->id,
            'landing_page_template_id' => $template->id,
        ]);

        $this->actingAs($this->admin)
            ->deleteJson("/landing-pages/{$template->id}")
            ->assertStatus(422)
            ->assertJsonPath('error', 'template_in_use')
            ->assertJsonPath('message', 'This template is currently used by 1 landing page(s) and cannot be deleted.')
            ->assertJsonPath('usage_url', "/landing-pages/{$template->id}/usage");

        expect(LandingPageTemplate::find($template->id))->not->toBeNull();
    });

    it('rejects deletion when template is assigned to communities and points to the usage list', function (): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        Community::factory()->create(['igsn_landing_page_template_id' => $template->id]);

        $this->actingAs($this->admin)
            ->deleteJson("/landing-pages/{$template->id}")
            ->assertStatus(422)
            ->assertJsonPath('error', 'template_assigned_to_communities')
            ->assertJsonPath('usage_url', "/landing-pages/{$template->id}/usage");

        expect(LandingPageTemplate::find($template->id))->not->toBeNull();
    });
});

// ─── Usage ───────────────────────────────────────────────────────────────────

/**
 * Create a landing page for a fresh resource with an optional DOI/IGSN and main title.
 */
function templateUsageLandingPage(LandingPageTemplate $template, ?string $doi, ?string $title, bool $published = false): LandingPage
{
    $resource = Resource::factory()->create(['doi' => $doi]);

    if ($title !== null) {
        Title::factory()->create(['resource_id' => $resource->id, 'value' => $title]);
    }

    return LandingPage::factory()->create([
        'resource_id' => $resource->id,
        'landing_page_template_id' => $template->id,
        'is_published' => $published,
        'published_at' => $published ? now() : null,
    ]);
}

describe('Usage', function (): void {
    it('allows admins and group leaders to read the usage', function (string $role): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->{$role})
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk();
    })->with(['admin', 'groupLeader']);

    it('denies curators and beginners access to the usage', function (string $role): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->{$role})
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertForbidden();
    })->with(['curator', 'beginner']);

    it('requires authentication for the usage', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->getJson("/landing-pages/{$template->id}/usage")
            ->assertUnauthorized();
    });

    it('returns 404 for an unknown template', function (): void {
        $this->actingAs($this->admin)
            ->getJson('/landing-pages/999999/usage')
            ->assertNotFound();
    });

    it('returns an empty usage for an unused template', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertExactJson([
                'template_type' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
                'total' => 0,
                'limit' => LandingPageTemplateController::USAGE_PREVIEW_LIMIT,
                'landing_pages' => [],
                'communities' => [],
            ]);
    });

    it('lists the IGSNs of an IGSN template with links into the IGSN list', function (): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        $published = templateUsageLandingPage($template, '10.60510/ICDP5054EHW1001', 'Core section 1', true);
        $draft = templateUsageLandingPage($template, '10.60510/ICDP5054EHW1002', 'Core section 2');

        $response = $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('template_type', LandingPageTemplate::TEMPLATE_TYPE_IGSN)
            ->assertJsonPath('total', 2)
            ->assertJsonCount(2, 'landing_pages');

        expect($response->json('landing_pages'))->toBe([
            [
                'landing_page_id' => $published->id,
                'resource_id' => $published->resource_id,
                'identifier' => '10.60510/ICDP5054EHW1001',
                'title' => 'Core section 1',
                'is_published' => true,
                'list_url' => '/igsns?view=list&search=10.60510%2FICDP5054EHW1001',
            ],
            [
                'landing_page_id' => $draft->id,
                'resource_id' => $draft->resource_id,
                'identifier' => '10.60510/ICDP5054EHW1002',
                'title' => 'Core section 2',
                'is_published' => false,
                'list_url' => '/igsns?view=list&search=10.60510%2FICDP5054EHW1002',
            ],
        ]);
    });

    it('lists the DOIs of a Resource template with links into the Resource list', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        templateUsageLandingPage($template, '10.5880/GFZ.1.2.2026.001', 'Seismic data', true);

        $this->actingAs($this->groupLeader)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('template_type', LandingPageTemplate::TEMPLATE_TYPE_RESOURCE)
            ->assertJsonPath('landing_pages.0.identifier', '10.5880/GFZ.1.2.2026.001')
            ->assertJsonPath('landing_pages.0.title', 'Seismic data')
            ->assertJsonPath('landing_pages.0.list_url', '/resources?search=10.5880%2FGFZ.1.2.2026.001');
    });

    it('links drafts without identifier by their main title', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        templateUsageLandingPage($template, null, '  Unregistered dataset  ');

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('landing_pages.0.identifier', null)
            ->assertJsonPath('landing_pages.0.title', 'Unregistered dataset')
            ->assertJsonPath('landing_pages.0.list_url', '/resources?search=Unregistered%20dataset');
    });

    it('treats a blank DOI as missing', function (): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        templateUsageLandingPage($template, '   ', 'Sample without IGSN');

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('landing_pages.0.identifier', null)
            ->assertJsonPath('landing_pages.0.list_url', '/igsns?view=list&search=Sample%20without%20IGSN');
    });

    it('returns no link when neither identifier nor a searchable title exists', function (?string $title): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        templateUsageLandingPage($template, null, $title);

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('landing_pages.0.identifier', null)
            ->assertJsonPath('landing_pages.0.list_url', null);
    })->with([
        'no title' => [null],
        'blank title' => ['   '],
    ]);

    it('links short draft titles in the Resource list, which has no minimum search length', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        templateUsageLandingPage($template, null, 'ab');

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('landing_pages.0.title', 'ab')
            ->assertJsonPath('landing_pages.0.list_url', '/resources?search=ab');
    });

    it('returns no IGSN list link for titles shorter than the IGSN search minimum', function (string $title, ?string $listUrl): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        templateUsageLandingPage($template, null, $title);

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('landing_pages.0.title', $title)
            ->assertJsonPath('landing_pages.0.list_url', $listUrl);
    })->with([
        'two characters' => ['ab', null],
        'three characters' => ['abc', '/igsns?view=list&search=abc'],
    ]);

    it('ignores non-main titles', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $landingPage = templateUsageLandingPage($template, null, null);
        Title::factory()->alternativeTitle()->create(['resource_id' => $landingPage->resource_id, 'value' => 'Alternative only']);

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('landing_pages.0.title', null)
            ->assertJsonPath('landing_pages.0.list_url', null);
    });

    it('truncates long search terms to the maximum the lists accept', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        templateUsageLandingPage($template, null, str_repeat('a', 300));

        $response = $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk();

        expect($response->json('landing_pages.0.list_url'))->toBe('/resources?search='.str_repeat('a', 255));
    });

    it('limits the list but reports the full total', function (): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        $limit = LandingPageTemplateController::USAGE_PREVIEW_LIMIT;

        foreach (range(1, $limit + 2) as $index) {
            templateUsageLandingPage($template, sprintf('10.60510/TEST%04d', $index), null);
        }

        $response = $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('total', $limit + 2)
            ->assertJsonPath('limit', $limit)
            ->assertJsonCount($limit, 'landing_pages');

        expect($response->json('landing_pages.0.identifier'))->toBe('10.60510/TEST0001');
    });

    it('only lists landing pages of the requested template', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $otherTemplate = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        templateUsageLandingPage($template, '10.5880/GFZ.OWN', 'Own');
        templateUsageLandingPage($otherTemplate, '10.5880/GFZ.OTHER', 'Other');

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$template->id}/usage")
            ->assertOk()
            ->assertJsonPath('total', 1)
            ->assertJsonPath('landing_pages.0.identifier', '10.5880/GFZ.OWN');
    });

    it('lists the communities assigned through the slot of the template type', function (): void {
        $resourceTemplate = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $igsnTemplate = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);
        $zeta = Community::factory()->create(['name' => 'Zeta', 'landing_page_template_id' => $resourceTemplate->id]);
        $alpha = Community::factory()->create(['name' => 'Alpha', 'landing_page_template_id' => $resourceTemplate->id]);
        $icdp = Community::factory()->create(['name' => 'ICDP', 'igsn_landing_page_template_id' => $igsnTemplate->id]);

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$resourceTemplate->id}/usage")
            ->assertOk()
            ->assertJsonPath('communities', [
                ['id' => $alpha->id, 'name' => 'Alpha'],
                ['id' => $zeta->id, 'name' => 'Zeta'],
            ]);

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$igsnTemplate->id}/usage")
            ->assertOk()
            ->assertJsonPath('communities', [
                ['id' => $icdp->id, 'name' => 'ICDP'],
            ]);
    });

    it('returns the usage of the default template too', function (): void {
        templateUsageLandingPage($this->igsnDefaultTemplate, '10.60510/DEFAULT01', 'Default sample');

        $this->actingAs($this->admin)
            ->getJson("/landing-pages/{$this->igsnDefaultTemplate->id}/usage")
            ->assertOk()
            ->assertJsonPath('total', 1)
            ->assertJsonPath('landing_pages.0.identifier', '10.60510/DEFAULT01');
    });
});

// ─── Logo Upload ─────────────────────────────────────────────────────────────

describe('Logo Upload', function (): void {
    it('derives validation extensions and display formats from one source', function (): void {
        $request = new UploadLandingPageTemplateLogoRequest;
        $logoRules = $request->rules()['logo'];

        expect($logoRules)
            ->toContain('mimes:'.implode(',', array_keys(UploadLandingPageTemplateLogoRequest::ALLOWED_LOGO_EXTENSIONS)))
            ->and(UploadLandingPageTemplateLogoRequest::uploadConstraints()['formats'])
            ->toBe(array_values(UploadLandingPageTemplateLogoRequest::ALLOWED_LOGO_EXTENSIONS));
    });

    it('uploads logos at the minimum, recommended, and maximum dimensions', function (int $width, int $height): void {
        Storage::fake('public');

        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $filename = "logo-{$width}x{$height}.png";
        $file = UploadedFile::fake()->image($filename, $width, $height);

        $response = $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", [
                'logo' => $file,
            ]);

        $response->assertOk();

        $template->refresh();

        expect($template->logo_path)->not->toBeNull()
            ->and($template->logo_filename)->toBe($filename);

        Storage::disk('public')->assertExists($template->logo_path);
    })->with([
        'minimum' => [1080, 120],
        'recommended' => [1800, 200],
        'maximum' => [2700, 300],
    ]);

    it('rejects logos outside the required dimensions or aspect ratio', function (int $width, int $height): void {
        Storage::fake('public');

        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $file = UploadedFile::fake()->image("invalid-{$width}x{$height}.png", $width, $height);

        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", ['logo' => $file])
            ->assertUnprocessable()
            ->assertJsonPath(
                'errors.logo.0',
                'The header logo must use a 9:1 aspect ratio and measure between 1080 x 120 and 2700 x 300 pixels. The recommended size is 1800 x 200 pixels.',
            );

        expect($template->fresh()?->logo_path)->toBeNull();
    })->with([
        'below minimum at nine-to-one' => [1071, 119],
        'above maximum at nine-to-one' => [2709, 301],
        'legacy five-to-one ratio' => [1200, 240],
        'near-miss ratio within size range' => [1799, 200],
        'wrong aspect ratio within size range' => [1800, 240],
    ]);

    it('rejects logo upload for default template', function (): void {
        Storage::fake('public');

        $file = UploadedFile::fake()->image('logo.png', 1800, 200);

        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$this->defaultTemplate->id}/logo", [
                'logo' => $file,
            ])
            ->assertForbidden();
    });

    it('rejects non-image files', function (): void {
        Storage::fake('public');

        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $file = UploadedFile::fake()->create('document.pdf', 100, 'application/pdf');

        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", [
                'logo' => $file,
            ])
            ->assertJsonValidationErrors(['logo']);
    });

    it('rejects oversized logo', function (): void {
        Storage::fake('public');

        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $file = UploadedFile::fake()->image('huge-logo.png', 1800, 200)->size(3000); // 3MB > 2MB limit

        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", [
                'logo' => $file,
            ])
            ->assertJsonValidationErrors(['logo']);
    });

    it('deletes a logo from a custom template', function (): void {
        Storage::fake('public');

        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->admin->id,
        ]);

        // Upload a logo first
        $file = UploadedFile::fake()->image('logo.png', 1800, 200);
        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", ['logo' => $file]);

        $template->refresh();

        expect($template->logo_path)->not->toBeNull();

        // Delete the logo
        $response = $this->actingAs($this->admin)
            ->deleteJson("/landing-pages/{$template->id}/logo");

        $response->assertOk();

        $template->refresh();

        expect($template->logo_path)->toBeNull()
            ->and($template->logo_filename)->toBeNull();
    });
});

// ─── API List ────────────────────────────────────────────────────────────────

describe('API List', function (): void {
    it('returns all templates for authenticated users', function (): void {
        LandingPageTemplate::factory()->count(2)->create(['created_by' => $this->admin->id]);

        $response = $this->actingAs($this->curator) // Even curators can list templates
            ->getJson('/api/landing-page-templates');

        $response->assertOk()
            ->assertJsonCount(4, 'templates') // resource default + IGSN default + 2 custom
            ->assertJsonStructure([
                'templates' => [
                    '*' => [
                        'id',
                        'name',
                        'slug',
                        'is_default',
                        'template_type',
                        'logo_path',
                        'right_column_order',
                        'left_column_order',
                        'hidden_sections',
                    ],
                ],
            ]);
    });

    it('returns defaults first and sorts resource templates ahead of igsn templates', function (): void {
        LandingPageTemplate::factory()->create([
            'name' => 'Zulu Resource Clone',
            'template_type' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
            'created_by' => $this->admin->id,
        ]);

        LandingPageTemplate::factory()->create([
            'name' => 'Alpha Resource Clone',
            'template_type' => LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
            'created_by' => $this->admin->id,
        ]);

        LandingPageTemplate::factory()->igsn()->create([
            'name' => 'Zulu IGSN Clone',
            'created_by' => $this->admin->id,
        ]);

        LandingPageTemplate::factory()->igsn()->create([
            'name' => 'Alpha IGSN Clone',
            'created_by' => $this->admin->id,
        ]);

        $response = $this->actingAs($this->curator)
            ->getJson('/api/landing-page-templates');

        $response->assertOk();

        expect(array_column($response->json('templates'), 'name'))
            ->toBe([
                LandingPageTemplate::DEFAULT_TEMPLATE_NAME,
                LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_NAME,
                'Alpha Resource Clone',
                'Zulu Resource Clone',
                'Alpha IGSN Clone',
                'Zulu IGSN Clone',
            ]);
    });

    it('normalizes sparse IGSN layouts into a complete three-zone API response without persisting it', function (): void {
        $storedOrder = ['contact', 'files', 'model_description', 'related_work'];

        $template = LandingPageTemplate::factory()->igsn()->create([
            'created_by' => $this->admin->id,
            'left_column_order' => $storedOrder,
        ]);

        $response = $this->actingAs($this->curator)
            ->getJson('/api/landing-page-templates');

        $serializedTemplate = collect($response->json('templates'))
            ->firstWhere('id', $template->id);

        expect($serializedTemplate)
            ->not->toBeNull()
            ->and($serializedTemplate['left_column_order'])->toBe([
                'contact',
                'model_description',
                'related_work',
            ])
            ->and($serializedTemplate['right_column_order'])->toBe(LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS)
            ->and($serializedTemplate['hidden_sections'])->toBe([
                'igsn_methods',
                'igsn_drilling',
                'licenses',
                ...LandingPageTemplate::DESCRIPTION_COLUMN_SECTIONS,
                'keywords',
                'sample_image',
                'general',
                'sample_family',
                'repositories',
                'map',
                'metadata_download',
                'dates',
                'citation',
            ])
            ->and($template->fresh()?->left_column_order)->toBe($storedOrder);
    });

    it('ensures both system default templates exist when listing', function (): void {
        // Remove all templates to simulate a fresh environment.
        LandingPageTemplate::query()->delete();

        $response = $this->actingAs($this->curator)
            ->getJson('/api/landing-page-templates');

        $response->assertOk();

        $templateTypes = collect($response->json('templates'))
            ->pluck('template_type')
            ->all();

        expect($templateTypes)
            ->toContain(LandingPageTemplate::TEMPLATE_TYPE_RESOURCE)
            ->toContain(LandingPageTemplate::TEMPLATE_TYPE_IGSN);
    });

    it('rejects unauthenticated access to API list', function (): void {
        $this->getJson('/api/landing-page-templates')
            ->assertUnauthorized();
    });
});

// ─── Model ───────────────────────────────────────────────────────────────────

describe('Model', function (): void {
    it('appends citation after all other missing sections in sparse legacy orders', function (): void {
        expect(LandingPageTemplate::normalizeLeftColumnOrder(
            ['contact', 'files', 'model_description', 'unknown'],
            LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
        ))->toBe([
            'contact',
            'files',
            'licenses',
            'dates',
            'related_work',
            'citation',
        ])->and(LandingPageTemplate::normalizeLeftColumnOrder(
            ['contact', 'general', 'files'],
            LandingPageTemplate::TEMPLATE_TYPE_IGSN,
        ))->toBe([
            'general',
            'sample_family',
            'repositories',
            'map',
            'related_work',
            'metadata_download',
            'dates',
            'citation',
        ]);
    });

    it('preserves a stored citation position while filling sparse orders', function (): void {
        expect(LandingPageTemplate::normalizeLeftColumnOrder(
            ['contact', 'citation', 'files'],
            LandingPageTemplate::TEMPLATE_TYPE_RESOURCE,
        ))->toBe([
            'contact',
            'citation',
            'files',
            'licenses',
            'dates',
            'related_work',
        ])->and(LandingPageTemplate::normalizeLeftColumnOrder(
            ['citation', 'contact', 'general'],
            LandingPageTemplate::TEMPLATE_TYPE_IGSN,
        ))->toBe([
            'citation',
            'general',
            'sample_family',
            'repositories',
            'map',
            'related_work',
            'metadata_download',
            'dates',
        ]);
    });

    it('preserves known positions and moves missing IGSN modules into the hidden zone', function (): void {
        $normalized = LandingPageTemplate::normalizeIgsnSectionOrders(
            ['contact', 'general', 'unknown'],
            ['abstract', 'location'],
        );

        expect($normalized['left'])->toBe([
            'contact',
            'general',
        ])->and($normalized['right'])->toBe(['version_notice', 'abstract', 'location', 'usage'])
            ->and($normalized['hidden'])->toContain('sample_image', 'citation', 'igsn_drilling')
            ->and(LandingPageTemplate::normalizeIgsnSectionOrders(
                ['general'],
                ['citation', 'location'],
            )['right'])->toBe(['version_notice', 'citation', 'location', 'usage']);
    });

    it('restores citation at the canonical position in legacy system defaults', function (): void {
        $this->defaultTemplate->update([
            'left_column_order' => ['files', 'dates', 'contact', 'model_description', 'related_work'],
        ]);
        $this->igsnDefaultTemplate->update([
            'left_column_order' => ['general', 'acquisition', 'dates', 'contact', 'model_description', 'related_work'],
        ]);

        LandingPageTemplate::ensureSystemTemplatesExist();

        expect($this->defaultTemplate->fresh()?->left_column_order)
            ->toBe(LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS)
            ->and($this->igsnDefaultTemplate->fresh()?->left_column_order)
            ->toBe(LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS);
    });

    it('does not update updated_at when default template is already normalized', function (): void {
        $originalTimestamp = now()->subHour()->startOfSecond();

        LandingPageTemplate::query()
            ->whereKey($this->defaultTemplate->id)
            ->update(['updated_at' => $originalTimestamp]);

        $template = LandingPageTemplate::ensureDefaultTemplateExists();

        expect(Carbon::parse((string) $template->fresh()?->updated_at)->equalTo($originalTimestamp))->toBeTrue();
    });

    it('restores canonical fields when default template is corrupted', function (): void {
        // Corrupt the default template with creator and logo.
        LandingPageTemplate::query()
            ->whereKey($this->defaultTemplate->id)
            ->update([
                'created_by' => $this->admin->id,
                'logo_path' => 'landing-page-logos/test/logo.png',
                'logo_filename' => 'logo.png',
            ]);

        // Ensure the default template, which should restore canonical fields.
        $template = LandingPageTemplate::ensureDefaultTemplateExists();
        $fresh = $template->fresh();

        expect($fresh->created_by)->toBeNull()
            ->and($fresh->logo_path)->toBeNull()
            ->and($fresh->logo_filename)->toBeNull()
            ->and($fresh->is_default)->toBeTrue();
    });

    it('does not overwrite customized display limits when normalizing default templates', function (): void {
        $this->defaultTemplate->update([
            'creator_display_limit' => 33,
            'contributor_display_limit' => 44,
            'citation_author_display_limit' => 55,
        ]);

        $template = LandingPageTemplate::ensureDefaultTemplateExists();

        expect($template->creator_display_limit)->toBe(33)
            ->and($template->contributor_display_limit)->toBe(44)
            ->and($template->citation_author_display_limit)->toBe(55);
    });

    it('returns null logo_url when no logo is set', function (): void {
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->admin->id,
            'logo_path' => null,
        ]);

        expect($template->logo_url)->toBeNull();
    });

    it('returns full logo_url when logo_path is set', function (): void {
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->admin->id,
            'logo_path' => 'landing-page-logos/test/logo.png',
        ]);

        expect($template->logo_url)->toContain('storage/landing-page-logos/test/logo.png');
    });

    it('identifies default template', function (): void {
        expect($this->defaultTemplate->isDefault())->toBeTrue();

        $custom = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        expect($custom->isDefault())->toBeFalse();
    });

    it('detects when template is in use', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        expect($template->isInUse())->toBeFalse();

        $resource = Resource::factory()->create();
        LandingPage::factory()->create([
            'resource_id' => $resource->id,
            'landing_page_template_id' => $template->id,
        ]);

        expect($template->isInUse())->toBeTrue();
    });

    it('returns correct usage count', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        expect($template->getUsageCount())->toBe(0);

        $resources = Resource::factory()->count(3)->create();
        foreach ($resources as $resource) {
            LandingPage::factory()->create([
                'resource_id' => $resource->id,
                'landing_page_template_id' => $template->id,
            ]);
        }

        expect($template->getUsageCount())->toBe(3);
    });

    it('scopes custom templates excluding default', function (): void {
        LandingPageTemplate::factory()->count(2)->create(['created_by' => $this->admin->id]);

        $custom = LandingPageTemplate::custom()->get();

        expect($custom)->toHaveCount(2)
            ->and($custom->pluck('is_default')->unique()->toArray())->toBe([false]);
    });

    it('validates section order with valid input', function (): void {
        $valid = LandingPageTemplate::isValidSectionOrder(
            LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
            LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
        );

        expect($valid)->toBeTrue();
    });

    it('validates section order with reordered input', function (): void {
        $valid = LandingPageTemplate::isValidSectionOrder(
            locationFirstRightColumnOrder(),
            LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
        );

        expect($valid)->toBeTrue();
    });

    it('rejects section order with wrong count', function (): void {
        $valid = LandingPageTemplate::isValidSectionOrder(
            ['abstract', 'creators'],
            LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
        );

        expect($valid)->toBeFalse();
    });

    it('rejects section order with invalid keys', function (): void {
        $valid = LandingPageTemplate::isValidSectionOrder(
            ['abstract', 'methods', 'technical_info', 'series_information', 'table_of_contents', 'other', 'creators', 'contributors', 'funders', 'keywords', 'metadata_download', 'invalid_key'],
            LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
        );

        expect($valid)->toBeFalse();
    });

    it('rejects section order with duplicate keys', function (): void {
        $valid = LandingPageTemplate::isValidSectionOrder(
            ['abstract', 'methods', 'technical_info', 'series_information', 'table_of_contents', 'other', 'creators', 'contributors', 'funders', 'keywords', 'metadata_download', 'abstract'],
            LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
        );

        expect($valid)->toBeFalse();
    });

    it('has creator relationship', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        expect($template->creator)->toBeInstanceOf(User::class)
            ->and($template->creator->id)->toBe($this->admin->id);
    });

    it('has landingPages relationship', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $resource = Resource::factory()->create();
        LandingPage::factory()->create([
            'resource_id' => $resource->id,
            'landing_page_template_id' => $template->id,
        ]);

        expect($template->landingPages)->toHaveCount(1);
    });

    it('casts right_column_order as array', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        expect($template->right_column_order)->toBeArray()
            ->and($template->left_column_order)->toBeArray();
    });

    it('casts is_default as boolean', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        expect($template->is_default)->toBeBool()
            ->and($template->hidden_sections)->toBeArray();
    });

    it('appends logo_url attribute', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $json = $template->toArray();

        expect($json)->toHaveKey('logo_url');
    });
});

// ─── Factory ─────────────────────────────────────────────────────────────────

describe('Factory', function (): void {
    it('creates a valid template with defaults', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        expect($template->name)->toBeString()
            ->and($template->slug)->toBeString()
            ->and($template->is_default)->toBeFalse()
            ->and($template->logo_path)->toBeNull()
            ->and($template->logo_filename)->toBeNull()
            ->and($template->right_column_order)->toBe(LandingPageTemplate::RIGHT_COLUMN_SECTIONS)
            ->and($template->left_column_order)->toBe(LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS)
            ->and($template->creator_display_limit)->toBe(LandingPageTemplate::DEFAULT_DISPLAY_LIMIT)
            ->and($template->contributor_display_limit)->toBe(LandingPageTemplate::DEFAULT_DISPLAY_LIMIT)
            ->and($template->citation_author_display_limit)->toBe(LandingPageTemplate::DEFAULT_DISPLAY_LIMIT)
            ->and($template->hidden_sections)->toBe([]);
    });

    it('creates an igsn template with igsn left-column defaults', function (): void {
        $template = LandingPageTemplate::factory()->igsn()->create(['created_by' => $this->admin->id]);

        expect($template->template_type)->toBe(LandingPageTemplate::TEMPLATE_TYPE_IGSN)
            ->and($template->left_column_order)->toBe(LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS)
            ->and($template->right_column_order)->toBe(LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS)
            ->and($template->hidden_sections)->toBe(LandingPageTemplate::IGSN_HIDDEN_SECTIONS);
    });

    it('creates a default template via state', function (): void {
        $template = LandingPageTemplate::factory()->default()->make();

        expect($template->name)->toBe('Templates Resources')
            ->and($template->slug)->toBe(LandingPageTemplate::DEFAULT_TEMPLATE_SLUG)
            ->and($template->is_default)->toBeTrue()
            ->and($template->created_by)->toBeNull();
    });

    it('creates a template with custom section order', function (): void {
        $rightOrder = locationFirstRightColumnOrder();
        $leftOrder = ['contact', 'files', 'citation', 'dates', 'related_work'];

        $template = LandingPageTemplate::factory()
            ->withSectionOrder($rightOrder, $leftOrder)
            ->create(['created_by' => $this->admin->id]);

        expect($template->right_column_order)->toBe($rightOrder)
            ->and($template->left_column_order)->toBe($leftOrder);
    });

    it('creates a template with logo via state', function (): void {
        $template = LandingPageTemplate::factory()
            ->withLogo('custom/path/logo.svg', 'my-logo.svg')
            ->create(['created_by' => $this->admin->id]);

        expect($template->logo_path)->toBe('custom/path/logo.svg')
            ->and($template->logo_filename)->toBe('my-logo.svg')
            ->and($template->logo_url)->toContain('storage/custom/path/logo.svg');
    });
});

// ─── Seeder ──────────────────────────────────────────────────────────────────

describe('Seeder', function (): void {
    it('seeds the default template', function (): void {
        // Default template already seeded in beforeEach, verify it exists
        $default = LandingPageTemplate::where('slug', LandingPageTemplate::DEFAULT_TEMPLATE_SLUG)->first();

        expect($default)->not->toBeNull()
            ->and($default->name)->toBe('Templates Resources')
            ->and($default->is_default)->toBeTrue()
            ->and($default->right_column_order)->toBe(LandingPageTemplate::RIGHT_COLUMN_SECTIONS)
            ->and($default->left_column_order)->toBe(LandingPageTemplate::RESOURCE_LEFT_COLUMN_SECTIONS);
    });

    it('does not duplicate default template when seeder runs again', function (): void {
        // Run the seeder a second time
        $this->seed(LandingPageTemplateSeeder::class);

        $count = LandingPageTemplate::where('slug', LandingPageTemplate::DEFAULT_TEMPLATE_SLUG)->count();

        expect($count)->toBe(1);
    });

    it('seeds the IGSN default template alongside the resource default', function (): void {
        $igsn = LandingPageTemplate::where('slug', LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_SLUG)->first();

        expect($igsn)->not->toBeNull()
            ->and($igsn?->name)->toBe(LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_NAME)
            ->and($igsn?->is_default)->toBeTrue()
            ->and($igsn?->template_type)->toBe(LandingPageTemplate::TEMPLATE_TYPE_IGSN)
            ->and($igsn?->left_column_order)->toBe(LandingPageTemplate::IGSN_LEFT_COLUMN_SECTIONS)
            ->and($igsn?->right_column_order)->toBe(LandingPageTemplate::IGSN_RIGHT_COLUMN_SECTIONS)
            ->and($igsn?->hidden_sections)->toBe(LandingPageTemplate::IGSN_HIDDEN_SECTIONS);
    });

    it('does not duplicate the IGSN default when seeder runs again', function (): void {
        $this->seed(LandingPageTemplateSeeder::class);

        $count = LandingPageTemplate::where('slug', LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_SLUG)->count();

        expect($count)->toBe(1);
    });
});

// ─── Update Edge Cases ───────────────────────────────────────────────────────

describe('Update Edge Cases', function (): void {
    it('updates only a display limit without persisting a normalized sparse legacy order', function (): void {
        $storedLeftOrder = ['contact', 'files'];
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->admin->id,
            'left_column_order' => $storedLeftOrder,
            'creator_display_limit' => 12,
            'contributor_display_limit' => 34,
            'citation_author_display_limit' => 8,
        ]);
        $originalName = $template->name;
        $originalRightOrder = $template->right_column_order;

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'citation_author_display_limit' => 21,
            ])
            ->assertOk()
            ->assertJsonPath('template.citation_author_display_limit', 21)
            ->assertJsonPath('template.left_column_order', [
                'contact',
                'files',
                'licenses',
                'dates',
                'related_work',
                'citation',
            ]);

        $template->refresh();

        expect($template->name)->toBe($originalName)
            ->and($template->right_column_order)->toBe($originalRightOrder)
            ->and($template->left_column_order)->toBe($storedLeftOrder)
            ->and($template->creator_display_limit)->toBe(12)
            ->and($template->contributor_display_limit)->toBe(34)
            ->and($template->citation_author_display_limit)->toBe(21);
    });
    it('updates only the name without section order', function (): void {
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->admin->id,
            'left_column_order' => ['contact', 'files'],
        ]);
        $originalRightOrder = $template->right_column_order;
        $originalLeftOrder = $template->left_column_order;

        $response = $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", ['name' => 'Only Name Changed'])
            ->assertOk();

        $response->assertJsonPath('template.left_column_order', [
            'contact', 'files', 'licenses', 'dates', 'related_work', 'citation',
        ]);

        $template->refresh();

        expect($template->name)->toBe('Only Name Changed')
            ->and($template->right_column_order)->toBe($originalRightOrder)
            // A partial update must not persist the lazy runtime backfill.
            ->and($template->left_column_order)->toBe($originalLeftOrder);
    });

    it('requires the left column when updating the right column order', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);
        $newRightOrder = locationFirstRightColumnOrder();

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", ['right_column_order' => $newRightOrder])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('left_column_order');
    });

    it('allows group leaders to update custom templates', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->groupLeader)
            ->putJson("/landing-pages/{$template->id}", ['name' => 'GL Update'])
            ->assertOk();

        expect($template->fresh()->name)->toBe('GL Update');
    });

    it('rejects duplicate name when updating', function (): void {
        $template1 = LandingPageTemplate::factory()->create([
            'name' => 'First Template',
            'created_by' => $this->admin->id,
        ]);
        $template2 = LandingPageTemplate::factory()->create([
            'name' => 'Second Template',
            'created_by' => $this->admin->id,
        ]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template2->id}", ['name' => 'First Template'])
            ->assertJsonValidationErrors(['name']);
    });

    it('allows updating template with its own name', function (): void {
        $template = LandingPageTemplate::factory()->create([
            'name' => 'My Template',
            'created_by' => $this->admin->id,
        ]);

        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", ['name' => 'My Template'])
            ->assertOk();
    });

    it('validates left column section order completeness', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        // Only 2 of all required Resource modules.
        $this->actingAs($this->admin)
            ->putJson("/landing-pages/{$template->id}", [
                'left_column_order' => ['files', 'contact'],
                'right_column_order' => LandingPageTemplate::RIGHT_COLUMN_SECTIONS,
            ])
            ->assertJsonValidationErrors(['right_column_order']);
    });
});

// ─── Delete with Logo Cleanup ────────────────────────────────────────────────

describe('Delete with Logo Cleanup', function (): void {
    it('deletes logo file when deleting a template with logo', function (): void {
        Storage::fake('public');

        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        // Upload a logo
        $file = UploadedFile::fake()->image('logo.png', 1800, 200);
        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", ['logo' => $file])
            ->assertOk();

        $template->refresh();
        $logoPath = $template->logo_path;

        Storage::disk('public')->assertExists($logoPath);

        // Delete the template
        $this->actingAs($this->admin)
            ->deleteJson("/landing-pages/{$template->id}")
            ->assertOk();

        Storage::disk('public')->assertMissing($logoPath);
    });

    it('replaces old logo when uploading new one', function (): void {
        Storage::fake('public');

        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        // Upload first logo
        $file1 = UploadedFile::fake()->image('old-logo.png', 1080, 120);
        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", ['logo' => $file1])
            ->assertOk();

        $template->refresh();
        $oldLogoPath = $template->logo_path;

        // Upload replacement logo
        $file2 = UploadedFile::fake()->image('new-logo.png', 2700, 300);
        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", ['logo' => $file2])
            ->assertOk();

        $template->refresh();

        Storage::disk('public')->assertMissing($oldLogoPath);
        Storage::disk('public')->assertExists($template->logo_path);
        expect($template->logo_filename)->toBe('new-logo.png');
    });

    it('handles deleting logo when no logo exists', function (): void {
        $template = LandingPageTemplate::factory()->create([
            'created_by' => $this->admin->id,
            'logo_path' => null,
        ]);

        $this->actingAs($this->admin)
            ->deleteJson("/landing-pages/{$template->id}/logo")
            ->assertOk();

        $template->refresh();
        expect($template->logo_path)->toBeNull();
    });

    it('denies logo deletion for default template', function (): void {
        $this->actingAs($this->admin)
            ->deleteJson("/landing-pages/{$this->defaultTemplate->id}/logo")
            ->assertForbidden();
    });

    it('returns 500 when logo storage fails', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $file = UploadedFile::fake()->image('logo.png', 1800, 200);

        // Mock Storage facade to throw exception simulating disk failure
        Storage::shouldReceive('disk')
            ->with('public')
            ->andReturnUsing(function () {
                $mock = Mockery::mock(Filesystem::class);
                $mock->shouldReceive('putFileAs')->andThrow(new RuntimeException('Disk full'));

                return $mock;
            });

        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", [
                'logo' => $file,
            ])
            ->assertStatus(500)
            ->assertJson(['message' => 'Failed to store logo file']);
    });

    it('returns a logo validation error when the uploaded file is absent', function (): void {
        $template = LandingPageTemplate::factory()->create(['created_by' => $this->admin->id]);

        $this->actingAs($this->admin)
            ->postJson("/landing-pages/{$template->id}/logo", [])
            ->assertJsonValidationErrors(['logo']);
    });
});
