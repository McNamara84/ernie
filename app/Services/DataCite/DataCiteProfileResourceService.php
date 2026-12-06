<?php

declare(strict_types=1);

namespace App\Services\DataCite;

use App\Exceptions\DataCiteVerificationException;
use App\Models\Resource;
use App\Services\DataCiteXmlExporter;
use App\Support\DataCite\Profile\DataCiteProfile;
use App\Support\DataCite\Profile\ProfileMigration;
use DOMDocument;
use DOMElement;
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
    public function __construct(private DataCiteXmlExporter $exporter) {}

    public function remember(Resource $resource, string $validatedXml): void
    {
        DB::table('resource_datacite_sources')->insert([
            'resource_id' => $resource->getKey(), 'revision' => 'v2', 'source_xml' => $validatedXml,
            'baseline_xml' => $this->exporter->export($resource->refresh()),
        ]);
    }

    public function export(Resource $resource, string $format): string
    {
        $xml = DB::transaction(function () use ($resource): string {
            $currentResource = Resource::query()->sharedLock()->findOrFail($resource->id);
            if ($currentResource->igsnMetadata !== null) {
                $currentResource->doi = $currentResource->assignedIgsnDoi();
            }
            $source = DB::table('resource_datacite_sources')->where('resource_id', $resource->getKey())->first();
            $current = $this->exporter->export($currentResource);

            return $source === null ? $current : $this->reconcile($source->source_xml, $source->baseline_xml, $current);
        });

        return $this->convert($xml, $format);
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
            return DataCiteProfile::installed()->convert($xml, 'xml', $format);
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
     * @param  array<string, mixed>  $ordinary
     * @return array<string, mixed>
     */
    public function registrationAttributes(Resource $resource, array $ordinary): array
    {
        if (! $resource->exists || ! DB::table('resource_datacite_sources')->where('resource_id', $resource->getKey())->exists()) {
            return $ordinary;
        }
        try {
            $envelope = ProfileMigration::export($this->export($resource, 'json'));
        } catch (InvalidArgumentException|ConflictHttpException|UnprocessableEntityHttpException $error) {
            throw new DataCiteVerificationException('metadata_incomplete', $error->getMessage());
        }

        return json_decode($envelope, true, flags: JSON_THROW_ON_ERROR)['data']['attributes'];
    }

    public function reconcile(string $source, string $baseline, string $current): string
    {
        if ($baseline === $current) {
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
        $this->merge($original, $before, $after, '/resource');

        return (string) $original->ownerDocument?->saveXML();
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
            $signature = static fn (DOMElement $node): string => (string) $node->C14N(true);
            if (array_map($signature, $old) === array_map($signature, $new)) {
                continue;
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
            foreach (array_slice($new, count($old)) as $extra) {
                // Insert before the next surviving element in the editor's XSD sequence.
                $following = $extra->nextElementSibling;
                while ($following && ($following->localName === $name || ! isset($original[(string) $following->localName][0]->parentNode))) {
                    $following = $following->nextElementSibling;
                }
                $owner = $source->ownerDocument ?? throw new RuntimeException('Detached source element at '.$path);
                $source->insertBefore($owner->importNode($extra, true), $following ? $original[(string) $following->localName][0] : null);
            }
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
