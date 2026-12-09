# DataCite 4.7 XSD profile, revision v2

GFZ Data Services publishes **DataCite 4.7 JSON (XSD profile)** and **DataCite 4.7 JSON-LD (XSD profile)** for metadata that can be converted back to XML. Both formats represent the 20 properties of the official DataCite XML Schema 4.7. The portable validator applies the corresponding Draft 2020-12 schema, reconstructs the XML, validates it with all eleven local XSD dependencies and checks canonical re-encoding. Standalone JSON Schema tools provide the structural result. The JSON-LD context defines RDF semantics. DOI registration and editor completeness have their own rules. [DataCite release and examples](https://schema.datacite.org/meta/kernel-4.7/) · [DataCite REST field mapping](https://support.datacite.org/docs/datacite-xml-to-json-mapping)

## Validate and convert offline

Download and extract the [offline package](https://dataservices.gfz.de/schemas/datacite/4.7/v2/datacite-4.7-v2.zip). Run the commands in that directory with PHP 8.4 or newer and DOM, XMLReader, XMLWriter, intl and mbstring. The archive includes the PHP reference code, its locked Opis libraries and their licences. The [manifest](https://dataservices.gfz.de/schemas/datacite/4.7/v2/manifest.json) lists SHA-256 checksums, content sizes, media types and source versions. In an ERNIE checkout the CLI entry point is `packages/datacite-profile/validate.php`.

```sh
php validate.php validate xml examples/full.xml
php validate.php convert xml json examples/full.xml > record.json
php validate.php convert json jsonld record.json > record.jsonld
php validate.php convert jsonld xml record.jsonld > restored.xml
php validate.php validate json examples/invalid-publisher.json
```

Exit 0 confirms validity. Exit 1 reports invalid metadata, including a structural error at `/publisher/name` in the last command. Exit 2 reports an incomplete check such as an unavailable XSD or an exhausted XML processor limit. DTD-free documents can use the larger libxml nesting limit. Inputs with DTDs retain the standard entity-processing limits. Standard output carries the converted document. Diagnostics go to standard error. Use `-` for standard input. For trusted external entity dependencies the CLI accepts `DATACITE_ENTITY_CATALOG`, a path to a JSON object mapping exact system identifiers to local file paths. The web application uses an empty catalog.

Uploads and the offline validator accept up to 1,024 nested JSON objects and arrays, counting the root. This allows open XML content with hundreds of nested elements. JSON input beyond the limit returns HTTP 422 on upload or exit 1 in the CLI. If a conversion or JSON-LD expansion would produce JSON beyond the limit, the CLI reports an incomplete conversion with exit 2.

## Read the two formats

In JSON the top-level `$schema` identifies this revision. The primary DOI is `doi`, the publisher name is `publisher.name`, and the numeric year 7 represents XML `0007`. In compact JSON-LD declare the fixed v2 `@context` and `@type: "Resource"`. Children, attributes under `attrs`, and text under `value` retain the XML structure. Repetitions use ordered RDF lists, including duplicate entries. A language-tagged literal carries its original language attribute alongside the value. Raw URI strings preserve relative references. [JSON field guide](https://dataservices.gfz.de/schemas/datacite/4.7/v2/docs/json) · [JSON-LD field guide](https://dataservices.gfz.de/schemas/datacite/4.7/v2/docs/jsonld)

Both formats reserve `gfzXml` at the affected node. It carries namespace bindings, qualified attributes, mixed or open content and lexical forms. For example, `["A",{"name":"br"},"B"]` under `gfzXml.content` represents text separated by an XML break. A literal newline stays text. `gfzXml.geoChildren` represents repeated or interleaved geographic entries in ordinary JSON. Groups with their own XML attributes use `{"items":[…],"gfzXml":{…}}`. The codec rejects redundant or contradictory representations. Object member order, indentation of element-only content, comments, processing instructions and CDATA spelling are outside the metadata comparison. Text in mixed or open content, present empty elements, duplicates and QName bindings survive conversion.

The full example comes from the 4.7 release. It has three subjects. The test-API response at metadata version 42 has four. Its default and detailed forms also expose different publisher and affiliation details. Use its embedded XML for the full original record and the REST adapter for its JSON attributes. [Release XML](https://schema.datacite.org/meta/kernel-4.7/example/datacite-example-full-v4.xml) · [Test API record](https://api.test.datacite.org/dois/10.82433/B09Z-4K37) · [Detailed API record](https://api.test.datacite.org/dois/10.82433/B09Z-4K37?affiliation=true&publisher=true)

## Migrate v1 and DataCite REST

GFZ v1 grew from the community-contributed DataCite 4.3 Draft-07 JSON schema. That family of schemas describes REST-shaped attributes and requires unique titles. The 4.7 XSD accepts two identical titles, distinguishes an absent container from an empty one and permits typed XML inside open fields. Revision v2 derives its structure from the 4.7 XSD and checks document-wide ID and IDREF bindings during reconstruction. [DataCite JSON schema history](https://github.com/datacite/schema/blob/master/source/json/README.md) · [4.3 JSON schema](https://github.com/datacite/schema/blob/master/source/json/kernel-4.3/datacite_4.3_schema.json)

```sh
php validate.php convert rest json response.json > record.json
php validate.php convert v1 json historical-attributes.json > migrated.json
php validate.php convert v1 jsonld historical-compact.jsonld > migrated.jsonld
php validate.php convert json rest record.json > api-envelope.json
```

| Input | v2 representation and migration |
| --- | --- |
| Primary and alternate identifiers | REST requires a primary `doi` for this conversion. `identifiers` and `alternateIdentifiers` describe the same ordered alternatives. Conflicting lists fail. Historical mode can extract one unambiguous primary DOI from an old identifiers-only record. A different XML identifier type is stored under `gfzXml.identifier`. |
| Publisher and affiliation | Strings become name objects. Detailed input retains identifiers, schemes and language. |
| Publication year and dates | The root year is an integer in v2 JSON. Registration and metadata updates send a four-digit string, so `7` becomes `"0007"`. REST import accepts a numeric year or a four-digit string. The related-item year stays a string. The profile preserves original XML year spelling where needed and supports free-text dates. |
| Languages and URIs | Preserve XML language attributes, empty language resets and relative references. A related-item identifier uses `schemeURI` in v2 and `schemeUri` in the REST envelope. Conversion in either direction preserves the value. |
| Funding | A funder identifier needs its type. Scheme URI needs an identifier, and award URI needs an award number. |
| Geometry | Ordinary points, boxes and one polygon use the REST keys. Repeated polygons and interleaving preserve their XML order in the profile. |
| API envelope, container and statistics | Import reads `data.attributes`. It reports API-only members, abbreviated collections and computed citation types on standard error. Compare the embedded XML to check information available only there. |

REST export rejects metadata requiring an XML extension with its path. Compare the detailed API data before registration. A DOI-less draft may be stored in ERNIE. A complete XSD record needs a primary identifier.

## ERNIE integration and sources

The DataCite record for the XSD publication had an empty `rightsList` on 6 December 2026. The manifest records that source separately from the licences of the GFZ validator, TIB vocabulary and bundled libraries. [XSD publication metadata](https://api.datacite.org/dois/10.14454/28a4-kd32)

For resource, IGSN and public DataCite downloads append `?revision=v2`; send `revision=v2` with a batch export. Uploads recognize the fixed v2 JSON identifiers. Send `revision=v2` with an XML upload to validate the original file and retain it with the editor projection. A saved v2 draft preserves its source across unrelated edits. A conflict at an edited field returns HTTP 409. Invalid metadata returns 422 and an unavailable validation dependency returns 503. The editor offers to open a separate draft for a complete v2 import. Historical file aliases and fixed v1 context URLs still resolve to v1.

Each v2 ZIP reads the selected resources and their metadata in one database snapshot. All entries use the same verified profile and each record is validated individually. For a retained import, the editor keeps the source document’s `Accepted`, `Issued` and `Updated` dates, including their order, annotations and absence. ERNIE tracks its own workflow dates in the editor. An IGSN registration preview uses the approved parent link. A queued child can then use that link when its parent is published.

The schema and examples are from the DataCite Metadata Working Group. The imported XML namespace schema includes the W3C terms. The RDF property and class IRIs follow TIB DataCite Linked Data, maintained by @selgebali and contributors, under CC BY 4.0. GFZ defines the v2 collection wrappers and XML extension terms. The CLI uses ERNIE's GPL-3.0-or-later licence. [DataCite schema source](https://github.com/datacite/schema) · [TIB source revision](https://github.com/TIBHannover/datacite/tree/6dccaf6acf220a6249644b12f8aef4210a999e8d) · [TIB licence](https://creativecommons.org/licenses/by/4.0/)
