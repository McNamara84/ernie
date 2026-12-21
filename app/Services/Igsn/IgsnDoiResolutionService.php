<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use App\Services\DataCiteMemberApiClient;
use App\Services\DataCiteUrlUpdateTargetService;
use App\Services\ResourceDoiPublicationTargetService;
use App\Support\IgsnIdentifier;
use DOMDocument;
use DOMXPath;
use GuzzleHttp\Psr7\Query;
use GuzzleHttp\Psr7\Uri;
use GuzzleHttp\Psr7\UriResolver;
use Illuminate\Support\Facades\Cache;

/** Follow the same anonymous, HTML DOI resolution used by a reader. */
final class IgsnDoiResolutionService
{
    public const USER_AGENT = 'ERNIE IGSN publication verifier/1.0';

    private const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

    public function __construct(
        private readonly ResourceDoiPublicationTargetService $targets,
        private readonly DataCiteUrlUpdateTargetService $urls,
    ) {}

    /** @return array{result: string, reached: ?string, reason?: string, retry_after?: int} */
    public function resolve(string $doi, string $expected, ?int $internalResourceId = null): array
    {
        $url = 'https://doi.org/'.implode('/', array_map('rawurlencode', explode('/', $doi)));
        $visited = [];
        for ($hop = 0; $hop <= 8; $hop++) {
            $decodedUrl = rawurldecode($url);
            if (isset($visited[$url]) || filter_var($url, FILTER_VALIDATE_URL) === false
                || preg_match('~[\x00-\x1f\x7f\\\\]~', $decodedUrl)
                || ($hop > 0 && preg_match('~/(?:preview|login|sign-?in)(?:/|[?#]|$)|[?&](?:preview|token|preview_token)=~i', $decodedUrl))) {
                return ['result' => 'invalid_redirect', 'reached' => null];
            }
            $visited[$url] = true;
            $host = strtolower((string) parse_url($url, PHP_URL_HOST));
            $cooldown = 'igsn:resolver:retry:'.hash('sha256', $host);
            $remaining = (int) Cache::get($cooldown, 0) - now()->getTimestamp();
            if ($remaining > 0) {
                return ['result' => 'retry', 'reason' => 'resolver_cooldown', 'retry_after' => $remaining, 'reached' => null];
            }
            $response = $this->targets->publicRequest($url)->accept('text/html')
                ->withUserAgent(self::USER_AGENT)
                // Guzzle does not accept CURLOPT_MAXFILESIZE_LARGE; abort oversized bodies in its progress callback.
                ->withOptions(['progress' => static fn (int $total, int $downloaded): bool => max($total, $downloaded) > self::MAX_RESPONSE_BYTES])
                ->withHeaders(['Range' => 'bytes=0-262143'])->get($url);
            $result = ['reached' => self::reportUrl($url)];
            if ($response->redirect()) {
                $location = trim((string) $response->header('Location'));
                if ($location === '') {
                    return ['result' => 'invalid_redirect', ...$result];
                }
                $url = (string) UriResolver::resolve(new Uri($url), new Uri($location))->withFragment('');

                continue;
            }
            if ($response->status() === 429 || $response->serverError() || $response->status() === 408) {
                $delay = DataCiteMemberApiClient::retryAfterSeconds($response);
                if ($response->status() === 429 || $response->header('Retry-After') !== '') {
                    Cache::put($cooldown, now()->getTimestamp() + $delay, $delay);
                }

                return ['result' => 'retry', 'reason' => 'resolver_http_'.$response->status(), 'retry_after' => $delay, ...$result];
            }
            if (! $response->successful()) {
                return ['result' => 'http_'.$response->status(), ...$result];
            }
            $reached = $this->objectUrl($url);
            if (! $this->urls->urlsEqual((string) $reached, (string) $this->objectUrl($expected))) {
                return ['result' => 'wrong_target', ...$result];
            }

            if ($internalResourceId !== null && $response->header('X-ERNIE-Resource-Id') !== (string) $internalResourceId) {
                return ['result' => 'wrong_resource', ...$result];
            }
            $html = $response->toPsrResponse()->getBody()->read(262144);
            if (! str_contains(strtolower((string) $response->header('Content-Type')), 'html') || trim($html) === '') {
                return ['result' => 'not_html', ...$result];
            }
            $document = new DOMDocument;
            if (! $document->loadHTML($html, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING)) {
                return ['result' => 'not_html', ...$result];
            }
            $xpath = new DOMXPath($document);
            if ($xpath->evaluate('boolean(//input[@type="password"])')) {
                return ['result' => 'login_required', ...$result];
            }
            foreach ($xpath->query('//title | //h1') ?: [] as $heading) {
                if (preg_match('/^(?:tombstone page|(?:this )?(?:sample|resource|dataset|record) (?:has been |is )?(?:withdrawn|removed|deleted))\b/i', trim((string) $heading->nodeValue))) {
                    return ['result' => 'tombstone', ...$result];
                }
            }
            $identified = false;
            $identifiers = $xpath->query('//meta[@name="citation_doi" or @name="DC.identifier" or @name="dc.identifier"]/@content | //link[@rel="cite-as"]/@href');
            foreach ($identifiers ?: [] as $identifier) {
                $declared = IgsnIdentifier::completeDoi($identifier->nodeValue);
                if ($declared === null) {
                    continue;
                }
                if (strcasecmp($declared, $doi) !== 0) {
                    return ['result' => 'wrong_doi', ...$result];
                }
                $identified = true;
            }
            if (! $identified && trim($reached->getPath(), '/') === '' && $reached->getQuery() === '') {
                return ['result' => 'generic_page', ...$result];
            }

            return ['result' => 'published', ...$result];
        }

        return ['result' => 'redirect_limit', 'reached' => null];
    }

    private function objectUrl(string $url): Uri
    {
        $uri = new Uri($url);
        $parameters = Query::parse($uri->getQuery());
        foreach (array_keys($parameters) as $key) {
            if (preg_match('/^(?:utm_|gclid$|fbclid$)/i', (string) $key)) {
                unset($parameters[$key]);
            }
        }
        ksort($parameters);

        return $uri->withQuery(Query::build($parameters));
    }

    public static function reportUrl(?string $url): ?string
    {
        if ($url === null || parse_url($url, PHP_URL_USER) !== null || parse_url($url, PHP_URL_PASS) !== null) {
            return null;
        }

        $parts = parse_url($url);
        if (! is_array($parts) || preg_match('~/(?:preview|token)/~i', rawurldecode($parts['path'] ?? ''))) {
            return null;
        }
        // Only public object selectors belong in reports. Never persist access tokens or fragments.
        parse_str($parts['query'] ?? '', $parameters);
        $selectors = array_intersect_key($parameters, array_flip(['id', 'igsn', 'doi', 'sample', 'sample_id', 'resource_id']));
        $query = http_build_query($selectors, encoding_type: PHP_QUERY_RFC3986);

        return strtok($url, '?#').($query === '' ? '' : '?'.$query);
    }
}
