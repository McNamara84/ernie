<?php

declare(strict_types=1);

namespace App\Rules;

use App\Models\Resource;
use App\Services\DoiSuggestionService;
use App\Support\LandingPageDoiPrefix;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Support\Facades\Gate;
use Illuminate\Translation\PotentiallyTranslatedString;

/**
 * Accepts only DOIs under which ERNIE can serve the landing page of a Resource.
 *
 * A stored DOI that the user cannot replace, because it is published or because
 * the user lacks the permission, never blocks saving the other metadata.
 */
final readonly class LandingPageDoi implements ValidationRule
{
    public const string FORMAT_MESSAGE = 'Invalid DOI format. Expected format: 10.XXXX/suffix';

    public const string UNSERVABLE_MESSAGE = 'ERNIE cannot provide a landing page for this DOI. '
        .'After the prefix, use only letters without accents, digits and - . _ ~ ! $ & \' ( ) * + , ; = : @ [ ] /. '
        .'Spaces, empty parts between slashes and dots next to a slash are not possible.';

    public function __construct(private mixed $resourceId = null) {}

    /** The reason why ERNIE cannot serve a landing page for the DOI, or null if it can. */
    public static function error(string $doi): ?string
    {
        $service = app(DoiSuggestionService::class);
        $doi = $service->normalizeDoi($doi);

        if ($service->isValidDoiFormat($doi) && LandingPageDoiPrefix::isValid($doi)) {
            return null;
        }

        return preg_match('~^10\.\d{4,}(?:\.\d+)*/.~s', $doi) === 1 ? self::UNSERVABLE_MESSAGE : self::FORMAT_MESSAGE;
    }

    /**
     * @param  Closure(string, ?string=): PotentiallyTranslatedString  $fail
     */
    #[\Override]
    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (! is_string($value) || $value === '') {
            return;
        }

        $error = self::error($value);

        if ($error !== null && ! $this->keepsStoredDoi($value)) {
            $fail('[Resource Information] '.$error);
        }
    }

    private function keepsStoredDoi(string $doi): bool
    {
        $resource = is_numeric($this->resourceId)
            ? Resource::query()->with(['landingPage', 'igsnMetadata'])->find((int) $this->resourceId)
            : null;
        $service = app(DoiSuggestionService::class);

        if ($resource?->doi === null || $service->normalizeDoi($resource->doi) !== $service->normalizeDoi($doi)) {
            return false;
        }

        // CSV samples store a bare handle, and their landing page uses the DOI derived from it.
        return LandingPageDoiPrefix::isValid((string) $resource->doiForLandingPage())
            || $resource->landingPage?->is_published
            || Gate::denies('editDoi', $resource);
    }
}
