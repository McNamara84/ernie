<?php

declare(strict_types=1);

namespace Tests\Support;

use GuzzleHttp\Psr7\Uri;
use Illuminate\Support\Facades\Http;
use Psr\Http\Message\RequestInterface;
use RuntimeException;
use Symfony\Component\Process\Process;
use Throwable;

/**
 * Runs tests/fixtures/range-ignoring-file-server.php for real cURL transfers.
 * Requests to $host reach it only after the SSRF guard has resolved and pinned
 * them: the middleware rewrites the destination, while Laravel, Guzzle, cURL
 * and the request options under test stay real.
 */
final class RangeIgnoringFileServer
{
    private Process $process;

    public string $url = '';

    public function __construct(string $host)
    {
        $this->process = new Process([PHP_BINARY, '-d', 'memory_limit=2G', base_path('tests/fixtures/range-ignoring-file-server.php')]);
        $this->process->setTimeout(10);

        try {
            $this->process->start();
            $ready = $this->process->waitUntil(function (string $type, string $output): bool {
                if ($type !== Process::OUT || ! str_starts_with($output, 'http://127.0.0.1:')) {
                    return false;
                }
                $this->url = trim($output);

                return true;
            });
            if (! $ready) {
                throw new RuntimeException('Range-ignoring file server failed: '.$this->process->getErrorOutput());
            }
        } catch (Throwable $exception) {
            $this->stop();

            throw $exception;
        }
        $this->process->setTimeout(null);

        Http::globalRequestMiddleware(function (RequestInterface $request) use ($host): RequestInterface {
            if ($request->getUri()->getHost() !== $host) {
                throw new RuntimeException('Unexpected outbound request in a file server test.');
            }
            $local = new Uri($this->url);

            return $request->withUri($request->getUri()->withHost($local->getHost())->withPort($local->getPort()));
        });
    }

    public function stop(): void
    {
        $this->process->stop(1);
    }
}
