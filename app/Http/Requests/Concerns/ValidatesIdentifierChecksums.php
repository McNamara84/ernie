<?php

declare(strict_types=1);

namespace App\Http\Requests\Concerns;

use App\Support\FunderIdentifierTypeDetector;
use App\Support\Identifiers\IdentifierChecksum;
use Illuminate\Validation\Validator;

/**
 * Rejects identifiers whose check digit, length or characters are wrong.
 *
 * Only an "invalid" result adds an error. "Unchecked" values (unsupported
 * types or notations ERNIE cannot reduce to a core) always pass, so nothing
 * that was accepted before is rejected because of its notation.
 *
 * Used by the final resource save and by the related item (citation) manager.
 * Draft saves deliberately do not use it: drafts only show editor warnings.
 */
trait ValidatesIdentifierChecksums
{
    /**
     * Check every identifier of a full resource payload, after prepareForValidation().
     */
    protected function validateResourceIdentifierChecksums(Validator $validator): void
    {
        foreach ($this->identifierChecksumRows('relatedIdentifiers') as $index => $relatedIdentifier) {
            $this->addIdentifierChecksumError(
                $validator,
                "relatedIdentifiers.{$index}.identifier",
                'Related Work',
                $relatedIdentifier['identifierType'] ?? null,
                $relatedIdentifier['identifier'] ?? null,
            );
        }

        foreach (['authors' => 'Authors', 'contributors' => 'Contributors'] as $field => $section) {
            foreach ($this->identifierChecksumRows($field) as $index => $party) {
                if (($party['type'] ?? null) === 'institution') {
                    $this->addIdentifierChecksumError($validator, "{$field}.{$index}.rorId", $section, 'ROR', $party['rorId'] ?? null);
                    $this->addIdentifierChecksumError(
                        $validator,
                        "{$field}.{$index}.identifier",
                        $section,
                        $party['identifierType'] ?? null,
                        $party['identifier'] ?? null,
                    );
                } else {
                    $this->addIdentifierChecksumError($validator, "{$field}.{$index}.orcid", $section, 'ORCID', $party['orcid'] ?? null);
                }

                $affiliations = $party['affiliations'] ?? [];

                foreach (is_array($affiliations) ? $affiliations : [] as $affiliationIndex => $affiliation) {
                    if (is_array($affiliation)) {
                        $this->addIdentifierChecksumError(
                            $validator,
                            "{$field}.{$index}.affiliations.{$affiliationIndex}.rorId",
                            $section,
                            'ROR',
                            $affiliation['rorId'] ?? null,
                        );
                    }
                }
            }
        }

        foreach ($this->identifierChecksumRows('fundingReferences') as $index => $funding) {
            $identifier = $funding['funderIdentifier'] ?? null;
            $type = $funding['funderIdentifierType'] ?? null;

            if ((! is_string($type) || trim($type) === '') && is_string($identifier)) {
                $type = FunderIdentifierTypeDetector::detect($identifier);
            }

            $this->addIdentifierChecksumError(
                $validator,
                "fundingReferences.{$index}.funderIdentifier",
                'Funding References',
                $type,
                $identifier,
            );
        }

        foreach ($this->identifierChecksumRows('mslLaboratories') as $index => $laboratory) {
            $this->addIdentifierChecksumError(
                $validator,
                "mslLaboratories.{$index}.affiliation_ror",
                'MSL Laboratories',
                'ROR',
                $laboratory['affiliation_ror'] ?? null,
            );
        }
    }

    /**
     * Check one related item as submitted to the citation manager.
     */
    protected function validateRelatedItemIdentifierChecksums(Validator $validator): void
    {
        $this->addIdentifierChecksumError($validator, 'identifier', null, $this->input('identifier_type'), $this->input('identifier'));

        foreach (['creators', 'contributors'] as $field) {
            foreach ($this->identifierChecksumRows($field) as $index => $party) {
                $this->addIdentifierChecksumError(
                    $validator,
                    "{$field}.{$index}.name_identifier",
                    null,
                    $party['name_identifier_scheme'] ?? null,
                    $party['name_identifier'] ?? null,
                );

                $affiliations = $party['affiliations'] ?? [];

                foreach (is_array($affiliations) ? $affiliations : [] as $affiliationIndex => $affiliation) {
                    if (is_array($affiliation)) {
                        $this->addIdentifierChecksumError(
                            $validator,
                            "{$field}.{$index}.affiliations.{$affiliationIndex}.affiliation_identifier",
                            null,
                            $affiliation['scheme'] ?? null,
                            $affiliation['affiliation_identifier'] ?? null,
                        );
                    }
                }
            }
        }
    }

    /**
     * @return array<int|string, array<string, mixed>>
     */
    private function identifierChecksumRows(string $field): array
    {
        $rows = $this->input($field, []);

        return is_array($rows) ? array_filter($rows, is_array(...)) : [];
    }

    private function addIdentifierChecksumError(Validator $validator, string $key, ?string $section, mixed $type, mixed $value): void
    {
        if (! is_string($value) || trim($value) === '' || ! is_string($type)) {
            return;
        }

        $result = IdentifierChecksum::check($type, $value);

        if ($result->isInvalid()) {
            $validator->errors()->add($key, ($section === null ? '' : "[{$section}] ").$result->message);
        }
    }
}
