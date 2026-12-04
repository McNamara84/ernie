<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\DcatApFormat;
use App\Http\Requests\LandingPage\StoreLandingPagePreviewRequest;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Services\Citations\LandingPageCitationService;
use App\Services\DataPublicationTeamRecipientService;
use App\Services\DcatAp\DcatApResourceProfileService;
use App\Services\EmbargoService;
use App\Services\Iso19115\Iso19115ResourceProfileService;
use App\Services\LandingPageDocumentMetadataService;
use App\Services\LandingPageDownloadAvailabilityService;
use App\Services\LandingPageLinkSyncService;
use App\Services\LandingPageResourceTransformer;
use App\Services\LandingPageTemplateResolverService;
use App\Services\Usage\CounterReadService;
use Illuminate\Foundation\Auth\Access\AuthorizesRequests;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Session;
use Inertia\Inertia;
use Inertia\Response;

/**
 * Handles temporary landing page previews stored in session.
 *
 * This controller allows users to preview landing page configurations
 * before saving them. The preview data is stored in the session and
 * can be used to test different templates or FTP URLs.
 *
 * Authorization: Users who can create landing pages can create previews,
 * consistent with LandingPageController restrictions.
 */
class LandingPagePreviewController extends Controller
{
    use AuthorizesRequests;

    /**
     * Store preview data in session and return a preview URL
     */
    public function store(StoreLandingPagePreviewRequest $request, Resource $resource): JsonResponse
    {
        $this->authorize('create', LandingPage::class);

        $validated = $request->validated();
        $resource->loadMissing('landingPage');
        $previewIsTombstone = ($validated['is_tombstone'] ?? false) || $resource->landingPage?->is_tombstone;
        if (($validated['is_tombstone'] ?? false) === true) {
            $this->authorize('manageTombstone', LandingPage::class);
        }
        if ($previewIsTombstone) {
            $validated['template'] = LandingPageTemplate::DEFAULT_TEMPLATE_SLUG;
            $validated['landing_page_template_id'] = LandingPageTemplate::defaultForType(LandingPageTemplate::TEMPLATE_TYPE_RESOURCE)->id;
        }

        // External templates don't have a renderable preview — the frontend opens the external URL directly
        if ($validated['template'] === 'external') {
            return response()->json([
                'message' => 'External landing pages do not support session-based previews.',
                'error' => 'external_not_previewable',
            ], 422);
        }

        $resource->loadMissing('resourceType');

        if ($templateError = LandingPageTemplate::builtInTemplateScopeError($validated['template'], $resource->resourceType?->slug)) {
            return response()->json([
                'message' => $templateError,
                'error' => 'invalid_template_for_resource_type',
            ], 422);
        }

        if (LandingPageController::templateSupportsCustomTemplateId($validated['template'])
            && ($customTemplateError = LandingPageTemplate::customTemplateScopeError($validated['landing_page_template_id'] ?? null, $resource->resourceType?->slug))) {
            return response()->json([
                'message' => $customTemplateError,
                'error' => 'invalid_template_for_resource_type',
            ], 422);
        }

        // Store preview data in session
        $sessionKey = "landing_page_preview.{$resource->id}";

        // Only include links for templates that support them.
        // Note: external templates already returned early above, so we only check IGSN here.
        $isLinksTemplate = ! in_array($validated['template'], LandingPageController::IGSN_ONLY_TEMPLATES, true);
        $resource->loadMissing('landingPage.files', 'landingPage.links');
        /** @var list<array{id: int, label?: string|null, format_id?: int|null, size_id?: int|null}> $submittedFileEdits */
        $submittedFileEdits = $validated['files'] ?? [];
        $fileEdits = collect($submittedFileEdits)->keyBy('id');
        $previewFiles = $resource->landingPage?->files->map(function ($file) use ($fileEdits): array {
            $edit = $fileEdits->get($file->id, []);

            return [
                ...$file->toArray(),
                'label' => $this->normalizeOptionalLabel(array_key_exists('label', $edit) ? $edit['label'] : $file->label),
                'format_id' => array_key_exists('format_id', $edit) ? $edit['format_id'] : $file->format_id,
                'size_id' => array_key_exists('size_id', $edit) ? $edit['size_id'] : $file->size_id,
            ];
        })->all() ?? [];

        $effectiveFtpUrl = array_key_exists('ftp_url', $validated)
            ? $validated['ftp_url']
            : $resource->landingPage?->ftp_url;
        $effectivePrimaryDownloadLabel = array_key_exists('primary_download_label', $validated)
            ? $this->normalizeOptionalLabel($validated['primary_download_label'])
            : $resource->landingPage?->primary_download_label;

        Session::put($sessionKey, [
            'is_tombstone' => (bool) $previewIsTombstone,
            'tombstone_reason' => $validated['tombstone_reason'] ?? $resource->landingPage?->tombstone_reason?->value,
            'tombstone_statement' => $validated['tombstone_statement'] ?? $resource->landingPage?->tombstone_statement,
            'download_workflow_version' => 2,
            'activate_downloads' => $validated['activate_downloads'] ?? false,
            'template' => $validated['template'],
            'landing_page_template_id' => LandingPageController::templateSupportsCustomTemplateId($validated['template'])
                ? ($validated['landing_page_template_id'] ?? null)
                : null,
            'ftp_url' => LandingPageController::templateSupportsFtpUrl($validated['template'])
                ? $effectiveFtpUrl
                : null,
            'primary_download_label' => LandingPageController::templateSupportsFtpUrl($validated['template'])
                && ! empty($effectiveFtpUrl)
                ? $effectivePrimaryDownloadLabel
                : null,
            'ftp_format_id' => LandingPageController::templateSupportsFtpUrl($validated['template'])
                ? $resource->landingPage?->ftp_format_id
                : null,
            'ftp_size_id' => LandingPageController::templateSupportsFtpUrl($validated['template'])
                ? $resource->landingPage?->ftp_size_id
                : null,
            'links' => $isLinksTemplate ? app(LandingPageLinkSyncService::class)->preview($resource->landingPage, $validated['links'] ?? $resource->landingPage?->links->toArray() ?? []) : [],
            'files' => $previewFiles,
            'resource_id' => $resource->id,
        ]);

        return response()->json([
            'preview_url' => route('landing-page.preview.show', ['resource' => $resource->id]),
        ], 201);
    }

    /**
     * Show temporary preview from session
     */
    public function show(
        Resource $resource,
        LandingPageResourceTransformer $transformer,
        LandingPageCitationService $citationService,
        LandingPageTemplateResolverService $templateResolver,
        LandingPageDocumentMetadataService $documentMetadataService,
        Iso19115ResourceProfileService $isoProfile,
        DataPublicationTeamRecipientService $dataPublicationTeamRecipientService,
    ): Response {
        $sessionKey = "landing_page_preview.{$resource->id}";
        $previewData = Session::get($sessionKey);

        if (! $previewData) {
            abort(404, 'Preview session expired. Please open preview again from the setup modal.');
        }

        if (! is_array($previewData)) {
            abort(404, 'Preview session is invalid. Please open preview again from the setup modal.');
        }

        $resource->loadMissing('landingPage');
        if ($resource->landingPage?->is_tombstone) {
            $previewData['template'] = LandingPageTemplate::DEFAULT_TEMPLATE_SLUG;
            $previewData['landing_page_template_id'] = LandingPageTemplate::defaultForType(LandingPageTemplate::TEMPLATE_TYPE_RESOURCE)->id;
        }
        $rawTemplate = is_string($previewData['template'] ?? null) ? $previewData['template'] : LandingPageTemplate::DEFAULT_TEMPLATE_SLUG;
        if ($rawTemplate === 'external') {
            abort(404, 'External landing pages do not support session-based previews. Please open the external URL directly from the setup modal.');
        }

        if (! in_array($rawTemplate, LandingPageController::ALLOWED_TEMPLATES, true)) {
            $rawTemplate = LandingPageTemplate::DEFAULT_TEMPLATE_SLUG;
        }

        // Load the same shape used for public landing pages, because the React template expects it.
        $resource->load(array_unique([
            ...$transformer->requiredRelations(),
            'resourceType',
        ]));
        $resourceTypeSlug = $resource->resourceType?->slug;
        $template = LandingPageTemplate::normalizeBuiltInTemplateForResource($rawTemplate, $resourceTypeSlug);

        // Prepare the same frontend payload as LandingPagePublicController
        $resourceData = $transformer->transform($resource);
        $documentMetadata = $documentMetadataService->resolve($resourceData, $template, true);

        $sectionOrder = null;
        $customLogoUrl = null;
        $landingPageTemplateId = LandingPageController::templateSupportsCustomTemplateId($template)
            && is_numeric($previewData['landing_page_template_id'] ?? null)
            ? (int) $previewData['landing_page_template_id']
            : null;

        $resolvedTemplate = $templateResolver->resolve($resource, $landingPageTemplateId);
        $templateConfig = $resolvedTemplate['template'];

        if ($templateConfig->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN) {
            $igsnOrders = LandingPageTemplate::normalizeIgsnSectionOrders(
                $templateConfig->left_column_order,
                $templateConfig->right_column_order,
                $templateConfig->hidden_sections ?? [],
            );
            $sectionOrder = [
                'rightColumn' => $igsnOrders['right'],
                'leftColumn' => $igsnOrders['left'],
                'hiddenSections' => $igsnOrders['hidden'],
            ];
        } else {
            $resourceOrders = LandingPageTemplate::normalizeResourceSectionOrders(
                $templateConfig->left_column_order,
                $templateConfig->right_column_order,
                $templateConfig->hidden_sections ?? [],
            );
            $sectionOrder = ['rightColumn' => $resourceOrders['right'], 'leftColumn' => $resourceOrders['left'], 'hiddenSections' => $resourceOrders['hidden']];
        }
        $customLogoUrl = $templateConfig->logo_url;

        $availability = app(LandingPageDownloadAvailabilityService::class);
        $resource->loadMissing('landingPage.files', 'landingPage.links');
        $activationRequired = $resource->landingPage !== null && $availability->requiresActivation($resource->landingPage);
        $activateDownloads = ($previewData['download_workflow_version'] ?? null) === 2
            && ($previewData['activate_downloads'] ?? false) === true;
        $files = array_values(array_filter(
            is_array($previewData['files'] ?? null) ? $previewData['files'] : [],
            fn (mixed $file): bool => is_array($file) && $availability->isUsableUrl($file['url'] ?? null),
        ));
        $isTombstone = ($previewData['is_tombstone'] ?? false) === true || $resource->landingPage?->is_tombstone === true;
        $embargoPending = ! $isTombstone && app(EmbargoService::class)->isEmbargoed($resource);
        $downloadsUnavailable = LandingPageController::templateSupportsDownloadsUnavailable($template)
            && ($isTombstone || $embargoPending || ($activationRequired && ! $activateDownloads)
                || ! $availability->hasSources($previewData['ftp_url'] ?? null, $files));
        $visibleFiles = LandingPageController::templateSupportsFtpUrl($template) && ! $downloadsUnavailable ? $files : [];
        $ftpUrl = LandingPageController::templateSupportsFtpUrl($template) && ! $downloadsUnavailable
            && $availability->isUsableUrl($previewData['ftp_url'] ?? null)
            ? ($previewData['ftp_url'] ?? null)
            : null;
        $links = $template !== LandingPageTemplate::IGSN_DEFAULT_TEMPLATE_SLUG
            && ! $downloadsUnavailable
            && is_array($previewData['links'] ?? null)
            ? $previewData['links']
            : [];

        // Temporary landing page array for preview rendering.
        // Note: contact_url is not included here because it's computed from the public_url
        // in the LandingPage model. For previews, the ContactSection uses the resource's
        // contact_persons data directly without needing the contact form URL.
        $tempLandingPage = [
            'is_tombstone' => $isTombstone,
            'tombstone_reason' => $previewData['tombstone_reason'] ?? $resource->landingPage?->tombstone_reason?->value,
            'tombstone_statement' => $previewData['tombstone_statement'] ?? $resource->landingPage?->tombstone_statement,
            'tombstoned_at' => $resource->landingPage?->tombstoned_at?->toIso8601String(),
            'id' => null,
            'resource_id' => $resource->id,
            'template' => $template,
            'landing_page_template_id' => $landingPageTemplateId,
            'ftp_url' => $ftpUrl,
            'primary_download_label' => $ftpUrl !== null
                ? ($previewData['primary_download_label'] ?? null)
                : null,
            'ftp_format_id' => $previewData['ftp_format_id'] ?? null,
            'ftp_size_id' => $previewData['ftp_size_id'] ?? null,
            'downloads_unavailable' => $downloadsUnavailable,
            'files' => $visibleFiles,
            'links' => $links,
            'status' => 'preview',
            'preview_token' => null,
            'published_at' => null,
            'view_count' => 0,
        ];

        return Inertia::render("LandingPages/{$template}", [
            'usage' => app(CounterReadService::class)->landingPage($resource->landingPage, $resource->resourceType?->slug === 'physical-object'),
            'resource' => $resourceData,
            'documentTitle' => $documentMetadata['title'],
            'citationStyles' => $citationService->format($resource),
            'landingPage' => $tempLandingPage,
            'hasDataPublicationTeamRecipient' => $dataPublicationTeamRecipientService->isAvailable(),
            'supportsIso19115' => $isoProfile->supports($resource),
            'supportsIso19115Json' => $isoProfile->supportsJson($resource),
            'supportsDcatAp' => app(DcatApResourceProfileService::class)->supports($resource),
            'supportsEposDcatAp' => app(DcatApResourceProfileService::class)->supports($resource, DcatApFormat::Epos),
            'isPreview' => true,
            'feedbackResourceId' => $resource->id,
            'embargoPending' => $embargoPending,
            'embargoDate' => $embargoPending ? app(EmbargoService::class)->availableDate($resource) : null,
            'embargoDue' => $embargoPending && app(EmbargoService::class)->isDue($resource),
            'sectionOrder' => $sectionOrder,
            'customLogoUrl' => $customLogoUrl,
            'landingPageTemplateSource' => $resolvedTemplate['source'],
            'effectiveLandingPageTemplate' => $templateConfig->only(['id', 'name', 'slug']),
            'displayLimits' => [
                'creators' => $templateConfig->creator_display_limit,
                'contributors' => $templateConfig->contributor_display_limit,
                'citationAuthors' => $templateConfig->citation_author_display_limit,
            ],
            'typeVisibility' => [
                'excludedDateTypes' => $templateConfig->excludedDateTypeSlugs(),
                'excludedRelationTypes' => $templateConfig->excludedRelationTypeSlugs(),
            ],
        ])->withViewData([
            'landingPageDocumentMetadata' => $documentMetadata,
        ]);
    }

    /**
     * Clear preview session
     */
    public function destroy(Resource $resource): JsonResponse
    {
        $this->authorize('create', LandingPage::class);

        $sessionKey = "landing_page_preview.{$resource->id}";
        Session::forget($sessionKey);

        return response()->json([
            'message' => 'Preview session cleared',
        ]);
    }

    private function normalizeOptionalLabel(mixed $value): ?string
    {
        if (! is_string($value)) {
            return null;
        }

        $label = trim($value);

        return $label === '' ? null : $label;
    }
}
