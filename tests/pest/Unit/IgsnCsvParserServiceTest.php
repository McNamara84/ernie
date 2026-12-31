<?php

declare(strict_types=1);

use App\Services\IgsnCsvParserService;

beforeEach(function () {
    $this->parser = new IgsnCsvParserService;
});

describe('Description JSON Parsing', function () {
    it('canonicalizes grouped descriptions schemes and embedded semicolons', function (): void {
        $json = <<<'JSON'
        [{"descriptions":[{"description":"Core Oriented? 0; RQD Abundance: 0;"},{"description":"Quartzite","descriptionScheme":"Rock Type"}]},{"descriptions":[{"description":"Second group"}]}]
        JSON;

        expect($this->parser->parseDescriptionJson($json))->toBe([
            'description_groups' => [
                ['entries' => [
                    ['value' => 'Core Oriented? 0; RQD Abundance: 0;', 'scheme' => null],
                    ['value' => 'Quartzite', 'scheme' => 'Rock Type'],
                ]],
                ['entries' => [['value' => 'Second group', 'scheme' => null]]],
            ],
            'material_descriptions' => ['Core Oriented? 0; RQD Abundance: 0;', 'Quartzite', 'Second group'],
        ]);
    });

    it('returns null for invalid unsupported or empty description JSON', function (string $value): void {
        expect($this->parser->parseDescriptionJson($value))->toBeNull();
    })->with(['', 'not-json', '{}', '{"descriptions":[]}']);
});

describe('CSV descriptions for DataCite', function () {
    it('splits free text at unescaped semicolons', function (string $cell, array $expected): void {
        $quoted = '"'.str_replace('"', '""', $cell).'"';
        $result = $this->parser->parse("igsn|name|description\nSYNTH.CORE|Core|{$quoted}");

        expect($result['errors'])->toBeEmpty()
            ->and(array_column($result['warnings'], 'field'))->not->toContain('description')
            ->and($result['rows'][0]['_description_metadata'])
            ->toBe($expected === [] ? null : ['datacite_descriptions' => $expected]);
    })->with([
        'quoted text with a pipe and bare semicolon separators' => [
            'direction: NW;inclination: 10°;note: "A | B" & below < 15°',
            ['direction: NW', 'inclination: 10°', 'note: "A | B" & below < 15°'],
        ],
        'escaped semicolons and literal path backslashes' => [
            'comment: first\; more;path: C:\Lab;end\;',
            ['comment: first; more', 'path: C:\Lab', 'end;'],
        ],
        'escaped semicolon beside a separator' => ['\;;next', [';', 'next']],
        'leading bracket as prose' => ['[Core] compact;0', ['[Core] compact', '0']],
        'unlabelled fragments and repeated values' => ['A; B; A', ['A', 'B', 'A']],
        'blank segments and placeholders' => [';  ; N/a; n/a ;', []],
        'empty quoted cell' => ['', []],
    ]);

    it('keeps normalized JSON descriptions and schemes without splitting their values', function (string $cell, array $groups): void {
        $quoted = '"'.str_replace('"', '""', $cell).'"';
        $result = $this->parser->parse("igsn|name|description\nSYNTH.CORE|Core|{$quoted}");

        expect($result['errors'])->toBeEmpty()
            ->and(array_column($result['warnings'], 'field'))->not->toContain('description')
            ->and($result['rows'][0]['_description_metadata'])->toBe([
                'description_groups' => $groups,
                'material_descriptions' => ['Core; compact', 'Quartzite'],
                'datacite_descriptions' => ['Texture: Core; compact', 'Quartzite'],
                'grouped_description_indices' => [0, 1],
            ]);
    })->with([
        'descriptions object' => [
            '{"descriptions":[{"description":" Core; compact ","descriptionScheme":" Texture "},{"description":"Quartzite"}]}',
            [['entries' => [
                ['value' => 'Core; compact', 'scheme' => 'Texture'],
                ['value' => 'Quartzite', 'scheme' => null],
            ]]],
        ],
        'flat entry list' => [
            '[{"value":"Core; compact","scheme":"Texture"},{"value":"Quartzite","scheme":"N/A"}]',
            [['entries' => [
                ['value' => 'Core; compact', 'scheme' => 'Texture'],
                ['value' => 'Quartzite', 'scheme' => null],
            ]]],
        ],
        'groups with a misspelled DOVE key' => [
            '{"description_groups":[{"decriptions":[{"description":"Core; compact","descriptionScheme":"Texture"}]},{"entries":[{"value":"Quartzite"}],"decriptions":[{"description":"Alias ignored"}]}]}',
            [
                ['entries' => [['value' => 'Core; compact', 'scheme' => 'Texture']]],
                ['entries' => [['value' => 'Quartzite', 'scheme' => null]]],
            ],
        ],
    ]);

    it('does not warn for empty description groups or placeholders in JSON', function (string $cell): void {
        $quoted = '"'.str_replace('"', '""', $cell).'"';
        $result = $this->parser->parse("igsn|name|description\nSYNTH.CORE|Core|{$quoted}");

        expect($result['errors'])->toBeEmpty()
            ->and(array_column($result['warnings'], 'field'))->not->toContain('description')
            ->and($result['rows'][0]['_description_metadata'])->toBeNull();
    })->with([
        'empty list' => ['[]'],
        'empty description wrapper' => ['{"descriptions":[]}'],
        'empty group wrapper' => ['{"description_groups":[]}'],
        'empty group in a list' => ['[{"descriptions":[]}]'],
        'placeholder in a flat list' => ['[{"description":"N/A"}]'],
        'blank and null placeholders in a group' => ['{"description_groups":[{"entries":[{"value":" "},{"value":null}]}]}'],
    ]);

    it('keeps valid descriptions in column order and warns about a malformed structured cell', function (string $invalid): void {
        $quoted = '"'.str_replace('"', '""', $invalid).'"';
        $result = $this->parser->parse(
            "igsn|name|description|description|description|description_php_array|description\n".
            'SYNTH.CORE|Core|"{""descriptions"":[{""description"":""Quartzite"",""descriptionScheme"":""Rock Type""}]}"|'.
            $quoted.'|depth: 1 m;dry|ignored|"[{""decriptions"":[{""description"":""Quartzite""}]}]"',
        );

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'][0]['_description_metadata'])->toBe([
                'description_groups' => [
                    ['entries' => [['value' => 'Quartzite', 'scheme' => 'Rock Type']]],
                    ['entries' => [['value' => 'Quartzite', 'scheme' => null]]],
                ],
                'material_descriptions' => ['Quartzite'],
                'datacite_descriptions' => ['Rock Type: Quartzite', 'depth: 1 m', 'dry', 'Quartzite'],
                'grouped_description_indices' => [0, 3],
            ])
            ->and(array_values(array_filter($result['warnings'], fn (array $warning): bool => $warning['field'] === 'description')))
            ->toBe([[
                'row' => 2,
                'field' => 'description',
                'message' => 'An invalid structured description was omitted. Use valid description JSON or plain text.',
            ]]);
    })->with([
        'invalid JSON' => ['[{"description":"incomplete"'],
        'object with an unquoted key' => ['{descriptions: [}'],
        'truncated object after whitespace' => ['  {'],
        'unknown JSON object' => ['{"metadata":[{"description":"not a supported wrapper"}]}'],
        'unknown JSON list' => ['[{"note":"not a description"}]'],
        'description wrapper with a missing text field' => ['{"descriptions":[{"note":"Quartzite"}]}'],
        'group wrapper with a missing entry list' => ['{"description_groups":[{"note":"Quartzite"}]}'],
        'entry list with a valid entry and a malformed entry' => ['[{"description":"omitted with the invalid cell"},{"note":"Quartzite"}]'],
        'group list with a malformed nested entry' => ['[{"entries":[{"note":"Quartzite"}]}]'],
        'DOVE alias with a malformed nested entry' => ['{"decriptions":[{"note":"Quartzite"}]}'],
        'JSON object where an entry list is required' => ['{"descriptions":{}}'],
        'JSON object where a group list is required' => ['{"description_groups":{}}'],
        'group list with a scalar member' => ['{"description_groups":[{"entries":[]},0]}'],
        'entry list with a scalar member' => ['{"descriptions":["Quartzite"]}'],
        'numeric JSON text' => ['{"descriptions":[{"description":42}]}'],
        'non-string scheme' => ['{"descriptions":[{"description":"Quartzite","descriptionScheme":["Rock Type"]}]}'],
        'legacy PHP array notation' => ["'[[[''description'' => ''Experimental PHP array'']]]'"],
    ]);
});

describe('Core section descriptions', function () {
    it('maps both CSV layouts to identical general descriptions and ordered lithology', function (string $headers, string $type) {
        $result = $this->parser->parse("igsn|name|sample_type|{$headers}\n".
            "TEST.CORE|Section|{$type}|Curated length: 0.98; Core catcher: 0;|Top Depth within Section [cm]: 0; Color: grey;|Top Depth within Section [cm]: 70; Color: grey;");

        expect($result['errors'])->toBeEmpty()
            ->and(array_column($result['warnings'], 'field'))->not->toContain('description')
            ->and($result['rows'][0]['sample_type'])->toBe(trim($type))
            ->and($result['rows'][0]['_description_metadata'])->toEqual([
                'core_section_csv' => true,
                'datacite_descriptions' => ['Curated length: 0.98', 'Core catcher: 0'],
                'description_groups' => [
                    ['entries' => [['value' => '0', 'scheme' => 'Top Depth within Section [cm]'], ['value' => 'grey', 'scheme' => 'Color']]],
                    ['entries' => [['value' => '70', 'scheme' => 'Top Depth within Section [cm]'], ['value' => 'grey', 'scheme' => 'Color']]],
                ],
                'material_descriptions' => ['0', 'grey', '70'],
            ]);
    })->with(['issue' => 'description|description_1|description_2', 'DIVE' => 'description_1|description_2|description_3'])
        ->with(['Core Section', '  cORE SECTIONS  ']);

    it('applies the rule per row and leaves similar and missing types alone', function (string $type) {
        $result = $this->parser->parse("igsn|name|sample_type|description|description_1\n".
            "A|Core Section|Core Section|Core catcher: 0; Missing: |Color: grey\n".
            "B|Core Section|{$type}|Core catcher: 0; Missing: |Color: grey");

        expect($result['rows'][0]['_description_metadata']['datacite_descriptions'])->toBe(['Core catcher: 0'])
            ->and($result['rows'][1]['_description_metadata'])->toBe(['datacite_descriptions' => ['Core catcher: 0', 'Missing:']]);
        $numbered = $this->parser->parse("igsn|name|sample_type|description_1|description_2\nB|Core Section|{$type}|Curated length: 0.23; Core catcher: 1|invalid");
        expect($numbered['rows'][0])->not->toHaveKey('_description_metadata')
            ->and(array_column($numbered['warnings'], 'field'))->not->toContain('description');
    })->with(['Core', 'Core Sample', 'Core Whole Round', 'Borehole', 'Core Section Sample', 'Core  Section', 'Subcore Section', '']);

    it('never promotes a numbered column when the general header is present or the summary is ambiguous', function (string $headers, string $cells, bool $review) {
        $result = $this->parser->parse("igsn|name|sample_type|{$headers}\nTEST|Section|Core Section|{$cells}");
        $metadata = $result['rows'][0]['_description_metadata'];
        expect($metadata)->not->toHaveKey('datacite_descriptions')
            ->and($metadata['description_groups'])->not->toBeEmpty()
            ->and(in_array('description', array_column($result['warnings'], 'field'), true))->toBe($review);
    })->with([
        'empty general cell' => ['description|description_1', '|Curated length: 1; Core catcher: 0', false],
        'only lithology' => ['description_1', 'Top: 1; Bottom: 2', false],
        'missing first column' => ['description_2', 'Curated length: 1; Core catcher: 0', false],
        'blank first cell' => ['description_1|description_2', '|Curated length: 1; Core catcher: 0', false],
        'missing summary key' => ['description_1', 'Curated length: 1', true],
        'extra key even when blank' => ['description_1', 'Curated length: 1; Core catcher: 0; Color: ', true],
        'malformed part' => ['description_1', 'Curated length: 1; Core catcher: 0; bad', true],
        'duplicate key' => ['description_1', 'Curated length: 1; Curated length: 2', true],
        'repeated first column' => ['description_1|description_1', 'Curated length: 1; Core catcher: 0|Color: grey', true],
    ]);

    it('recognizes DIVE before dropping empty values and keeps the remaining summary in source order', function (string $cell, array $expected) {
        $result = $this->parser->parse("igsn|name|sample_type|description_1|description_2\nTEST|Section|Core Section|{$cell}|Color: grey");
        $metadata = $result['rows'][0]['_description_metadata'];
        expect($metadata['datacite_descriptions'] ?? [])->toBe($expected)
            ->and($metadata['description_groups'])->toBe([['entries' => [['value' => 'grey', 'scheme' => 'Color']]]])
            ->and(array_column($result['warnings'], 'field'))->not->toContain('description');
    })->with([
        ['Curated length: 0.; Core catcher:  ;', ['Curated length: 0.']],
        ['Curated length: ; Core catcher: ;', []],
        ['Core catcher:0; Curated length: 1.0E-5;', ['Core catcher: 0', 'Curated length: 1.0E-5']],
    ]);

    it('orders sections numerically across gaps and keeps repeated columns separate', function () {
        $result = $this->parser->parse(<<<'CSV'
igsn|name|sample_type|description_10|description_2|description_2|description_3|description_0|description_02|description_extra
TEST|Section|Core Section|Top: 100|Top: 0|Top: 45|Top: ; Color: N/A;|Ignore: 1|Ignore: 2|Ignore: 3
CSV);
        $metadata = $result['rows'][0]['_description_metadata'];
        expect($metadata['description_groups'])->toBe([
            ['entries' => [['value' => '0', 'scheme' => 'Top']]],
            ['entries' => [['value' => '45', 'scheme' => 'Top']]],
            ['entries' => [['value' => '100', 'scheme' => 'Top']]],
        ])->and($metadata)->not->toHaveKey('datacite_descriptions');
    });

    it('keeps general JSON and prose for DataCite only and omits empty metadata', function () {
        $result = $this->parser->parse(<<<'CSV'
igsn|name|sample_type|description|description|description_1
A|First|Core Section|"[{""scheme"":""Size"",""value"":""1;2""}]"|Comment: first\; second; dry; Missing: N/A; n/a|Color: grey
B|Second|Core Section||Core catcher: ;|Color: ;
CSV);
        expect($result['rows'][0]['_description_metadata'])->toEqual([
            'core_section_csv' => true,
            'datacite_descriptions' => ['Size: 1;2', 'Comment: first; second', 'dry'],
            'description_groups' => [['entries' => [['value' => 'grey', 'scheme' => 'Color']]]],
            'material_descriptions' => ['grey'],
        ])->and($result['rows'][1]['_description_metadata'])->toBeNull();
    });
});

describe('CSV Header Parsing', function () {
    it('parses valid CSV headers', function () {
        $csv = "igsn|title|name\n10.58052/IGSN.1234|Test Title|Sample Name";

        $result = $this->parser->parse($csv);

        expect($result['headers'])->toEqual(['igsn', 'title', 'name']);
    });

    it('trims whitespace from headers', function () {
        $csv = " igsn | title | name \n10.58052/IGSN.1234|Test Title|Sample Name";

        $result = $this->parser->parse($csv);

        expect($result['headers'])->toEqual(['igsn', 'title', 'name']);
    });

    it('returns error for missing required headers', function () {
        $csv = "igsn|title\n10.58052/IGSN.1234|Test Title";

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toHaveCount(1)
            ->and($result['errors'][0]['message'])->toContain('name');
    });

    it('uses the sample name as title when an older CSV omits the title column', function () {
        $result = $this->parser->parse("\xEF\xBB\xBF\"IGSN\"| Name |material\r\nOLD.TEST|Water sample|Liquid>aqueous\r\n");

        expect($result['errors'])->toBeEmpty()
            ->and($result['headers'])->toBe(['igsn', 'name', 'material'])
            ->and($result['rows'][0]['title'])->toBe('Water sample')
            ->and($result['rows'][0]['_row_number'])->toBe(2);
    });

    it('uses an explicit title and rejects a blank cell in the title column', function () {
        $csv = "igsn|TITLE|name\nEXPLICIT.TEST|Full title|Sample name\nBLANK.TEST||Another name";
        $result = $this->parser->parse($csv);

        expect($result['rows'])->toHaveCount(1)
            ->and($result['rows'][0]['title'])->toBe('Full title')
            ->and($result['errors'])->toBe([['row' => 3, 'message' => 'Missing required field: title']]);
    });

    it('reports the missing identifier column on the header row', function () {
        $result = $this->parser->parse("name|material\nSample name|Soil");

        expect($result['rows'])->toBeEmpty()
            ->and($result['errors'])->toBe([['row' => 1, 'message' => 'Missing required columns: igsn']]);
    });

    it('names the separator when the columns are not separated by pipes', function (string $header, string $separator) {
        $result = $this->parser->parse($header."\n10.58052/IGSN.1234,Test Title,Sample Name");

        expect($result['rows'])->toBeEmpty()
            ->and($result['errors'])->toBe([[
                'row' => 1,
                'message' => "The columns are separated by {$separator}, but IGSN CSV files need | between the columns.",
            ]]);
    })->with([
        'commas' => ['igsn,title,name', 'commas'],
        'quoted columns after a byte order mark' => ["\xEF\xBB\xBF\"igsn\",\"title\",\"name\"", 'commas'],
        'commas without the name column' => ['igsn,title', 'commas'],
        'semicolons' => ['igsn;title;name', 'semicolons'],
        'semicolons and a comma inside a column' => ['igsn;name;"size, unit"', 'semicolons'],
        'tabs' => ["igsn\ttitle\tname", 'tabs'],
    ]);

    it('reports missing columns when the separator is correct or there is only one column', function (string $header) {
        $result = $this->parser->parse($header."\n10.58052/IGSN.1234|Test Title");

        expect($result['errors'])->toBe([['row' => 1, 'message' => 'Missing required columns: name']]);
    })->with([
        'pipes with commas inside a column' => ['igsn|size, unit, type'],
        'a single column' => ['igsn'],
    ]);
});

describe('CSV Data Parsing', function () {
    it('parses a simple CSV row', function () {
        $csv = <<<'CSV'
igsn|title|name
10.58052/IGSN.1234|Test Title|Sample Name
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'])->toHaveCount(1)
            ->and($result['rows'][0]['igsn'])->toBe('10.58052/IGSN.1234')
            ->and($result['rows'][0]['title'])->toBe('Test Title')
            ->and($result['rows'][0]['name'])->toBe('Sample Name');
    });

    it('parses multiple rows', function () {
        $csv = <<<'CSV'
igsn|title|name
10.58052/IGSN.1234|Title 1|Name 1
10.58052/IGSN.5678|Title 2|Name 2
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'])->toHaveCount(2);
    });

    it('skips blank CSV rows and retains both data rows', function () {
        $csv = <<<'CSV'
igsn|title|name
10.58052/IGSN.1234|Title 1|Name 1

10.58052/IGSN.5678|Title 2|Name 2
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'])->toHaveCount(2);
    });

    it('tracks row numbers', function () {
        $csv = <<<'CSV'
igsn|title|name
10.58052/IGSN.1234|Title 1|Name 1
10.58052/IGSN.5678|Title 2|Name 2
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_row_number'])->toBe(2)
            ->and($result['rows'][1]['_row_number'])->toBe(3);
    });
});

describe('IGSN Controlled Vocabularies', function () {
    it('normalizes known ODM2 material identifiers', function (string $uri, string $material) {
        $result = $this->parser->parse("igsn|name|material\nODM2.TEST|Sample|{$uri}");

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'][0]['material'])->toBe($material)
            ->and($result['rows'][0]['_datacite_csv_metadata']['subjects'])->toBe([
                ['subject' => $material, 'lang' => 'en', 'valueUri' => $uri],
            ]);
    })->with([
        ['http://vocabulary.odm2.org/medium/soil/', 'Soil'],
        ['https://vocabulary.odm2.org/medium/soil/', 'Soil'],
        ['http://vocabulary.odm2.org/medium/vegetation/', 'Biology'],
        ['https://vocabulary.odm2.org/medium/vegetation/', 'Biology'],
    ]);

    it('reports an unknown ODM2 material on the affected row', function () {
        $uri = 'http://vocabulary.odm2.org/medium/unmapped/';
        $result = $this->parser->parse("igsn|name|material\nODM2.TEST|Sample|{$uri}");

        expect($result['errors'])->toBe([['row' => 2, 'message' => "Unsupported IGSN material: {$uri}"]]);
    });

    it('keeps the approved project labels available before the WFO sync', function () {
        $result = $this->parser->parse("igsn|name|material|classification\nBIOLOGY.TEST|Sample|Biology|leaf; BETULA I; Betula II; berry; N/A");

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'][0]['classification'])->toBe(['leaf', 'Betula I', 'Betula II', 'Berry']);
    });

    it('canonicalizes material aliases and material-specific classifications', function () {
        $csv = <<<'CSV'
igsn|title|name|material|classification
10.58052/IGSN.1234|Test Title|Sample Name| rock |igneous; Igneous>Volcanic; IGNEOUS
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'])->toHaveCount(1)
            ->and($result['rows'][0]['material'])->toBe('Rock')
            ->and($result['rows'][0]['classification'])->toBe(['Igneous', 'Igneous>Volcanic']);
    });

    it('canonicalizes the legacy not-applicable material label', function () {
        $csv = <<<'CSV'
igsn|title|name|material
10.58052/IGSN.1234|Test Title|Sample Name|Not applicable
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'][0]['material'])->toBe('NotApplicable')
            ->and($result['rows'][0]['_datacite_csv_metadata'])->toBe(['subjects' => []]);
    });

    it('splits material and repeated classification fields while retaining original subject text and order', function (): void {
        $result = $this->parser->parse(<<<'CSV'
igsn|name|classification|material|classification
SYNTH.MULTI|Sample|sedimentary;Igneous>Volcanic;; N/A|Rock; Mineral;Rock;notapplicable| Quartz; NOT APPLICABLE; Quartz
CSV);

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'][0]['material'])->toBeNull()
            ->and($result['rows'][0]['_normalized_classifications'])->toBe([
                ['value' => 'Sedimentary', 'taxon_reference' => null, 'classification_type' => 'rock'],
                ['value' => 'Igneous>Volcanic', 'taxon_reference' => null, 'classification_type' => 'rock'],
                ['value' => 'Quartz', 'taxon_reference' => null, 'classification_type' => 'mineral'],
            ])
            ->and($result['rows'][0]['_datacite_csv_metadata']['subjects'])->toBe([
                ['subject' => 'Rock', 'lang' => 'en'],
                ['subject' => 'Mineral', 'lang' => 'en'],
                ['subject' => 'sedimentary', 'lang' => 'en'],
                ['subject' => 'Igneous>Volcanic', 'lang' => 'en'],
                ['subject' => 'Quartz', 'lang' => 'en'],
            ]);
    });

    it('normalizes hyphens between classification levels while retaining the original subject text', function (string $material): void {
        $result = $this->parser->parse("igsn|name|material|classification\nSYNTH.HYPHEN|Sample|{$material}|Metamorphic-Granulite; Metamorphic>Granulite");

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'][0]['_normalized_classifications'])->toBe([
                ['value' => 'Metamorphic>Granulite', 'taxon_reference' => null, 'classification_type' => 'rock'],
            ])
            ->and(array_column($result['rows'][0]['_datacite_csv_metadata']['subjects'], 'subject'))->toBe([
                ...explode('; ', $material),
                'Metamorphic-Granulite',
                'Metamorphic>Granulite',
            ]);
    })->with([
        'one controlled material' => ['Rock'],
        'two controlled materials' => ['Rock; Mineral'],
    ]);

    it('keeps one canonical material for equivalent tokens and distinct subjects for distinct URIs', function (): void {
        $http = 'http://vocabulary.odm2.org/medium/soil/';
        $https = 'https://vocabulary.odm2.org/medium/soil/';
        $result = $this->parser->parse("igsn|name|material|classification\nSYNTH.SOIL|Sample|{$http}; Soil; {$https}|sand  & clay; 0; 0.0");

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'][0]['material'])->toBe('Soil')
            ->and($result['rows'][0]['classification'])->toBe(['sand & clay', '0', '0.0'])
            ->and($result['rows'][0]['_datacite_csv_metadata']['subjects'])->toBe([
                ['subject' => 'Soil', 'lang' => 'en', 'valueUri' => $http],
                ['subject' => 'Soil', 'lang' => 'en'],
                ['subject' => 'Soil', 'lang' => 'en', 'valueUri' => $https],
                ['subject' => 'sand  & clay', 'lang' => 'en'],
                ['subject' => '0', 'lang' => 'en'],
                ['subject' => '0.0', 'lang' => 'en'],
            ]);
    });

    it('validates every material and classification in a material list', function (string $material, string $classification, string $message): void {
        $result = $this->parser->parse("igsn|name|material|classification\nSYNTH.MULTI|Sample|{$material}|{$classification}");

        expect($result['rows'])->toBeEmpty()->and($result['errors'])->toBe([['row' => 2, 'message' => $message]]);
    })->with([
        'unknown material' => ['Rock; Granite', '', 'Unsupported IGSN material: Granite'],
        'one controlled material' => ['Sediment; Rock', 'Quartz', 'Unsupported IGSN rock classification: Quartz'],
        'two controlled materials' => ['Rock; Mineral', 'bogus term', 'Unsupported IGSN classification for Rock, Mineral: bogus term'],
    ]);

    it('rejects unsupported materials without returning a partially parsed row', function () {
        $csv = <<<'CSV'
igsn|title|name|material
10.58052/IGSN.1234|Test Title|Sample Name|Granite
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'])->toBeEmpty()
            ->and($result['errors'])->toHaveCount(1)
            ->and($result['errors'][0]['row'])->toBe(2)
            ->and($result['errors'][0]['message'])->toBe('Unsupported IGSN material: Granite');
    });

    it('rejects classifications that do not belong to the selected material', function () {
        $csv = <<<'CSV'
igsn|title|name|material|classification
10.58052/IGSN.1234|Test Title|Sample Name|Rock|Quartz
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'])->toBeEmpty()
            ->and($result['errors'])->toHaveCount(1)
            ->and($result['errors'][0]['message'])->toBe('Unsupported IGSN rock classification: Quartz');
    });
});

describe('Multi-Value Field Parsing', function () {
    it('parses semicolon-separated sample_other_names', function () {
        $csv = <<<'CSV'
igsn|title|name|sample_other_names
10.58052/IGSN.1234|Title|Name|Alias 1; Alias 2; Alias 3
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['sample_other_names'])
            ->toBe(['Alias 1', 'Alias 2', 'Alias 3']);
    });

    it('parses comma-separated geological_age', function () {
        $csv = <<<'CSV'
igsn|title|name|geological_age
10.58052/IGSN.1234|Title|Name|Jurassic, Cretaceous
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['geological_age'])
            ->toBe(['Jurassic', 'Cretaceous']);
    });

    it('parses comma-separated geological_unit', function () {
        $csv = <<<'CSV'
igsn|title|name|geological_unit
10.58052/IGSN.1234|Title|Name|Formation A, Formation B
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['geological_unit'])
            ->toBe(['Formation A', 'Formation B']);
    });

    it('handles empty multi-value fields', function () {
        $csv = <<<'CSV'
igsn|title|name|sample_other_names|geological_age
10.58052/IGSN.1234|Title|Name||
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['sample_other_names'])->toBe([])
            ->and($result['rows'][0]['geological_age'])->toBe([]);
    });
});

describe('Size Parsing', function () {
    it('parses multiple semicolon-separated size values with units', function () {
        $csv = <<<'CSV'
igsn|title|name|size|size_unit
10.58052/IGSN.1234|Title|Name|0.9; 146|Drilled Length [m]; Core Diameter [mm]
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_sizes'])
            ->toHaveCount(2);

        // First size entry
        $first = $result['rows'][0]['_sizes'][0];
        expect($first['numeric_value'])->toBe('0.9')
            ->and($first['unit'])->toBe('m')
            ->and($first['type'])->toBe('Drilled Length');

        // Second size entry
        $second = $result['rows'][0]['_sizes'][1];
        expect($second['numeric_value'])->toBe('146')
            ->and($second['unit'])->toBe('mm')
            ->and($second['type'])->toBe('Core Diameter');
    });

    it('parses a single size value with unit', function () {
        $csv = <<<'CSV'
igsn|title|name|size|size_unit
10.58052/IGSN.1234|Title|Name|851.88|Total Cored Length [m]
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_sizes'])
            ->toHaveCount(1);

        $entry = $result['rows'][0]['_sizes'][0];
        expect($entry['numeric_value'])->toBe('851.88')
            ->and($entry['unit'])->toBe('m')
            ->and($entry['type'])->toBe('Total Cored Length');
    });

    it('parses size without unit', function () {
        $csv = <<<'CSV'
igsn|title|name|size
10.58052/IGSN.1234|Title|Name|250
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_sizes'])
            ->toHaveCount(1);

        $entry = $result['rows'][0]['_sizes'][0];
        expect($entry['numeric_value'])->toBe('250')
            ->and($entry['unit'])->toBeNull()
            ->and($entry['type'])->toBeNull();
    });

    it('handles empty size field', function () {
        $csv = <<<'CSV'
igsn|title|name|size|size_unit
10.58052/IGSN.1234|Title|Name||
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_sizes'])->toBeEmpty();
    });

    it('handles size with zero value', function () {
        $csv = <<<'CSV'
igsn|title|name|size|size_unit
10.58052/IGSN.1234|Title|Name|0|core length [m]
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_sizes'])
            ->toHaveCount(1);

        $entry = $result['rows'][0]['_sizes'][0];
        expect($entry['numeric_value'])->toBe('0')
            ->and($entry['unit'])->toBe('m')
            ->and($entry['type'])->toBe('core length');
    });

    it('handles no size column at all', function () {
        $csv = <<<'CSV'
igsn|title|name
10.58052/IGSN.1234|Title|Name
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_sizes'])->toBeEmpty();
    });

    it('parses unit string without brackets as type only', function () {
        $csv = <<<'CSV'
igsn|title|name|size|size_unit
10.58052/IGSN.1234|Title|Name|5|meters
CSV;

        $result = $this->parser->parse($csv);

        $entry = $result['rows'][0]['_sizes'][0];
        expect($entry['numeric_value'])->toBe('5')
            ->and($entry['unit'])->toBeNull()
            ->and($entry['type'])->toBe('meters');
    });

    it('preserves integer values without decimal shift', function () {
        $csv = <<<'CSV'
igsn|title|name|size|size_unit
10.58052/IGSN.1234|Title|Name|562|Drilled Length [m]
CSV;

        $result = $this->parser->parse($csv);

        $entry = $result['rows'][0]['_sizes'][0];
        expect($entry['numeric_value'])->toBe('562')
            ->and($entry['unit'])->toBe('m')
            ->and($entry['type'])->toBe('Drilled Length');
    });

    it('preserves large decimal values from DIVE CSV', function () {
        $csv = <<<'CSV'
igsn|title|name|size|size_unit
10.58052/IGSN.1234|Title|Name|851.88|Total Cored Length [m]
CSV;

        $result = $this->parser->parse($csv);

        $entry = $result['rows'][0]['_sizes'][0];
        expect($entry['numeric_value'])->toBe('851.88')
            ->and($entry['unit'])->toBe('m')
            ->and($entry['type'])->toBe('Total Cored Length');
    });

    it('preserves small decimal values', function () {
        $csv = <<<'CSV'
igsn|title|name|size|size_unit
10.58052/IGSN.1234|Title|Name|57.2|Total Cored Length [m]
CSV;

        $result = $this->parser->parse($csv);

        $entry = $result['rows'][0]['_sizes'][0];
        expect($entry['numeric_value'])->toBe('57.2')
            ->and($entry['unit'])->toBe('m')
            ->and($entry['type'])->toBe('Total Cored Length');
    });

    it('preserves integer zero', function () {
        $csv = <<<'CSV'
igsn|title|name|size|size_unit
10.58052/IGSN.1234|Title|Name|0|Drilled Length [m]
CSV;

        $result = $this->parser->parse($csv);

        $entry = $result['rows'][0]['_sizes'][0];
        expect($entry['numeric_value'])->toBe('0')
            ->and($entry['unit'])->toBe('m')
            ->and($entry['type'])->toBe('Drilled Length');
    });
});

describe('Contributor Parsing', function () {
    it('parses a single contributor', function () {
        $csv = <<<'CSV'
igsn|title|name|contributor|contributorType
10.58052/IGSN.1234|Title|Name|John Doe|ContactPerson
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_contributors'])->toHaveCount(1)
            ->and($result['rows'][0]['_contributors'][0]['name'])->toBe('John Doe')
            ->and($result['rows'][0]['_contributors'][0]['type'])->toBe('ContactPerson');
    });

    it('parses multiple contributors with identifiers', function () {
        $csv = <<<'CSV'
igsn|title|name|contributor|contributorType|identifier|identifierType
10.58052/IGSN.1234|Title|Name|John Doe; Jane Smith|ContactPerson; DataManager|0000-0001-2345-6789; 0000-0002-3456-7890|ORCID; ORCID
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_contributors'])->toHaveCount(2)
            ->and($result['rows'][0]['_contributors'][0]['identifier'])->toBe('https://orcid.org/0000-0001-2345-6789')
            ->and($result['rows'][0]['_contributors'][1]['identifier'])->toBe('https://orcid.org/0000-0002-3456-7890');
    });

    it('handles more contributors than identifiers without misalignment', function () {
        $csv = <<<'CSV'
igsn|title|name|contributor|contributorType|identifier
10.58052/IGSN.1234|Title|Name|Greenwood, Andrew; Hetényi, György; Pistone, Mattia; Ziberna, Luca; Zanetti, Alberto; Giovannelli, Donato; Venier, Marco|ProjectLeader; ProjectLeader; Other; Other; Other; Other; Other|https://orcid.org/0000-0001-9699-561X; https://orcid.org/0000-0001-9036-4761
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $contributors = $result['rows'][0]['_contributors'];
        expect($contributors)->toHaveCount(7)
            ->and($contributors[0]['name'])->toBe('Greenwood, Andrew')
            ->and($contributors[0]['type'])->toBe('ProjectLeader')
            ->and($contributors[0]['identifier'])->toBe('https://orcid.org/0000-0001-9699-561X')
            ->and($contributors[1]['name'])->toBe('Hetényi, György')
            ->and($contributors[1]['type'])->toBe('ProjectLeader')
            ->and($contributors[1]['identifier'])->toBe('https://orcid.org/0000-0001-9036-4761')
            ->and($contributors[2]['name'])->toBe('Pistone, Mattia')
            ->and($contributors[2]['identifier'])->toBeNull()
            ->and($contributors[3]['name'])->toBe('Ziberna, Luca')
            ->and($contributors[3]['identifier'])->toBeNull()
            ->and($contributors[4]['name'])->toBe('Zanetti, Alberto')
            ->and($contributors[4]['identifier'])->toBeNull()
            ->and($contributors[5]['name'])->toBe('Giovannelli, Donato')
            ->and($contributors[5]['identifier'])->toBeNull()
            ->and($contributors[6]['name'])->toBe('Venier, Marco')
            ->and($contributors[6]['identifier'])->toBeNull();
    });

    it('skips empty contributor positions while preserving alignment', function () {
        $csv = <<<'CSV'
igsn|title|name|contributor|contributorType|identifier|identifierType
10.58052/IGSN.1234|Title|Name|John Doe; ; Jane Smith|ContactPerson; ; DataManager|0000-0001-2345-6789; ; 0000-0002-3456-7890|ORCID; ; ORCID
CSV;

        $result = $this->parser->parse($csv);

        $contributors = $result['rows'][0]['_contributors'];
        expect($contributors)->toHaveCount(2)
            ->and($contributors[0]['name'])->toBe('John Doe')
            ->and($contributors[0]['type'])->toBe('ContactPerson')
            ->and($contributors[0]['identifier'])->toBe('https://orcid.org/0000-0001-2345-6789')
            ->and($contributors[1]['name'])->toBe('Jane Smith')
            ->and($contributors[1]['type'])->toBe('DataManager')
            ->and($contributors[1]['identifier'])->toBe('https://orcid.org/0000-0002-3456-7890');
    });
});

describe('Creator (Collector) Parsing', function () {
    it('preserves unstructured collector names without assigning name parts', function (string $collector) {
        $result = $this->parser->parse("igsn|title|name|collector\nSYNTH.TEST|Title|Name|{$collector}");

        expect($result['rows'][0]['_creator']['name'])->toBe($collector)
            ->and($result['rows'][0]['_creator']['familyName'])->toBeNull()
            ->and($result['rows'][0]['_creator']['givenName'])->toBeNull();
    })->with(['Synthetic, Jamie', 'Jamie Synthetic', 'Jamie Lee Synthetic', 'Test Collective', 'Exampleunit']);

    it('parses collector with ORCID and affiliation', function () {
        $csv = <<<'CSV'
igsn|title|name|collector|collector_identifier|collector_affiliation|collector_affiliation_identifier
10.58052/IGSN.1234|Title|Name|Doe, John|0000-0001-2345-6789|GFZ Potsdam|https://ror.org/04z8jg394
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['orcid'])->toBe('https://orcid.org/0000-0001-2345-6789')
            ->and($result['rows'][0]['_creator']['affiliation'])->toBe('GFZ Potsdam')
            ->and($result['rows'][0]['_creator']['ror'])->toBe('https://ror.org/04z8jg394');
    });

    it('parses ORCID from orcid column (real CSV format)', function () {
        $csv = <<<'CSV'
igsn|title|name|collector|orcid|affiliation|ror
10.58052/IGSN.1234|Title|Name|Gabriel, Gerald|0000-0001-9404-882X|Leibniz Institute|https://ror.org/05txczf44
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['orcid'])->toBe('https://orcid.org/0000-0001-9404-882X')
            ->and($result['rows'][0]['_creator']['affiliation'])->toBe('Leibniz Institute')
            ->and($result['rows'][0]['_creator']['ror'])->toBe('https://ror.org/05txczf44');
    });

    it('normalizes ORCID that is already a full URL', function () {
        $csv = <<<'CSV'
igsn|title|name|collector|orcid
10.58052/IGSN.1234|Title|Name|Doe, John|https://orcid.org/0000-0001-2345-6789
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['orcid'])->toBe('https://orcid.org/0000-0001-2345-6789');
    });

    it('returns null for empty collector', function () {
        $csv = <<<'CSV'
igsn|title|name|collector
10.58052/IGSN.1234|Title|Name|
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['familyName'])->toBeNull()
            ->and($result['rows'][0]['_creator']['givenName'])->toBeNull();
    });

    it('parses separate givenName and familyName columns', function () {
        $csv = <<<'CSV'
igsn|title|name|givenName|familyName
10.58052/IGSN.1234|Title|Name|John|Doe
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['givenName'])->toBe('John')
            ->and($result['rows'][0]['_creator']['familyName'])->toBe('Doe');
    });

    it('prefers separate givenName/familyName over collector field', function () {
        $csv = <<<'CSV'
igsn|title|name|collector|givenName|familyName
10.58052/IGSN.1234|Title|Name|Should Be Ignored|Max|Mustermann
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['givenName'])->toBe('Max')
            ->and($result['rows'][0]['_creator']['familyName'])->toBe('Mustermann');
    });

    it('falls back to collector when givenName/familyName are empty', function () {
        $csv = <<<'CSV'
igsn|title|name|collector|givenName|familyName
10.58052/IGSN.1234|Title|Name|Fallback, User||
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['name'])->toBe('Fallback, User')
            ->and($result['rows'][0]['_creator']['familyName'])->toBeNull()
            ->and($result['rows'][0]['_creator']['givenName'])->toBeNull();
    });

    it('handles only givenName without familyName', function () {
        $csv = <<<'CSV'
igsn|title|name|givenName|familyName
10.58052/IGSN.1234|Title|Name|Madonna|
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['givenName'])->toBe('Madonna')
            ->and($result['rows'][0]['_creator']['familyName'])->toBeNull();
    });

    it('handles only familyName without givenName', function () {
        $csv = <<<'CSV'
igsn|title|name|givenName|familyName
10.58052/IGSN.1234|Title|Name||Darwin
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['givenName'])->toBeNull()
            ->and($result['rows'][0]['_creator']['familyName'])->toBe('Darwin');
    });

    it('combines givenName/familyName with ORCID and affiliation', function () {
        $csv = <<<'CSV'
igsn|title|name|givenName|familyName|orcid|affiliation|ror
10.58052/IGSN.1234|Title|Name|Max|Mustermann|0000-0002-1234-5678|GFZ Potsdam|https://ror.org/04z8jg394
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_creator']['givenName'])->toBe('Max')
            ->and($result['rows'][0]['_creator']['familyName'])->toBe('Mustermann')
            ->and($result['rows'][0]['_creator']['orcid'])->toBe('https://orcid.org/0000-0002-1234-5678')
            ->and($result['rows'][0]['_creator']['affiliation'])->toBe('GFZ Potsdam')
            ->and($result['rows'][0]['_creator']['ror'])->toBe('https://ror.org/04z8jg394');
    });
});

describe('GeoLocation Parsing', function () {
    it('parses latitude, longitude and elevation', function () {
        $csv = <<<'CSV'
igsn|title|name|latitude|longitude|elevation|elevationUnit
10.58052/IGSN.1234|Title|Name|52.5200|13.4050|50.5|m
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_geo_location']['latitude'])->toBe(52.52)
            ->and($result['rows'][0]['_geo_location']['longitude'])->toBe(13.405)
            ->and($result['rows'][0]['_geo_location']['elevation'])->toBe(50.5)
            ->and($result['rows'][0]['_geo_location']['elevationUnit'])->toBe('m');
    });

    it('parses locality/location_name as place', function () {
        $csv = <<<'CSV'
igsn|title|name|locality
10.58052/IGSN.1234|Title|Name|Berlin, Germany
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_geo_location']['place'])->toBe('Berlin, Germany');
    });

    it('uses primary_location_name as fallback when locality is missing', function () {
        $csv = <<<'CSV'
igsn|title|name|primary_location_name
10.58052/IGSN.1234|Title|Name|Munich Research Site
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_geo_location']['place'])->toBe('Munich Research Site');
    });

    it('prefers locality over primary_location_name when both present', function () {
        $csv = <<<'CSV'
igsn|title|name|locality|primary_location_name
10.58052/IGSN.1234|Title|Name|Berlin|Munich Research Site
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_geo_location']['place'])->toBe('Berlin');
    });

    it('combines locality, city, province, country into place', function () {
        $csv = <<<'CSV'
igsn|title|name|locality|city|province|country
10.58052/IGSN.1234|Title|Name|Winterstettenstadt|Biberach|Baden-Württemberg|Germany
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_geo_location']['place'])
            ->toBe('Winterstettenstadt, Biberach, Baden-Württemberg, Germany');
    });

    it('joins the site and country when city and province are missing', function () {
        $csv = <<<'CSV'
igsn|title|name|locality|country
10.58052/IGSN.1234|Title|Name|Research Station|Antarctica
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_geo_location']['place'])->toBe('Research Station, Antarctica');
    });

    it('parses elevation with snake_case unit column', function () {
        $csv = <<<'CSV'
igsn|title|name|latitude|longitude|elevation|elevation_unit
10.58052/IGSN.1234|Title|Name|52.5200|13.4050|100.0|meters
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_geo_location']['elevation'])->toBe(100.0)
            ->and($result['rows'][0]['_geo_location']['elevationUnit'])->toBe('meters');
    });

    it('returns null for missing geo location data', function () {
        $csv = <<<'CSV'
igsn|title|name
10.58052/IGSN.1234|Title|Name
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_geo_location']['latitude'])->toBeNull()
            ->and($result['rows'][0]['_geo_location']['longitude'])->toBeNull()
            ->and($result['rows'][0]['_geo_location']['elevation'])->toBeNull()
            ->and($result['rows'][0]['_geo_location']['place'])->toBeNull();
    });

    it('parses negative coordinates', function () {
        $csv = <<<'CSV'
igsn|title|name|latitude|longitude
10.58052/IGSN.1234|Title|Name|-33.8688|151.2093
CSV;

        $result = $this->parser->parse($csv);

        // Sydney coordinates
        expect($result['rows'][0]['_geo_location']['latitude'])->toBe(-33.8688)
            ->and($result['rows'][0]['_geo_location']['longitude'])->toBe(151.2093);
    });

    it('keeps location_description separate from the place name', function () {
        $csv = <<<'CSV'
igsn|title|name|location_description
SYNTH.GEO|Synthetic site sample|Specimen Delta|Reference trench profile
CSV;

        $result = $this->parser->parse($csv);

        $location = $result['rows'][0]['_geo_location'];
        expect($location['place'])->toBeNull()
            ->and($location['locationDescription'])->toBe('Reference trench profile');
    });
});

describe('Related Identifiers Parsing', function () {
    it('parses a single related identifier', function () {
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype
10.58052/IGSN.1234|Title|Name|10.1234/test|DOI|IsDerivedFrom
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_related_identifiers'])->toHaveCount(1)
            ->and($result['rows'][0]['_related_identifiers'][0]['identifier'])->toBe('10.1234/test')
            ->and($result['rows'][0]['_related_identifiers'][0]['type'])->toBe('DOI')
            ->and($result['rows'][0]['_related_identifiers'][0]['relationType'])->toBe('IsDerivedFrom');
    });

    it('parses multiple related identifiers', function () {
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype
10.58052/IGSN.1234|Title|Name|10.1234/test1; 10.5678/test2|DOI; DOI|IsDerivedFrom; IsPartOf
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_related_identifiers'])->toHaveCount(2);
    });

    it('parses parent_igsn as relatedIdentifier with IsPartOf relation', function () {
        $csv = <<<'CSV'
igsn|title|name|parent_igsn
10.58052/IGSN.CHILD|Child Sample|Child Name|10.58052/IGSN.PARENT
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_related_identifiers'])->toHaveCount(1)
            ->and($result['rows'][0]['_related_identifiers'][0]['identifier'])->toBe('10.58052/IGSN.PARENT')
            ->and($result['rows'][0]['_related_identifiers'][0]['type'])->toBe('IGSN')
            ->and($result['rows'][0]['_related_identifiers'][0]['relationType'])->toBe('IsPartOf');
    });

    it('includes parent_igsn with other relatedIdentifiers', function () {
        $csv = <<<'CSV'
igsn|title|name|parent_igsn|relatedIdentifier|relatedIdentifierType|relationtype
10.58052/IGSN.CHILD|Child Sample|Child Name|10.58052/IGSN.PARENT|10.1234/paper|DOI|IsCitedBy
CSV;

        $result = $this->parser->parse($csv);

        // parent_igsn should be first, then other relatedIdentifiers
        expect($result['rows'][0]['_related_identifiers'])->toHaveCount(2)
            ->and($result['rows'][0]['_related_identifiers'][0]['identifier'])->toBe('10.58052/IGSN.PARENT')
            ->and($result['rows'][0]['_related_identifiers'][0]['type'])->toBe('IGSN')
            ->and($result['rows'][0]['_related_identifiers'][0]['relationType'])->toBe('IsPartOf')
            ->and($result['rows'][0]['_related_identifiers'][1]['identifier'])->toBe('10.1234/paper')
            ->and($result['rows'][0]['_related_identifiers'][1]['type'])->toBe('DOI')
            ->and($result['rows'][0]['_related_identifiers'][1]['relationType'])->toBe('IsCitedBy');
    });

    it('ignores empty parent_igsn', function () {
        $csv = <<<'CSV'
igsn|title|name|parent_igsn
10.58052/IGSN.1234|Title|Name|
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_related_identifiers'])->toBeEmpty();
    });
});

describe('Funding References Parsing', function () {
    it('parses funder name and identifier', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
10.58052/IGSN.1234|Title|Name|DFG|http://dx.doi.org/10.13039/501100001659
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_funding_references'])->toHaveCount(1)
            ->and($result['rows'][0]['_funding_references'][0]['name'])->toBe('DFG')
            ->and($result['rows'][0]['_funding_references'][0]['identifier'])->toBe('http://dx.doi.org/10.13039/501100001659');
    });

    it('parses multiple funders', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
10.58052/IGSN.1234|Title|Name|DFG; EU|http://id1; http://id2
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_funding_references'])->toHaveCount(2);
    });

    it('detects ROR type from funderIdentifier', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
10.58052/IGSN.1234|Test Sample|Sample A|Deutsche Forschungsgemeinschaft|https://ror.org/018mejw64
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'])->toHaveCount(1)
            ->and($result['rows'][0]['_funding_references'])->toHaveCount(1)
            ->and($result['rows'][0]['_funding_references'][0]['identifierType'])->toBe('ROR');
    });

    it('detects Crossref Funder ID type', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
10.58052/IGSN.1234|Test Sample|Sample A|European Commission|https://doi.org/10.13039/501100000780
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_funding_references'][0]['identifierType'])->toBe('Crossref Funder ID');
    });

    it('detects ISNI type from formatted string', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
10.58052/IGSN.1234|Test Sample|Sample A|Some Funder|0000 0001 2162 673X
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_funding_references'][0]['identifierType'])->toBe('ISNI');
    });

    it('detects GRID type', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
10.58052/IGSN.1234|Test Sample|Sample A|Some Funder|https://www.grid.ac/institutes/grid.123456.7
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_funding_references'][0]['identifierType'])->toBe('GRID');
    });

    it('returns null identifierType when no funderIdentifier', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
10.58052/IGSN.1234|Test Sample|Sample A|Some Funder|
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_funding_references'][0]['identifier'])->toBeNull()
            ->and($result['rows'][0]['_funding_references'][0]['identifierType'])->toBeNull();
    });

    it('returns Other for unknown identifier format', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
10.58052/IGSN.1234|Test Sample|Sample A|Some Funder|CUSTOM-ID-12345
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_funding_references'][0]['identifierType'])->toBe('Other');
    });
});

describe('Collection Date Parsing', function () {
    it('parses start and end dates in full date format (YYYY-MM-DD)', function () {
        $dates = $this->parser->parseCollectionDates('2024-01-15', '2024-02-20');

        expect($dates['start'])->toBe('2024-01-15')
            ->and($dates['end'])->toBe('2024-02-20');
    });

    it('parses year-month format (YYYY-MM)', function () {
        $dates = $this->parser->parseCollectionDates('2024-03', '2024-06');

        expect($dates['start'])->toBe('2024-03')
            ->and($dates['end'])->toBe('2024-06');
    });

    it('handles date with only year (YYYY)', function () {
        $dates = $this->parser->parseCollectionDates('2024', '');

        expect($dates['start'])->toBe('2024')
            ->and($dates['end'])->toBeNull();
    });

    it('handles year-only format for both start and end dates', function () {
        $dates = $this->parser->parseCollectionDates('2020', '2024');

        expect($dates['start'])->toBe('2020')
            ->and($dates['end'])->toBe('2024');
    });

    it('handles only end date without start date', function () {
        $dates = $this->parser->parseCollectionDates('', '2024-12-31');

        expect($dates['start'])->toBeNull()
            ->and($dates['end'])->toBe('2024-12-31');
    });

    it('returns null for empty dates', function () {
        $dates = $this->parser->parseCollectionDates('', '');

        expect($dates['start'])->toBeNull()
            ->and($dates['end'])->toBeNull();
    });

    it('normalizes alternative date formats to ISO format', function () {
        // Some CSV files might use different date formats
        $dates = $this->parser->parseCollectionDates('January 15, 2024', '');

        expect($dates['start'])->toBe('2024-01-15');
    });

    it('handles whitespace around dates', function () {
        $dates = $this->parser->parseCollectionDates('  2024-01-15  ', '  2024-02-20  ');

        expect($dates['start'])->toBe('2024-01-15')
            ->and($dates['end'])->toBe('2024-02-20');
    });

    it('handles mixed precision dates (year start, full date end)', function () {
        $dates = $this->parser->parseCollectionDates('2024', '2024-06-30');

        expect($dates['start'])->toBe('2024')
            ->and($dates['end'])->toBe('2024-06-30');
    });
});

describe('ISO 8601 Datetime Parsing', function () {
    it('preserves datetime with timezone offset', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35+01:00', '');

        expect($dates['start'])->toBe('2022-10-06T09:35+01:00')
            ->and($dates['end'])->toBeNull();
    });

    it('preserves datetime with seconds and timezone', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35:00+01:00', '');

        expect($dates['start'])->toBe('2022-10-06T09:35:00+01:00');
    });

    it('preserves datetime with fractional seconds and timezone', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35:00.000+01:00', '');

        expect($dates['start'])->toBe('2022-10-06T09:35:00.000+01:00');
    });

    it('preserves datetime with Z (UTC) timezone', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35Z', '');

        expect($dates['start'])->toBe('2022-10-06T09:35Z');
    });

    it('preserves datetime with negative timezone offset', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T14:30-05:00', '');

        expect($dates['start'])->toBe('2022-10-06T14:30-05:00');
    });

    it('preserves datetime without timezone (no fallback)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('preserves datetime for both start and end dates', function () {
        $dates = $this->parser->parseCollectionDates(
            '2022-10-06T09:35+01:00',
            '2022-10-07T16:45+01:00'
        );

        expect($dates['start'])->toBe('2022-10-06T09:35+01:00')
            ->and($dates['end'])->toBe('2022-10-07T16:45+01:00');
    });

    it('applies timezone fallback when datetime has no timezone', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC+1');

        expect($dates['start'])->toBe('2022-10-06T09:35+01:00');
    });

    it('applies UTC fallback as Z', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC');

        expect($dates['start'])->toBe('2022-10-06T09:35Z');
    });

    it('applies negative timezone fallback', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC-5');

        expect($dates['start'])->toBe('2022-10-06T09:35-05:00');
    });

    it('applies double-digit timezone fallback', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC+10');

        expect($dates['start'])->toBe('2022-10-06T09:35+10:00');
    });

    it('does not apply timezone fallback when datetime already has timezone', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35+01:00', '', 'UTC+5');

        expect($dates['start'])->toBe('2022-10-06T09:35+01:00');
    });

    it('does not apply timezone fallback to date-only values', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06', '', 'UTC+1');

        expect($dates['start'])->toBe('2022-10-06');
    });

    it('does not apply timezone fallback to year-only values', function () {
        $dates = $this->parser->parseCollectionDates('2022', '', 'UTC+1');

        expect($dates['start'])->toBe('2022');
    });

    it('ignores unparseable timezone fallback', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'invalid');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('applies ISO offset fallback directly', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', '+05:30');

        expect($dates['start'])->toBe('2022-10-06T09:35+05:30');
    });

    it('applies timezone with half-hour offset', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC+5:30');

        expect($dates['start'])->toBe('2022-10-06T09:35+05:30');
    });

    it('rejects out-of-range timezone hours (UTC+99)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC+99');

        // Should not apply invalid timezone — return datetime without offset
        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('rejects out-of-range timezone hours (UTC+15)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC+15');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('accepts maximum valid timezone (UTC+14)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC+14');

        expect($dates['start'])->toBe('2022-10-06T09:35+14:00');
    });

    it('rejects invalid minutes in timezone (UTC+5:99)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC+5:99');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('rejects negative timezone out of range (UTC-13)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC-13');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('rejects negative timezone out of range (UTC-14)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC-14');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('accepts maximum valid negative timezone (UTC-12)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC-12');

        expect($dates['start'])->toBe('2022-10-06T09:35-12:00');
    });

    it('rejects minutes at positive boundary (UTC+14:30)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC+14:30');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('rejects minutes at negative boundary (UTC-12:30)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', 'UTC-12:30');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('rejects direct ISO offset at positive boundary (+14:30)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', '+14:30');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('rejects direct ISO offset at negative boundary (-12:30)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', '-12:30');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('rejects direct ISO offset out of negative range (-13:00)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', '-13:00');

        expect($dates['start'])->toBe('2022-10-06T09:35');
    });

    it('accepts direct ISO offset at valid boundary (+14:00)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', '+14:00');

        expect($dates['start'])->toBe('2022-10-06T09:35+14:00');
    });

    it('accepts direct ISO offset at valid negative boundary (-12:00)', function () {
        $dates = $this->parser->parseCollectionDates('2022-10-06T09:35', '', '-12:00');

        expect($dates['start'])->toBe('2022-10-06T09:35-12:00');
    });
});

describe('Duplicate Column Headers', function () {
    it('merges duplicate relatedIdentifier columns into combined values', function () {
        $csv = <<<'CSV'
igsn|title|name|parent_igsn|relatedIdentifier|relatedIdentifierType|relationtype|relatedIdentifier|relatedIdentifierType|relationtype
ICDP5071EC01001|Test Core|Core Sample|ICDP5071EH30001|https://doi.org/10.5880/ICDP.5071.001|DOI|IsCitedBy|https://doi.org/10.48440/ICDP.5071.002|DOI|IsCitedBy
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'])->toHaveCount(1);

        $relatedIds = $result['rows'][0]['_related_identifiers'];

        // parent_igsn + two DOIs from duplicate columns = 3 related identifiers
        expect($relatedIds)->toHaveCount(3)
            ->and($relatedIds[0]['identifier'])->toBe('ICDP5071EH30001')
            ->and($relatedIds[0]['type'])->toBe('IGSN')
            ->and($relatedIds[0]['relationType'])->toBe('IsPartOf')
            ->and($relatedIds[1]['identifier'])->toBe('https://doi.org/10.5880/ICDP.5071.001')
            ->and($relatedIds[1]['type'])->toBe('DOI')
            ->and($relatedIds[1]['relationType'])->toBe('IsCitedBy')
            ->and($relatedIds[2]['identifier'])->toBe('https://doi.org/10.48440/ICDP.5071.002')
            ->and($relatedIds[2]['type'])->toBe('DOI')
            ->and($relatedIds[2]['relationType'])->toBe('IsCitedBy');
    });

    it('handles duplicate columns where first column is empty', function () {
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype|relatedIdentifier|relatedIdentifierType|relationtype
ICDP5071EC01001|Test Core|Core Sample|||IsCitedBy|https://doi.org/10.48440/ICDP.5071.002|DOI|IsCitedBy
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $relatedIds = $result['rows'][0]['_related_identifiers'];
        expect($relatedIds)->toHaveCount(1)
            ->and($relatedIds[0]['identifier'])->toBe('https://doi.org/10.48440/ICDP.5071.002')
            ->and($relatedIds[0]['type'])->toBe('DOI');
    });

    it('handles duplicate columns where second column is empty', function () {
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype|relatedIdentifier|relatedIdentifierType|relationtype
ICDP5071EC01001|Test Core|Core Sample|https://doi.org/10.5880/ICDP.5071.001|DOI|IsCitedBy|||
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $relatedIds = $result['rows'][0]['_related_identifiers'];
        expect($relatedIds)->toHaveCount(1)
            ->and($relatedIds[0]['identifier'])->toBe('https://doi.org/10.5880/ICDP.5071.001')
            ->and($relatedIds[0]['type'])->toBe('DOI')
            ->and($relatedIds[0]['relationType'])->toBe('IsCitedBy');
    });

    it('handles three duplicate relatedIdentifier columns', function () {
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype|relatedIdentifier|relatedIdentifierType|relationtype|relatedIdentifier|relatedIdentifierType|relationtype
ICDP5071EC01001|Test|Sample|https://doi.org/10.1|DOI|IsCitedBy|https://doi.org/10.2|DOI|IsReferencedBy|https://doi.org/10.3|DOI|IsPartOf
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $relatedIds = $result['rows'][0]['_related_identifiers'];
        expect($relatedIds)->toHaveCount(3)
            ->and($relatedIds[0]['identifier'])->toBe('https://doi.org/10.1')
            ->and($relatedIds[0]['relationType'])->toBe('IsCitedBy')
            ->and($relatedIds[1]['identifier'])->toBe('https://doi.org/10.2')
            ->and($relatedIds[1]['relationType'])->toBe('IsReferencedBy')
            ->and($relatedIds[2]['identifier'])->toBe('https://doi.org/10.3')
            ->and($relatedIds[2]['relationType'])->toBe('IsPartOf');
    });

    it('merges duplicate funderName columns', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier|funderName|funderIdentifier
ICDP5071EC01001|Test|Sample|DFG|https://doi.org/10.13039/501100001659|EU|https://doi.org/10.13039/501100000780
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $funders = $result['rows'][0]['_funding_references'];
        expect($funders)->toHaveCount(2)
            ->and($funders[0]['name'])->toBe('DFG')
            ->and($funders[0]['identifier'])->toBe('https://doi.org/10.13039/501100001659')
            ->and($funders[1]['name'])->toBe('EU')
            ->and($funders[1]['identifier'])->toBe('https://doi.org/10.13039/501100000780');
    });
});

describe('Positional Alignment with Empty Values', function () {
    it('preserves positional alignment when first funderIdentifier is empty', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
ICDP5071EC01001|Test|Sample|ICDP; Swiss NSF; FWF; DFG| ; https://doi.org/10.13039/501100001711; https://doi.org/10.13039/501100002428; https://doi.org/10.13039/501100001659
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $funders = $result['rows'][0]['_funding_references'];
        expect($funders)->toHaveCount(4)
            // First funder: no identifier (was empty/space)
            ->and($funders[0]['name'])->toBe('ICDP')
            ->and($funders[0]['identifier'])->toBeNull()
            ->and($funders[0]['identifierType'])->toBeNull()
            // Second funder: correctly aligned
            ->and($funders[1]['name'])->toBe('Swiss NSF')
            ->and($funders[1]['identifier'])->toBe('https://doi.org/10.13039/501100001711')
            ->and($funders[1]['identifierType'])->toBe('Crossref Funder ID')
            // Third funder: correctly aligned
            ->and($funders[2]['name'])->toBe('FWF')
            ->and($funders[2]['identifier'])->toBe('https://doi.org/10.13039/501100002428')
            ->and($funders[2]['identifierType'])->toBe('Crossref Funder ID')
            // Fourth funder: correctly aligned
            ->and($funders[3]['name'])->toBe('DFG')
            ->and($funders[3]['identifier'])->toBe('https://doi.org/10.13039/501100001659')
            ->and($funders[3]['identifierType'])->toBe('Crossref Funder ID');
    });

    it('preserves positional alignment when last funderIdentifier is empty', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
ICDP5071EC01001|Test|Sample|ICDP; DFG|https://doi.org/10.13039/501100001659;
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $funders = $result['rows'][0]['_funding_references'];
        expect($funders)->toHaveCount(2)
            ->and($funders[0]['name'])->toBe('ICDP')
            ->and($funders[0]['identifier'])->toBe('https://doi.org/10.13039/501100001659')
            ->and($funders[1]['name'])->toBe('DFG')
            ->and($funders[1]['identifier'])->toBeNull();
    });

    it('preserves positional alignment when middle funderIdentifier is empty', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
ICDP5071EC01001|Test|Sample|A; B; C|https://doi.org/10.1; ; https://doi.org/10.3
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $funders = $result['rows'][0]['_funding_references'];
        expect($funders)->toHaveCount(3)
            ->and($funders[0]['name'])->toBe('A')
            ->and($funders[0]['identifier'])->toBe('https://doi.org/10.1')
            ->and($funders[1]['name'])->toBe('B')
            ->and($funders[1]['identifier'])->toBeNull()
            ->and($funders[2]['name'])->toBe('C')
            ->and($funders[2]['identifier'])->toBe('https://doi.org/10.3');
    });

    it('preserves positional alignment for contributor types with gaps', function () {
        $csv = <<<'CSV'
igsn|title|name|contributor|contributorType|identifier|identifierType
10.58052/IGSN.1234|Title|Name|John Doe; Jane Smith|ContactPerson; DataManager| ; 0000-0002-3456-7890| ; ORCID
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $contributors = $result['rows'][0]['_contributors'];
        expect($contributors)->toHaveCount(2)
            ->and($contributors[0]['name'])->toBe('John Doe')
            ->and($contributors[0]['type'])->toBe('ContactPerson')
            ->and($contributors[0]['identifier'])->toBeNull()
            ->and($contributors[0]['identifierType'])->toBeEmpty()
            ->and($contributors[1]['name'])->toBe('Jane Smith')
            ->and($contributors[1]['type'])->toBe('DataManager')
            ->and($contributors[1]['identifier'])->toBe('https://orcid.org/0000-0002-3456-7890')
            ->and($contributors[1]['identifierType'])->toBe('ORCID');
    });

    it('keeps each related identifier paired with its CSV type', function () {
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype
10.58052/IGSN.1234|Title|Name|10.1234/test1; 10.5678/test2|DOI; IGSN|IsCitedBy; IsPartOf
CSV;

        $result = $this->parser->parse($csv);

        expect($result['rows'][0]['_related_identifiers'])->toHaveCount(2)
            ->and($result['rows'][0]['_related_identifiers'][0]['type'])->toBe('DOI')
            ->and($result['rows'][0]['_related_identifiers'][0]['relationType'])->toBe('IsCitedBy')
            ->and($result['rows'][0]['_related_identifiers'][1]['type'])->toBe('IGSN')
            ->and($result['rows'][0]['_related_identifiers'][1]['relationType'])->toBe('IsPartOf');
    });

    it('skips empty relatedIdentifier positions while preserving valid ones', function () {
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype
10.58052/IGSN.1234|Title|Name| ; 10.5678/test2; ; 10.9999/test4|DOI; IGSN; DOI; DOI|IsCitedBy; IsPartOf; IsDerivedFrom; References
CSV;

        $result = $this->parser->parse($csv);

        // Only non-empty identifiers should be returned (positions 1 and 3)
        $relatedIds = $result['rows'][0]['_related_identifiers'];
        expect($relatedIds)->toHaveCount(2)
            ->and($relatedIds[0]['identifier'])->toBe('10.5678/test2')
            ->and($relatedIds[1]['identifier'])->toBe('10.9999/test4');
    });

    it('keeps later funder identifiers aligned when the first identifier is blank', function () {
        // Exact reproduction: 4 funders, first has no identifier (space before semicolon)
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
ICDP5071EC0100|ICDP Core|Core Sample|ICDP International Continental Scientific Drilling Program; Swiss National Science Foundation; FWF Der Wissenschaftsfonds; DFG German Research Foundation| ; https://doi.org/10.13039/501100001711; https://doi.org/10.13039/501100002428; https://doi.org/10.13039/501100001659
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $funders = $result['rows'][0]['_funding_references'];
        expect($funders)->toHaveCount(4)
            // ICDP: no identifier
            ->and($funders[0]['name'])->toBe('ICDP International Continental Scientific Drilling Program')
            ->and($funders[0]['identifier'])->toBeNull()
            // Swiss NSF: correct identifier (NOT shifted from DFG)
            ->and($funders[1]['name'])->toBe('Swiss National Science Foundation')
            ->and($funders[1]['identifier'])->toBe('https://doi.org/10.13039/501100001711')
            // FWF: correct identifier (NOT shifted)
            ->and($funders[2]['name'])->toBe('FWF Der Wissenschaftsfonds')
            ->and($funders[2]['identifier'])->toBe('https://doi.org/10.13039/501100002428')
            // DFG: correct identifier (NOT missing)
            ->and($funders[3]['name'])->toBe('DFG German Research Foundation')
            ->and($funders[3]['identifier'])->toBe('https://doi.org/10.13039/501100001659');
    });
});

describe('Combined Duplicate Columns and Positional Alignment', function () {
    it('handles duplicate columns with empty positional values simultaneously', function () {
        // Duplicate relatedIdentifier columns + empty funderIdentifier positions
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype|relatedIdentifier|relatedIdentifierType|relationtype|funderName|funderIdentifier
ICDP5071EC01001|Test|Sample|https://doi.org/10.5880/ICDP.5071.001|DOI|IsCitedBy|https://doi.org/10.48440/ICDP.5071.002|DOI|IsCitedBy|ICDP; DFG| ; https://doi.org/10.13039/501100001659
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        // Two related identifiers from duplicate columns
        $relatedIds = $result['rows'][0]['_related_identifiers'];
        expect($relatedIds)->toHaveCount(2)
            ->and($relatedIds[0]['identifier'])->toBe('https://doi.org/10.5880/ICDP.5071.001')
            ->and($relatedIds[1]['identifier'])->toBe('https://doi.org/10.48440/ICDP.5071.002');

        // Funders with positional alignment preserved
        $funders = $result['rows'][0]['_funding_references'];
        expect($funders)->toHaveCount(2)
            ->and($funders[0]['name'])->toBe('ICDP')
            ->and($funders[0]['identifier'])->toBeNull()
            ->and($funders[1]['name'])->toBe('DFG')
            ->and($funders[1]['identifier'])->toBe('https://doi.org/10.13039/501100001659');
    });

    it('imports the parent IGSN and both cited DOIs in column order', function () {
        // Exact reproduction from issue: parent_igsn + two separate relatedIdentifier columns for DOIs
        $csv = <<<'CSV'
igsn|title|name|parent_igsn|relatedIdentifier|relatedIdentifierType|relationtype|relatedIdentifier|relatedIdentifierType|relationtype
ICDP5071EC01001|Eger Core|Core Sample|ICDP5071EH30001|https://doi.org/10.5880/ICDP.5071.001|DOI|IsCitedBy|https://doi.org/10.48440/ICDP.5071.002|DOI|IsCitedBy
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $relatedIds = $result['rows'][0]['_related_identifiers'];
        // parent_igsn (IsPartOf) + DOI 1 (IsCitedBy) + DOI 2 (IsCitedBy) = 3
        expect($relatedIds)->toHaveCount(3)
            ->and($relatedIds[0]['identifier'])->toBe('ICDP5071EH30001')
            ->and($relatedIds[0]['type'])->toBe('IGSN')
            ->and($relatedIds[0]['relationType'])->toBe('IsPartOf')
            ->and($relatedIds[1]['identifier'])->toBe('https://doi.org/10.5880/ICDP.5071.001')
            ->and($relatedIds[1]['type'])->toBe('DOI')
            ->and($relatedIds[1]['relationType'])->toBe('IsCitedBy')
            ->and($relatedIds[2]['identifier'])->toBe('https://doi.org/10.48440/ICDP.5071.002')
            ->and($relatedIds[2]['type'])->toBe('DOI')
            ->and($relatedIds[2]['relationType'])->toBe('IsCitedBy');
    });

    it('handles multiple rows with duplicate columns consistently', function () {
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype|relatedIdentifier|relatedIdentifierType|relationtype
IGSN001|Title 1|Name 1|https://doi.org/10.1|DOI|IsCitedBy|https://doi.org/10.2|DOI|IsReferencedBy
IGSN002|Title 2|Name 2|https://doi.org/10.3|DOI|IsPartOf||DOI|IsCitedBy
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty()
            ->and($result['rows'])->toHaveCount(2);

        // Row 1: both columns have values
        $row1Ids = $result['rows'][0]['_related_identifiers'];
        expect($row1Ids)->toHaveCount(2)
            ->and($row1Ids[0]['identifier'])->toBe('https://doi.org/10.1')
            ->and($row1Ids[1]['identifier'])->toBe('https://doi.org/10.2');

        // Row 2: second column is empty
        $row2Ids = $result['rows'][1]['_related_identifiers'];
        expect($row2Ids)->toHaveCount(1)
            ->and($row2Ids[0]['identifier'])->toBe('https://doi.org/10.3');
    });

    it('handles semicolon values within duplicate columns combined with positional gaps', function () {
        // First relatedIdentifier column has TWO values, second column has ONE value
        $csv = <<<'CSV'
igsn|title|name|relatedIdentifier|relatedIdentifierType|relationtype|relatedIdentifier|relatedIdentifierType|relationtype
IGSN001|Title|Name|https://doi.org/10.1; https://doi.org/10.2|DOI; DOI|IsCitedBy; IsPartOf|https://doi.org/10.3|DOI|References
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $relatedIds = $result['rows'][0]['_related_identifiers'];
        // 2 from first column + 1 from second column = 3
        expect($relatedIds)->toHaveCount(3)
            ->and($relatedIds[0]['identifier'])->toBe('https://doi.org/10.1')
            ->and($relatedIds[1]['identifier'])->toBe('https://doi.org/10.2')
            ->and($relatedIds[2]['identifier'])->toBe('https://doi.org/10.3');
    });

    it('handles all funders having empty identifiers', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
IGSN001|Title|Name|Funder A; Funder B; Funder C| ; ;
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $funders = $result['rows'][0]['_funding_references'];
        expect($funders)->toHaveCount(3)
            ->and($funders[0]['name'])->toBe('Funder A')
            ->and($funders[0]['identifier'])->toBeNull()
            ->and($funders[0]['identifierType'])->toBeNull()
            ->and($funders[1]['name'])->toBe('Funder B')
            ->and($funders[1]['identifier'])->toBeNull()
            ->and($funders[2]['name'])->toBe('Funder C')
            ->and($funders[2]['identifier'])->toBeNull();
    });

    it('ignores surplus funder identifiers without adding unnamed funders', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
IGSN001|Title|Name|DFG|https://doi.org/10.13039/501100001659; https://doi.org/10.13039/extra
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        // Only one funder name, so only one funding reference
        $funders = $result['rows'][0]['_funding_references'];
        expect($funders)->toHaveCount(1)
            ->and($funders[0]['name'])->toBe('DFG')
            ->and($funders[0]['identifier'])->toBe('https://doi.org/10.13039/501100001659');
    });

    it('keeps all funder names when fewer identifiers are supplied', function () {
        $csv = <<<'CSV'
igsn|title|name|funderName|funderIdentifier
IGSN001|Title|Name|DFG; EU; NSF|https://doi.org/10.13039/501100001659
CSV;

        $result = $this->parser->parse($csv);

        expect($result['errors'])->toBeEmpty();

        $funders = $result['rows'][0]['_funding_references'];
        expect($funders)->toHaveCount(3)
            ->and($funders[0]['name'])->toBe('DFG')
            ->and($funders[0]['identifier'])->toBe('https://doi.org/10.13039/501100001659')
            ->and($funders[1]['name'])->toBe('EU')
            ->and($funders[1]['identifier'])->toBeNull()
            ->and($funders[2]['name'])->toBe('NSF')
            ->and($funders[2]['identifier'])->toBeNull();
    });

    it('handles contributor with more names than types uses default type', function () {
        $csv = <<<'CSV'
igsn|title|name|contributor|contributorType
IGSN001|Title|Name|Alice; Bob; Charlie|ContactPerson
CSV;

        $result = $this->parser->parse($csv);

        $contributors = $result['rows'][0]['_contributors'];
        expect($contributors)->toHaveCount(3)
            ->and($contributors[0]['type'])->toBe('ContactPerson')
            ->and($contributors[1]['type'])->toBe('Other')
            ->and($contributors[2]['type'])->toBe('Other');
    });

    it('handles contributor with empty identifier in middle position', function () {
        $csv = <<<'CSV'
igsn|title|name|contributor|contributorType|identifier|identifierType
IGSN001|Title|Name|Alice; Bob; Charlie|ContactPerson; DataManager; Other|0000-0001-1111-1111; ; 0000-0003-3333-3333|ORCID; ; ORCID
CSV;

        $result = $this->parser->parse($csv);

        $contributors = $result['rows'][0]['_contributors'];
        expect($contributors)->toHaveCount(3)
            ->and($contributors[0]['name'])->toBe('Alice')
            ->and($contributors[0]['identifier'])->toBe('https://orcid.org/0000-0001-1111-1111')
            ->and($contributors[0]['identifierType'])->toBe('ORCID')
            ->and($contributors[1]['name'])->toBe('Bob')
            ->and($contributors[1]['identifier'])->toBeNull()
            ->and($contributors[1]['identifierType'])->toBeEmpty()
            ->and($contributors[2]['name'])->toBe('Charlie')
            ->and($contributors[2]['identifier'])->toBe('https://orcid.org/0000-0003-3333-3333')
            ->and($contributors[2]['identifierType'])->toBe('ORCID');
    });
});

describe('Value checks', function (): void {
    it('accepts coordinates on their limits and ranges without a reversal', function (string $header, string $values): void {
        $result = $this->parser->parse("igsn|name|{$header}\nTEST|Core|{$values}");

        expect($result['errors'])->toBe([])->and($result['rows'])->toHaveCount(1);
    })->with([
        'upper coordinate limits' => ['latitude|longitude', '90|180'],
        'lower coordinate limits' => ['latitude|longitude', '-90.0|-180'],
        'equal depths' => ['depth_min|depth_max', '10|10.0'],
        'heights as negative depths' => ['depth_min|depth_max', '-5|2'],
        'only a minimum depth' => ['depth_min|depth_max', '50|'],
        'depths compared as numbers' => ['depth_min|depth_max', '9|10'],
        'the same day' => ['collection_start_date|collection_end_date', '2024-05-01|2024-05-01'],
        'end with reduced precision' => ['collection_start_date|collection_end_date', '2024-05-17|2024-05'],
        'date after a time on the same day' => ['collection_start_date|collection_end_date', '2024-05-17T18:00Z|2024-05-17'],
        'later instant with an earlier local time' => ['collection_start_date|collection_end_date', '2024-05-17T10:00+02:00|2024-05-17T09:00+00:00'],
        'only an end date' => ['collection_start_date|collection_end_date', '|2024-05-01'],
    ]);

    it('rejects values outside their range and reversed ranges', function (string $header, string $values, string $field, string $message): void {
        $result = $this->parser->parse("igsn|name|{$header}\nTEST|Core|{$values}");

        expect($result['rows'])->toBe([])
            ->and($result['errors'])->toBe([['row' => 2, 'message' => $message, 'field' => $field, 'igsn' => 'TEST']]);
    })->with([
        'latitude above the limit' => ['latitude|longitude', '90.0001|13', 'latitude', 'The value 90.0001 in column latitude must be between -90 and 90.'],
        'latitude below the limit' => ['latitude|longitude', '-95|13', 'latitude', 'The value -95 in column latitude must be between -90 and 90.'],
        'longitude above the limit' => ['latitude|longitude', '52|181', 'longitude', 'The value 181 in column longitude must be between -180 and 180.'],
        'infinite longitude' => ['latitude|longitude', '52|1e999', 'longitude', 'The value 1e999 in column longitude must be between -180 and 180.'],
        'depth' => ['depth_min|depth_max', '50|10', 'depth_max', 'The value 10 in column depth_max must not be lower than 50 in column depth_min.'],
        'dates' => ['collection_start_date|collection_end_date', '2024-05-02|2024-05-01', 'collection_end_date', 'The value 2024-05-01 in column collection_end_date must not be before 2024-05-02 in column collection_start_date.'],
        'dates with reduced precision' => ['collection_start_date|collection_end_date', '2024-05-02|2023', 'collection_end_date', 'The value 2023 in column collection_end_date must not be before 2024-05-02 in column collection_start_date.'],
        'times on the same day' => ['collection_start_date|collection_end_date', '2024-05-17T10:00Z|2024-05-17T11:00+02:00', 'collection_end_date', 'The value 2024-05-17T11:00+02:00 in column collection_end_date must not be before 2024-05-17T10:00Z in column collection_start_date.'],
    ]);

    it('lists every problem of a row, also next to an unsupported classification', function (): void {
        $result = $this->parser->parse("igsn|name|material|classification|latitude|depth_min|depth_max\nBAD IGSN|Core|Rock|bogus term|95|50|10");

        expect($result['rows'])->toBe([])
            ->and(array_column($result['errors'], 'field'))->toBe(['igsn', 'latitude', 'depth_max'])
            ->and($result['errors'])->toHaveCount(4)
            ->and($result['errors'][3]['message'])->toContain('bogus term');
    });

    it('names the column and the accepted forms for an invalid IGSN', function (): void {
        expect($this->parser->parse("igsn|name\nMTCL bad igsn!|Core")['errors'])->toBe([[
            'row' => 2,
            'message' => 'The value in column igsn is not a valid IGSN. Use letters without accents, digits, dots, hyphens and underscores, or a DOI such as 10.60510/ABC123.',
            'field' => 'igsn',
            'igsn' => 'MTCL bad igsn!',
        ]]);
    });
});

describe('Error Handling', function () {
    it('returns error for empty CSV', function () {
        $result = $this->parser->parse('');

        expect($result['errors'])->not->toBeEmpty();
    });

    it('returns error for header-only CSV', function () {
        $result = $this->parser->parse('igsn|title|name');

        expect($result['errors'])->not->toBeEmpty();
    });
});

it('keeps related identifier slots within mixed-case column blocks', function (): void {
    $csv = <<<'CSV'
igsn|name|RelatedIdentifier|relatedidentifierType|RELATIONTYPE|relatedIdentifier|relatedIdentifierType|relationType
IMPORT.MIXED|Sample|; 10.9999/second|URL; DOI|References; IsCitedBy|https://example.test/work; 10.9999/fourth|URL; DOI|IsDescribedBy; IsReferencedBy
CSV;

    expect($this->parser->parse($csv)['rows'][0]['_related_identifiers'])->toBe([
        ['identifier' => '10.9999/second', 'type' => 'DOI', 'relationType' => 'IsCitedBy'],
        ['identifier' => 'https://example.test/work', 'type' => 'URL', 'relationType' => 'IsDescribedBy'],
        ['identifier' => '10.9999/fourth', 'type' => 'DOI', 'relationType' => 'IsReferencedBy'],
    ]);
});
