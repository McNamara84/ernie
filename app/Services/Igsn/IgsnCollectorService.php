<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use App\Models\IgsnMetadata;
use App\Models\Institution;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Services\Creators\ResourceCreatorNameResolverService;
use App\Services\Entities\AffiliationService;
use App\Services\Entities\InstitutionService;
use App\Services\Entities\PersonService;
use App\Services\GeoLocations\GeoLocationWriterService;
use App\Support\OrcidNormalizer;
use Illuminate\Validation\ValidationException;

final class IgsnCollectorService
{
    private const ORCID_CONFLICT = 'This ORCID belongs to a different person. Check the collector name.';

    public function __construct(
        private readonly PersonService $people,
        private readonly InstitutionService $institutions,
        private readonly AffiliationService $affiliations,
        private readonly ResourceCreatorNameResolverService $names,
    ) {}

    /** @param array<string, mixed> $data */
    public function import(Resource $resource, IgsnMetadata $metadata, array $data): void
    {
        $given = $this->names->filled($data['givenName'] ?? null);
        $family = $this->names->filled($data['familyName'] ?? null);
        $structuredName = $this->displayName($given, $family);
        $name = $this->names->filled($data['name'] ?? null) ?? $structuredName;
        if ($name === null) {
            return;
        }

        $orcid = $this->names->filled($data['orcid'] ?? null);
        $metadata->collector = array_filter([
            'name' => $name,
            'orcid' => $orcid,
            'affiliation' => $this->names->filled($data['affiliation'] ?? null),
            'ror' => $this->names->filled($data['ror'] ?? null),
        ], fn (?string $value): bool => $value !== null);

        if ($structuredName !== null) {
            $person = $this->personWithStructuredName($given, $family, $orcid);
            $this->saveCreator($resource, $metadata, $person, $structuredName, $given, $family);

            return;
        }

        if ($orcid !== null && OrcidNormalizer::isValid(OrcidNormalizer::extractBareId($orcid))
            && mb_strlen($name) <= ResourceCreator::MAX_NAME_SNAPSHOT_LENGTH
            && $this->agreesWithExistingPerson($orcid, $name)) {
            $person = $this->people->findOrCreateWithoutStructuredName($orcid);
            $this->saveCreator($resource, $metadata, $person, $name, null, null);

            return;
        }

        $metadata->save();
    }

    /**
     * The caller holds the resource and metadata row locks while resolving the collector.
     *
     * @param  array{type: string, name: string, given_name?: ?string, family_name?: ?string, orcid?: ?string}  $data
     */
    public function resolve(Resource $resource, IgsnMetadata $metadata, array $data): void
    {
        abort_if($metadata->unresolvedCollectorName() === null, 409, 'This collector has already been reviewed.');

        $given = $this->names->filled($data['given_name'] ?? null);
        $family = $this->names->filled($data['family_name'] ?? null);
        $orcid = $this->names->filled($data['orcid'] ?? null);
        if ($data['type'] === 'Organizational') {
            $party = $this->institutions->findOrCreate(['name' => $data['name']]);
            $given = $family = null;
        } elseif ($given !== null || $family !== null) {
            $party = $this->personWithStructuredName($given, $family, $orcid, rejectOrcidConflict: true);
        } else {
            if ($orcid !== null && ! $this->agreesWithExistingPerson($orcid, $data['name'])) {
                throw ValidationException::withMessages(['orcid' => self::ORCID_CONFLICT]);
            }
            $party = $this->people->findOrCreateWithoutStructuredName($orcid);
        }

        $this->saveCreator($resource, $metadata, $party, $data['name'], $given, $family);
        app(GeoLocationWriterService::class)->metadataChanged($resource);
    }

    private function displayName(?string $given, ?string $family): ?string
    {
        return $family !== null && $given !== null ? $family.', '.$given : ($family ?? $given);
    }

    private function personWithStructuredName(?string $given, ?string $family, ?string $orcid, bool $rejectOrcidConflict = false): Person
    {
        $existing = $orcid === null ? null : $this->people->findCompatibleOrcidPerson($orcid);
        $conflict = $existing !== null && (
            $this->namesDiffer($family, $existing->family_name) || $this->namesDiffer($given, $existing->given_name)
        );
        if ($conflict && $rejectOrcidConflict) {
            throw ValidationException::withMessages(['orcid' => self::ORCID_CONFLICT]);
        }

        return $this->people->findOrCreate([
            'firstName' => $given,
            'lastName' => $family ?? '',
            'orcid' => $conflict ? null : $orcid,
        ], requireMissingIdentifier: $conflict);
    }

    private function namesDiffer(?string $supplied, ?string $known): bool
    {
        return $supplied !== null && $this->names->filled($known) !== null && mb_strtolower($supplied) !== mb_strtolower((string) $known);
    }

    private function agreesWithExistingPerson(string $orcid, string $name): bool
    {
        $known = $this->people->findCompatibleOrcidPerson($orcid);
        $given = $this->names->filled($known?->given_name);
        $family = $this->names->filled($known?->family_name);
        $display = $this->displayName($given, $family);

        return $display === null || in_array(mb_strtolower($name), [
            mb_strtolower($display),
            mb_strtolower(trim($given.' '.$family)),
        ], true);
    }

    private function saveCreator(Resource $resource, IgsnMetadata $metadata, Person|Institution $party, string $name, ?string $given, ?string $family): void
    {
        $collector = $metadata->collector ?? [];
        $legacyId = $collector['legacy_creator_id'] ?? null;
        $creator = is_int($legacyId) ? $resource->creators()->whereKey($legacyId)->lockForUpdate()->first() : null;
        if (is_int($legacyId) && ($creator === null || self::creatorVersion($creator) !== ($collector['legacy_creator_version'] ?? null))) {
            abort(409, 'The existing creator changed after the collector was flagged. Review the current metadata.');
        }

        $creator ??= $resource->creators()->make(['position' => ($resource->creators()->max('position') ?? -1) + 1]);
        $creator->creatorable()->associate($party);
        $creator->fill([
            'name_snapshot' => $name,
            'given_name_snapshot' => $given,
            'family_name_snapshot' => $family,
        ])->save();

        if (isset($collector['affiliation']) && $creator->affiliations()->doesntExist()) {
            $this->affiliations->syncForCreator($creator, [
                'affiliations' => [['value' => $collector['affiliation'], 'rorId' => $collector['ror'] ?? null]],
            ]);
        }

        unset($collector['legacy_creator_id'], $collector['legacy_creator_version']);
        $metadata->update(['collector' => [...$collector, 'type' => $party instanceof Person ? 'Personal' : 'Organizational']]);
    }

    public static function creatorVersion(ResourceCreator $creator): string
    {
        return hash('sha256', json_encode($creator->getRawOriginal(), JSON_THROW_ON_ERROR));
    }
}
