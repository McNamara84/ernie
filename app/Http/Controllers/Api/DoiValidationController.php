<?php

declare(strict_types=1);

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\ValidateDoiRequest;
use App\Rules\LandingPageDoi;
use App\Services\DoiRegistrationLookupService;
use App\Services\DoiSuggestionService;
use Illuminate\Http\JsonResponse;

/**
 * API Controller for DOI validation.
 *
 * Validates DOIs against the local database and, on request, against doi.org.
 * Provides suggestions for the next available DOI when duplicates are detected.
 */
class DoiValidationController extends Controller
{
    public function __construct(
        private readonly DoiSuggestionService $doiSuggestionService,
        private readonly DoiRegistrationLookupService $doiRegistrationLookup,
    ) {}

    /**
     * Validate a DOI and check if it already exists.
     *
     * @return JsonResponse Returns validation result with suggestion if DOI exists
     */
    public function validate(ValidateDoiRequest $request): JsonResponse
    {
        $doi = $request->getDoi();
        $excludeResourceId = $request->getExcludeResourceId();

        // Validate DOI format, including the characters that a landing page address supports
        $formatError = LandingPageDoi::error($doi);
        if ($formatError !== null) {
            return response()->json([
                'is_valid_format' => false,
                'exists' => false,
                'error' => $formatError,
            ], 422);
        }

        // Check if DOI already exists
        $existingResource = $this->doiSuggestionService->getResourceByDoi($doi, $excludeResourceId);

        if ($existingResource === null) {
            // No other Resource in ERNIE uses the DOI, but it can still be registered elsewhere.
            // The DOI that the edited Resource already has needs no such check.
            $checkRegistration = $request->wantsRegistrationCheck()
                && ! $this->doiSuggestionService->resourceHasDoi($excludeResourceId, $doi);

            return response()->json([
                'is_valid_format' => true,
                'exists' => false,
                'registration_status' => $checkRegistration ? $this->doiRegistrationLookup->status($doi) : null,
            ]);
        }

        // DOI already exists - provide suggestions
        $lastAssignedDoi = $this->doiSuggestionService->getLastAssignedDoi();

        // Try to get a suggested DOI, handling the case where no available DOI can be found
        try {
            $suggestedDoi = $this->doiSuggestionService->suggestNextDoi($doi);
        } catch (\RuntimeException $e) {
            // Could not find an available DOI after maximum attempts
            return response()->json([
                'is_valid_format' => true,
                'exists' => true,
                'existing_resource' => [
                    'id' => $existingResource['id'],
                    'title' => $existingResource['title'],
                ],
                'last_assigned_doi' => $lastAssignedDoi,
                'suggested_doi' => null,
                'error' => 'Could not generate a DOI suggestion. Please contact an administrator.',
            ]);
        }

        return response()->json([
            'is_valid_format' => true,
            'exists' => true,
            'existing_resource' => [
                'id' => $existingResource['id'],
                'title' => $existingResource['title'],
            ],
            'last_assigned_doi' => $lastAssignedDoi,
            'suggested_doi' => $suggestedDoi,
        ]);
    }
}
