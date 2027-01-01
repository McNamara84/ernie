<?php

declare(strict_types=1);

namespace App\Services;

use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Support\IgsnFieldLayout;

/**
 * Resolves the effective database-backed landing-page template.
 *
 * A null explicit template means "automatic": regular resources inherit from
 * their community and all other resources fall back to their system default.
 */
final class LandingPageTemplateResolverService
{
    public const SOURCE_EXPLICIT = 'explicit';

    public const SOURCE_COMMUNITY = 'community';

    public const SOURCE_DEFAULT = 'default';

    /** @var array<string, LandingPageTemplate> */
    private array $resolvedDefaults = [];

    /**
     * @return array{template: LandingPageTemplate, source: 'explicit'|'community'|'default'}
     */
    public function forLandingPage(Resource $resource, LandingPage $landingPage): array
    {
        $explicitTemplate = $landingPage->relationLoaded('landingPageTemplate')
            ? $landingPage->landingPageTemplate
            : $landingPage->landing_page_template_id;

        return $this->resolve($resource, $explicitTemplate);
    }

    /**
     * @return array{template: LandingPageTemplate, source: 'explicit'|'community'|'default'}
     */
    public function automatic(Resource $resource): array
    {
        return $this->resolve($resource, null);
    }

    /**
     * @return array{template: LandingPageTemplate, source: 'explicit'|'community'|'default'}
     */
    public function resolve(Resource $resource, LandingPageTemplate|int|null $explicitTemplate): array
    {
        $resource->loadMissing([
            'resourceType:id,slug',
            'community.landingPageTemplate',
            'community.igsnLandingPageTemplate',
        ]);
        $expectedType = LandingPageTemplate::expectedTemplateTypeForResource($resource->resourceType?->slug);

        $explicit = $this->findCompatible($explicitTemplate, $expectedType);
        if ($explicit !== null) {
            return ['template' => $explicit, 'source' => self::SOURCE_EXPLICIT];
        }

        $inherited = $expectedType === LandingPageTemplate::TEMPLATE_TYPE_IGSN
            ? $resource->community?->igsnLandingPageTemplate
            : $resource->community?->landingPageTemplate;

        if ($inherited !== null && $inherited->template_type === $expectedType) {
            return ['template' => $inherited, 'source' => self::SOURCE_COMMUNITY];
        }

        $defaultTemplate = $this->resolvedDefaults[$expectedType]
            ??= LandingPageTemplate::existingDefaultForType($expectedType)
                ?? LandingPageTemplate::defaultForType($expectedType);

        return [
            'template' => $defaultTemplate,
            'source' => self::SOURCE_DEFAULT,
        ];
    }

    /**
     * Keep public rendering and session previews on the same effective layout.
     *
     * @param  array{template: LandingPageTemplate, source: string}  $resolved
     * @return array<string, mixed>
     */
    public function renderProps(array $resolved): array
    {
        $template = $resolved['template'];
        $orders = $template->sectionOrders();
        $props = [
            'sectionOrder' => [
                'rightColumn' => $orders['right'],
                'leftColumn' => $orders['left'],
                'hiddenSections' => $orders['hidden'],
            ],
            'cardTitles' => $template->customTitles(),
            'customLogoUrl' => $template->logo_url,
            'landingPageTemplateSource' => $resolved['source'],
            'effectiveLandingPageTemplate' => $template->only(['id', 'name', 'slug']),
            'displayLimits' => [
                'creators' => $template->creator_display_limit,
                'contributors' => $template->contributor_display_limit,
                'citationAuthors' => $template->citation_author_display_limit,
            ],
            'typeVisibility' => [
                'excludedDateTypes' => $template->excludedDateTypeSlugs(),
                'excludedRelationTypes' => $template->excludedRelationTypeSlugs(),
            ],
        ];

        if ($template->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN) {
            $props['igsnFieldLayout'] = IgsnFieldLayout::forTemplate($template);
            $props['showMissingValues'] = $template->showsMissingValues();
        }

        return $props;
    }

    private function findCompatible(LandingPageTemplate|int|null $templateOrId, string $expectedType): ?LandingPageTemplate
    {
        if ($templateOrId === null) {
            return null;
        }

        $template = $templateOrId instanceof LandingPageTemplate
            ? $templateOrId
            : LandingPageTemplate::query()->find($templateOrId);

        return $template?->template_type === $expectedType ? $template : null;
    }
}
