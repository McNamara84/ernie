<?php

use App\Models\User;
use App\Services\Editor\EditorDataTransformer;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;

uses(RefreshDatabase::class);

test('extracts spatial coverage from geoLocationPoint', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.3/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPlace>Vancouver, British Columbia, Canada</geoLocationPlace>
      <geoLocationPoint>
        <pointLatitude>49.2827</pointLatitude>
        <pointLongitude>-123.1207</pointLongitude>
      </geoLocationPoint>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('geolocation-point.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataCount(1, 'coverages');
    $response->assertSessionDataPath('coverages.0.id', 'coverage-1');
    $response->assertSessionDataPath('coverages.0.latMin', '49.2827');
    $response->assertSessionDataPath('coverages.0.lonMin', '-123.1207');
    $response->assertSessionDataPath('coverages.0.latMax', ''); // Point: max coordinates empty
    $response->assertSessionDataPath('coverages.0.lonMax', ''); // Point: max coordinates empty
    $response->assertSessionDataPath('coverages.0.description', 'Vancouver, British Columbia, Canada');
    $response->assertSessionDataPath('coverages.0.timezone', '');
});

test('keeps all digits of imported coordinates', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns="http://datacite.org/schema/kernel-4">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators><creator><creatorName>Test Author</creatorName></creator></creators>
  <titles><title>Test Dataset</title></titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPoint>
        <pointLatitude>52.38123456</pointLatitude>
        <pointLongitude>13.06612345</pointLongitude>
      </geoLocationPoint>
    </geoLocation>
    <geoLocation>
      <geoLocationPolygon>
        <polygonPoint><pointLatitude>52.38123456</pointLatitude><pointLongitude>13.1</pointLongitude></polygonPoint>
        <polygonPoint><pointLatitude>52.4</pointLatitude><pointLongitude>13.2</pointLongitude></polygonPoint>
        <polygonPoint><pointLatitude>52.3</pointLatitude><pointLongitude>13.3</pointLongitude></polygonPoint>
        <polygonPoint><pointLatitude>52.38123456</pointLatitude><pointLongitude>13.1</pointLongitude></polygonPoint>
      </geoLocationPolygon>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $response = $this->postJson('/dashboard/upload-xml', [
        'file' => UploadedFile::fake()->createWithContent('digits.xml', $xml),
    ])->assertOk();

    $response->assertSessionDataPath('coverages.0.latMin', '52.38123456');
    $response->assertSessionDataPath('coverages.0.lonMin', '13.06612345');
    $response->assertSessionDataPath('coverages.1.polygonPoints.0', ['lat' => 52.38123456, 'lon' => 13.1]);
});

test('extracts spatial coverage from geoLocationBox', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.3/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationBox>
        <westBoundLongitude>-123.27</westBoundLongitude>
        <eastBoundLongitude>-123.02</eastBoundLongitude>
        <southBoundLatitude>49.195</southBoundLatitude>
        <northBoundLatitude>49.315</northBoundLatitude>
      </geoLocationBox>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('geolocation-box.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataCount(1, 'coverages');
    $response->assertSessionDataPath('coverages.0.latMin', '49.195');
    $response->assertSessionDataPath('coverages.0.latMax', '49.315');
    $response->assertSessionDataPath('coverages.0.lonMin', '-123.27');
    $response->assertSessionDataPath('coverages.0.lonMax', '-123.02');
});

test('extracts temporal coverage from date type coverage', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.3/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <dates>
    <date dateType="Coverage">2024-01-01/2024-12-31</date>
  </dates>
  <geoLocations>
    <geoLocation>
      <geoLocationPoint>
        <pointLatitude>49.2827</pointLatitude>
        <pointLongitude>-123.1207</pointLongitude>
      </geoLocationPoint>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('temporal-coverage.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataCount(2, 'coverages');
    $response->assertSessionDataPath('coverages.0.startDate', '');
    $response->assertSessionDataPath('coverages.1.startDate', '2024-01-01');
    $response->assertSessionDataPath('coverages.1.endDate', '2024-12-31');
});

test('handles multiple geoLocation entries', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.3/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPlace>Location 1</geoLocationPlace>
      <geoLocationPoint>
        <pointLatitude>10.5</pointLatitude>
        <pointLongitude>20.5</pointLongitude>
      </geoLocationPoint>
    </geoLocation>
    <geoLocation>
      <geoLocationPlace>Location 2</geoLocationPlace>
      <geoLocationPoint>
        <pointLatitude>30.5</pointLatitude>
        <pointLongitude>40.5</pointLongitude>
      </geoLocationPoint>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('multiple-geolocations.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataCount(2, 'coverages');
    $response->assertSessionDataPath('coverages.0.id', 'coverage-1');
    $response->assertSessionDataPath('coverages.0.description', 'Location 1');
    $response->assertSessionDataPath('coverages.1.id', 'coverage-2');
    $response->assertSessionDataPath('coverages.1.description', 'Location 2');
});

test('returns empty array when no geoLocations exist', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.3/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('no-geolocations.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataPath('coverages', []);
});

test('geoLocationBox takes precedence over geoLocationPoint when both exist', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.3/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPoint>
        <pointLatitude>49.2827</pointLatitude>
        <pointLongitude>-123.1207</pointLongitude>
      </geoLocationPoint>
      <geoLocationBox>
        <westBoundLongitude>-123.27</westBoundLongitude>
        <eastBoundLongitude>-123.02</eastBoundLongitude>
        <southBoundLatitude>49.195</southBoundLatitude>
        <northBoundLatitude>49.315</northBoundLatitude>
      </geoLocationBox>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('both-point-and-box.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    // Should use box coordinates, not point
    $response->assertSessionDataPath('coverages.0.latMin', '49.195');
    $response->assertSessionDataPath('coverages.0.latMax', '49.315');
    $response->assertSessionDataPath('coverages.0.lonMin', '-123.27');
    $response->assertSessionDataPath('coverages.0.lonMax', '-123.02');
});

test('extracts polygon from geoLocationPolygon', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.7/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPlace>Berlin Area</geoLocationPlace>
      <geoLocationPolygon>
        <polygonPoint>
          <pointLatitude>52.5</pointLatitude>
          <pointLongitude>13.4</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>52.6</pointLatitude>
          <pointLongitude>13.5</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>52.5</pointLatitude>
          <pointLongitude>13.6</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>52.4</pointLatitude>
          <pointLongitude>13.5</pointLongitude>
        </polygonPoint>
      </geoLocationPolygon>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('geolocation-polygon.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataCount(1, 'coverages');
    $response->assertSessionDataPath('coverages.0.type', 'polygon');
    $response->assertSessionDataPath('coverages.0.description', 'Berlin Area');

    // Verify polygon points
    $coverages = $response->sessionData('coverages');
    expect($coverages[0]['polygonPoints'])->toHaveCount(4);
    expect($coverages[0]['polygonPoints'][0])->toBe(['lat' => 52.5, 'lon' => 13.4]);
    expect($coverages[0]['polygonPoints'][1])->toBe(['lat' => 52.6, 'lon' => 13.5]);
    expect($coverages[0]['polygonPoints'][2])->toBe(['lat' => 52.5, 'lon' => 13.6]);
    expect($coverages[0]['polygonPoints'][3])->toBe(['lat' => 52.4, 'lon' => 13.5]);
});

test('collects points from every geoLocationPolygon sibling', function () {
    $this->actingAs(User::factory()->create());

    // DataCite's geoLocation accepts an unbounded sequence of
    // geoLocationPolygon children (metadata.xsd: maxOccurs="unbounded").
    // The parser must aggregate points from every sibling polygon, not only
    // the first, so a geoLocation with two polygons keeps all six vertices.
    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.7/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPlace>Two Polygons</geoLocationPlace>
      <geoLocationPolygon>
        <polygonPoint>
          <pointLatitude>10.0</pointLatitude>
          <pointLongitude>20.0</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>11.0</pointLatitude>
          <pointLongitude>21.0</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>12.0</pointLatitude>
          <pointLongitude>22.0</pointLongitude>
        </polygonPoint>
      </geoLocationPolygon>
      <geoLocationPolygon>
        <polygonPoint>
          <pointLatitude>30.0</pointLatitude>
          <pointLongitude>40.0</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>31.0</pointLatitude>
          <pointLongitude>41.0</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>32.0</pointLatitude>
          <pointLongitude>42.0</pointLongitude>
        </polygonPoint>
      </geoLocationPolygon>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $response = $this->postJson('/dashboard/upload-xml', [
        'file' => UploadedFile::fake()->createWithContent('two-polygons.xml', $xml),
    ])->assertOk();

    $response->assertSessionDataCount(1, 'coverages');
    $response->assertSessionDataPath('coverages.0.type', 'polygon');
    $response->assertSessionDataPath('coverages.0.description', 'Two Polygons');

    $coverages = $response->sessionData('coverages');
    expect($coverages[0]['polygonPoints'])->toHaveCount(6);
    expect($coverages[0]['polygonPoints'][0])->toBe(['lat' => 10.0, 'lon' => 20.0]);
    expect($coverages[0]['polygonPoints'][2])->toBe(['lat' => 12.0, 'lon' => 22.0]);
    expect($coverages[0]['polygonPoints'][3])->toBe(['lat' => 30.0, 'lon' => 40.0]);
    expect($coverages[0]['polygonPoints'][5])->toBe(['lat' => 32.0, 'lon' => 42.0]);
});

test('geoLocationPolygon takes precedence over point and box', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.7/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPoint>
        <pointLatitude>49.2827</pointLatitude>
        <pointLongitude>-123.1207</pointLongitude>
      </geoLocationPoint>
      <geoLocationBox>
        <westBoundLongitude>-123.27</westBoundLongitude>
        <eastBoundLongitude>-123.02</eastBoundLongitude>
        <southBoundLatitude>49.195</southBoundLatitude>
        <northBoundLatitude>49.315</northBoundLatitude>
      </geoLocationBox>
      <geoLocationPolygon>
        <polygonPoint>
          <pointLatitude>52.5</pointLatitude>
          <pointLongitude>13.4</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>52.6</pointLatitude>
          <pointLongitude>13.5</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>52.5</pointLatitude>
          <pointLongitude>13.6</pointLongitude>
        </polygonPoint>
      </geoLocationPolygon>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('all-three-types.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    // Should use polygon, not box or point
    $response->assertSessionDataPath('coverages.0.type', 'polygon');
    $coverages = $response->sessionData('coverages');
    expect($coverages[0]['polygonPoints'])->toHaveCount(3);
});

test('imports single coordinates as point coverage', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.3/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPoint>
        <pointLatitude>49.2827</pointLatitude>
        <pointLongitude>-123.1207</pointLongitude>
      </geoLocationPoint>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('type-point.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataPath('coverages.0.type', 'point');
});

test('imports coordinate bounds as box coverage', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.3/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationBox>
        <westBoundLongitude>-123.27</westBoundLongitude>
        <eastBoundLongitude>-123.02</eastBoundLongitude>
        <southBoundLatitude>49.195</southBoundLatitude>
        <northBoundLatitude>49.315</northBoundLatitude>
      </geoLocationBox>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('type-box.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataPath('coverages.0.type', 'box');
});

test('handles polygon with many points', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.7/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPolygon>
        <polygonPoint>
          <pointLatitude>10.5</pointLatitude>
          <pointLongitude>20.5</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>11.5</pointLatitude>
          <pointLongitude>21.5</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>12.5</pointLatitude>
          <pointLongitude>22.5</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>13.5</pointLatitude>
          <pointLongitude>23.5</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>14.5</pointLatitude>
          <pointLongitude>24.5</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>15.5</pointLatitude>
          <pointLongitude>25.5</pointLongitude>
        </polygonPoint>
      </geoLocationPolygon>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('polygon-many-points.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataPath('coverages.0.type', 'polygon');
    $coverages = $response->sessionData('coverages');
    expect($coverages[0]['polygonPoints'])->toHaveCount(6);
    expect($coverages[0]['polygonPoints'][5])->toBe(['lat' => 15.5, 'lon' => 25.5]);
});

test('handles multiple geoLocations with mixed types', function () {
    $this->actingAs(User::factory()->create());

    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://datacite.org/schema/kernel-4"
  xsi:schemaLocation="http://datacite.org/schema/kernel-4 http://schema.datacite.org/meta/kernel-4.7/metadata.xsd">
  <identifier identifierType="DOI">10.5072/test</identifier>
  <creators>
    <creator>
      <creatorName>Test Author</creatorName>
    </creator>
  </creators>
  <titles>
    <title>Test Dataset</title>
  </titles>
  <publisher>Test Publisher</publisher>
  <publicationYear>2024</publicationYear>
  <resourceType resourceTypeGeneral="Dataset"/>
  <geoLocations>
    <geoLocation>
      <geoLocationPlace>Point Location</geoLocationPlace>
      <geoLocationPoint>
        <pointLatitude>49.2827</pointLatitude>
        <pointLongitude>-123.1207</pointLongitude>
      </geoLocationPoint>
    </geoLocation>
    <geoLocation>
      <geoLocationPlace>Box Location</geoLocationPlace>
      <geoLocationBox>
        <westBoundLongitude>-123.27</westBoundLongitude>
        <eastBoundLongitude>-123.02</eastBoundLongitude>
        <southBoundLatitude>49.195</southBoundLatitude>
        <northBoundLatitude>49.315</northBoundLatitude>
      </geoLocationBox>
    </geoLocation>
    <geoLocation>
      <geoLocationPlace>Polygon Location</geoLocationPlace>
      <geoLocationPolygon>
        <polygonPoint>
          <pointLatitude>52.5</pointLatitude>
          <pointLongitude>13.4</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>52.6</pointLatitude>
          <pointLongitude>13.5</pointLongitude>
        </polygonPoint>
        <polygonPoint>
          <pointLatitude>52.5</pointLatitude>
          <pointLongitude>13.6</pointLongitude>
        </polygonPoint>
      </geoLocationPolygon>
    </geoLocation>
  </geoLocations>
</resource>
XML;

    $file = UploadedFile::fake()->createWithContent('mixed-coverage-types.xml', $xml);

    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();

    $response->assertSessionDataCount(3, 'coverages');
    $response->assertSessionDataPath('coverages.0.type', 'point');
    $response->assertSessionDataPath('coverages.0.description', 'Point Location');
    $response->assertSessionDataPath('coverages.1.type', 'box');
    $response->assertSessionDataPath('coverages.1.description', 'Box Location');
    $response->assertSessionDataPath('coverages.2.type', 'polygon');
    $response->assertSessionDataPath('coverages.2.description', 'Polygon Location');

    $coverages = $response->sessionData('coverages');
    expect($coverages[2]['polygonPoints'])->toHaveCount(3);
});

test('parses a DataCite XML with more than one thousand geoLocations without timing out', function () {
    $this->actingAs(User::factory()->create());

    // Reproduces GFZ feedback for DOI 10.5880/gfz.lkut.2025.002: a tiled
    // dataset with 1200+ geoLocationBox entries used to take minutes because
    // CoverageSectionParser re-parsed the whole XML for each XPath query
    // inside the per-geoLocation loop and PHP-FPM killed the request.
    $count = 1200;
    $boxes = [];
    for ($i = 0; $i < $count; $i++) {
        $west = -180 + ($i % 360);
        $east = $west + 1;
        $south = -90 + ($i % 180);
        $north = $south + 1;
        $boxes[] = <<<XML
            <geoLocation>
              <geoLocationPlace>Quadkey: tile-$i</geoLocationPlace>
              <geoLocationBox>
                <westBoundLongitude>$west</westBoundLongitude>
                <eastBoundLongitude>$east</eastBoundLongitude>
                <southBoundLatitude>$south</southBoundLatitude>
                <northBoundLatitude>$north</northBoundLatitude>
              </geoLocationBox>
            </geoLocation>
            XML;
    }

    $geoLocationsXml = implode("\n", $boxes);

    $xml = <<<XML
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/tiled.dataset</identifier>
      <creators><creator><creatorName>Test Author</creatorName></creator></creators>
      <titles><title>Tiled Dataset</title></titles>
      <publisher>Test Publisher</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <geoLocations>
    $geoLocationsXml
      </geoLocations>
    </resource>
    XML;

    $file = UploadedFile::fake()->createWithContent('tiled-dataset.xml', $xml);

    $start = microtime(true);
    $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
        ->assertOk();
    $elapsed = microtime(true) - $start;

    // The runtime cap guards against regressing into the quadratic
    // re-parse. The contract is PHP-FPM's 120 s max_execution_time: the
    // previous implementation exceeded that ceiling before returning,
    // while the current parser finishes in a handful of seconds with
    // plenty of headroom even on a slow CI runner.
    expect($elapsed)->toBeLessThan(120.0);

    $response->assertSessionDataCount($count, 'coverages');
    $response->assertSessionDataPath('coverages.0.type', 'box');
    $response->assertSessionDataPath('coverages.'.($count - 1).'.description', 'Quadkey: tile-'.($count - 1));
});

describe('Temporal and spatial coverage', function (): void {
    test('extracts time and timezone from coverage date range', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Coverage">2026-03-31T20:00:00+02:00/2026-03-31T21:00:00+02:00</date>
      </dates>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>52.3</pointLatitude>
            <pointLongitude>13.0</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('coverage-datetime.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('coverages.1.startDate', '2026-03-31');
        $response->assertSessionDataPath('coverages.1.endDate', '2026-03-31');
        $response->assertSessionDataPath('coverages.1.startTime', '20:00');
        $response->assertSessionDataPath('coverages.1.endTime', '21:00');

        // Timezone should be the original offset string from the XML
        $response->assertSessionDataPath('coverages.1.timezone', '+02:00');
    });

    test('normalizes +00:00 timezone offset to UTC', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Coverage">2026-06-15T12:00:00+00:00/2026-06-15T14:00:00+00:00</date>
      </dates>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>51.5</pointLatitude>
            <pointLongitude>-0.1</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('coverage-utc-offset.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('coverages.1.timezone', 'UTC');
    });

    test('normalizes Z timezone designator to UTC', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Coverage">2026-06-15T12:00:00Z/2026-06-15T14:00:00Z</date>
      </dates>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>51.5</pointLatitude>
            <pointLongitude>-0.1</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('coverage-z-timezone.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('coverages.1.timezone', 'UTC');
    });

    test('preserves seconds in coverage time when present', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Coverage">2026-06-15T20:00:30+02:00/2026-06-15T22:15:45+02:00</date>
      </dates>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>51.5</pointLatitude>
            <pointLongitude>-0.1</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('coverage-with-seconds.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('coverages.1.startTime', '20:00:30');
        $response->assertSessionDataPath('coverages.1.endTime', '22:15:45');
    });

    test('omits seconds when they are zero', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Coverage">2026-06-15T14:30:00+02:00</date>
      </dates>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>51.5</pointLatitude>
            <pointLongitude>-0.1</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('coverage-zero-seconds.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('coverages.1.startTime', '14:30');
    });

    test('datetime without explicit timezone returns empty timezone', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Coverage">2026-06-15T20:00:30/2026-06-15T22:15:45</date>
      </dates>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>51.5</pointLatitude>
            <pointLongitude>-0.1</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('coverage-no-tz.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('coverages.1.startDate', '2026-06-15');
        $response->assertSessionDataPath('coverages.1.startTime', '20:00:30');
        $response->assertSessionDataPath('coverages.1.endTime', '22:15:45');
        $response->assertSessionDataPath('coverages.1.timezone', '');
    });

    test('extracts coverage date without time as date-only', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Coverage">2026-04-01/2026-04-16</date>
      </dates>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>52.3</pointLatitude>
            <pointLongitude>13.0</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('coverage-date-only.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('coverages.1.startDate', '2026-04-01');
        $response->assertSessionDataPath('coverages.1.endDate', '2026-04-16');
        $response->assertSessionDataPath('coverages.1.startTime', '');
        $response->assertSessionDataPath('coverages.1.endTime', '');
        $response->assertSessionDataPath('coverages.1.timezone', '');
    });

    test('extracts single-date coverage without range separator', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Coverage">2026-05-01T14:30:00+05:00</date>
      </dates>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>52.3</pointLatitude>
            <pointLongitude>13.0</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('coverage-single.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataPath('coverages.1.startDate', '2026-05-01');
        $response->assertSessionDataPath('coverages.1.startTime', '14:30');
        $response->assertSessionDataPath('coverages.1.endDate', '');
        $response->assertSessionDataPath('coverages.1.endTime', '');

        $response->assertSessionDataPath('coverages.1.timezone', '+05:00');
        $response->assertSessionDataPath('coverages.1.temporalMode', 'instant');

        $resource = App\Models\Resource::with('geoLocations')->findOrFail($response->json('resourceId'));
        expect($resource->geoLocations[1]->temporal_mode)->toBe('instant');
    });

    test('preserves reduced precision for DataCite coverage dates', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <titles><title>Reduced coverage precision</title></titles>
      <dates><date dateType="Coverage">2025/2026-08</date></dates>
    </resource>
    XML;

        $response = $this->postJson('/dashboard/upload-xml', [
            'file' => UploadedFile::fake()->createWithContent('coverage-reduced.xml', $xml),
        ])->assertOk();

        $response->assertSessionDataPath('coverages.0.startDate', '2025');
        $response->assertSessionDataPath('coverages.0.endDate', '2026-08');
        $response->assertSessionDataPath('coverages.0.temporalMode', 'interval');

        $coverage = App\Models\Resource::with('geoLocations')
            ->findOrFail($response->json('resourceId'))
            ->geoLocations
            ->sole();
        expect($coverage->start_date)->toBe('2025')
            ->and($coverage->end_date)->toBe('2026-08')
            ->and($coverage->temporal_mode)->toBe('interval');
    });

    test('temporal-only coverage without geoLocations preserves time', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Coverage">2026-06-01T08:00:00+02:00/2026-06-01T18:00:00+02:00</date>
      </dates>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('temporal-only.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataCount(1, 'coverages');
        $response->assertSessionDataPath('coverages.0.startDate', '2026-06-01');
        $response->assertSessionDataPath('coverages.0.endDate', '2026-06-01');
        $response->assertSessionDataPath('coverages.0.startTime', '08:00');
        $response->assertSessionDataPath('coverages.0.endTime', '18:00');
        $response->assertSessionDataPath('coverages.0.latMin', '');
        $response->assertSessionDataPath('coverages.0.lonMin', '');
    });

    test('geoLocation without coverage date has empty time fields', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>52.3</pointLatitude>
            <pointLongitude>13.0</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('geo-no-coverage.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        $response->assertSessionDataCount(1, 'coverages');
        $response->assertSessionDataPath('coverages.0.startDate', '');
        $response->assertSessionDataPath('coverages.0.endDate', '');
        $response->assertSessionDataPath('coverages.0.startTime', '');
        $response->assertSessionDataPath('coverages.0.endTime', '');
        $response->assertSessionDataPath('coverages.0.timezone', '');
        $response->assertSessionDataPath('coverages.0.temporalMode', 'interval');
    });

    test('coverage dates are filtered from dates array', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <resource xmlns="http://datacite.org/schema/kernel-4">
      <identifier identifierType="DOI">10.5072/test</identifier>
      <creators><creator><creatorName>Test</creatorName></creator></creators>
      <titles><title>Test</title></titles>
      <publisher>Test</publisher>
      <publicationYear>2026</publicationYear>
      <resourceType resourceTypeGeneral="Dataset"/>
      <dates>
        <date dateType="Available">2026-04-26</date>
        <date dateType="Coverage">2026-03-31T20:00:00+02:00/2026-03-31T21:00:00+02:00</date>
        <date dateType="Created">2026-04-15</date>
      </dates>
      <geoLocations>
        <geoLocation>
          <geoLocationPoint>
            <pointLatitude>52.3</pointLatitude>
            <pointLongitude>13.0</pointLongitude>
          </geoLocationPoint>
        </geoLocation>
      </geoLocations>
    </resource>
    XML;

        $file = UploadedFile::fake()->createWithContent('coverage-filtered.xml', $xml);

        $response = $this->postJson('/dashboard/upload-xml', ['file' => $file])
            ->assertOk();

        // Coverage date should be in coverages, not in dates
        $response->assertSessionDataCount(2, 'dates');
        $response->assertSessionDataPath('dates.0.dateType', 'available');
        $response->assertSessionDataPath('dates.1.dateType', 'created');

        // No date should have dateType "coverage"
        $dates = $response->sessionData('dates');
        $coverageDates = array_filter($dates, fn ($d) => ($d['dateType'] ?? '') === 'coverage');
        expect($coverageDates)->toBeEmpty();

        // Coverage should exist in coverages
        $response->assertSessionDataPath('coverages.1.startDate', '2026-03-31');
        $response->assertSessionDataPath('coverages.1.startTime', '20:00');

        // rawValue key should not be present in dates
        foreach ($dates as $date) {
            expect($date)->not->toHaveKey('rawValue');
        }
    });

    test('persists and reloads paired ISO extent coverage fields', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <envelope xmlns:gco="http://www.isotc211.org/2005/gco" xmlns:gml="http://www.opengis.net/gml">
      <resource xmlns="http://datacite.org/schema/kernel-4">
        <titles><title>Envelope coverage roundtrip</title></titles>
        <dates><date dateType="Coverage">2026-08-25T14:37:00+02:00/2026-08-27T17:37:00+02:00</date></dates>
        <geoLocations><geoLocation><geoLocationBox>
          <westBoundLongitude>-114.961</westBoundLongitude><eastBoundLongitude>-108.633</eastBoundLongitude>
          <southBoundLatitude>39.7966</southBoundLatitude><northBoundLatitude>45.233</northBoundLatitude>
        </geoLocationBox></geoLocation></geoLocations>
      </resource>
      <MD_Metadata xmlns="http://www.isotc211.org/2005/gmd">
        <identificationInfo><MD_DataIdentification><extent><EX_Extent>
          <geographicElement><EX_GeographicBoundingBox>
            <westBoundLongitude><gco:Decimal>-114.961</gco:Decimal></westBoundLongitude>
            <eastBoundLongitude><gco:Decimal>-108.633</gco:Decimal></eastBoundLongitude>
            <southBoundLatitude><gco:Decimal>39.7966</gco:Decimal></southBoundLatitude>
            <northBoundLatitude><gco:Decimal>45.233</gco:Decimal></northBoundLatitude>
          </EX_GeographicBoundingBox></geographicElement>
          <temporalElement><EX_TemporalExtent><extent><gml:TimePeriod gml:id="period-1">
            <gml:beginPosition>2026-08-25T14:37:00+02:00</gml:beginPosition>
            <gml:endPosition>2026-08-27T17:37:00+02:00</gml:endPosition>
          </gml:TimePeriod></extent></EX_TemporalExtent></temporalElement>
        </EX_Extent></extent></MD_DataIdentification></identificationInfo>
      </MD_Metadata>
    </envelope>
    XML;

        $response = $this->postJson('/dashboard/upload-xml', [
            'file' => UploadedFile::fake()->createWithContent('paired-envelope.xml', $xml),
        ])->assertOk();

        $response->assertSessionDataCount(1, 'coverages');
        $resource = App\Models\Resource::with('geoLocations')->findOrFail($response->json('resourceId'));
        $coverage = $resource->geoLocations->sole();

        expect($coverage->geo_type)->toBe('box')
            ->and($coverage->start_date)->toBe('2026-08-25')
            ->and($coverage->end_date)->toBe('2026-08-27')
            ->and($coverage->temporal_mode)->toBe('interval')
            ->and($coverage->start_time)->toBe('14:37')
            ->and($coverage->end_time)->toBe('17:37')
            ->and($coverage->timezone)->toBe('+02:00')
            ->and($coverage->position)->toBe(0);

        $editorCoverage = app(EditorDataTransformer::class)
            ->transformCoverages($resource)[0];
        expect($editorCoverage)->toMatchArray([
            'startDate' => '2026-08-25',
            'endDate' => '2026-08-27',
            'startTime' => '14:37',
            'endTime' => '17:37',
            'timezone' => '+02:00',
        ]);
    });

    test('ISO spatial extent without temporal data uses a valid default temporal mode', function () {
        $this->actingAs(User::factory()->create());

        $xml = <<<'XML'
    <?xml version="1.0" encoding="UTF-8"?>
    <envelope xmlns:gco="http://www.isotc211.org/2005/gco">
      <resource xmlns="http://datacite.org/schema/kernel-4">
        <titles><title>Spatial-only ISO extent</title></titles>
      </resource>
      <MD_Metadata xmlns="http://www.isotc211.org/2005/gmd">
        <identificationInfo><MD_DataIdentification><extent><EX_Extent>
          <geographicElement><EX_GeographicBoundingBox>
            <westBoundLongitude><gco:Decimal>-114.961</gco:Decimal></westBoundLongitude>
            <eastBoundLongitude><gco:Decimal>-108.633</gco:Decimal></eastBoundLongitude>
            <southBoundLatitude><gco:Decimal>39.7966</gco:Decimal></southBoundLatitude>
            <northBoundLatitude><gco:Decimal>45.233</gco:Decimal></northBoundLatitude>
          </EX_GeographicBoundingBox></geographicElement>
        </EX_Extent></extent></MD_DataIdentification></identificationInfo>
      </MD_Metadata>
    </envelope>
    XML;

        $response = $this->postJson('/dashboard/upload-xml', [
            'file' => UploadedFile::fake()->createWithContent('spatial-only-envelope.xml', $xml),
        ])->assertOk();

        $response->assertSessionDataCount(1, 'coverages');
        $response->assertSessionDataPath('coverages.0.type', 'box');
        $response->assertSessionDataPath('coverages.0.startDate', '');
        $response->assertSessionDataPath('coverages.0.temporalMode', 'interval');
    });
})->group('coverage-import');
