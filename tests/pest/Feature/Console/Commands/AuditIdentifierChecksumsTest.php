<?php

declare(strict_types=1);

use App\Console\Commands\AuditIdentifierChecksums;
use App\Models\Affiliation;
use App\Models\FunderIdentifierType;
use App\Models\FundingReference;
use App\Models\IdentifierType;
use App\Models\Institution;
use App\Models\Person;
use App\Models\RelatedIdentifier;
use App\Models\RelatedItem;
use App\Models\RelatedItemContributor;
use App\Models\RelatedItemContributorAffiliation;
use App\Models\RelatedItemCreator;
use App\Models\RelatedItemCreatorAffiliation;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use Database\Seeders\FunderIdentifierTypeSeeder;
use Database\Seeders\IdentifierTypeSeeder;
use Database\Seeders\RelationTypeSeeder;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;

covers(AuditIdentifierChecksums::class);

beforeEach(function (): void {
    $this->seed([IdentifierTypeSeeder::class, RelationTypeSeeder::class, FunderIdentifierTypeSeeder::class]);
    $this->resource = Resource::factory()->create(['doi' => '10.5880/audit.1']);
    $this->otherResource = Resource::factory()->create(['doi' => null]);
    $relationTypeId = RelationType::query()->value('id');

    foreach ([['ISBN', '978-0-306-40615-8'], ['ISBN', '978-0-306-40615-7'], ['ISBN', '9780306406157 (pbk.)'], ['ISSN', '0378-5955'], ['DOI', '10.1234/never-checked']] as $position => [$type, $value]) {
        RelatedIdentifier::create([
            'resource_id' => $this->resource->id,
            'identifier' => $value,
            'identifier_type_id' => IdentifierType::where('name', $type)->value('id'),
            'relation_type_id' => $relationTypeId,
            'position' => $position,
        ]);
    }

    $item = RelatedItem::factory()->create(['resource_id' => $this->otherResource->id, 'identifier' => '0378-5954', 'identifier_type' => 'ISSN']);
    $creator = RelatedItemCreator::factory()->create(['related_item_id' => $item->id, 'name_identifier' => '0000-0002-1825-0098', 'name_identifier_scheme' => 'ORCID']);
    RelatedItemCreatorAffiliation::factory()->create(['related_item_creator_id' => $creator->id, 'affiliation_identifier' => 'https://ror.org/03j7hsg31', 'scheme' => 'ROR']);
    $contributor = RelatedItemContributor::factory()->create(['related_item_id' => $item->id, 'name_identifier' => '0000 0001 2103 2683', 'name_identifier_scheme' => 'ISNI']);
    RelatedItemContributorAffiliation::factory()->create(['related_item_contributor_id' => $contributor->id, 'affiliation_identifier' => '04z8jg39', 'scheme' => 'ROR']);

    $wrongOrcid = Person::factory()->create(['name_identifier' => 'https://orcid.org/0000-0002-1825-0098', 'name_identifier_scheme' => 'ORCID']);
    $creatorLink = ResourceCreator::create(['resource_id' => $this->resource->id, 'creatorable_type' => Person::class, 'creatorable_id' => $wrongOrcid->id, 'position' => 0]);
    ResourceContributor::create(['resource_id' => $this->otherResource->id, 'contributorable_type' => Person::class, 'contributorable_id' => $wrongOrcid->id, 'position' => 0]);
    Person::factory()->create(['name_identifier' => 'https://orcid.org/0000-0002-1825-0097', 'name_identifier_scheme' => 'ORCID']);
    // Legacy people without a scheme: the editor treats their identifier as an ORCID.
    $untaggedOrcid = Person::factory()->create(['name_identifier' => '0000-0001-5109-3701', 'name_identifier_scheme' => null]);
    ResourceCreator::create(['resource_id' => $this->otherResource->id, 'creatorable_type' => Person::class, 'creatorable_id' => $untaggedOrcid->id, 'position' => 0]);
    Person::factory()->create(['name_identifier' => '0000-0001-5109-3700', 'name_identifier_scheme' => '']);
    Institution::factory()->create(['name_identifier' => 'https://ror.org/03wd9za21', 'name_identifier_scheme' => 'ROR']);
    Institution::factory()->create(['name_identifier' => 'lab-17', 'name_identifier_scheme' => 'labid']);

    Affiliation::create(['affiliatable_type' => ResourceCreator::class, 'affiliatable_id' => $creatorLink->id, 'name' => 'Wrong institute', 'identifier' => 'https://ror.org/03j7hsg31', 'identifier_scheme' => 'ROR']);
    Affiliation::create(['affiliatable_type' => ResourceCreator::class, 'affiliatable_id' => $creatorLink->id, 'name' => 'GFZ', 'identifier' => 'https://ror.org/04z8jg394', 'identifier_scheme' => 'ROR']);

    FundingReference::create(['resource_id' => $this->resource->id, 'funder_name' => 'Typed ISNI funder', 'funder_identifier' => 'https://isni.org/isni/0000000121032684',
        'funder_identifier_type_id' => FunderIdentifierType::where('name', 'ISNI')->value('id')]);
    FundingReference::create(['resource_id' => $this->resource->id, 'funder_name' => 'Untyped ROR funder', 'funder_identifier' => 'https://ror.org/03j7hsg31']);
    FundingReference::create(['resource_id' => $this->resource->id, 'funder_name' => 'Crossref funder', 'funder_identifier' => 'https://doi.org/10.13039/501100001659',
        'funder_identifier_type_id' => FunderIdentifierType::where('name', 'Crossref Funder ID')->value('id')]);
});

/**
 * @return array{findings: list<array<string, mixed>>, summary: array<string, array<string, int>>}
 */
function auditChecksumsAsJson(array $options = []): array
{
    expect(Artisan::call('identifiers:audit-checksums', ['--format' => 'json', ...$options]))->toBe(0);

    return json_decode(Artisan::output(), true, flags: JSON_THROW_ON_ERROR);
}

it('reports every stored identifier with a wrong check digit and its resources', function (): void {
    $report = auditChecksumsAsJson();
    $findings = collect($report['findings'])->map(fn (array $finding): string => $finding['source'].' '.$finding['type'].' '.$finding['value'])->sort()->values()->all();

    expect($findings)->toBe([
        'affiliations.identifier ROR https://ror.org/03j7hsg31',
        'funding_references.funder_identifier ISNI https://isni.org/isni/0000000121032684',
        'funding_references.funder_identifier ROR https://ror.org/03j7hsg31',
        'persons.name_identifier ORCID 0000-0001-5109-3701',
        'persons.name_identifier ORCID https://orcid.org/0000-0002-1825-0098',
        'related_identifiers.identifier ISBN 978-0-306-40615-8',
        'related_item_contributor_affiliations.affiliation_identifier ROR 04z8jg39',
        'related_item_creator_affiliations.affiliation_identifier ROR https://ror.org/03j7hsg31',
        'related_item_creators.name_identifier ORCID 0000-0002-1825-0098',
        'related_items.identifier ISSN 0378-5954',
    ]);

    $person = collect($report['findings'])->firstWhere('value', 'https://orcid.org/0000-0002-1825-0098');
    expect($person['resource_ids'])->toBe([$this->resource->id, $this->otherResource->id])
        ->and($person['dois'])->toBe(['10.5880/audit.1'])
        ->and($person['message'])->toBe('The ORCID iD check digit is wrong. Please verify the ORCID iD.');

    $untagged = collect($report['findings'])->firstWhere('value', '0000-0001-5109-3701');
    expect($untagged['type'])->toBe('ORCID')
        ->and($untagged['resource_ids'])->toBe([$this->otherResource->id])
        ->and($untagged['dois'])->toBe([]);

    $affiliation = collect($report['findings'])->firstWhere('source', 'affiliations.identifier');
    expect($affiliation['resource_ids'])->toBe([$this->resource->id]);
});

it('looks up the resources of all people and institutions in one query per table and owner type', function (): void {
    foreach (['0000-0002-1825-0091', '0000-0002-1825-0092', '0000-0002-1825-0093'] as $position => $orcid) {
        $person = Person::factory()->create(['name_identifier' => $orcid, 'name_identifier_scheme' => 'ORCID']);
        ResourceCreator::create(['resource_id' => $this->otherResource->id, 'creatorable_type' => Person::class, 'creatorable_id' => $person->id, 'position' => $position + 1]);
    }
    $institution = Institution::factory()->create(['name_identifier' => 'https://ror.org/03j7hsg31', 'name_identifier_scheme' => 'ROR']);
    ResourceContributor::create(['resource_id' => $this->resource->id, 'contributorable_type' => Institution::class, 'contributorable_id' => $institution->id, 'position' => 1]);

    $lookups = 0;
    DB::listen(function (QueryExecuted $query) use (&$lookups): void {
        if (preg_match('/from [`"](resource_creators|resource_contributors)[`"]/i', $query->sql) === 1) {
            $lookups++;
        }
    });

    $findings = collect(auditChecksumsAsJson()['findings']);

    expect($lookups)->toBe(4)
        ->and($findings->where('source', 'persons.name_identifier'))->toHaveCount(5)
        ->and($findings->firstWhere('value', '0000-0002-1825-0092')['resource_ids'])->toBe([$this->otherResource->id])
        ->and($findings->firstWhere('source', 'institutions.name_identifier')['resource_ids'])->toBe([$this->resource->id])
        ->and($findings->firstWhere('source', 'institutions.name_identifier')['dois'])->toBe(['10.5880/audit.1']);
});

it('counts valid, invalid and unchecked values per type', function (): void {
    $summary = auditChecksumsAsJson()['summary'];

    expect(array_keys($summary))->toBe(['ISBN', 'ISSN', 'EISSN', 'LISSN', 'EAN13', 'UPC', 'ROR', 'ISNI', 'ORCID'])
        ->and($summary['ISBN'])->toBe(['valid' => 1, 'invalid' => 1, 'unchecked' => 1])
        ->and($summary['ISSN'])->toBe(['valid' => 1, 'invalid' => 1, 'unchecked' => 0])
        ->and($summary['ROR'])->toBe(['valid' => 2, 'invalid' => 4, 'unchecked' => 0])
        ->and($summary['ISNI'])->toBe(['valid' => 1, 'invalid' => 1, 'unchecked' => 0])
        ->and($summary['ORCID'])->toBe(['valid' => 2, 'invalid' => 3, 'unchecked' => 0])
        ->and($summary['EAN13'])->toBe(['valid' => 0, 'invalid' => 0, 'unchecked' => 0]);
});

it('limits the audit to the requested types, case-insensitively', function (): void {
    $report = auditChecksumsAsJson(['--type' => ['isbn', 'ISNI']]);

    expect(array_keys($report['summary']))->toBe(['ISBN', 'ISNI'])
        ->and(collect($report['findings'])->pluck('type')->unique()->sort()->values()->all())->toBe(['ISBN', 'ISNI']);
});

it('writes CSV rows with joined resource ids and DOIs', function (): void {
    expect(Artisan::call('identifiers:audit-checksums', ['--format' => 'csv', '--type' => ['ORCID']]))->toBe(0);
    $lines = array_values(array_filter(explode("\n", Artisan::output())));

    expect($lines[0])->toBe('source,record_id,resource_ids,dois,type,value,message')
        ->and($lines)->toHaveCount(4)
        ->and(collect($lines)->contains(fn (string $line): bool => str_starts_with($line, 'persons.name_identifier,')
            && str_contains($line, ",{$this->resource->id}|{$this->otherResource->id},10.5880/audit.1,ORCID,")))->toBeTrue();
});

it('prints a findings table and a summary table', function (): void {
    $this->artisan('identifiers:audit-checksums', ['--type' => ['ISBN']])
        ->expectsTable(['Source', 'Record', 'Resources', 'DOIs', 'Type', 'Value', 'Problem'], [[
            'related_identifiers.identifier',
            (string) RelatedIdentifier::where('identifier', '978-0-306-40615-8')->value('id'),
            (string) $this->resource->id,
            '10.5880/audit.1',
            'ISBN',
            '978-0-306-40615-8',
            'The ISBN check digit is wrong. Please verify the ISBN.',
        ]])
        ->expectsTable(['Type', 'Valid', 'Invalid', 'Unchecked'], [['ISBN', '1', '1', '1']])
        ->assertSuccessful();
});

it('says so when nothing is wrong', function (): void {
    $this->artisan('identifiers:audit-checksums', ['--type' => ['EAN13']])
        ->expectsOutput('No stored identifier has a wrong check digit.')
        ->expectsTable(['Type', 'Valid', 'Invalid', 'Unchecked'], [['EAN13', '0', '0', '0']])
        ->assertSuccessful();
});

it('never writes to the database', function (): void {
    $tables = ['related_identifiers', 'related_items', 'affiliations', 'funding_references', 'persons', 'institutions'];
    $before = collect($tables)->mapWithKeys(fn (string $table): array => [$table => DB::table($table)->orderBy('id')->get()->toJson()])->all();

    auditChecksumsAsJson();

    foreach ($tables as $table) {
        expect(DB::table($table)->orderBy('id')->get()->toJson())->toBe($before[$table]);
    }
});

it('rejects unknown formats and types', function (array $options, string $message): void {
    $this->artisan('identifiers:audit-checksums', $options)
        ->expectsOutput($message)
        ->assertFailed();
})->with([
    'format' => [['--format' => 'xml'], 'Supported formats: table, json, csv'],
    'type' => [['--type' => ['DOI']], 'Supported types: ISBN, ISSN, EISSN, LISSN, EAN13, UPC, ROR, ISNI, ORCID'],
]);
