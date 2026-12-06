<?php

declare(strict_types=1);

namespace App\Support\DataCite\Profile;

use InvalidArgumentException;
use JsonException;
use Opis\JsonSchema\Errors\ErrorFormatter;
use Opis\JsonSchema\Validator;
use RuntimeException;
use stdClass;
use ValueError;

/** The public v2 validation and conversion entry point. No Laravel or database dependency. */
final class DataCiteProfile
{
    /** Open XML content uses a JSON object and a content array per element. */
    public const MAX_JSON_DEPTH = 1024;

    private readonly ProfileCodec $codec;

    private readonly ProfileXml $xml;

    private readonly Validator $validator;

    private readonly ProfileLinkedData $linkedData;

    /** @var array<string, stdClass> */
    private array $schemas = [];

    /** @param array<string, string> $catalog */
    public function __construct(private readonly string $directory, private readonly string $xsdDirectory, array $catalog = [])
    {
        $this->verifyFiles();
        $this->codec = new ProfileCodec((array) json_decode($this->file('profile.json'), true, flags: JSON_THROW_ON_ERROR));
        $this->xml = new ProfileXml($xsdDirectory.'/metadata.xsd', $catalog);
        $this->validator = new Validator;
        $this->linkedData = new ProfileLinkedData(json_decode($this->file('context.jsonld'), flags: JSON_THROW_ON_ERROR)->{'@context'});
    }

    public static function installed(): self
    {
        $base = dirname(__DIR__, 4).'/resources/data/scheme';

        return new self($base.'/datacite/4.7/v2', $base.'/datacite-4.7');
    }

    private function file(string $name): string
    {
        $file = $this->directory.'/'.$name;
        if (! is_file($file) || ($content = file_get_contents($file)) === false) {
            throw new RuntimeException('Missing DataCite profile artifact: '.$name);
        }

        return $content;
    }

    public function convert(string $source, string $from, string $to): string
    {
        if (! in_array($from, ['xml', 'json', 'jsonld'], true) || ! in_array($to, ['xml', 'json', 'jsonld'], true)) {
            throw new InvalidArgumentException('Choose xml, json or jsonld.');
        }
        if ($from === 'xml') {
            $tree = $this->xml->read($source);
        } else {
            $input = self::parse($source);
            $ld = $from === 'jsonld';
            $tree = $this->checkedTree($input, $ld);
        }
        if ($to === 'xml') {
            $result = $this->xml->write($tree);
            $this->xml->read($result);

            return $result;
        }
        $output = $this->codec->encode($tree, $to === 'jsonld');
        $json = self::json($output);
        if ($from !== $to) {
            $this->checkedTree($output, $to === 'jsonld');
        }

        return $json;
    }

    private function verifyFiles(): void
    {
        try {
            $manifest = json_decode($this->file('manifest.json'), true, flags: JSON_THROW_ON_ERROR);
        } catch (JsonException $error) {
            throw new RuntimeException('Invalid DataCite 4.7 validation manifest', previous: $error);
        }
        if (($manifest['revision'] ?? null) !== 'v2' || ! is_array($manifest['files'] ?? null)) {
            throw new RuntimeException('Invalid DataCite 4.7 validation manifest');
        }
        $files = ['profile.json', 'context.jsonld', 'schema.json', 'schema-jsonld.json'];
        $schemas = array_filter(array_keys($manifest['files']), fn ($file): bool => is_string($file) && str_starts_with($file, 'xsd/'));
        if (count($schemas) !== 12) {
            throw new RuntimeException('Invalid DataCite 4.7 validation manifest');
        }
        foreach (array_merge($files, $schemas) as $file) {
            $path = str_starts_with($file, 'xsd/') ? $this->xsdDirectory.'/'.substr($file, 4) : $this->directory.'/'.$file;
            if (! is_file($path) || hash_file('sha256', $path) !== ($manifest['files'][$file]['sha256'] ?? null)) {
                throw new RuntimeException('Pinned DataCite dependency unavailable or changed: '.$file);
            }
        }
    }

    private function checkedTree(stdClass $input, bool $ld): stdClass
    {
        $this->checkStructure($input, $ld);
        try {
            $tree = $this->xml->read($this->xml->write($this->codec->decode($input, $ld)));
        } catch (ValueError $e) {
            throw new InvalidArgumentException('Invalid XML name or value: '.$e->getMessage(), previous: $e);
        }
        $encoded = $this->codec->encode($tree, $ld);
        if (self::canonical($input) !== self::canonical($encoded)) {
            throw new InvalidArgumentException('Inconsistent or redundant field at '.self::difference($input, $encoded));
        }
        if ($ld && $this->canonicalExpansion($input) !== $this->canonicalExpansion($encoded)) {
            throw new InvalidArgumentException('Linked Data statements changed while reconstructing XML');
        }

        return $tree;
    }

    private function canonicalExpansion(stdClass $compact): string
    {
        // RDF list and value wrappers add levels during this internal comparison.
        // Open XML is an @json literal whose contents keep their original depth.
        return self::encodeJson(self::sorted($this->linkedData->node($compact)), self::MAX_JSON_DEPTH * 2);
    }

    public function expanded(string $source): string
    {
        $compact = self::parse($this->convert($source, 'jsonld', 'jsonld'));

        return self::json([$this->linkedData->node($compact)]);
    }

    private function checkStructure(mixed $input, bool $ld): void
    {
        $file = $ld ? 'schema-jsonld.json' : 'schema.json';
        $this->schemas[$file] ??= json_decode($this->file($file), flags: JSON_THROW_ON_ERROR);
        $result = $this->validator->validate($input, $this->schemas[$file]);
        if ($result->error() !== null) {
            $errors = (new ErrorFormatter)->format($result->error());
            throw new InvalidArgumentException('Invalid '.$file.': '.json_encode($errors, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
        }
    }

    public static function json(mixed $document): string
    {
        return self::encodeJson($document, self::MAX_JSON_DEPTH);
    }

    /** @param positive-int $depth */
    private static function encodeJson(mixed $document, int $depth): string
    {
        try {
            return json_encode($document, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR, $depth)."\n";
        } catch (JsonException $error) {
            throw new RuntimeException('Could not encode DataCite JSON: '.$error->getMessage(), previous: $error);
        }
    }

    public static function decode(string $source, bool $associative = false): mixed
    {
        // PHP's decoder needs one more stack slot than the number of open containers.
        return json_decode($source, $associative, self::MAX_JSON_DEPTH + 1, JSON_THROW_ON_ERROR);
    }

    public static function parse(string $source): stdClass
    {
        try {
            $value = self::decode($source);
        } catch (JsonException $error) {
            throw new InvalidArgumentException($error->getMessage(), previous: $error);
        }
        if (! $value instanceof stdClass) {
            throw new InvalidArgumentException('Expected a JSON document object.');
        }
        // json_decode accepts repeated members. Inspect tokens in the original input,
        // including escaped spellings, before any projection can hide a duplicate.
        $keys = [];
        $count = preg_match_all('~("(?:[^"\\\\]++|\\\\.)*+")\s*:|[{}\[\]]|"(?:[^"\\\\]++|\\\\.)*+"~s', $source, $tokens, PREG_SET_ORDER);
        if ($count === false) {
            throw new RuntimeException('Could not inspect JSON object keys.');
        }
        foreach ($tokens as $token) {
            if (isset($token[1])) {
                $key = json_decode($token[1], flags: JSON_THROW_ON_ERROR);
                $level = count($keys) - 1;
                if (isset($keys[$level][$key])) {
                    throw new InvalidArgumentException('Duplicate JSON member: '.$key);
                }
                $keys[$level][$key] = true;
            } elseif ($token[0] === '{' || $token[0] === '[') {
                $keys[] = [];
            } elseif ($token[0] === '}' || $token[0] === ']') {
                array_pop($keys);
            }
        }

        return $value;
    }

    public static function canonical(mixed $value): string
    {
        return self::json(self::sorted($value));
    }

    private static function sorted(mixed $value): mixed
    {
        if ($value instanceof stdClass) {
            $members = (array) $value;
            ksort($members, SORT_STRING);

            return (object) array_map(self::sorted(...), $members);
        }

        return is_array($value) ? array_map(self::sorted(...), $value) : $value;
    }

    private static function difference(mixed $a, mixed $b, string $path = ''): string
    {
        if ((is_object($a) && is_object($b)) || (is_array($a) && is_array($b))) {
            $left = (array) $a;
            $right = (array) $b;
            foreach (array_keys($left + $right) as $key) {
                $next = $path.'/'.str_replace(['~', '/'], ['~0', '~1'], (string) $key);
                if (! array_key_exists($key, $left) || ! array_key_exists($key, $right)) {
                    return $next;
                }
                if (self::canonical($left[$key]) !== self::canonical($right[$key])) {
                    return self::difference($left[$key], $right[$key], $next);
                }
            }
        }

        return $path ?: '/';
    }
}
