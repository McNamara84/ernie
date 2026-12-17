import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import Ajv2020 from 'ajv/dist/2020.js';
import jsonld from 'jsonld';

const root = new URL('../../resources/data/scheme/datacite/4.7/v2/', import.meta.url);
const bytes = (file) => readFileSync(new URL(file, root));
const read = (file) => JSON.parse(bytes(file));
const base = 'https://dataservices.gfz.de/schemas/datacite/4.7/v2/';
const rdf = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const prop = 'https://w3id.org/tib/datacite/property/';
const options = {
    documentLoader: async (url) => {
        assert.equal(url, base + 'context.jsonld');
        return { documentUrl: url, contextUrl: null, document: read('context.jsonld') };
    },
};

test('upstream fixture bytes match the recorded release and REST responses', () => {
    const fixtures = new URL('../pest/Fixtures/DataCiteProfile/', import.meta.url);
    const sources = JSON.parse(readFileSync(new URL('sources.json', fixtures)));
    assert.equal(Object.keys(sources.sha256).length, 18);
    for (const [file, hash] of Object.entries(sources.sha256)) {
        assert.equal(
            createHash('sha256')
                .update(readFileSync(new URL(file, fixtures)))
                .digest('hex'),
            hash,
            file,
        );
    }
    for (const file of ['api-full.json', 'api-full-detailed.json']) {
        const attrs = JSON.parse(readFileSync(new URL(file, fixtures))).data.attributes;
        assert.equal(attrs.metadataVersion, sources.apiMetadataVersion);
        assert.equal(createHash('sha256').update(Buffer.from(attrs.xml, 'base64')).digest('hex'), sources.apiXmlSha256);
    }
});

test('a second XSD 1.0 processor accepts the complete independent XML corpus', (t) => {
    const java = spawnSync('java', ['-version'], { encoding: 'utf8' });
    if (java.error?.code === 'ENOENT') return t.skip('JDK 17+ is available in release CI');
    const fixtures = new URL('../pest/Fixtures/DataCiteProfile/', import.meta.url);
    const sources = JSON.parse(readFileSync(new URL('sources.json', fixtures)));
    const xml = [...Object.keys(sources.sha256).filter((file) => file.endsWith('.xml')), 'minimal.xml', 'extended.xml', 'typed-entity.xml', 'identity.xml'];
    const result = spawnSync(
        'java',
        [
            fileURLToPath(new URL('../../scripts/CheckDataCiteXsd.java', import.meta.url)),
            fileURLToPath(new URL('xsd/metadata.xsd', root)),
            ...xml.map((file) => fileURLToPath(new URL(file, fixtures))),
        ],
        { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /XSD-valid documents: 20/);
});

test('all published files, schema references and 20 top-level mappings belong to this revision', () => {
    const manifest = read('manifest.json');
    for (const [file, info] of Object.entries(manifest.files)) {
        assert.equal(createHash('sha256').update(bytes(file)).digest('hex'), info.sha256, file);
        assert.equal(bytes(file).length, info.bytes, file);
    }
    assert.equal(manifest.files['xsd/metadata.xsd'].sha256, 'be878f9afddeb677ec4cd274233de0c328246748305d9f58ee78352714412522');
    assert.equal(Object.keys(manifest.files).filter((file) => file.endsWith('.xsd')).length, 12);
    const inventory = read('profile.json');
    const reference = read('profile-map.json');
    const year = reference.fields.find((field) => field.xml === '/resource/publicationYear');
    assert.equal(year.jsonType, 'integer');
    assert.equal(year.restType, 'string');
    assert.equal(Object.keys(inventory.resource.children).length, 20);
    const rows = new Set(reference.fields.map((field) => field.xml));
    for (const [path, rule] of Object.entries(inventory)) {
        assert.ok(rows.has('/' + path), path);
        for (const attribute of Object.keys(rule.attributes)) assert.ok(rows.has('/' + path + '/@' + attribute));
    }
    for (const [file, hash] of Object.entries(reference.artifacts)) assert.equal(manifest.files[file].sha256, hash);
});

test('all 151 controlled values match the ten upstream lists at every declared attribute', () => {
    const inventory = read('profile.json');
    const plain = read('schema.json').$defs;
    const linked = read('schema-jsonld.json').$defs;
    const fields = read('profile-map.json').fields;
    const lists = new Map();
    for (const filename of Object.keys(read('manifest.json').files).filter((name) => name.startsWith('xsd/include/datacite-'))) {
        const xsd = bytes(filename).toString('utf8');
        const type = xsd.match(/<xs:simpleType name="([^"]+)"/)[1];
        const values = Array.from(xsd.matchAll(/<xs:enumeration value="([^"]+)"/g), (match) => match[1]);
        lists.set(type, values);
    }
    assert.equal(lists.size, 10);
    assert.equal([...lists.values()].flat().length, 151);
    const used = new Set();
    for (const field of fields.filter((row) => lists.has(row.type))) {
        const [path, attribute] = field.xml.slice(1).split('/@');
        const ordinary = inventory[path].mode === 'flat' ? path.slice(0, path.lastIndexOf('/')) : path;
        const nativeValues = lists.get(field.type);
        assert.deepEqual(field.values, nativeValues, field.xml);
        assert.deepEqual(plain[ordinary.replaceAll('/', '.')].properties[field.json.split('.').at(-1)].enum, nativeValues, field.json);
        assert.deepEqual(linked[path.replaceAll('/', '.')].properties.attrs.properties[attribute].enum, nativeValues, field.jsonld);
        used.add(field.type);
    }
    assert.equal(used.size, lists.size);
});

for (const [format, schema] of [
    ['json', 'schema.json'],
    ['jsonld', 'schema-jsonld.json'],
]) {
    test('Draft 2020-12 structural validation of the published ' + format + ' examples', () => {
        const validate = new Ajv2020({ strict: false }).compile(read(schema));
        for (const name of ['minimal', 'full', 'extended']) {
            assert.equal(validate(read('examples/' + name + '.' + format)), true, JSON.stringify(validate.errors));
        }
        const minimal = read('examples/minimal.' + format);
        delete minimal.publisher;
        assert.equal(validate(minimal), false);
        if (format === 'json') assert.equal(validate(read('examples/invalid-publisher.json')), false);
    });
}

test('jsonld.js reproduces the offline expansion and retains ordered RDF and open XML', async () => {
    const compact = read('examples/extended.jsonld');
    const graph = await jsonld.expand(compact, options);
    assert.deepEqual(graph, read('examples/extended.expanded.jsonld'));
    const [resource] = graph;
    const group = (name) => resource[base + 'terms/' + name][0];
    assert.deepEqual(group('subjects'), {});
    assert.deepEqual(
        group('titles')[prop + 'title'][0]['@list'].map((node) => node[rdf + 'value'][0]['@value']),
        ['Twice', 'Twice'],
    );
    const creator = group('creators')[prop + 'creator'][0]['@list'][0];
    assert.deepEqual(creator[prop + 'creatorName'][0][rdf + 'value'], [{ '@value': 'Messnetz', '@language': 'de' }]);
    const open = creator[prop + 'affiliation'][0]['@list'][0][base + 'terms/xml'][0];
    assert.equal(open['@type'], '@json');
    assert.equal(open['@value'].content[1].attributes['q:id'], '7');
    const location = group('geoLocations')[prop + 'geoLocation'][0]['@list'][0];
    assert.equal(location[base + 'terms/geoChildren'][0]['@list'].length, 3);
    const nquads = await jsonld.toRDF(compact, { ...options, format: 'application/n-quads' });
    assert.ok(nquads.includes('"Messnetz"@de'));
    assert.ok(nquads.includes(rdf + 'first'));
    assert.ok(nquads.includes(rdf + 'JSON'));
    const full = read('examples/full.jsonld');
    const polygon = full.geoLocations.geoLocation[0].geoChildren.find((item) => item.geoLocationPolygon);
    full.geoLocations.geoLocation[0].geoChildren.push(polygon);
    full.rightsList.rights[0].attrs.rightsURI = '../terms';
    const [expanded] = await jsonld.expand(full, options);
    const geo = expanded[base + 'terms/geoLocations'][0][prop + 'geoLocation'][0]['@list'][0];
    assert.equal(geo[base + 'terms/geoChildren'][0]['@list'].filter((item) => item[prop + 'geoLocationPolygon']).length, 2);
    assert.deepEqual(expanded[base + 'terms/rightsList'][0][prop + 'rights'][0]['@list'][0][prop + 'rightsURI'], [{ '@value': '../terms' }]);
    const ordered = expanded[base + 'terms/contributors'][0][prop + 'contributor'][0]['@list'];
    assert.deepEqual(
        ordered.map((item) => item[prop + 'contributorType'][0]['@value']),
        full.contributors.contributor.map((item) => item.attrs.contributorType),
    );
});
