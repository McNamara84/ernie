<?php

declare(strict_types=1);

namespace App\Services\DataCite;

use App\Exceptions\DataCiteVerificationException;
use App\Models\Publisher;
use App\Models\Resource;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteXmlExporter;
use App\Services\Igsn\Export\IgsnParentExportService;
use App\Support\DataCite\Profile\DataCiteProfile;
use App\Support\DataCite\Profile\ProfileMigration;
use Closure;
use DOMDocument;
use DOMElement;
use Generator;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;
use RuntimeException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\ServiceUnavailableHttpException;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

/** Reconciles a saved editor projection with the separately retained XSD document. */
final readonly class DataCiteProfileResourceService
{
    public function __construct(private DataCiteXmlExporter $exporter, private DataCiteJsonExporter $json, private IgsnParentExportService $parents) {}

    public function remember(Resource $resource, string $validatedXml): void
    {
        DB::table('resource_datacite_sources')->insert([
            'resource_id' => $resource->getKey(), 'revision' => 'v2', 'source_xml' => $validatedXml,
            'baseline_xml' => $this->exporter->export($resource->refresh()),
        ]);
    }

    public function export(Resource $resource, string $format): string
    {
        return $this->exportBatch([$resource->id], $format)->current()[1];
    }

    /**
     * Read all selected resources and retained sources under the editor's locking
     * boundary. Only the XML strings and filename metadata survive the transaction.
     *
     * @param  list<int>  $ids
     * @return Generator<int, array{Resource, string}>
     */
    public function exportBatch(array $ids, string $format): Generator
    {
        $snapshots = DB::transaction(function () use ($ids): array {
            $resources = Resource::query()->whereKey($ids)->orderBy('id')->sharedLock()->get();
            abort_if($resources->count() !== count(array_unique($ids)), 404, 'A selected resource is no longer available.');
            $resources->load([
                ...Resource::DATACITE_EXPORT_RELATIONS, 'resourceRights.right', 'instruments',
                'landingPage.files', 'landingPage.links',
            ]);
            $samples = $resources->filter(fn (Resource $resource): bool => $resource->igsnMetadata !== null);
            $samples->loadMissing(['successfulDoiPublications:id,resource_id,doi', 'igsnMetadata.parentResource.igsnMetadata',
                'igsnMetadata.parentResource.landingPage', 'igsnMetadata.parentResource.successfulDoiPublications:id,resource_id,doi']);
            $relationships = $this->parents->batchRelationships($samples);
            $sources = DB::table('resource_datacite_sources')->whereIn('resource_id', $ids)->get()->keyBy('resource_id');
            $snapshots = [];
            $defaultPublisher = null;
            foreach ($resources as $resource) {
                $resource->landingPage?->setRelation('resource', $resource);
                if ($resource->publisher === null) {
                    $resource->setRelation('publisher', $defaultPublisher ??= Publisher::defaultForDataCite());
                }
                $entry = $resource->withoutRelations();
                if ($resource->igsnMetadata !== null) {
                    $resource->doi = $resource->assignedIgsnDoi();
                }
                $xml = $this->exporter->export($resource, $relationships[$resource->id] ?? null);
                $source = $sources->get($resource->id);
                if ($source !== null) {
                    $parentLinks = $resource->igsnMetadata === null ? null : $this->parents->parentLinkMatcher($resource, null);
                    $xml = $this->reconcile($source->source_xml, $source->baseline_xml, $xml, $parentLinks);
                }
                $snapshots[] = [$entry, $xml];
            }

            return $snapshots;
        });
        foreach ($snapshots as [$entry, $xml]) {
            yield [$entry, $this->convert($xml, $format)];
        }
    }

    /** Called under the resource write lock after all editor changes have been applied. */
    public function saveEditorChanges(Resource $resource): void
    {
        $query = DB::table('resource_datacite_sources')->where('resource_id', $resource->getKey());
        $source = $query->lockForUpdate()->first();
        if ($source === null) {
            return;
        }
        $baseline = $this->exporter->export($resource->fresh() ?? throw new RuntimeException('DataCite resource unavailable'));
        if ($baseline !== $source->baseline_xml) {
            $xml = $this->reconcile($source->source_xml, $source->baseline_xml, $baseline);
            $query->update(['source_xml' => $this->convert($xml, 'xml'), 'baseline_xml' => $baseline]);
        }
    }

    private function convert(string $xml, string $format): string
    {
        try {
            return app(DataCiteProfile::class)->convert($xml, 'xml', $format);
        } catch (InvalidArgumentException $exception) {
            throw new UnprocessableEntityHttpException($exception->getMessage(), $exception);
        } catch (RuntimeException $exception) {
            throw new ServiceUnavailableHttpException(null, $exception->getMessage(), $exception);
        }
    }

    public function download(Resource $resource, string $format): Response
    {
        $content = $this->export($resource, $format);
        $type = match ($format) {
            'jsonld' => 'application/ld+json', 'xml' => 'application/xml', default => 'application/json',
        };

        return response($content, 200, ['Content-Type' => $type.'; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="resource-'.$resource->id.'-datacite-4.7-v2.'.$format.'"']);
    }

    /**
     * Carry the retained metadata into DOI registration and its approval fingerprint.
     * Refuse a lossy REST projection before any remote write.
     *
     * @param  array<string, mixed>|null  $ordinary
     * @return array<string, mixed>
     */
    public function registrationAttributes(
        Resource $resource,
        ?array $ordinary = null,
        bool $resolveIgsnParent = true,
        ?string $registrationParent = null,
        bool $registrationPreview = false,
    ): array {
        try {
            $xml = ! $resource->exists ? null : DB::transaction(function () use ($resource, $resolveIgsnParent, $registrationParent, $registrationPreview): ?string {
                $current = Resource::query()->join('resource_datacite_sources as source', 'source.resource_id', '=', 'resources.id')
                    ->whereKey($resource->id)->sharedLock()->first(['resources.*', 'source.source_xml', 'source.baseline_xml']);
                if ($current === null) {
                    return null;
                }
                $relationships = $this->parents->relationships($current, $registrationParent, $registrationPreview, $resolveIgsnParent);
                $projection = $this->exporter->export($current, $relationships);
                $parentLinks = $current->igsnMetadata === null ? null : $this->parents->parentLinkMatcher($current, $registrationParent);

                return $this->reconcile($current->getRawOriginal('source_xml'), $current->getRawOriginal('baseline_xml'), $projection, $parentLinks);
            });
            if ($xml === null) {
                return $ordinary ?? $this->json->export($resource, resolveIgsnParent: $resolveIgsnParent,
                    registrationParent: $registrationParent, registrationPreview: $registrationPreview)['data']['attributes'];
            }
            $envelope = ProfileMigration::export($this->convert($xml, 'json'));
        } catch (InvalidArgumentException|ConflictHttpException|UnprocessableEntityHttpException $error) {
            throw new DataCiteVerificationException('metadata_incomplete', $error->getMessage());
        }

        return DataCiteProfile::decode($envelope, associative: true)['data']['attributes'];
    }

    /** @param (Closure(string, string, string): bool)|null $parentLinks */
    public function reconcile(string $source, string $baseline, string $current, ?Closure $parentLinks = null): string
    {
        if ($baseline === $current && $parentLinks === null) {
            return $source;
        }
        $roots = [];
        foreach ([$source, $baseline, $current] as $input) {
            $doc = new DOMDocument;
            if (! $doc->loadXML($input, LIBXML_NONET) || ! $doc->documentElement) {
                throw new RuntimeException('Stored DataCite projection is unreadable');
            }
            $roots[] = $doc->documentElement;
        }
        [$original, $before, $after] = $roots;
        if ($parentLinks === null) {
            $this->merge($original, $before, $after, '/resource');
        } else {
            $this->mergeWithParentLinks($original, $before, $after, $parentLinks);
        }

        return (string) $original->ownerDocument?->saveXML();
    }

    /** @param Closure(string, string, string): bool $parentLinks */
    private function mergeWithParentLinks(DOMElement $source, DOMElement $before, DOMElement $after, Closure $parentLinks): void
    {
        // The resolver can insert, normalize or hide a parent. Merge the remaining
        // editor fields independently so attributes cannot migrate between links.
        $originalWrapper = $this->groups($source)['relatedIdentifiers'][0] ?? null;
        $projectedWrapper = $this->groups($after)['relatedIdentifiers'][0] ?? null;
        $order = $projectedWrapper === null ? [] : ($this->groups($projectedWrapper)['relatedIdentifier'] ?? []);
        $kept = [];
        foreach ($this->detachParentLinks($source, $parentLinks) as $link) {
            $kept[$this->linkKey($link)][] = $link;
        }
        $this->detachParentLinks($before, $parentLinks);
        $selected = $this->detachParentLinks($after, $parentLinks);
        $this->merge($source, $before, $after, '/resource');
        if ($selected === []) {
            return;
        }
        $doc = $source->ownerDocument ?? throw new RuntimeException('Detached resource element');
        $root = $doc->documentElement ?? throw new RuntimeException('Missing resource element');
        $wrapper = $this->groups($root)['relatedIdentifiers'][0]
            ?? $root->appendChild($originalWrapper?->childElementCount === 0 ? $originalWrapper : $doc->createElementNS($root->namespaceURI, 'relatedIdentifiers'));
        $anchors = [];
        foreach ($this->groups($wrapper)['relatedIdentifier'] ?? [] as $link) {
            $anchors[$this->linkKey($link)][] = $link;
        }
        $anchor = $wrapper->firstElementChild;
        foreach ($order as $link) {
            $key = $this->linkKey($link);
            if (! in_array($link, $selected, true)) {
                if (! empty($anchors[$key])) {
                    $anchor = array_shift($anchors[$key])->nextElementSibling;
                }

                continue;
            }
            $node = empty($kept[$key]) ? null : array_shift($kept[$key]);
            if ($node === null) {
                $node = $doc->createElementNS($root->namespaceURI, 'relatedIdentifier');
                $node->appendChild($doc->createTextNode($link->textContent));
            }
            foreach ($link->attributes as $attr) {
                $node->setAttributeNS($attr->namespaceURI, $attr->nodeName, $attr->value);
            }
            $wrapper->insertBefore($node, $anchor);
        }
    }

    /**
     * @param  Closure(string, string, string): bool  $matches
     * @return list<DOMElement>
     */
    private function detachParentLinks(DOMElement $root, Closure $matches): array
    {
        $wrapper = $this->groups($root)['relatedIdentifiers'][0] ?? null;
        if ($wrapper === null) {
            return [];
        }
        $links = [];
        foreach ($this->groups($wrapper)['relatedIdentifier'] ?? [] as $link) {
            if ($matches($link->textContent, $link->getAttribute('relatedIdentifierType'), $link->getAttribute('relationType'))) {
                $wrapper->removeChild($link);
                $links[] = $link;
            }
        }
        if ($links !== [] && $wrapper->childElementCount === 0) {
            $root->removeChild($wrapper);
        }

        return $links;
    }

    private function linkKey(DOMElement $link): string
    {
        return json_encode([$link->textContent, $link->getAttribute('relatedIdentifierType'), $link->getAttribute('relationType')], JSON_THROW_ON_ERROR);
    }

    private function merge(DOMElement $source, DOMElement $before, DOMElement $after, string $path): void
    {
        if ($before->C14N(true) === $after->C14N(true)) {
            return;
        }
        // A text edit only replaces text in a leaf. Mixed or typed original values
        // can carry additional meaning and must survive an unrelated editor edit.
        if ($before->childElementCount === 0 && $after->childElementCount === 0) {
            if ($before->textContent !== $after->textContent) {
                if ($source->childElementCount !== 0 || ! in_array($source->textContent, [$before->textContent, $after->textContent], true)) {
                    throw new ConflictHttpException('Editor and imported DataCite text differ at '.$path);
                }
                $source->textContent = $after->textContent;
            }
        }
        foreach ([$before, $after] as $node) {
            foreach ($node->attributes as $attr) {
                $ns = $attr->namespaceURI;
                $name = (string) $attr->localName;
                $old = $before->getAttributeNodeNS($ns, $name);
                $new = $after->getAttributeNodeNS($ns, $name);
                if (($old->value ?? null) === ($new->value ?? null)) {
                    continue;
                }
                $value = $source->getAttributeNodeNS($ns, $name)->value ?? null;
                if (! in_array($value, [$old->value ?? null, $new->value ?? null], true)) {
                    throw new ConflictHttpException('Conflicting DataCite attribute at '.$path.'/@'.$name);
                }
                if ($new) {
                    $source->setAttributeNS($ns, $new->nodeName, $new->value);
                } else {
                    $source->removeAttributeNS($ns, $name);
                }
            }
        }
        $oldGroups = $this->groups($before);
        $newGroups = $this->groups($after);
        $original = $this->groups($source);
        $order = static function (DOMElement $node): array {
            $names = [];
            foreach ($node->childNodes as $child) {
                if ($child instanceof DOMElement) {
                    $names[] = $child->tagName;
                }
            }

            return $names;
        };
        $beforeOrder = $order($before);
        $afterOrder = $order($after);
        if ($beforeOrder !== $afterOrder && array_count_values($beforeOrder) == array_count_values($afterOrder)) {
            if ($source->C14N() !== $before->C14N()) {
                throw new ConflictHttpException('Editor order conflicts with the original XML at '.$path);
            }
            $owner = $source->ownerDocument ?? throw new RuntimeException('Detached source element at '.$path);
            $source->parentNode?->replaceChild($owner->importNode($after, true), $source);

            return;
        }
        foreach (array_keys($oldGroups + $newGroups) as $name) {
            $old = $oldGroups[$name] ?? [];
            $new = $newGroups[$name] ?? [];
            $kept = $original[$name] ?? [];
            if ($path === '/resource' && $name === 'dates') {
                $this->mergeDates($source, $kept[0] ?? null, $old[0] ?? null, $new[0] ?? null);

                continue;
            }
            $this->mergeCollection($source, $kept, $old, $new, $path, $name);
        }
    }

    private function mergeDates(DOMElement $root, ?DOMElement $source, ?DOMElement $before, ?DOMElement $after): void
    {
        // Accepted, Issued and Updated are maintained by ERNIE. Their local lifecycle
        // must not replace imported date history or materialize an absent XML wrapper.
        $editable = function (?DOMElement $dates): array {
            $entries = $dates === null ? [] : ($this->groups($dates)['date'] ?? []);

            return array_values(array_filter($entries, static fn (DOMElement $date): bool => ! in_array($date->getAttribute('dateType'), ['Accepted', 'Issued', 'Updated'], true)));
        };
        $old = $editable($before);
        $new = $editable($after);
        if ($source === null && $old === [] && $new === []) {
            return;
        }
        $doc = $root->ownerDocument ?? throw new RuntimeException('Detached resource element');
        $dates = $source ?? $root->appendChild($doc->createElementNS($root->namespaceURI, 'dates'));
        $this->mergeCollection($dates, $editable($source), $old, $new, '/resource/dates', 'date');
        if ($dates->childElementCount === 0 && ($source === null || ($old !== [] && $new === []))) {
            $root->removeChild($dates);
        }
    }

    /**
     * @param  list<DOMElement>  $kept
     * @param  list<DOMElement>  $old
     * @param  list<DOMElement>  $new
     */
    private function mergeCollection(DOMElement $source, array $kept, array $old, array $new, string $path, string $name): void
    {
        $signature = static fn (DOMElement $node): string => (string) $node->C14N(true);
        if (array_map($signature, $old) === array_map($signature, $new)) {
            return;
        }
        if (count($old) !== count($kept)) {
            throw new ConflictHttpException('Conflicting DataCite collection at '.$path.'/'.$name);
        }
        foreach ($old as $i => $item) {
            if (isset($new[$i])) {
                $this->merge($kept[$i], $item, $new[$i], $path.'/'.$name.'['.($i + 1).']');
            } elseif ($item->C14N() === $kept[$i]->C14N()) {
                $source->removeChild($kept[$i]);
            } else {
                throw new ConflictHttpException('Removing this entry would discard imported metadata at '.$path.'/'.$name);
            }
        }
        $extraItems = array_slice($new, count($old));
        if ($extraItems === []) {
            return;
        }
        // Insert before the next surviving element in the editor's XSD sequence.
        $original = $this->groups($source);
        foreach ($extraItems as $extra) {
            $following = $extra->nextElementSibling;
            while ($following && ($following->localName === $name || ! isset($original[(string) $following->localName][0]->parentNode))) {
                $following = $following->nextElementSibling;
            }
            $owner = $source->ownerDocument ?? throw new RuntimeException('Detached source element at '.$path);
            $source->insertBefore($owner->importNode($extra, true), $following ? $original[(string) $following->localName][0] : null);
        }
    }

    /** @return array<string, list<DOMElement>> */
    private function groups(DOMElement $parent): array
    {
        $groups = [];
        foreach ($parent->childNodes as $node) {
            if ($node instanceof DOMElement) {
                $groups[(string) $node->localName][] = $node;
            }
        }

        return $groups;
    }
}
