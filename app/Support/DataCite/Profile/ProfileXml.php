<?php

declare(strict_types=1);

namespace App\Support\DataCite\Profile;

use DOMDocument;
use DOMDocumentType;
use DOMElement;
use DOMText;
use DOMXPath;
use InvalidArgumentException;
use RuntimeException;
use stdClass;
use XMLReader;
use XMLWriter;

/** Namespace-aware XML tree for the published codec and the standalone CLI. */
final class ProfileXml
{
    public const NS = 'http://datacite.org/schema/kernel-4';

    private const INITIAL = ['' => self::NS, 'xml' => 'http://www.w3.org/XML/1998/namespace'];

    /** @param array<string, string> $catalog Explicit external-entity system ID to local file map (CLI only). */
    public function __construct(private readonly string $schema, private readonly array $catalog = []) {}

    public function read(string $xml): stdClass
    {
        $previous = libxml_use_internal_errors(true);
        $loader = libxml_get_external_entity_loader();
        libxml_clear_errors();
        try {
            $document = new DOMDocument;
            $blocked = null;
            libxml_set_external_entity_loader(function (?string $public, string $system) use (&$blocked) {
                if (isset($this->catalog[$system]) && is_file($this->catalog[$system])) {
                    return fopen($this->catalog[$system], 'rb');
                }
                $blocked = $system;

                return null;
            });
            try {
                $ok = $xml !== '' && $this->load($document, $xml);
            } finally {
                libxml_set_external_entity_loader($loader);
            }
            if ($blocked !== null) {
                throw new RuntimeException('An external XML dependency is unavailable in the local catalog.');
            }
            foreach (libxml_get_errors() as $diagnostic) {
                if ($diagnostic->level >= LIBXML_ERR_ERROR) {
                    throw new InvalidArgumentException('Malformed XML at line '.$diagnostic->line.': '.trim($diagnostic->message));
                }
            }
            $root = $document->documentElement;
            if (! $ok || ! $root || $root->localName !== 'resource' || $root->namespaceURI !== self::NS) {
                throw new InvalidArgumentException($this->error('Expected a DataCite resource document'));
            }
            if (! is_file($this->schema)) {
                throw new RuntimeException('The local DataCite 4.7 XSD is unavailable.');
            }
            if (! $document->schemaValidate($this->schema) && ! $this->validateEntityTypes($document)) {
                $error = libxml_get_last_error();
                if (! $error || $error->code >= 3000 || $error->code < 1800) {
                    throw new RuntimeException($this->error('Could not apply the DataCite XSD'));
                }
                throw new InvalidArgumentException($this->error('Invalid DataCite XML'));
            }
            $xpath = new DOMXPath($document);
            $this->validateIdentifiers($xpath);
            $tree = $this->element($root, $xpath, self::INITIAL);
            // DOMDocumentType::internalSubset omits notation declarations on libxml.
            // General entities and DTD defaults have already been expanded in the tree.
            $subset = $document->doctype ? $this->declarations($document->doctype) : '';
            if ($subset !== '') {
                $tree->doctype = $subset;
            }

            return $tree;
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }
    }

    private function load(DOMDocument $document, string $xml): bool
    {
        $options = LIBXML_NONET | LIBXML_NOENT | LIBXML_DTDATTR;
        if ($document->loadXML($xml, $options)) {
            return true;
        }
        $limit = $this->parserLimit();
        if ($limit === null) {
            return false;
        }
        // Inspect only the prologue. A document without a DTD can use libxml's
        // larger text/depth limits without relaxing limits on entity expansion.
        $reader = new XMLReader;
        $plain = false;
        if ($reader->XML($xml, null, LIBXML_NONET)) {
            while ($reader->read()) {
                if ($reader->nodeType === XMLReader::DOC_TYPE) {
                    break;
                }
                if ($reader->nodeType === XMLReader::ELEMENT) {
                    $plain = true;
                    break;
                }
            }
            $reader->close();
        }
        if ($plain) {
            libxml_clear_errors();
            $ok = $document->loadXML($xml, $options | LIBXML_PARSEHUGE);
            if ($ok || ($limit = $this->parserLimit()) === null) {
                return $ok;
            }
        }
        throw new RuntimeException('XML processor limit: '.$limit);
    }

    private function parserLimit(): ?string
    {
        foreach (libxml_get_errors() as $error) {
            if ($error->code === 114 || preg_match('/excessive depth|resource limit|text node too long|huge text node|name too long|entity (?:nesting|amplification)|buffer size limit/i', $error->message)) {
                return trim($error->message);
            }
        }

        return null;
    }

    /**
     * libxml2's XSD element-value validator loses the DTD context for ENTITY.
     * On its validation error, check the ENTITY(S) value space explicitly, then
     * validate the same tree with its NCName/list lexical and derivation rules.
     * The retained DOM always has the original xsi:type and namespace bindings.
     */
    private function validateEntityTypes(DOMDocument $document): bool
    {
        $doctype = $document->doctype;
        if ($doctype === null || $doctype->entities->length === 0) {
            return false;
        }
        $check = clone $document;
        $xpath = new DOMXPath($check);
        $xsi = 'http://www.w3.org/2001/XMLSchema-instance';
        $xs = 'http://www.w3.org/2001/XMLSchema';
        $xpath->registerNamespace('xsi', $xsi);
        $changed = false;
        foreach ($xpath->query('//*[@xsi:type]', null, false) ?: [] as $node) {
            if (! $node instanceof DOMElement) {
                continue;
            }
            $qname = explode(':', trim($node->getAttributeNS($xsi, 'type')));
            $type = array_pop($qname);
            $prefix = $qname[0] ?? null;
            if (count($qname) > 1 || $prefix === '' || $node->lookupNamespaceURI($prefix) !== $xs || ! in_array($type, ['ENTITY', 'ENTITIES'], true)) {
                continue;
            }
            $values = preg_split('/[ \t\r\n]+/', trim($node->textContent, " \t\r\n")) ?: [];
            if ($values === [] || ($type === 'ENTITY' && count($values) !== 1)) {
                return false;
            }
            foreach ($values as $name) {
                $entity = $doctype->entities->getNamedItem($name);
                if (! $entity instanceof \DOMEntity || ! $entity->notationName || str_contains($name, ':')
                    || ! $doctype->notations->getNamedItem($entity->notationName)) {
                    return false;
                }
            }
            $node->setAttributeNS($xsi, 'xsi:type', ($prefix === null ? '' : $prefix.':').($type === 'ENTITY' ? 'NCName' : 'NMTOKENS'));
            $changed = true;
        }

        return $changed && $check->schemaValidate($this->schema);
    }

    /**
     * libxml checks the lexical space of ID/IDREF values but can omit the
     * document-wide binding check. The pinned grammar imports xml:id and
     * allows the three built-in types through xsi:type on open content.
     */
    private function validateIdentifiers(DOMXPath $xpath): void
    {
        $xsi = 'http://www.w3.org/2001/XMLSchema-instance';
        $xml = 'http://www.w3.org/XML/1998/namespace';
        $xpath->registerNamespace('xsi', $xsi);
        $ids = $refs = [];
        foreach ($xpath->query('//*[@xml:id or @xsi:type]', null, false) ?: [] as $node) {
            if (! $node instanceof DOMElement) {
                continue;
            }
            $declared = [];
            if ($node->hasAttributeNS($xml, 'id')) {
                $declared[] = trim($node->getAttributeNS($xml, 'id'), " \r\n\t");
            }
            $qname = explode(':', trim($node->getAttributeNS($xsi, 'type'), " \r\n\t"));
            $type = array_pop($qname);
            if ($node->lookupNamespaceURI($qname[0] ?? null) === 'http://www.w3.org/2001/XMLSchema') {
                $value = trim($node->textContent, " \r\n\t");
                if ($type === 'ID') {
                    $declared[] = $value;
                } elseif ($type === 'IDREF' || $type === 'IDREFS') {
                    foreach (preg_split('/[ \t\r\n]+/', $value) ?: [] as $ref) {
                        $refs[$ref] = $node->getLineNo();
                    }
                }
            }
            foreach ($declared as $id) {
                if (isset($ids[$id])) {
                    throw new InvalidArgumentException('Duplicate XSD ID '.$id.' at line '.$node->getLineNo());
                }
                $ids[$id] = true;
            }
        }
        foreach (array_diff_key($refs, $ids) as $ref => $line) {
            throw new InvalidArgumentException('Unresolved XSD IDREF '.$ref.' at line '.$line);
        }
    }

    private function declarations(DOMDocumentType $doctype): string
    {
        $entries = [];
        foreach ($doctype->notations as $notation) {
            $external = $notation->publicId !== '' ? 'PUBLIC '.$this->quoted($notation->publicId) : 'SYSTEM';
            if ($notation->systemId !== '' || $notation->publicId === '') {
                $external .= ' '.$this->quoted($notation->systemId);
            }
            $entries[] = '<!NOTATION '.$notation->nodeName.' '.$external.'>';
        }
        foreach ($doctype->entities as $entity) {
            if ($entity->notationName !== null && $entity->notationName !== '') {
                $external = $entity->publicId ? 'PUBLIC '.$this->quoted($entity->publicId) : 'SYSTEM';
                $entries[] = '<!ENTITY '.$entity->nodeName.' '.$external.' '.$this->quoted((string) $entity->systemId).' NDATA '.$entity->notationName.'>';
            }
        }

        return implode("\n", $entries);
    }

    private function quoted(string $literal): string
    {
        $quote = str_contains($literal, '"') ? "'" : '"';

        return $quote.$literal.$quote;
    }

    private function error(string $message): string
    {
        $error = libxml_get_last_error();

        return $error ? $message.' at line '.$error->line.': '.trim($error->message) : $message;
    }

    /** @param array<string, string> $parent */
    private function element(DOMElement $element, DOMXPath $xpath, array $parent): stdClass
    {
        $node = (object) ['name' => $element->localName];
        if ($element->prefix !== '') {
            $node->prefix = $element->prefix;
        }
        $scope = ['' => ''];
        foreach ($xpath->query('namespace::*', $element) ?: [] as $binding) {
            $scope[$binding->nodeName === 'xmlns' ? '' : substr($binding->nodeName, 6)] = (string) $binding->nodeValue;
        }
        $diff = array_diff_assoc($scope, $parent);
        if ($diff !== []) {
            $node->namespaces = (object) $diff;
        }
        foreach ($element->attributes as $attribute) {
            $node->attributes ??= new stdClass;
            $node->attributes->{$attribute->nodeName} = $attribute->value;
        }
        $children = [];
        foreach ($element->childNodes as $child) {
            if ($child instanceof DOMElement) {
                $children[] = $this->element($child, $xpath, $scope);
            } elseif ($child instanceof DOMText && $child->data !== '') {
                $last = array_key_last($children);
                if ($last !== null && is_string($children[$last])) {
                    $children[$last] .= $child->data;
                } else {
                    $children[] = $child->data;
                }
            }
        }
        if ($children !== []) {
            $node->content = $children;
        }

        return $node;
    }

    public function write(stdClass $tree): string
    {
        $writer = new XMLWriter;
        $writer->openMemory();
        $writer->startDocument('1.0', 'UTF-8');
        if (isset($tree->doctype)) {
            $writer->writeDtd($this->qualified($tree), null, null, $tree->doctype);
        }
        $this->writeElement($writer, $tree, true);
        $writer->endDocument();

        return $writer->outputMemory();
    }

    private function qualified(stdClass $tree): string
    {
        return isset($tree->prefix) ? $tree->prefix.':'.$tree->name : $tree->name;
    }

    private function writeElement(XMLWriter $writer, stdClass $tree, bool $root = false): void
    {
        $writer->startElement($this->qualified($tree));
        $namespaces = (array) ($tree->namespaces ?? []);
        if ($root) {
            $namespaces += ['' => self::NS];
        }
        foreach ($namespaces as $prefix => $uri) {
            $writer->writeAttribute($prefix === '' ? 'xmlns' : 'xmlns:'.$prefix, $uri);
        }
        foreach ($tree->attributes ?? [] as $name => $value) {
            $writer->writeAttribute($name, $value);
        }
        foreach ($tree->content ?? [] as $child) {
            if (is_string($child)) {
                $writer->text($child);
            } else {
                $this->writeElement($writer, $child);
            }
        }
        $writer->endElement();
    }
}
