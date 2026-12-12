<?php

declare(strict_types=1);

namespace App\Services;

use App\Exceptions\DataCiteVerificationException;
use App\Models\IgsnRegistrationItem;
use App\Models\Resource;
use App\Models\Title;
use App\Models\User;
use App\Support\IgsnBulkOperation;
use App\Support\IgsnRegistrationPlan;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * @phpstan-import-type AdditionalParent from IgsnRegistrationPlan
 * @phpstan-import-type ParentLinks from IgsnRegistrationDependenciesService
 */
final class IgsnRegistrationPlanService
{
    public function __construct(
        private readonly IgsnRegistrationDependenciesService $dependencies,
        private readonly DataCiteModeResolverService $modes,
        private readonly DataCiteRegistrationFactoryService $registrations,
        private readonly DataCitePayloadService $payloads,
    ) {}

    /** @param list<int> $ids */
    public function prepare(array $ids, User $user, bool $hasApproval = false): IgsnRegistrationPlan
    {
        $simulation = $this->modes->shouldUseTestMode($user);
        $client = $this->registrations->clientForMode(false);

        try {
            $graph = $this->dependencies->graph($ids, firstRegistrationsOnly: true, simulation: $simulation);
            $resources = $graph['resources'];
            foreach ($ids as $index => $id) {
                $resource = $resources->get($id);
                if ($resource?->igsnMetadata === null) {
                    throw ValidationException::withMessages([
                        "ids.{$index}" => ['The selected resource does not exist or is not an IGSN.'],
                    ]);
                }
            }

            $parents = $graph['parents'];
            $eligibleIds = array_diff($ids, $graph['already_registered']);
            $this->dependencies->assertExternalRegistrations($parents);
            $ordered = $this->dependencies->parentFirst(array_values($eligibleIds), $parents);
            $selected = array_fill_keys($eligibleIds, true);
            $localParents = $resources->only(array_filter(array_column($parents, 'resource_id')));
            $registered = $this->dependencies->registeredForPlanning($localParents, $simulation);
            $required = [];
            foreach ($localParents as $parent) {
                if (! isset($registered[$parent->id])) {
                    $required[$parent->id] = $parent;
                }
            }

            $this->validateRequiredParents($required, $client->igsnPrefix());
            foreach ($eligibleIds as $index => $id) {
                if ($resources->get($id)?->landingPage === null) {
                    throw ValidationException::withMessages([
                        "ids.{$index}" => ['The selected IGSN must have a landing page before registration.'],
                    ]);
                }
            }
            $ordered = array_values(array_filter($ordered, fn (int $id): bool => isset($selected[$id]) || isset($required[$id])));
            $additionalParents = [];
            foreach ($ordered as $id) {
                if (isset($selected[$id])) {
                    continue;
                }
                $parent = $required[$id];
                $title = $parent->titles->first(fn (Title $title): bool => $title->isMainTitle()) ?? $parent->titles->first();
                $additionalParents[] = ['id' => $id, 'identifier' => $this->dependencies->identifier($parent), 'title' => $title?->value];
            }

            $fingerprints = [];
            if ($additionalParents !== [] || $hasApproval) {
                $approvedResources = $resources->only($ordered)->loadMissing(Resource::DATACITE_EXPORT_RELATIONS);
                if ($simulation) {
                    $approvedResources->loadMissing('igsnMetadataValues');
                }
                foreach ($approvedResources as $resource) {
                    $fingerprints[$resource->id] = $simulation
                        ? app(IgsnRegistrationPreviewService::class)->fingerprint($resource, planned: true)
                        : ResourceDoiPublicationService::approvalFingerprint($resource, plannedIgsn: true);
                }
            }
        } catch (DataCiteVerificationException $exception) {
            throw ValidationException::withMessages(['parents' => [$exception->getMessage()]]);
        }

        return new IgsnRegistrationPlan($ids, $ordered, $parents, $additionalParents, $fingerprints, $simulation,
            $client->contextFingerprint(), $graph['already_registered'], $graph['registration_checks']);
    }

    /** @param array<int, Resource> $required */
    private function validateRequiredParents(array $required, string $prefix): void
    {
        $issues = [];
        foreach (array_chunk(array_keys($required), IgsnBulkOperation::DATABASE_CHUNK_SIZE) as $chunk) {
            $activeIds = IgsnRegistrationItem::query()->whereIn('resource_id', $chunk)
                ->reservingResource()
                ->pluck('resource_id')->all();
            foreach ($activeIds as $id) {
                if ($id !== null) {
                    $issues[] = 'Parent IGSN '.$this->dependencies->identifier($required[$id]).' is already part of an active registration run.';
                }
            }
        }
        if ($issues !== []) {
            throw ValidationException::withMessages(['parents' => $issues]);
        }

        (new Collection(array_values($required)))->loadMissing(Resource::DATACITE_EXPORT_RELATIONS);
        foreach ($required as $parent) {
            try {
                $this->payloads->publication($parent, $prefix, [$prefix], igsn: true);
            } catch (DataCiteVerificationException|\InvalidArgumentException $exception) {
                $issues[] = 'Parent IGSN '.$this->dependencies->identifier($parent).': '.$exception->getMessage();
            }
        }
        if ($issues !== []) {
            throw ValidationException::withMessages(['parents' => $issues]);
        }
    }

    /**
     * @return array{parents: list<AdditionalParent>, total: int, already_registered: int, requires_submission: bool, is_simulation: bool, approval: ?string}
     */
    public function preview(IgsnRegistrationPlan $plan, User $user): array
    {
        $approval = null;
        if ($plan->additionalParents !== []) {
            $approval = Str::random(48);
            Cache::put($this->cacheKey($approval), [
                'user' => $user->id,
                'selected' => $plan->selectedIds,
                'parents' => $plan->parents,
                'fingerprints' => $plan->fingerprints,
                'added' => array_column($plan->additionalParents, 'id'),
                'simulation' => $plan->simulation,
                'context' => $plan->context,
            ], now()->addMinutes(15));
        }

        return [
            'parents' => $plan->additionalParents,
            'total' => count($plan->orderedIds),
            'already_registered' => count($plan->alreadyRegisteredIds),
            'requires_submission' => $plan->orderedIds !== [] || $plan->registrationChecks !== [],
            'is_simulation' => $plan->simulation,
            'approval' => $approval,
        ];
    }

    public function requireApproval(IgsnRegistrationPlan $plan, User $user, ?string $approval): void
    {
        if ($approval === null && $plan->additionalParents === []) {
            return;
        }
        /** @var array{user: int, selected: list<int>, parents: ParentLinks, fingerprints: array<int, string>, added: list<int>, simulation: bool, context: string}|null $approved */
        $approved = $approval === null ? null : Cache::get($this->cacheKey($approval));
        if (is_array($approved)
            && $approved['user'] === $user->id
            && $approved['selected'] === $plan->selectedIds
            && $approved['simulation'] === $plan->simulation
            && $approved['context'] === $plan->context
            && $approved['parents'] === $plan->parents
            && array_diff(array_column($plan->additionalParents, 'id'), $approved['added']) === []
            && array_diff_assoc($plan->fingerprints, $approved['fingerprints']) === []) {
            return;
        }

        throw new HttpResponseException(response()->json([
            'error' => 'igsn_parent_confirmation_required',
            'message' => 'Review the required parent IGSNs before starting registration.',
            'plan' => $this->preview($plan, $user),
        ], 409));
    }

    private function cacheKey(string $approval): string
    {
        return 'igsn:registration:approval:'.hash('sha256', $approval);
    }
}
