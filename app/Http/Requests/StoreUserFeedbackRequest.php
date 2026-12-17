<?php

declare(strict_types=1);

namespace App\Http\Requests;

use App\Enums\FeedbackCategory;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Http\UploadedFile;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

final class StoreUserFeedbackRequest extends FormRequest
{
    public const MAX_DIAGNOSTIC_EVENTS = 10;

    private const MAX_SCREENSHOTS = 3;

    private const MAX_SCREENSHOT_BYTES = 5_000_000;

    /** @var array<string, string> */
    private array $multipartErrors = [];

    public function authorize(): bool
    {
        return $this->user()?->is_active === true;
    }

    /** @return array<string, mixed> */
    public function validationData(): array
    {
        $data = $this->all();
        if ($this->isMultipart()) {
            $data = $this->unpackMultipart($data);
        }

        $message = $data['message'] ?? null;
        $page = $data['page'] ?? null;

        return [
            ...$data,
            'message' => is_string($message) ? trim($message) : $message,
            'page' => is_array($page)
                ? [
                    ...$page,
                    'path' => is_string($page['path'] ?? null) ? trim($page['path']) : ($page['path'] ?? null),
                    'title' => is_string($page['title'] ?? null) ? trim($page['title']) : ($page['title'] ?? null),
                ]
                : $page,
        ];
    }

    private function isMultipart(): bool
    {
        return str_starts_with(strtolower((string) $this->header('Content-Type')), 'multipart/form-data');
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function unpackMultipart(array $data): array
    {
        foreach (array_diff(array_keys($data), ['feedback', 'screenshots']) as $field) {
            $this->multipartErrors[$field] = "The {$field} field is not allowed in a multipart request.";
        }

        $json = $this->request->all()['feedback'] ?? null;
        $feedback = is_string($json) ? json_decode($json, true, depth: 16) : null;
        if (! is_array($feedback) || array_is_list($feedback)) {
            $this->multipartErrors['feedback'] = 'The feedback field must contain a JSON object.';
            $feedback = [];
        }

        if (array_key_exists('screenshots', $feedback)) {
            $this->multipartErrors['screenshots'] = 'Screenshots must be included as uploaded files.';
        }

        if (array_key_exists('screenshots', $data)) {
            $feedback['screenshots'] = $data['screenshots'];
        }

        return $feedback;
    }

    /**
     * @return array<string, array<int, mixed>>
     */
    public function rules(): array
    {
        $relativePath = static function (string $attribute, mixed $value, Closure $fail): void {
            if (! is_string($value)) {
                return;
            }

            if (! str_starts_with($value, '/')
                || str_starts_with($value, '//')
                || str_contains($value, '?')
                || str_contains($value, '#')
                || parse_url($value, PHP_URL_PATH) !== $value) {
                $fail("The {$attribute} field must be a relative path without a query string or fragment.");
            }
        };

        return [
            'category' => ['required', Rule::enum(FeedbackCategory::class)],
            'message' => ['required', 'string', 'min:10', 'max:5000'],
            'page' => ['required', 'array:path,title,resource_id'],
            'page.path' => ['required', 'string', 'max:2048', $relativePath],
            'page.title' => ['required', 'string', 'max:255'],
            'page.resource_id' => ['sometimes', 'required', 'integer:strict', 'min:1'],
            'environment' => ['required', 'array:appearance,resolved_theme,viewport_width,viewport_height,device_pixel_ratio,locale,timezone'],
            'environment.appearance' => ['required', Rule::in(['light', 'dark', 'system'])],
            'environment.resolved_theme' => ['required', Rule::in(['light', 'dark'])],
            'environment.viewport_width' => ['required', 'integer', 'between:1,10000'],
            'environment.viewport_height' => ['required', 'integer', 'between:1,10000'],
            'environment.device_pixel_ratio' => ['required', 'numeric', 'between:0.1,10'],
            'environment.locale' => ['required', 'string', 'max:35', 'regex:/^[A-Za-z0-9_-]+$/'],
            'environment.timezone' => ['required', 'string', 'max:64', 'regex:/^[A-Za-z0-9_+\/-]+$/'],
            'diagnostics' => ['present', 'array', 'max:'.self::MAX_DIAGNOSTIC_EVENTS],
            'diagnostics.*' => ['required', 'array:type,occurred_at,path,method,status,message'],
            'diagnostics.*.type' => ['required', Rule::in(['navigation', 'http_error', 'javascript_error'])],
            'diagnostics.*.occurred_at' => ['required', 'date_format:Y-m-d\TH:i:s.v\Z'],
            'diagnostics.*.path' => ['sometimes', 'required', 'string', 'max:2048', $relativePath],
            'diagnostics.*.method' => ['sometimes', 'required', Rule::in(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])],
            'diagnostics.*.status' => ['sometimes', 'nullable', 'integer', 'between:100,599'],
            'diagnostics.*.message' => ['sometimes', 'required', 'string', 'max:500'],
            'screenshots' => $this->isMultipart() ? ['sometimes', 'array', 'list', 'max:'.self::MAX_SCREENSHOTS] : ['missing'],
            'screenshots.*' => ['bail', 'required', 'file', 'mimetypes:image/png,image/jpeg', 'dimensions:min_width=1,min_height=1'],
        ];
    }

    /**
     * @return array<int, Closure(Validator): void>
     */
    public function after(): array
    {
        return [function (Validator $validator): void {
            $data = $validator->getData();
            $allowedTopLevelKeys = ['category', 'message', 'page', 'environment', 'diagnostics', 'screenshots'];
            foreach (array_diff(array_keys($data), $allowedTopLevelKeys) as $key) {
                $validator->errors()->add($key, "The {$key} field is not allowed.");
            }

            foreach ($this->multipartErrors as $field => $message) {
                $validator->errors()->add($field, $message);
            }
            $this->validateScreenshotSize($validator, $data['screenshots'] ?? null);

            $events = $data['diagnostics'] ?? null;
            if (! is_array($events)) {
                return;
            }

            foreach ($events as $index => $event) {
                if (! is_array($event) || ! is_string($event['type'] ?? null)) {
                    continue;
                }

                $required = match ($event['type']) {
                    'navigation' => ['path'],
                    'http_error' => ['method', 'path'],
                    'javascript_error' => ['message'],
                    default => [],
                };
                $allowed = match ($event['type']) {
                    'navigation' => ['type', 'occurred_at', 'path'],
                    'http_error' => ['type', 'occurred_at', 'method', 'path', 'status', 'message'],
                    'javascript_error' => ['type', 'occurred_at', 'message'],
                    default => array_keys($event),
                };

                foreach ($required as $key) {
                    if (! array_key_exists($key, $event)) {
                        $validator->errors()->add("diagnostics.{$index}.{$key}", "The {$key} field is required for this diagnostic event.");
                    }
                }

                foreach (array_diff(array_keys($event), $allowed) as $key) {
                    $validator->errors()->add("diagnostics.{$index}.{$key}", "The {$key} field is not allowed for this diagnostic event.");
                }
            }
        }];
    }

    private function validateScreenshotSize(Validator $validator, mixed $screenshots): void
    {
        if (! is_array($screenshots) || $validator->errors()->has('screenshots') || $validator->errors()->get('screenshots.*') !== []) {
            return;
        }

        /** @var list<UploadedFile> $screenshots */
        $totalBytes = array_sum(array_map(static fn (UploadedFile $screenshot): int => (int) $screenshot->getSize(), $screenshots));
        if ($totalBytes > self::MAX_SCREENSHOT_BYTES) {
            $validator->errors()->add('screenshots', 'Screenshots must not exceed 5 MB in total.');
        }
    }

    /**
     * @return array{
     *     category: FeedbackCategory,
     *     message: string,
     *     page: array{path: string, title: string, resource_id?: int},
     *     environment: array{appearance: string, resolved_theme: string, viewport_width: int, viewport_height: int, device_pixel_ratio: float|int, locale: string, timezone: string},
     *     diagnostics: list<array<string, int|string|null>>,
     *     screenshots: list<UploadedFile>
     * }
     */
    public function feedbackData(): array
    {
        /** @var array<string, mixed> $validated */
        $validated = $this->validated();
        /** @var array<string, mixed> $page */
        $page = $validated['page'];
        /** @var array<string, mixed> $environment */
        $environment = $validated['environment'];
        /** @var list<array<string, int|string|null>> $diagnostics */
        $diagnostics = $validated['diagnostics'];
        /** @var list<UploadedFile> $screenshots */
        $screenshots = $validated['screenshots'] ?? [];

        return [
            'category' => FeedbackCategory::from((string) $validated['category']),
            'message' => (string) $validated['message'],
            'page' => [
                'path' => (string) $page['path'],
                'title' => (string) $page['title'],
                ...(isset($page['resource_id']) ? ['resource_id' => (int) $page['resource_id']] : []),
            ],
            'environment' => [
                'appearance' => (string) $environment['appearance'],
                'resolved_theme' => (string) $environment['resolved_theme'],
                'viewport_width' => (int) $environment['viewport_width'],
                'viewport_height' => (int) $environment['viewport_height'],
                'device_pixel_ratio' => is_numeric($environment['device_pixel_ratio']) ? (float) $environment['device_pixel_ratio'] : 1,
                'locale' => (string) $environment['locale'],
                'timezone' => (string) $environment['timezone'],
            ],
            'diagnostics' => $diagnostics,
            'screenshots' => $screenshots,
        ];
    }
}
