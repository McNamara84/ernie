<?php

declare(strict_types=1);

namespace App\Services;

use App\Models\LandingPage;
use App\Models\Resource;

final class LandingPageMachineMetadataService
{
    private const JSON_FLAGS = JSON_THROW_ON_ERROR
        | JSON_INVALID_UTF8_SUBSTITUTE
        | JSON_HEX_TAG
        | JSON_HEX_AMP
        | JSON_HEX_APOS
        | JSON_HEX_QUOT
        | JSON_UNESCAPED_SLASHES
        | JSON_UNESCAPED_UNICODE;

    public function __construct(
        private readonly LandingPageContentLinkService $contentLinkService,
        private readonly LandingPageLicenseResolverService $licenseResolver,
        private readonly LandingPageMetadataLinkService $metadataLinkService,
        private readonly SchemaOrgJsonLdExporter $schemaOrgExporter,
        private readonly DataCiteJsonExporter $dataCiteExporter,
    ) {}

    /**
     * @param  list<string>|null  $coreFields
     * @return array{
     *     jsonLdJson: string,
     *     dublinCore: list<array{name: string, content: string}>,
     *     signpostingLinks: list<array{rel: string, href: string, type: string|null, profile: string|null}>,
     *     metadataLinks: list<array{format: string, standard: string, label: string, url: string, mediaType: string, profile: string|null}>
     * }|null
     */
    public function for(Resource $resource, LandingPage $landingPage, ?array $coreFields = null): ?array
    {
        if (! $landingPage->isPublished() || $landingPage->doi_prefix === null) {
            return null;
        }
        if ($resource->isIgsn()) {
            $doi = $resource->assignedIgsnDoi();
            if ($doi === null) {
                return null;
            }
            $resource = clone $resource;
            $resource->doi = $doi;
        }

        $content = $this->contentLinkService->resolve($resource, $landingPage);
        $jsonLd = $this->schemaOrgExporter->export($resource, $landingPage, $content);
        $attributes = $this->dataCiteExporter->export($resource)['data']['attributes'];
        $rightsList = is_array($attributes['rightsList'] ?? null) ? $attributes['rightsList'] : [];
        $license = $this->licenseResolver->resolve($rightsList);
        $metadataLinks = $this->metadataLinkService->for($resource, $landingPage, $coreFields);
        $signpostingLinks = $this->metadataLinkService->signpostingFor(
            $resource,
            $landingPage,
            $metadataLinks,
            $content,
            $license,
        );

        return [
            'jsonLdJson' => json_encode($jsonLd, self::JSON_FLAGS),
            'dublinCore' => $this->dublinCore($attributes, $license, $landingPage, $resource),
            'signpostingLinks' => $signpostingLinks,
            'metadataLinks' => $metadataLinks,
        ];
    }

    /**
     * @param  array<string, mixed>  $attributes
     * @return list<array{name: string, content: string}>
     */
    private function dublinCore(
        array $attributes,
        ?string $license,
        LandingPage $landingPage,
        Resource $resource,
    ): array {
        $tags = [];
        $doiUrl = 'https://doi.org/'.($resource->isIgsn() ? $resource->doi : $landingPage->doi_prefix);
        $this->appendTag($tags, 'DC.identifier', $doiUrl);
        $this->appendTag($tags, 'DC.title', $this->mainTitle($attributes['titles'] ?? []));

        $creators = is_array($attributes['creators'] ?? null) ? $attributes['creators'] : [];
        foreach ($creators as $creator) {
            if (is_array($creator)) {
                $this->appendTag($tags, 'DC.creator', $creator['name'] ?? null);
            }
        }

        $publisher = is_array($attributes['publisher'] ?? null) ? $attributes['publisher'] : [];
        $this->appendTag($tags, 'DC.publisher', $publisher['name'] ?? null);
        $this->appendTag($tags, 'DC.date', $this->publicationDate($attributes));
        $this->appendTag($tags, 'DC.rights', $license);
        $accessLevel = app(ResourceAccessLevelResolverService::class)->resolve($resource, $landingPage);
        $this->appendTag($tags, 'DC.accessRights', $accessLevel?->label());
        $this->appendTag($tags, 'DC.accessRights', $accessLevel?->coarUri());

        $types = is_array($attributes['types'] ?? null) ? $attributes['types'] : [];
        $this->appendTag($tags, 'DC.type', $resource->resourceType?->dataciteResourceTypeGeneral() ?? $types['resourceTypeGeneral'] ?? null);

        return $tags;
    }

    /** @param array<string, mixed> $attributes */
    private function publicationDate(array $attributes): ?string
    {
        $date = $attributes['publicationYear'] ?? null;
        foreach ($attributes['dates'] ?? [] as $entry) {
            if (is_array($entry) && ($entry['dateType'] ?? null) === 'Issued') {
                $date = $entry['date'] ?? $date;
            }
        }

        return is_string($date) && $date !== '' ? $date : null;
    }

    /** @param array<int, mixed> $titles */
    private function mainTitle(array $titles): ?string
    {
        foreach ($titles as $title) {
            if (is_array($title) && ! isset($title['titleType']) && is_string($title['title'] ?? null)) {
                return $title['title'];
            }
        }

        $first = $titles[0] ?? null;

        return is_array($first) && is_string($first['title'] ?? null) ? $first['title'] : null;
    }

    /**
     * @param  list<array{name: string, content: string}>  $tags
     */
    private function appendTag(array &$tags, string $name, mixed $content): void
    {
        if (! is_scalar($content)) {
            return;
        }

        $value = trim((string) $content);
        if ($value !== '') {
            $tags[] = ['name' => $name, 'content' => $value];
        }
    }
}
