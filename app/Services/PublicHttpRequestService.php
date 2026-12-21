<?php

declare(strict_types=1);

namespace App\Services;

use Closure;
use GuzzleHttp\Handler\CurlHandler;
use GuzzleHttp\Psr7\Uri;
use GuzzleHttp\Psr7\UriResolver;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use InvalidArgumentException;
use Symfony\Component\HttpFoundation\IpUtils;

/**
 * SSRF guard for anonymous requests to URLs that users or remote documents
 * control, such as download links, external landing pages and DOI resolver
 * redirects.
 *
 * resolve() admits only HTTP(S) URLs without credentials whose host resolves
 * exclusively to public addresses. pin() and send() then connect to exactly
 * the validated address: always through cURL, because Guzzle's stream handler
 * would ignore the pin; never through a proxy, because a proxy resolves the
 * host itself; and on a fresh connection. TLS SNI and the Host header keep
 * the original hostname.
 *
 * headWithinOrigin() serves trusted origins instead, such as APP_URL: it
 * never lets a redirect leave the origin that the caller chose.
 *
 * @phpstan-type Destination array{host: string, port: int, address: string, curl_resolve: string}
 */
final class PublicHttpRequestService
{
    /** FILTER_FLAG_GLOBAL_RANGE still admits multicast destinations. */
    private const MULTICAST_RANGES = ['224.0.0.0/4', 'ff00::/8'];

    /**
     * @param  (Closure(string): list<string>)|null  $dnsLookup
     */
    public function __construct(
        private readonly ?Closure $dnsLookup = null,
    ) {}

    /**
     * Resolve and validate a target once so the caller can pin the
     * connection to the exact public address that passed validation.
     *
     * @return Destination|null
     */
    public function resolve(string $url): ?array
    {
        if (! str_starts_with($url, 'http://') && ! str_starts_with($url, 'https://')) {
            return null;
        }

        $parts = parse_url($url);

        if (
            ! is_array($parts)
            || ! isset($parts['scheme'], $parts['host'])
            || $parts['host'] === ''
            || isset($parts['user'])
            || isset($parts['pass'])
        ) {
            return null;
        }

        $curlHost = strtolower(trim((string) $parts['host'], '[]'));
        $host = rtrim($curlHost, '.');

        if ($host === '' || $host === 'localhost' || str_ends_with($host, '.localhost')) {
            return null;
        }

        $port = isset($parts['port'])
            ? (int) $parts['port']
            : (strtolower((string) $parts['scheme']) === 'https' ? 443 : 80);

        $addresses = filter_var($host, FILTER_VALIDATE_IP) !== false
            ? [$host]
            : $this->lookupAddresses($host);

        if ($addresses === [] || count(array_filter($addresses, self::isPublicAddress(...))) !== count($addresses)) {
            return null;
        }

        usort(
            $addresses,
            static fn (string $left, string $right): int => (int) str_contains($left, ':') <=> (int) str_contains($right, ':'),
        );

        $address = $addresses[0];
        $curlAddress = str_contains($address, ':') ? '['.$address.']' : $address;

        return [
            'host' => $host,
            'port' => $port,
            'address' => $address,
            'curl_resolve' => $curlHost.':'.$port.':'.$curlAddress,
        ];
    }

    /**
     * The only address policy for requests to untrusted URLs: globally
     * routable unicast (RFC 6890). It rejects private, loopback, link-local,
     * shared (100.64.0.0/10), benchmarking (198.18.0.0/15), IETF protocol
     * (192.0.0.0/24), documentation, reserved and IPv4-mapped addresses as
     * well as multicast.
     */
    public static function isPublicAddress(string $address): bool
    {
        return filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_GLOBAL_RANGE) !== false
            && ! IpUtils::checkIp($address, self::MULTICAST_RANGES);
    }

    /**
     * Pin a request that is sent to this destination only.
     *
     * @param  Destination  $destination
     */
    public function pin(PendingRequest $request, array $destination): PendingRequest
    {
        return $request->setHandler(new CurlHandler)->withOptions(self::pinnedOptions($destination));
    }

    /**
     * Send one hop of a request that is reused across redirects. The pin is
     * passed per send, so no earlier hop's destination stays configured.
     *
     * @param  Destination  $destination
     */
    public function send(PendingRequest $request, string $method, string $url, array $destination): Response
    {
        return $request->setHandler(new CurlHandler)->send($method, $url, self::pinnedOptions($destination));
    }

    /**
     * Check reachability with HEAD and fall back to a one-byte ranged GET when
     * the server rejects HEAD (405). The factory builds every request afresh,
     * so a pinned request resolves and validates its destination again.
     *
     * @param  Closure(): PendingRequest  $request
     */
    public static function headWithRangeFallback(Closure $request, string $url): Response
    {
        $response = $request()->head($url);

        if ($response->status() === 405) {
            $response = $request()->withHeaders(['Range' => 'bytes=0-0'])->get($url);
        }

        return $response;
    }

    /**
     * Check reachability like headWithRangeFallback(), but follow at most
     * $maxRedirects redirects one hop at a time and only within the origin of
     * $url. A redirect to another scheme, host or port ends the check before
     * that destination is contacted. This is for trusted origins such as
     * APP_URL, which may resolve to a private address and cannot be pinned.
     *
     * @param  Closure(): PendingRequest  $request
     * @return array{response: Response, url: string} The last response and the URL that returned it.
     */
    public static function headWithinOrigin(Closure $request, string $url, int $maxRedirects = 3): array
    {
        for ($redirects = 0; ; $redirects++) {
            $response = self::headWithRangeFallback(static fn (): PendingRequest => $request()->withoutRedirecting(), $url);
            $location = trim((string) $response->header('Location'));

            if (! $response->redirect() || $location === '' || $redirects >= $maxRedirects) {
                return ['response' => $response, 'url' => $url];
            }

            $next = self::resolveReference($url, $location);

            if ($next === null || ! self::sameOrigin($url, $next)) {
                return ['response' => $response, 'url' => $url];
            }

            $url = $next;
        }
    }

    /**
     * Extract the A and AAAA addresses from dns_get_record() output. Other
     * records in the answer, such as a CNAME, carry no address. A failed
     * query yields no address, so resolve() rejects the target.
     *
     * @param  array<int, array<string, mixed>>|false  $records
     * @return list<string>
     */
    public static function addressesFromDnsRecords(array|false $records): array
    {
        if ($records === false) {
            return [];
        }

        $addresses = [];

        foreach ($records as $record) {
            $address = $record['ip'] ?? $record['ipv6'] ?? null;

            if (is_string($address) && $address !== '') {
                $addresses[] = $address;
            }
        }

        return array_values(array_unique($addresses));
    }

    /**
     * @param  Destination  $destination
     * @return array<string, mixed>
     */
    private static function pinnedOptions(array $destination): array
    {
        // Guzzle rejects raw cURL options outside its allow-list. An empty
        // "proxy" option disables every proxy, including HTTP(S)_PROXY and
        // ALL_PROXY from the environment, and pins CURLOPT_PROXY itself.
        // Literal IP URLs already fix the destination and need no DNS entry.
        return [
            'proxy' => '',
            'verify' => true,
            'curl' => [
                CURLOPT_RESOLVE => filter_var($destination['host'], FILTER_VALIDATE_IP) !== false
                    ? [] : [$destination['curl_resolve']],
                CURLOPT_FRESH_CONNECT => true,
                CURLOPT_FORBID_REUSE => true,
            ],
        ];
    }

    private static function resolveReference(string $base, string $reference): ?string
    {
        try {
            return (string) UriResolver::resolve(new Uri($base), new Uri($reference));
        } catch (InvalidArgumentException) {
            return null;
        }
    }

    /** Scheme, host and effective port must match; user information never does. */
    private static function sameOrigin(string $origin, string $url): bool
    {
        $left = parse_url($origin);
        $right = parse_url($url);

        if (! is_array($left) || ! is_array($right) || isset($right['user']) || isset($right['pass'])) {
            return false;
        }

        $scheme = strtolower($left['scheme'] ?? '');
        $host = strtolower($left['host'] ?? '');
        $defaultPort = $scheme === 'https' ? 443 : 80;

        return in_array($scheme, ['http', 'https'], true)
            && $host !== ''
            && strtolower($right['scheme'] ?? '') === $scheme
            && strtolower($right['host'] ?? '') === $host
            && ($right['port'] ?? $defaultPort) === ($left['port'] ?? $defaultPort);
    }

    /** @return list<string> */
    private function lookupAddresses(string $host): array
    {
        if ($this->dnsLookup instanceof Closure) {
            return array_values(array_unique(($this->dnsLookup)($host)));
        }

        return self::addressesFromDnsRecords(@dns_get_record($host, DNS_A | DNS_AAAA));
    }
}
