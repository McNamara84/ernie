<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\PortalCacheArea;
use App\Enums\PortalScope;
use App\Http\Requests\LandingPageTemplate\UploadLandingPageTemplateLogoRequest;
use App\Http\Requests\StoreLandingPageTemplateRequest;
use App\Http\Requests\UpdateLandingPageTemplateRequest;
use App\Models\Community;
use App\Models\DateType;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\RelationType;
use App\Models\Resource;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\LandingPageTemplateResolverService;
use App\Services\PortalCacheInvalidationService;
use App\Support\IgsnFieldLayout;
use Illuminate\Foundation\Auth\Access\AuthorizesRequests;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Inertia\Inertia;
use Inertia\Response;

class LandingPageTemplateController extends Controller
{
    use AuthorizesRequests;

    /**
     * Maximum number of landing pages listed by the usage endpoint.
     */
    public const USAGE_PREVIEW_LIMIT = 50;

    /**
     * Minimum length of a search term that the IGSN list applies
     * (IgsnController::MIN_SEARCH_LENGTH). The Resource list has no minimum.
     */
    private const IGSN_LIST_SEARCH_MIN_LENGTH = 3;

    /**
     * Maximum length of a search term accepted by the Resource list.
     */
    private const LIST_SEARCH_MAX_LENGTH = 255;

    /**
     * Display the template management page.
     */
    public function index(): Response
    {
        $this->authorize('viewAny', LandingPageTemplate::class);

        // Ensure both system-owned default templates (resource + IGSN) exist.
        LandingPageTemplate::ensureSystemTemplatesExist();

        $templates = LandingPageTemplate::query()
            ->orderedForDisplay()
            ->with([
                'creator:id,name',
                'communities:id,name,landing_page_template_id',
                'igsnCommunities:id,name,igsn_landing_page_template_id',
                'excludedDateTypes:id,name,slug',
                'excludedRelationTypes:id,name,slug',
            ])
            ->withCount(['landingPages', 'communities', 'igsnCommunities'])
            ->get();

        return Inertia::render('landing-page-templates', [
            'templates' => $this->serializeTemplates($templates),
            'logoUploadConstraints' => UploadLandingPageTemplateLogoRequest::uploadConstraints(),
            'communities' => Community::query()
                ->orderBy('name')
                ->with([
                    'landingPageTemplate:id,name',
                    'igsnLandingPageTemplate:id,name',
                ])
                ->get(['id', 'name', 'landing_page_template_id', 'igsn_landing_page_template_id'])
                ->map(fn (Community $community): array => [
                    'id' => $community->id,
                    'name' => $community->name,
                    'landing_page_template_id' => $community->landing_page_template_id,
                    'landing_page_template_name' => $community->landingPageTemplate?->name,
                    'igsn_landing_page_template_id' => $community->igsn_landing_page_template_id,
                    'igsn_landing_page_template_name' => $community->igsnLandingPageTemplate?->name,
                ]),
            'dateTypes' => DateType::query()
                ->orderByName()
                ->get(['id', 'name', 'slug', 'is_active']),
            'relationTypes' => RelationType::query()
                ->orderByName()
                ->get(['id', 'name', 'slug', 'is_active']),
        ]);
    }

    /**
     * Clone the default template (of the requested type) with a new name.
     */
    public function store(StoreLandingPageTemplateRequest $request): JsonResponse
    {
        $this->authorize('create', LandingPageTemplate::class);

        $validated = $request->validated();

        $templateType = $validated['template_type'] ?? LandingPageTemplate::TEMPLATE_TYPE_RESOURCE;
        $defaultTemplate = LandingPageTemplate::defaultForType($templateType);

        $template = DB::transaction(function () use ($validated, $templateType, $defaultTemplate, $request): LandingPageTemplate {
            $template = LandingPageTemplate::create([
                'name' => $validated['name'],
                'slug' => Str::slug($validated['name']).'-'.Str::random(6),
                'is_default' => false,
                'template_type' => $templateType,
                'card_titles' => null,
                'igsn_field_layout' => null,
                'show_missing_values' => true,
                'logo_path' => null,
                'logo_filename' => null,
                'right_column_order' => $defaultTemplate->right_column_order,
                'left_column_order' => $defaultTemplate->left_column_order,
                'hidden_sections' => $defaultTemplate->hidden_sections ?? [],
                'creator_display_limit' => $defaultTemplate->creator_display_limit,
                'contributor_display_limit' => $defaultTemplate->contributor_display_limit,
                'citation_author_display_limit' => $defaultTemplate->citation_author_display_limit,
                'created_by' => $request->user()?->id,
            ]);

            $this->syncCommunities($template, $validated['community_ids'] ?? []);

            return $template;
        });

        $this->loadTemplateUsage($template);

        return response()->json([
            'message' => 'Template created successfully',
            'template' => $this->serializeTemplate($template),
        ], 201);
    }

    /**
     * Update a custom template (name, section order).
     */
    public function update(UpdateLandingPageTemplateRequest $request, LandingPageTemplate $landingPageTemplate): JsonResponse
    {
        $this->authorize('update', $landingPageTemplate);

        $validated = $request->validated();

        if ($landingPageTemplate->isDefault()) {
            $editableDefaultFields = ['creator_display_limit', 'contributor_display_limit', 'citation_author_display_limit', 'community_ids'];
            $unsupportedFields = array_diff(array_keys($validated), $editableDefaultFields);

            if ($unsupportedFields !== []) {
                return response()->json([
                    'message' => 'Only display settings and community assignments can be updated on built-in copy templates.',
                    'error' => 'default_template_immutable',
                ], 403);
            }
        }

        $landingPageTemplate = DB::transaction(function () use ($landingPageTemplate, $validated): LandingPageTemplate {
            $landingPageTemplate = LandingPageTemplate::query()->lockForUpdate()->findOrFail($landingPageTemplate->id);
            $renderConfigurationChanged = false;
            $landingPageTemplate->fill(array_intersect_key($validated, array_flip([
                'creator_display_limit', 'contributor_display_limit', 'citation_author_display_limit',
            ])));

            if (! $landingPageTemplate->isDefault()) {
                $landingPageTemplate->fill(array_intersect_key($validated, array_flip([
                    'name', 'left_column_order', 'right_column_order', 'hidden_sections', 'show_missing_values',
                ])));

                if (array_key_exists('card_titles', $validated)) {
                    $landingPageTemplate->card_titles = array_filter(
                        $validated['card_titles'] ?? [],
                        static fn (?string $value): bool => $value !== null && $value !== '',
                    ) ?: null;
                }

                if (array_key_exists('igsn_field_layout', $validated)) {
                    $landingPageTemplate->igsn_field_layout = IgsnFieldLayout::forUpdate(
                        $landingPageTemplate,
                        $validated['igsn_field_layout'],
                        $landingPageTemplate->sectionOrders()['hidden'],
                    );
                }
            }

            if ($landingPageTemplate->isDirty()) {
                $landingPageTemplate->save();
                $renderConfigurationChanged = true;
            }

            if (! $landingPageTemplate->isDefault() && array_key_exists('excluded_date_type_ids', $validated)) {
                $changes = $landingPageTemplate->excludedDateTypes()->sync($validated['excluded_date_type_ids']);
                $renderConfigurationChanged = $renderConfigurationChanged
                    || $changes['attached'] !== []
                    || $changes['detached'] !== []
                    || $changes['updated'] !== [];
            }

            if (! $landingPageTemplate->isDefault() && array_key_exists('excluded_relation_type_ids', $validated)) {
                $changes = $landingPageTemplate->excludedRelationTypes()->sync($validated['excluded_relation_type_ids']);
                $renderConfigurationChanged = $renderConfigurationChanged
                    || $changes['attached'] !== []
                    || $changes['detached'] !== []
                    || $changes['updated'] !== [];
            }

            if (array_key_exists('community_ids', $validated)) {
                $this->syncCommunities($landingPageTemplate, $validated['community_ids']);
            }

            if ($renderConfigurationChanged) {
                DB::afterCommit(function () use ($landingPageTemplate): void {
                    app(LandingPageRenderDataCacheService::class)->forgetForTemplate($landingPageTemplate);
                });
            }

            return $landingPageTemplate;
        });

        $this->loadTemplateUsage($landingPageTemplate);

        return response()->json([
            'message' => 'Template updated successfully',
            'template' => $this->serializeTemplate($landingPageTemplate),
        ]);
    }

    /**
     * List the landing pages and communities that still use a template.
     *
     * The delete dialog shows this list so curators can find the IGSNs or DOIs
     * whose template they have to change before the template can be deleted.
     */
    public function usage(LandingPageTemplate $landingPageTemplate): JsonResponse
    {
        $this->authorize('update', $landingPageTemplate);

        $isIgsn = $landingPageTemplate->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN;

        $landingPages = $landingPageTemplate->landingPages()
            ->with(['resource:id,doi', 'resource.titles.titleType'])
            ->orderBy('resource_id')
            ->orderBy('id')
            ->limit(self::USAGE_PREVIEW_LIMIT)
            ->get(['id', 'resource_id', 'landing_page_template_id', 'is_published']);

        $communityRelation = $isIgsn
            ? $landingPageTemplate->igsnCommunities()
            : $landingPageTemplate->communities();

        $communities = $communityRelation
            ->orderBy('name')
            ->get(['id', 'name']);

        return response()->json([
            'template_type' => $landingPageTemplate->template_type,
            'total' => $landingPageTemplate->getUsageCount(),
            'limit' => self::USAGE_PREVIEW_LIMIT,
            'landing_pages' => $landingPages
                ->map(fn (LandingPage $landingPage): array => $this->serializeUsageEntry($landingPage, $isIgsn))
                ->values()
                ->all(),
            'communities' => $communities
                ->map(fn (Community $community): array => ['id' => $community->id, 'name' => $community->name])
                ->values()
                ->all(),
        ]);
    }

    /**
     * Delete a custom template.
     */
    public function destroy(LandingPageTemplate $landingPageTemplate): JsonResponse
    {
        $this->authorize('delete', $landingPageTemplate);

        if ($landingPageTemplate->isDefault()) {
            return response()->json([
                'message' => 'The built-in copy template cannot be deleted.',
                'error' => 'default_template_immutable',
            ], 403);
        }

        $landingPageUsage = $landingPageTemplate->getUsageCount();
        if ($landingPageUsage > 0) {
            return response()->json([
                'message' => 'This template is currently used by '.$landingPageUsage.' landing page(s) and cannot be deleted.',
                'error' => 'template_in_use',
                'usage_url' => route('landing-page-templates.usage', $landingPageTemplate, false),
            ], 422);
        }

        $communityUsage = $landingPageTemplate->getCommunityUsageCount();
        if ($communityUsage > 0) {
            return response()->json([
                'message' => 'This template is assigned to '.$communityUsage.' community(s) and cannot be deleted.',
                'error' => 'template_assigned_to_communities',
                'usage_url' => route('landing-page-templates.usage', $landingPageTemplate, false),
            ], 422);
        }

        // Delete logo file if exists
        if ($landingPageTemplate->logo_path !== null) {
            Storage::disk('public')->delete($landingPageTemplate->logo_path);
        }

        $landingPageTemplate->delete();

        return response()->json([
            'message' => 'Template deleted successfully',
        ]);
    }

    /**
     * Upload a custom logo for a template.
     */
    public function uploadLogo(UploadLandingPageTemplateLogoRequest $request, LandingPageTemplate $landingPageTemplate): JsonResponse
    {
        $this->authorize('update', $landingPageTemplate);

        if ($landingPageTemplate->isDefault()) {
            return response()->json([
                'message' => 'The built-in copy template cannot be modified.',
                'error' => 'default_template_immutable',
            ], 403);
        }

        $request->validated();

        $file = $request->file('logo');

        if ($file === null) {
            return response()->json(['message' => 'No file provided'], 422);
        }

        $oldLogoPath = $landingPageTemplate->logo_path;

        // Store new file first to avoid losing the old logo on failure
        $directory = 'landing-page-logos/'.$landingPageTemplate->slug;

        try {
            $path = $file->store($directory, 'public');
        } catch (\Throwable) {
            return response()->json(['message' => 'Failed to store logo file'], 500);
        }

        $landingPageTemplate->update([
            'logo_path' => $path,
            'logo_filename' => $file->getClientOriginalName(),
        ]);
        app(LandingPageRenderDataCacheService::class)->forgetForTemplate($landingPageTemplate);

        // Delete old logo only after new one is persisted
        if ($oldLogoPath !== null) {
            Storage::disk('public')->delete($oldLogoPath);
        }

        return response()->json([
            'message' => 'Logo uploaded successfully',
            'template' => $this->serializeTemplate($landingPageTemplate),
        ]);
    }

    /**
     * Remove the custom logo and revert to default GFZ logo.
     */
    public function deleteLogo(LandingPageTemplate $landingPageTemplate): JsonResponse
    {
        $this->authorize('update', $landingPageTemplate);

        if ($landingPageTemplate->isDefault()) {
            return response()->json([
                'message' => 'The built-in copy template cannot be modified.',
                'error' => 'default_template_immutable',
            ], 403);
        }

        if ($landingPageTemplate->logo_path !== null) {
            Storage::disk('public')->delete($landingPageTemplate->logo_path);
        }

        $landingPageTemplate->update([
            'logo_path' => null,
            'logo_filename' => null,
        ]);
        app(LandingPageRenderDataCacheService::class)->forgetForTemplate($landingPageTemplate);

        return response()->json([
            'message' => 'Logo removed successfully',
            'template' => $this->serializeTemplate($landingPageTemplate),
        ]);
    }

    /**
     * List all templates for API dropdown.
     * Accessible to all authenticated users (needed for template selection in SetupLandingPageModal).
     */
    public function list(): JsonResponse
    {
        // Ensure both system-owned default templates (resource + IGSN) exist
        // so the SetupLandingPageModal always has the canonical defaults
        // available for selection / filtering.
        LandingPageTemplate::ensureSystemTemplatesExist();

        $templates = LandingPageTemplate::query()
            ->orderedForDisplay()
            ->with([
                'communities:id,name,landing_page_template_id',
                'igsnCommunities:id,name,igsn_landing_page_template_id',
                'excludedDateTypes:id,name,slug',
                'excludedRelationTypes:id,name,slug',
            ])
            ->get([
                'id',
                'name',
                'slug',
                'is_default',
                'template_type',
                'logo_path',
                'right_column_order',
                'left_column_order',
                'hidden_sections',
                'creator_display_limit',
                'contributor_display_limit',
                'citation_author_display_limit',
            ]);

        return response()->json([
            'templates' => $this->serializeTemplates($templates),
        ]);
    }

    /**
     * Return the templates and automatic inheritance context for one resource.
     */
    public function options(
        Resource $resource,
        LandingPageTemplateResolverService $resolver,
    ): JsonResponse {
        $this->authorize('view', $resource);

        LandingPageTemplate::ensureSystemTemplatesExist();
        $resource->loadMissing([
            'resourceType:id,slug',
            'community.landingPageTemplate',
            'community.igsnLandingPageTemplate',
        ]);
        $expectedType = LandingPageTemplate::expectedTemplateTypeForResource($resource->resourceType?->slug);
        $supportsCommunityInheritance = true;
        $automatic = $resolver->automatic($resource);
        $systemDefault = LandingPageTemplate::defaultForType($expectedType);
        $candidateCommunityTemplate = $expectedType === LandingPageTemplate::TEMPLATE_TYPE_IGSN
            ? $resource->community?->igsnLandingPageTemplate
            : $resource->community?->landingPageTemplate;
        $communityTemplate = $candidateCommunityTemplate?->template_type === $expectedType
            ? $candidateCommunityTemplate
            : null;

        $templates = LandingPageTemplate::query()
            ->where('template_type', $expectedType)
            ->orderedForDisplay()
            ->get()
            ->map(fn (LandingPageTemplate $template): array => [
                'id' => $template->id,
                'name' => $template->name,
                'slug' => $template->slug,
                'is_default' => $template->is_default,
                'template_type' => $template->template_type,
                'logo_url' => $template->logo_url,
            ])
            ->values();

        return response()->json([
            'templates' => $templates,
            'community' => $resource->community?->only(['id', 'name']),
            'community_template' => $communityTemplate?->only(['id', 'name', 'slug']),
            'system_default' => $systemDefault->only(['id', 'name', 'slug']),
            'automatic_template' => $automatic['template']->only(['id', 'name', 'slug']),
            'automatic_source' => $automatic['source'],
            'supports_community_inheritance' => $supportsCommunityInheritance,
        ]);
    }

    /**
     * @param  iterable<LandingPageTemplate>  $templates
     * @return list<array<string, mixed>>
     */
    private function serializeTemplates(iterable $templates): array
    {
        $serialized = [];

        foreach ($templates as $template) {
            $serialized[] = $this->serializeTemplate($template);
        }

        return $serialized;
    }

    /**
     * Describe one landing page of the usage list with a link into the list
     * (IGSNs or Resources) where its template can be changed.
     *
     * @return array{landing_page_id: int, resource_id: int, identifier: string|null, title: string|null, is_published: bool, list_url: string|null}
     */
    private function serializeUsageEntry(LandingPage $landingPage, bool $isIgsn): array
    {
        $resource = $landingPage->resource;
        $identifier = $resource->doi !== null && trim($resource->doi) !== '' ? trim($resource->doi) : null;
        $title = $resource->main_title;
        $title = $title !== null && trim($title) !== '' ? trim($title) : null;

        return [
            'landing_page_id' => $landingPage->id,
            'resource_id' => $landingPage->resource_id,
            'identifier' => $identifier,
            'title' => $title,
            'is_published' => (bool) $landingPage->is_published,
            'list_url' => $this->usageListUrl($identifier ?? $title, $isIgsn),
        ];
    }

    /**
     * Build the URL of the IGSN or Resource list filtered to one record.
     *
     * The DOI or IGSN is preferred; drafts without an identifier fall back to
     * their main title. Terms the target list would ignore yield no link:
     * the IGSN list ignores searches shorter than three characters, while
     * the Resource list accepts every non-empty term.
     */
    private function usageListUrl(?string $searchTerm, bool $isIgsn): ?string
    {
        if ($searchTerm === null || ($isIgsn && mb_strlen($searchTerm) < self::IGSN_LIST_SEARCH_MIN_LENGTH)) {
            return null;
        }

        $searchTerm = mb_substr($searchTerm, 0, self::LIST_SEARCH_MAX_LENGTH);

        if ($isIgsn) {
            return route('igsns.index', ['view' => 'list', 'search' => $searchTerm], false);
        }

        return route('resources', ['search' => $searchTerm], false);
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeTemplate(LandingPageTemplate $template): array
    {
        $payload = $template->toArray();
        $relation = $template->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN
            ? 'igsnCommunities'
            : 'communities';
        $payload['communities'] = $template->relationLoaded($relation)
            ? $template->{$relation}->map(fn (Community $community): array => [
                'id' => $community->id,
                'name' => $community->name,
            ])->values()->all()
            : [];
        unset($payload['igsn_communities']);
        $payload['communities_count'] = count($payload['communities']);
        if (array_key_exists('card_titles', $payload)) {
            $payload['card_titles'] = $template->customTitles();
            $payload['igsn_field_layout'] = IgsnFieldLayout::forTemplate($template);
        }
        $payload['show_missing_values'] = $template->showsMissingValues();
        $orders = $template->sectionOrders();
        $payload['left_column_order'] = $orders['left'];
        $payload['right_column_order'] = $orders['right'];
        $payload['hidden_sections'] = $orders['hidden'];
        $payload['excluded_date_type_ids'] = $template->relationLoaded('excludedDateTypes')
            ? $template->excludedDateTypes->pluck('id')->map(static fn (mixed $id): int => (int) $id)->sort()->values()->all()
            : [];
        $payload['excluded_relation_type_ids'] = $template->relationLoaded('excludedRelationTypes')
            ? $template->excludedRelationTypes->pluck('id')->map(static fn (mixed $id): int => (int) $id)->sort()->values()->all()
            : [];

        return $payload;
    }

    /**
     * Assign any number of communities through the slot for this template's type.
     *
     * Assigning a community already used by another template moves it. Removing
     * a community from a custom template restores the built-in template for the
     * same type, so a community never loses its persisted default assignment.
     *
     * @param  list<int>  $communityIds
     */
    private function syncCommunities(LandingPageTemplate $template, array $communityIds): void
    {
        $selectedIds = array_values(array_unique(array_map('intval', $communityIds)));
        $foreignKey = LandingPageTemplate::communityAssignmentColumnForType($template->template_type);
        $defaultTemplate = LandingPageTemplate::defaultForType($template->template_type);

        sort($selectedIds);

        $currentIds = Community::query()
            ->where($foreignKey, $template->id)
            ->pluck('id')
            ->map(fn (mixed $id): int => (int) $id)
            ->all();
        sort($currentIds);

        $affectedIds = array_values(array_unique([...$currentIds, ...$selectedIds]));

        if ($affectedIds === []) {
            return;
        }

        $lockedCommunities = Community::query()
            ->whereKey($affectedIds)
            ->orderBy('id')
            ->lockForUpdate()
            ->get(['id', $foreignKey]);

        $currentIds = $lockedCommunities
            ->filter(fn (Community $community): bool => (int) $community->getAttribute($foreignKey) === $template->id)
            ->pluck('id')
            ->map(fn (mixed $id): int => (int) $id)
            ->all();

        if ($template->isDefault()) {
            $selectedIds = array_values(array_unique([...$currentIds, ...$selectedIds]));
            sort($selectedIds);
        }

        $removedIds = array_values(array_diff($currentIds, $selectedIds));
        $selectedChanges = $lockedCommunities
            ->filter(fn (Community $community): bool => in_array((int) $community->id, $selectedIds, true)
                && (int) $community->getAttribute($foreignKey) !== $template->id)
            ->pluck('id')
            ->map(fn (mixed $id): int => (int) $id)
            ->all();
        $changedIds = array_values(array_unique([...$removedIds, ...$selectedChanges]));

        if ($changedIds === []) {
            return;
        }

        if ($removedIds !== []) {
            Community::query()->whereKey($removedIds)->update([$foreignKey => $defaultTemplate->id]);
        }

        if ($selectedChanges !== []) {
            Community::query()->whereKey($selectedChanges)->update([$foreignKey => $template->id]);
        }

        DB::afterCommit(function () use ($changedIds): void {
            app(LandingPageRenderDataCacheService::class)->forgetForCommunities($changedIds);
            app(PortalCacheInvalidationService::class)->schedule(
                PortalScope::cases(),
                [PortalCacheArea::PAGE],
            );
        });
    }

    private function loadTemplateUsage(LandingPageTemplate $template): void
    {
        $template->load([
            'communities:id,name,landing_page_template_id',
            'igsnCommunities:id,name,igsn_landing_page_template_id',
            'excludedDateTypes:id,name,slug',
            'excludedRelationTypes:id,name,slug',
        ])->loadCount([
            'landingPages',
            'communities',
            'igsnCommunities',
        ]);
    }
}
