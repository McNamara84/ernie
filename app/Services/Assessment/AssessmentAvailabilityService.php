<?php

declare(strict_types=1);

namespace App\Services\Assessment;

use App\Enums\AssessmentScope;

/**
 * Tells why an assessment cannot be started or continued now.
 */
final readonly class AssessmentAvailabilityService
{
    public function __construct(private FujiAssessmentService $fuji) {}

    /** @return array{message: string, status: int}|null */
    public function problem(AssessmentScope $scope): ?array
    {
        if ($scope === AssessmentScope::IGSN) {
            return ['message' => 'IGSN assessments are disabled until an IGSN-specific FAIR metric is available.', 'status' => 409];
        }

        $health = $this->fuji->healthStatus();

        return $health['healthy'] ? null : ['message' => $health['message'] ?? 'F-UJI is configured but unhealthy.', 'status' => 503];
    }
}
