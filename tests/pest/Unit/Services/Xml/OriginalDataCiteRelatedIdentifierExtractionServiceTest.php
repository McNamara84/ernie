<?php

declare(strict_types=1);

use App\Services\Xml\OriginalDataCiteRelatedIdentifierExtractionService;
use Illuminate\Support\Facades\Log;
use Saloon\XmlWrangler\XmlReader;

covers(OriginalDataCiteRelatedIdentifierExtractionService::class);

beforeEach(function (): void {
    $this->service = app(OriginalDataCiteRelatedIdentifierExtractionService::class);
});

it('decodes raw and base64 encoded XML and rejects non XML values', function (): void {
    $xml = '<resource xmlns="http://datacite.org/schema/kernel-4" />';
    $lineWrappedBase64 = chunk_split(base64_encode($xml), 12, "\r\n");

    expect($this->service->decode($xml))->toBe($xml)
        ->and($this->service->decode(base64_encode($xml)))->toBe($xml)
        ->and($this->service->decode($lineWrappedBase64))->toBe($xml)
        ->and($this->service->decode(''))
        ->toBeNull()
        ->and($this->service->decode('not XML or base64 XML'))->toBeNull()
        ->and($this->service->decode(null))->toBeNull();
});

it('extracts canonical related identifiers and all supported optional attributes', function (): void {
    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns="http://datacite.org/schema/kernel-4">
  <relatedIdentifiers>
    <relatedIdentifier
      relatedIdentifierType="doi"
      relationType="Is Supplemented By"
      resourceTypeGeneral="Dataset"
      relationTypeInformation="Additional measurements"
      relatedMetadataScheme="DDI"
      schemeURI="https://example.org/scheme"
      schemeType="XSD"> 10.5880/CRC1211DB.86 </relatedIdentifier>
  </relatedIdentifiers>
</resource>
XML;

    expect($this->service->extract($xml, 'issue-1077'))->toBe([[
        'relatedIdentifier' => '10.5880/CRC1211DB.86',
        'relatedIdentifierType' => 'DOI',
        'relationType' => 'IsSupplementedBy',
        'resourceTypeGeneral' => 'Dataset',
        'relationTypeInformation' => 'Additional measurements',
        'relatedMetadataScheme' => 'DDI',
        'schemeUri' => 'https://example.org/scheme',
        'schemeType' => 'XSD',
    ]]);
});

it('extracts all three supplementary dataset DOIs in document order', function (): void {
    $xml = <<<'XML'
<resource xmlns="http://datacite.org/schema/kernel-4">
  <relatedIdentifiers>
    <relatedIdentifier relatedIdentifierType="DOI" relationType="IsSupplementedBy" resourceTypeGeneral="Dataset">10.5880/CRC1211DB.86</relatedIdentifier>
    <relatedIdentifier relatedIdentifierType="DOI" relationType="IsSupplementedBy" resourceTypeGeneral="Dataset">10.5880/CRC1211DB.87</relatedIdentifier>
    <relatedIdentifier relatedIdentifierType="DOI" relationType="IsSupplementedBy" resourceTypeGeneral="Dataset">10.5880/CRC1211DB.89</relatedIdentifier>
  </relatedIdentifiers>
</resource>
XML;

    $relatedIdentifiers = $this->service->extract($xml, '10.5880/crc1211db.88');

    expect(array_column($relatedIdentifiers, 'relatedIdentifier'))->toBe([
        '10.5880/CRC1211DB.86',
        '10.5880/CRC1211DB.87',
        '10.5880/CRC1211DB.89',
    ]);
});

it('skips unusable entries and fails open for malformed XML', function (): void {
    Log::spy();

    $xml = <<<'XML'
<resource xmlns="http://datacite.org/schema/kernel-4">
  <relatedIdentifiers>
    <relatedIdentifier relatedIdentifierType="DOI" relationType="Cites"></relatedIdentifier>
    <relatedIdentifier relatedIdentifierType="unsupported" relationType="Cites">10.5880/unsupported</relatedIdentifier>
    <relatedIdentifier relatedIdentifierType="URL" relationType="References">https://example.org/valid</relatedIdentifier>
  </relatedIdentifiers>
</resource>
XML;

    expect($this->service->extract($xml, 'upload.xml'))->toBe([
        [
            'relatedIdentifier' => '10.5880/unsupported',
            'relatedIdentifierType' => '',
            'relationType' => 'Cites',
        ],
        [
            'relatedIdentifier' => 'https://example.org/valid',
            'relatedIdentifierType' => 'URL',
            'relationType' => 'References',
        ],
    ])->and($this->service->extract('<resource><broken>', 'upload.xml'))->toBe([]);

    Log::shouldHaveReceived('warning')
        ->withArgs(fn (string $message, array $context): bool => $message === 'Skipping invalid XML related identifier.'
            && $context['context'] === 'upload.xml')
        ->once();
    Log::shouldHaveReceived('warning')
        ->withArgs(fn (string $message, array $context): bool => $message === 'Could not read XML related identifiers.'
            && $context['context'] === 'upload.xml')
        ->once();
});

it('reports every entry that cannot be imported with its position and reason', function (): void {
    $xml = <<<'XML'
<resource xmlns="http://datacite.org/schema/kernel-4">
  <relatedIdentifiers>
    <relatedIdentifier relatedIdentifierType="DOI" relationType="Cites"> </relatedIdentifier>
    <relatedIdentifier relatedIdentifierType="" relationType="References">hdl:20.500.12345/abc</relatedIdentifier>
    <relatedIdentifier relatedIdentifierType="DOI" relationType="">10.5880/no-relation</relatedIdentifier>
    <relatedIdentifier relatedIdentifierType="DOI" relationType="Invents">10.5880/unknown-relation</relatedIdentifier>
  </relatedIdentifiers>
</resource>
XML;

    $result = $this->service->extractFromReader(XmlReader::fromString($xml), 'upload.xml');

    expect($result['relatedIdentifiers'])->toBe([[
        'relatedIdentifier' => 'hdl:20.500.12345/abc',
        'relatedIdentifierType' => '',
        'relationType' => 'References',
    ]])->and($result['notImported'])->toBe([
        ['entry' => 1, 'identifier' => '', 'reason' => 'The identifier is empty.'],
        ['entry' => 3, 'identifier' => '10.5880/no-relation', 'reason' => 'The relation type is missing.'],
        ['entry' => 4, 'identifier' => '10.5880/unknown-relation', 'reason' => 'The relation type "Invents" is not supported.'],
    ]);
});
