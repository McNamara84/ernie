<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Support\FeedbackDiagnosticSanitizer;
use Illuminate\Database\QueryException;
use Throwable;

/**
 * Prepares error messages for the background job history.
 */
final readonly class BackgroundJobErrorSanitizer
{
    public function __construct(private FeedbackDiagnosticSanitizer $sanitizer) {}

    public function exception(Throwable $exception): ?string
    {
        // Query exceptions contain the statement including its bound values.
        if ($exception instanceof QueryException) {
            return "Database error (SQLSTATE {$exception->getCode()}). See the application log for details.";
        }

        return $this->message($exception->getMessage());
    }

    public function message(?string $message): ?string
    {
        if ($message === null || trim($message) === '') {
            return null;
        }

        $message = preg_replace('~\b([a-z][a-z0-9+.-]*://)[^\s/@]+@~iu', '$1[redacted]@', $message) ?? '';
        $message = preg_replace(
            '/((?:password|passwd|pwd|secret|token|api[_-]?key|authorization)["\']?\s*(?:=>|[=:])\s*)(?:"[^"]*"|\'[^\']*\'|[^\s,;&]+)/iu',
            '$1[redacted]',
            $message,
        ) ?? '';
        $message = preg_replace('/(--password(?:=|\s+))\S+/iu', '$1[redacted]', $message) ?? '';

        return $this->sanitizer->message($message) ?: null;
    }
}
