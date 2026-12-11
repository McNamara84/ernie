<?php

use App\Models\Description;
use App\Models\DescriptionType;
use App\Models\IgsnMetadata;
use App\Models\Resource;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteXmlExporter;

test('exports line breaks for every datacite description type', function () {
    $resource = Resource::factory()->create();
    $typeNames = [
        'Abstract',
        'Methods',
        'SeriesInformation',
        'TableOfContents',
        'TechnicalInfo',
        'Other',
    ];

    foreach ($typeNames as $position => $typeName) {
        $type = DescriptionType::firstOrCreate(
            ['slug' => $typeName],
            ['name' => $typeName, 'is_active' => true]
        );

        Description::create([
            'resource_id' => $resource->id,
            'value' => $typeName.' first'.PHP_EOL.$typeName.' second',
            'description_type_id' => $type->id,
            'position' => $position,
        ]);
    }

    $json = (new DataCiteJsonExporter)->export($resource->fresh());
    $jsonDescriptions = collect($json['data']['attributes']['descriptions'])
        ->keyBy('descriptionType');

    expect($jsonDescriptions)->toHaveCount(6);

    foreach ($typeNames as $typeName) {
        expect($jsonDescriptions[$typeName]['description'])
            ->toBe($typeName.' first<br>'.$typeName.' second');
    }

    $xml = (new DataCiteXmlExporter)->export($resource->fresh());
    $dom = new DOMDocument;
    $dom->loadXML($xml);
    $xmlDescriptions = $dom->getElementsByTagName('description');

    expect($xmlDescriptions->length)->toBe(6);

    foreach ($xmlDescriptions as $xmlDescription) {
        $typeName = $xmlDescription->getAttribute('descriptionType');

        expect($xmlDescription->getElementsByTagName('br')->length)->toBe(1)
            ->and($xmlDescription->textContent)->toBe($typeName.' first'.$typeName.' second');
    }
});

test('exports CSV descriptions when the sample has no other descriptions', function (): void {
    $resource = Resource::factory()->create();
    IgsnMetadata::create([
        'resource_id' => $resource->id,
        'description_json' => ['datacite_descriptions' => ["NW & NE\nInclination < 15°", null, ' ']],
    ]);

    $json = (new DataCiteJsonExporter)->export($resource);
    expect($json['data']['attributes']['descriptions'])->toBe([
        ['description' => 'NW & NE<br>Inclination < 15°', 'descriptionType' => 'Other'],
    ]);

    $dom = new DOMDocument;
    expect($dom->loadXML((new DataCiteXmlExporter)->export($resource)))->toBeTrue();
    $descriptions = $dom->getElementsByTagName('description');
    expect($descriptions->length)->toBe(1)
        ->and($descriptions->item(0)->getAttribute('descriptionType'))->toBe('Other')
        ->and($descriptions->item(0)->getElementsByTagName('br')->length)->toBe(1)
        ->and($descriptions->item(0)->textContent)->toBe('NW & NEInclination < 15°');
});

test('adds only distinct non-blank IGSN collection method descriptions', function (?string $value, array $additionalDescriptions): void {
    $resource = Resource::factory()->create();
    $type = DescriptionType::firstOrCreate(['slug' => 'Methods'], ['name' => 'Methods', 'is_active' => true]);
    $resource->descriptions()->create([
        'value' => "Drilled & sampled\r\nat depth.",
        'description_type_id' => $type->id,
        'language' => 'en',
    ]);
    IgsnMetadata::create(['resource_id' => $resource->id, 'collection_method_description' => $value]);

    $expected = [
        ['description' => 'Drilled & sampled<br>at depth.', 'descriptionType' => 'Methods', 'lang' => 'en'],
        ...$additionalDescriptions,
    ];
    $json = (new DataCiteJsonExporter)->export($resource);
    expect($json['data']['attributes']['descriptions'])->toBe($expected);

    $dom = new DOMDocument;
    $dom->loadXML((new DataCiteXmlExporter)->export($resource));
    $xmlDescriptions = $dom->getElementsByTagName('description');
    expect($xmlDescriptions->length)->toBe(count($expected));

    foreach ($xmlDescriptions as $index => $element) {
        $description = $expected[$index];
        expect($element->getAttribute('descriptionType'))->toBe('Methods')
            ->and($element->getAttribute('xml:lang'))->toBe($description['lang'] ?? '')
            ->and($element->textContent)->toBe(str_replace('<br>', '', $description['description']))
            ->and($element->getElementsByTagName('br')->length)->toBe(substr_count($description['description'], '<br>'));
    }
})->with([
    'missing' => [null, []],
    'whitespace' => [" \t\n", []],
    'empty HTML' => ['<p><br></p>', []],
    'same text' => ["Drilled & sampled\r\nat depth.", []],
    'same text with LF instead of CRLF' => ["Drilled & sampled\nat depth.", []],
    'same text as HTML' => ['<p>Drilled &amp; sampled<br>at depth.</p>', []],
    'different text with a line break' => ["Rotary drilling & sampling.\r\nCore recovery.", [
        ['description' => 'Rotary drilling & sampling.<br>Core recovery.', 'descriptionType' => 'Methods'],
    ]],
    'different text as HTML' => ['<p>Rotary drilling &amp; sampling.<br>Core recovery.</p>', [
        ['description' => 'Rotary drilling & sampling.<br>Core recovery.', 'descriptionType' => 'Methods'],
    ]],
]);
