<?php

declare(strict_types=1);

namespace App\Support\DataCite\Profile;

use IntlChar;
use InvalidArgumentException;
use stdClass;

/** Both projections use the same path inventory generated from metadata.xsd. */
final class ProfileCodec
{
    public const BASE = 'https://dataservices.gfz.de/schemas/datacite/4.7/v2/';

    /** @param array<string, array<string, mixed>> $rules */
    public function __construct(private readonly array $rules) {}

    public function encode(stdClass $node, bool $ld, string $path = 'resource'): mixed
    {
        $rule = $this->rules[$path];
        $meta = clone $node;
        unset($meta->name, $meta->attributes, $meta->content);
        $attrs = new stdClass;
        foreach ($node->attributes ?? [] as $name => $value) {
            if (isset($rule['attributes'][$name])) {
                $attrs->{self::attribute($name, $ld, $path)} = $value;
            } else {
                $meta->attributes ??= new stdClass;
                $meta->attributes->$name = $value;
            }
        }
        $out = new stdClass;
        if ($path === 'resource') {
            $out = $ld ? (object) ['@context' => self::BASE.'context.jsonld', '@type' => 'Resource'] : (object) ['$schema' => self::BASE.'schema.json'];
        }
        if ($ld && (array) $attrs !== []) {
            $out->attrs = $attrs;
        } elseif (! $ld && $rule['mode'] !== 'flat') {
            $out = (object) ((array) $out + (array) $attrs);
        }
        if ($rule['kind'] !== 'record') {
            $content = $node->content ?? [];
            $text = '';
            foreach ($content as $item) {
                if (! is_string($item)) {
                    $meta->content = $content;
                    break;
                }
                $text .= $item;
            }
            if (! isset($meta->content)) {
                $key = ! $ld && $rule['mode'] === 'object' ? $rule['valueKey'] : 'value';
                $out->$key = $this->literal($text, $ld, $path, $attrs, $meta);
            }
            if ((array) $meta !== []) {
                $out->gfzXml = $meta;
            } elseif (! $ld && $rule['mode'] !== 'object') {
                return $out->value;
            }

            return $out;
        }
        $ordered = [];
        foreach ($node->content ?? [] as $child) {
            if (is_string($child)) {
                continue; // Element-only XML permits formatting whitespace.
            }
            $name = $child->name;
            $sub = $path.'/'.$name;
            $childRule = $this->rules[$sub];
            $value = $this->encode($child, $ld, $sub);
            if (! $ld && $sub === 'resource/identifier') {
                $type = $child->attributes->identifierType;
                $text = $child->content[0];
                if ($type === 'DOI' && ! is_object($value)) {
                    $out->doi = $text;
                } else {
                    $meta->identifier = (object) ['value' => $text, 'identifierType' => $type];
                    if (isset($value->gfzXml)) {
                        $meta->identifier->gfzXml = $value->gfzXml;
                    }
                }

                continue;
            }
            if (! $ld && $sub === 'resource/publicationYear') {
                $raw = $child->content[0];
                $number = $value instanceof stdClass ? $value->value : $value;
                if (sprintf('%04d', $number) !== $raw) {
                    $meta->publicationYearLexical = $raw;
                }
            }
            if ($rule['mode'] === 'geoLocation' || (! $ld && $rule['mode'] === 'geoLocationPolygon')) {
                $ordered[] = (object) [$name => $value];

                continue;
            }
            $key = $ld ? $name : $childRule['key'];
            if (! $ld && $childRule['mode'] === 'flat') {
                foreach ($child->attributes ?? [] as $attr => $literal) {
                    if (isset($childRule['attributes'][$attr])) {
                        $out->{self::attribute($attr, false, $sub)} = $literal;
                    }
                }
            }
            if ($rule['children'][$name][1]) {
                $out->{$key}[] = $value;
            } else {
                $out->$key = $value;
            }
        }
        if ($rule['mode'] === 'geoLocation') {
            if ($ld) {
                $out->geoChildren = $ordered;
            } else {
                $keys = array_map(fn (stdClass $item): string => (string) array_key_first((array) $item), $ordered);
                $standard = array_values(array_intersect(array_keys($rule['children']), $keys));
                if ($keys !== $standard) {
                    $meta->geoChildren = $ordered;
                } else {
                    foreach ($ordered as $entry) {
                        $out = (object) ((array) $out + (array) $entry);
                    }
                }
            }
        }
        if (! $ld && in_array($rule['mode'], ['group', 'geoLocationPolygon'], true)) {
            $child = array_key_first($rule['children']);
            $items = $rule['mode'] === 'group' ? ($out->{$this->rules[$path.'/'.$child]['key']} ?? []) : $ordered;

            return (array) $meta === [] ? $items : (object) ['items' => $items, 'gfzXml' => $meta];
        }
        if ((array) $meta !== []) {
            $out->gfzXml = $meta;
        }

        return $out;
    }

    /** Convert the four XML Schema decimal digits after whitespace collapse. */
    public static function publicationYear(string $text): int
    {
        $digits = preg_split('//u', trim($text, " \r\n\t"), -1, PREG_SPLIT_NO_EMPTY);

        return (int) implode('', array_map(fn (string $d): int => (int) IntlChar::digit($d), $digits ?: []));
    }

    private function literal(string $text, bool $ld, string $path, stdClass $attrs, stdClass $meta): mixed
    {
        if ($ld) {
            $lang = $attrs->lang ?? '';
            // Use only syntactically valid BCP 47 tags for RDF language literals.
            if ($lang !== '' && preg_match('/^(?:[a-z]{2,3}(?:-[a-z]{3}){0,3}|[a-z]{4,8})(?:-[a-z]{4})?(?:-[a-z]{2}|-[0-9]{3})?(?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*(?:-[0-9a-wy-z](?:-[a-z0-9]{2,8})+)*(?:-x(?:-[a-z0-9]{1,8})+)?$|^x(?:-[a-z0-9]{1,8})+$/iD', $lang)) {
                return (object) ['@value' => $text, '@language' => $lang];
            }

            return $text;
        }
        if ($path === 'resource/publicationYear') {
            return self::publicationYear($text);
        }
        if (in_array($this->rules[$path]['kind'], ['longitudeType', 'latitudeType'], true)) {
            $number = (float) $text;
            if ($number === 0.0) {
                // JSON readers can turn -0 into integer 0. Keep the lexical sign in XML metadata.
                $number = 0.0;
            }
            if (! is_finite($number) || json_encode($number, JSON_THROW_ON_ERROR) !== $text) {
                $meta->lexical = $text;
            }

            return is_finite($number) ? $number : null;
        }

        return $text;
    }

    public function decode(mixed $input, bool $ld, string $path = 'resource', ?stdClass $parent = null): stdClass
    {
        $rule = $this->rules[$path];
        $name = basename($path);
        $node = (object) ['name' => $name];
        $meta = $input->gfzXml ?? new stdClass;
        foreach (['prefix', 'namespaces', 'attributes', 'doctype'] as $header) {
            if (isset($meta->$header)) {
                $node->$header = is_object($meta->$header) ? clone $meta->$header : $meta->$header;
            }
        }
        $attrs = $ld ? ($input->attrs ?? new stdClass) : ($rule['mode'] === 'flat' ? $parent : $input);
        foreach ($rule['attributes'] as $attr => $_) {
            $alias = self::attribute($attr, $ld, $path);
            if (isset($attrs->$alias)) {
                $node->attributes ??= new stdClass;
                $node->attributes->$attr = $attrs->$alias;
            }
        }
        if ($rule['kind'] !== 'record') {
            $key = ! $ld && $rule['mode'] === 'object' ? $rule['valueKey'] : 'value';
            $value = is_object($input) ? ($input->$key ?? null) : $input;
            if (isset($meta->content)) {
                $node->content = $meta->content;
            } else {
                if ($ld && $value instanceof stdClass) {
                    $value = $value->{'@value'};
                } elseif (! $ld && $path === 'resource/publicationYear') {
                    $value = $parent->gfzXml->publicationYearLexical ?? sprintf('%04d', $value);
                } elseif (! $ld && in_array($rule['kind'], ['longitudeType', 'latitudeType'], true)) {
                    $value = $meta->lexical ?? json_encode($value, JSON_THROW_ON_ERROR);
                }
                if (! is_string($value)) {
                    throw new InvalidArgumentException('/'.$path.': missing XML text value');
                }
                if ($value !== '') {
                    $node->content = [$value];
                }
            }

            return $node;
        }
        if ($rule['mode'] === 'geoLocation' || (! $ld && $rule['mode'] === 'geoLocationPolygon')) {
            if ($rule['mode'] === 'geoLocationPolygon') {
                $entries = is_array($input) ? $input : $input->items;
            } elseif ($ld || isset($meta->geoChildren)) {
                $entries = $ld ? $input->geoChildren : $meta->geoChildren;
            } else {
                $entries = [];
                foreach ($rule['children'] as $child => $_) {
                    if (isset($input->$child)) {
                        $entries[] = (object) [$child => $input->$child];
                    }
                }
            }
            foreach ($entries as $entry) {
                foreach ($entry as $child => $value) {
                    $node->content[] = $this->decode($value, $ld, $path.'/'.$child);
                }
            }

            return $node;
        }
        foreach ($rule['children'] as $child => [, $many]) {
            $sub = $path.'/'.$child;
            $key = $ld ? $child : $this->rules[$sub]['key'];
            if (! $ld && $sub === 'resource/identifier') {
                $id = $meta->identifier ?? (object) ['value' => $input->doi, 'identifierType' => 'DOI'];
                $identifier = $this->decode($id, false, $sub);
                $identifier->attributes ??= new stdClass;
                $identifier->attributes->identifierType = $id->identifierType;
                $node->content[] = $identifier;

                continue;
            }
            if (! $ld && $rule['mode'] === 'group') {
                $value = is_array($input) ? $input : $input->items;
            } elseif (isset($input->$key)) {
                $value = $input->$key;
            } else {
                continue;
            }
            foreach ($many ? $value : [$value] as $entry) {
                $node->content[] = $this->decode($entry, $ld, $sub, $input instanceof stdClass ? $input : null);
            }
        }

        return $node;
    }

    private static function attribute(string $name, bool $ld, string $path): string
    {
        if ($name === 'xml:lang') {
            return 'lang';
        }
        if ($ld || str_ends_with($path, '/relatedItemIdentifier')) {
            return $name;
        }

        return str_ends_with($name, 'URI') ? substr($name, 0, -3).'Uri' : $name;
    }
}
