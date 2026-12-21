<?php

declare(strict_types=1);

use App\Services\PublicHttpRequestService;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

require_once __DIR__.'/../../Support/GuzzleCurlOptionFixtures.php';

covers(PublicHttpRequestService::class);

beforeEach(function (): void {
    Http::preventStrayRequests();
});

it('returns a curl resolve entry for the exact public address it validated', function (): void {
    $resolver = new PublicHttpRequestService(
        fn (string $host): array => $host === 'downloads.example.test'
            ? ['2001:4860:4860::8888', '93.184.216.34']
            : [],
    );

    expect($resolver->resolve('https://downloads.example.test/archive.zip'))->toBe([
        'host' => 'downloads.example.test',
        'port' => 443,
        'address' => '93.184.216.34',
        'curl_resolve' => 'downloads.example.test:443:93.184.216.34',
    ]);
});

it('rejects a hostname when any resolved address is private', function (): void {
    $resolver = new PublicHttpRequestService(
        fn (string $host): array => ['93.184.216.34', '127.0.0.1'],
    );

    expect($resolver->resolve('https://downloads.example.test/archive.zip'))->toBeNull();
});

it('rejects private literal addresses and credential-bearing URLs', function (): void {
    $resolver = new PublicHttpRequestService;

    expect($resolver->resolve('http://10.0.0.1/data.csv'))->toBeNull()
        ->and($resolver->resolve('https://user:secret@93.184.216.34/data.csv'))->toBeNull();
});

it('preserves a trailing DNS dot in the curl pin while normalizing the lookup host', function (): void {
    $resolver = new PublicHttpRequestService(
        fn (string $host): array => $host === 'downloads.example.test' ? ['93.184.216.34'] : [],
    );

    expect($resolver->resolve('https://downloads.example.test./data.csv'))->toMatchArray([
        'host' => 'downloads.example.test',
        'curl_resolve' => 'downloads.example.test.:443:93.184.216.34',
    ]);
});

it('rejects other schemes and local or empty hosts before any DNS lookup', function (string $url): void {
    $lookups = [];
    $resolver = new PublicHttpRequestService(function (string $host) use (&$lookups): array {
        $lookups[] = $host;

        return ['93.184.216.34'];
    });

    expect($resolver->resolve($url))->toBeNull()
        ->and($lookups)->toBe([]);
})->with([
    'FTP' => 'ftp://downloads.example.test/data.csv',
    'file' => 'file:///etc/passwd',
    'scheme-relative' => '//downloads.example.test/data.csv',
    'missing host' => 'https:///data.csv',
    'localhost' => 'http://localhost/data.csv',
    'localhost with trailing dot' => 'http://LOCALHOST./data.csv',
    'localhost subdomain' => 'https://api.localhost/data.csv',
    'only a dot' => 'https://./data.csv',
    'empty IPv6 literal' => 'http://[]/data.csv',
]);

it('fails closed when the system resolver cannot resolve the host', function (): void {
    // A label longer than 63 characters cannot be encoded as a DNS name, so
    // the resolver fails locally without sending a query.
    $url = 'https://'.str_repeat('a', 64).'.example.test/data.csv';

    expect((new PublicHttpRequestService)->resolve($url))->toBeNull();
});

it('extracts the A and AAAA addresses from system resolver records', function (): void {
    expect(PublicHttpRequestService::addressesFromDnsRecords([
        ['host' => 'downloads.example.test', 'type' => 'CNAME', 'target' => 'cdn.example.test'],
        ['host' => 'cdn.example.test', 'type' => 'A', 'ip' => '93.184.216.34'],
        ['host' => 'cdn.example.test', 'type' => 'AAAA', 'ipv6' => '2001:4860:4860::8888'],
        ['host' => 'cdn.example.test', 'type' => 'A', 'ip' => '93.184.216.34'],
        ['host' => 'cdn.example.test', 'type' => 'A', 'ip' => ''],
    ]))->toBe(['93.184.216.34', '2001:4860:4860::8888'])
        ->and(PublicHttpRequestService::addressesFromDnsRecords([]))->toBe([])
        ->and(PublicHttpRequestService::addressesFromDnsRecords(false))->toBe([]);
});

it('admits only globally routable unicast addresses', function (string $address, bool $public): void {
    expect(PublicHttpRequestService::isPublicAddress($address))->toBe($public);
})->with([
    'public IPv4' => ['93.184.216.34', true],
    'public IPv6' => ['2001:4860:4860::8888', true],
    'this network' => ['0.0.0.0', false],
    'loopback' => ['127.0.0.1', false],
    'private class A' => ['10.0.0.1', false],
    'private class B' => ['172.16.0.1', false],
    'private class C' => ['192.168.1.1', false],
    'link local / metadata service' => ['169.254.169.254', false],
    'shared address space' => ['100.64.0.1', false],
    'shared address space upper bound' => ['100.127.255.254', false],
    'IETF protocol assignments' => ['192.0.0.1', false],
    'documentation' => ['192.0.2.1', false],
    'benchmarking' => ['198.18.0.1', false],
    'benchmarking upper half' => ['198.19.255.254', false],
    'IPv4 multicast' => ['224.0.0.1', false],
    'IPv4 multicast upper bound' => ['239.255.255.250', false],
    'reserved' => ['240.0.0.1', false],
    'limited broadcast' => ['255.255.255.255', false],
    'IPv6 unspecified' => ['::', false],
    'IPv6 loopback' => ['::1', false],
    'IPv6 unique local' => ['fd00::1', false],
    'IPv6 link local' => ['fe80::1', false],
    'IPv6 multicast' => ['ff02::1', false],
    'IPv6 global multicast' => ['ff0e::1', false],
    'IPv6 documentation' => ['2001:db8::1', false],
    'IPv4-mapped loopback' => ['::ffff:127.0.0.1', false],
    'IPv4-mapped public address' => ['::ffff:93.184.216.34', false],
    'hostname' => ['example.org', false],
]);

it('rejects hostnames that resolve to newly blocked special-purpose ranges', function (string $address): void {
    $resolver = new PublicHttpRequestService(fn (): array => [$address]);

    expect($resolver->resolve('https://downloads.example.test/data.csv'))->toBeNull()
        ->and($resolver->resolve('https://'.$address.'/data.csv'))->toBeNull();
})->with([
    'shared address space' => '100.64.0.1',
    'benchmarking' => '198.18.0.1',
    'IETF protocol assignments' => '192.0.0.1',
    'IPv4 multicast' => '224.0.0.1',
]);

it('pins a request to the validated address on a fresh connection without any proxy', function (string $url, array $addresses, array $pin): void {
    $service = new PublicHttpRequestService(fn (): array => $addresses);
    $destination = $service->resolve($url);
    Http::fake(function (Request $request, array $options) use ($pin) {
        assertGuzzleAcceptsCurlOptions($options);
        expect($options['proxy'])->toBe('')
            ->and($options['verify'])->toBeTrue()
            ->and($options['curl'][CURLOPT_RESOLVE])->toBe($pin)
            ->and($options['curl'][CURLOPT_FRESH_CONNECT])->toBeTrue()
            ->and($options['curl'][CURLOPT_FORBID_REUSE])->toBeTrue()
            ->and($options['curl'])->not->toHaveKey(CURLOPT_PROXY);

        return Http::response('', 200);
    });

    expect($destination)->not->toBeNull();
    $service->pin(Http::withoutRedirecting(), $destination)->get($url);

    Http::assertSentCount(1);
    Http::assertSent(fn (Request $request): bool => $request->url() === $url);
})->with([
    'hostname' => ['https://downloads.example.test/data.csv', ['93.184.216.34'], ['downloads.example.test:443:93.184.216.34']],
    'IPv6 hostname on a custom port' => [
        'http://downloads.example.test:8080/data.csv',
        ['2001:4860:4860::8888'],
        ['downloads.example.test:8080:[2001:4860:4860::8888]'],
    ],
    'literal IP' => ['https://93.184.216.34/data.csv', [], []],
]);

it('passes the pin per send so a reused request never keeps an earlier destination', function (): void {
    $service = new PublicHttpRequestService(fn (string $host): array => match ($host) {
        'first.example.test' => ['93.184.216.34'],
        'second.example.test' => ['2001:4860:4860::8888'],
        default => [],
    });
    $pins = [];
    Http::fake(function (Request $request, array $options) use (&$pins) {
        assertGuzzleAcceptsCurlOptions($options);
        expect($options['proxy'])->toBe('')
            ->and($options['verify'])->toBeTrue()
            ->and($options['curl'][CURLOPT_FRESH_CONNECT])->toBeTrue()
            ->and($options['curl'][CURLOPT_FORBID_REUSE])->toBeTrue();
        $pins[] = $options['curl'][CURLOPT_RESOLVE];

        return Http::response('', 200);
    });
    $request = Http::withoutRedirecting();

    foreach (['https://first.example.test/a', 'https://second.example.test/b', 'https://93.184.216.34/c'] as $url) {
        $destination = $service->resolve($url);
        expect($destination)->not->toBeNull();
        $service->send($request, 'GET', $url, $destination);
    }

    expect($pins)->toBe([
        ['first.example.test:443:93.184.216.34'],
        ['second.example.test:443:[2001:4860:4860::8888]'],
        [],
    ]);
});

it('retries a HEAD that the server rejects with 405 as a one-byte ranged GET built afresh', function (): void {
    Http::fake(fn (Request $request) => Http::response('', $request->method() === 'HEAD' ? 405 : 206));
    $builds = 0;

    $response = PublicHttpRequestService::headWithRangeFallback(function () use (&$builds): PendingRequest {
        $builds++;

        return Http::withoutRedirecting();
    }, 'https://downloads.example.test/data.csv');

    expect($response->status())->toBe(206)
        ->and($builds)->toBe(2)
        ->and(Http::recorded()->map(fn (array $pair): array => [$pair[0]->method(), $pair[0]->header('Range')])->all())
        ->toBe([['HEAD', []], ['GET', ['bytes=0-0']]]);
});

it('keeps the HEAD response unless the server rejects HEAD', function (int $status): void {
    Http::fake(fn () => Http::response('', $status));
    $builds = 0;

    $response = PublicHttpRequestService::headWithRangeFallback(function () use (&$builds): PendingRequest {
        $builds++;

        return Http::withoutRedirecting();
    }, 'https://downloads.example.test/data.csv');

    expect($response->status())->toBe($status)
        ->and($builds)->toBe(1);
    Http::assertSentCount(1);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'HEAD');
})->with(['success' => 200, 'forbidden' => 403, 'not found' => 404, 'server error' => 500]);

it('follows redirects within the origin one hop at a time and reports where they end', function (): void {
    Http::fake(fn (Request $request) => match ($request->url()) {
        'https://ernie.example/datasets/42' => Http::response('', 301, ['Location' => '/landing/42']),
        'https://ernie.example/landing/42' => Http::response('', 302, ['Location' => 'https://ERNIE.example:443/landing/42?lang=en']),
        default => Http::response('', 200),
    });

    ['response' => $response, 'url' => $url] = PublicHttpRequestService::headWithinOrigin(
        fn (): PendingRequest => Http::timeout(5),
        'https://ernie.example/datasets/42',
    );

    expect($response->status())->toBe(200)
        ->and($url)->toBe('https://ernie.example/landing/42?lang=en')
        ->and(Http::recorded()->map(fn (array $pair): string => $pair[0]->method().' '.$pair[0]->url())->all())->toBe([
            'HEAD https://ernie.example/datasets/42',
            'HEAD https://ernie.example/landing/42',
            'HEAD https://ernie.example/landing/42?lang=en',
        ]);
});

it('never contacts a redirect destination outside the origin, even when the request would follow it', function (string $location): void {
    Http::fake(fn (Request $request) => $request->url() === 'https://ernie.example/datasets/42'
        ? Http::response('', 301, ['Location' => $location])
        : Http::response('', 200));

    ['response' => $response, 'url' => $url] = PublicHttpRequestService::headWithinOrigin(
        fn (): PendingRequest => Http::withOptions(['allow_redirects' => ['max' => 5]]),
        'https://ernie.example/datasets/42',
    );

    expect($response->status())->toBe(301)
        ->and($url)->toBe('https://ernie.example/datasets/42');
    Http::assertSentCount(1);
})->with([
    'another host' => 'https://landing.example.org/dataset',
    'a private address' => 'http://10.0.0.8/datasets/42',
    'a scheme-relative host' => '//metadata.example.internal/latest',
    'plain HTTP' => 'http://ernie.example/datasets/42',
    'another port' => 'https://ernie.example:8443/datasets/42',
    'user information' => 'https://curator@ernie.example/datasets/42',
    'an unparsable reference' => 'https://[::1',
]);

it('returns the last redirect once the redirect limit is reached', function (): void {
    Http::fake(fn () => Http::response('', 302, ['Location' => '/next']));

    ['response' => $response, 'url' => $url] = PublicHttpRequestService::headWithinOrigin(
        fn (): PendingRequest => Http::timeout(5),
        'https://ernie.example/start',
        2,
    );

    expect($response->status())->toBe(302)
        ->and($url)->toBe('https://ernie.example/next');
    Http::assertSentCount(3);
});
