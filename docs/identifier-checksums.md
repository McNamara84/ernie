# Identifier check digits

ERNIE checks the check digits of ISBN, ISSN (also e-ISSN and ISSN-L), EAN-13, UPC,
ROR, ISNI and ORCID iD values. The algorithms come from
[php-stdnum](https://php-stdnum.org/library/docs/), pinned to `^0.4.0` in `composer.json`.

## Where the checks live

- `App\Support\Identifiers\IdentifierChecksum` is the only class that imports `Stdnum`.
  An architecture test enforces this, so the library can be updated or replaced in one place.
  Laravel package discovery is disabled for php-stdnum: ERNIE uses neither its service
  provider nor its validation rules.
- `App\Support\Identifiers\IdentifierCore` reduces a stored value to the bare identifier.
  It accepts common prefixes, URNs and resolver URLs, for example `ISBN 978-…`, `urn:issn:`,
  `https://portal.issn.org/resource/ISSN/…`, `https://ror.org/…`, `https://isni.org/isni/…`
  and ORCID URLs. Any value it cannot reduce, such as `9780306406157 (pbk.)`, a UPC-E or a
  GTIN-14 Digital Link, returns `null`.
- `IdentifierChecksum::check(type, value)` returns an `IdentifierCheckResult` with one of three
  `IdentifierCheckStatus` values: `valid`, `invalid` (with an English message for the editor) or
  `unchecked` (type not supported or value not reducible). `unchecked` never blocks saving.
- `OrcidNormalizer::isValidChecksum()` delegates to the adapter. A differential test keeps the
  previous MOD 11-2 implementation as reference.

`resources/data/identifier-checksum-types.json` lists the supported types for the frontend;
a unit test keeps it in sync with `IdentifierChecksum::SUPPORTED_TYPES`.

## When a wrong check digit blocks saving

| Request | Behaviour |
| --- | --- |
| `POST /editor/resources` (Validate) | 422 with the editor section prefix, e.g. `[Related Work]`, `[Authors]`, `[Contributors]`, `[Funding References]`, `[MSL Laboratories]` |
| `POST /editor/resources/draft` (Save Draft, autosave) | No check-digit error |
| `POST`/`PUT /resources/{resource}/related-items` (Citations) | 422 on `identifier`, `creators.*.name_identifier`, `contributors.*.name_identifier` and their `affiliations.*.affiliation_identifier` |

Related items passed through from an XML upload on the first Validate are not checked there,
because the editor cannot correct them before they exist. The audit command reports them.

Funding references without a funder identifier type use `FunderIdentifierTypeDetector`
to decide whether a ROR or ISNI check applies. The editor mirrors it in
`funder-identifier-type.ts`, so its warnings and badges match Validate.

Person identifiers in Authors and Contributors are checked as ORCID iDs, whatever scheme
is stored, because the editor loads them into the ORCID field.

In the citation form, creator and contributor identifiers come from the DOI lookup or the
stored item. A flagged identifier gets an input and a Remove button, so curators can fix
a rejected save without deleting the person.

## Live warnings in the editor

`POST /api/identifiers/check` (session-authenticated, `throttle:identifier-checksum`,
120 requests per minute per user) accepts up to 500 items:

```json
{"items": [{"type": "ISBN", "value": "978-0-306-40615-8"}]}
```

It returns the results in request order with `Cache-Control: no-store`:

```json
{"results": [{"type": "ISBN", "status": "invalid", "core": "9780306406158",
  "message": "The ISBN check digit is wrong. Please verify the ISBN."}]}
```

The editor uses it for warnings while typing and after CSV imports. It is an internal
endpoint and is not part of the public OpenAPI contract.

## Auditing stored data

```bash
php artisan identifiers:audit-checksums
php artisan identifiers:audit-checksums --type=ROR --type=ORCID --format=csv > checksums.csv
```

The command only reads. It checks related identifiers, related items with their creators,
contributors and affiliations, resource affiliations, funding references, persons and
institutions. Persons without a stored scheme are checked as ORCID iDs, like in the
editor. Each finding names the table, record, affected resource ids and DOIs.
`--format` accepts `table` (default), `json` and `csv`. Run it after deploying a version
that adds a type, and correct the findings in the editor.
