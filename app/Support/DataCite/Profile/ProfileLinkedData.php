<?php

declare(strict_types=1);

namespace App\Support\DataCite\Profile;

use RuntimeException;
use stdClass;

/** Expansion for the finite compact grammar of the fixed GFZ JSON-LD 1.1 context. */
final readonly class ProfileLinkedData
{
    public function __construct(private stdClass $context) {}

    public function node(stdClass $compact): stdClass
    {
        $node = new stdClass;
        foreach ((array) $compact as $key => $value) {
            if ($key === '@context') {
                continue;
            }
            if ($key === '@type') {
                $node->{'@type'} = [$this->context->$value];

                continue;
            }
            $term = $this->context->$key ?? throw new RuntimeException('Undefined term in the pinned context: '.$key);
            if ($term === '@nest') {
                foreach ((array) $this->node($value) as $iri => $values) {
                    $node->$iri = $values;
                }

                continue;
            }
            $iri = is_string($term) ? $term : $term->{'@id'};
            if (($term->{'@type'} ?? null) === '@json') {
                $node->$iri = [(object) ['@value' => $value, '@type' => '@json']];
            } elseif (($term->{'@container'} ?? null) === '@list') {
                $entries = is_array($value) ? $value : [$value];
                $node->$iri = [(object) ['@list' => array_map($this->literalOrNode(...), $entries)]];
            } else {
                $node->$iri = [$this->literalOrNode($value)];
            }
        }

        return $node;
    }

    private function literalOrNode(mixed $value): stdClass
    {
        if (! $value instanceof stdClass) {
            return (object) ['@value' => $value];
        }
        if (isset($value->{'@language'})) {
            return (object) ['@value' => $value->{'@value'}, '@language' => strtolower($value->{'@language'})];
        }

        return $this->node($value);
    }
}
