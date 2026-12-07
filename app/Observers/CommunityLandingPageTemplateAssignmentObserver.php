<?php

declare(strict_types=1);

namespace App\Observers;

use App\Models\Community;
use App\Models\LandingPageTemplate;
use Illuminate\Support\Facades\Schema;

/** Ensures communities keep both built-in template assignments as fallbacks. */
final class CommunityLandingPageTemplateAssignmentObserver
{
    /**
     * Cached to avoid repeated information_schema lookups in import and seeder processes.
     *
     * @var array<string, bool>
     */
    private static array $existingColumns = [];

    public function saving(Community $community): void
    {
        if ($community->landing_page_template_id !== null && $community->igsn_landing_page_template_id !== null) {
            return;
        }

        $hasResourceAssignment = self::assignmentColumnExists('landing_page_template_id');
        $hasIgsnAssignment = self::assignmentColumnExists('igsn_landing_page_template_id');

        if ((! $hasResourceAssignment || $community->landing_page_template_id !== null)
            && (! $hasIgsnAssignment || $community->igsn_landing_page_template_id !== null)) {
            return;
        }

        $templates = LandingPageTemplate::ensureSystemTemplatesExist();

        if ($hasResourceAssignment && $community->landing_page_template_id === null) {
            $community->landing_page_template_id = $templates[LandingPageTemplate::TEMPLATE_TYPE_RESOURCE]->id;
        }

        if ($hasIgsnAssignment && $community->igsn_landing_page_template_id === null) {
            $community->igsn_landing_page_template_id = $templates[LandingPageTemplate::TEMPLATE_TYPE_IGSN]->id;
        }
    }

    private static function assignmentColumnExists(string $column): bool
    {
        return self::$existingColumns[$column] ??= Schema::hasColumn('communities', $column);
    }
}
