import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import type { ExpressionSpecification, StyleSpecification, SymbolLayerSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';

import { englishMapLabels } from '@/lib/openfreemap-labels';

// Liberty and Dark use this branch even when an English name is available.
const nameField = (separator: string): ExpressionSpecification => [
    'case',
    ['has', 'name:nonlatin'],
    ['concat', ['get', 'name:latin'], separator, ['get', 'name:nonlatin']],
    ['coalesce', ['get', 'name_en'], ['get', 'name']],
];

function symbol(id: string, field: ExpressionSpecification | string): SymbolLayerSpecification {
    return { id, type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', layout: { 'text-field': field, 'text-size': 14 } };
}

function style(...layers: StyleSpecification['layers']): StyleSpecification {
    return { version: 8, sources: { openmaptiles: { type: 'vector' } }, layers };
}

function evaluate(layer: SymbolLayerSpecification, properties: Record<string, string>, zoom = 4) {
    const parsed = createExpression(layer.layout?.['text-field'], 'text-field');
    if (parsed.result === 'error') throw new Error(JSON.stringify(parsed.value));
    return parsed.value.evaluate({ zoom }, { type: 'Point', properties });
}

const egypt = { 'name:en': 'Egypt', 'name:latin': 'Egypt', 'name:nonlatin': 'مصر', name: 'مصر' };
const cairo = { 'name:en': 'Cairo', 'name:latin': 'Al-Qāhirah', 'name:nonlatin': 'القاهرة', name: 'القاهرة' };

describe('OpenFreeMap geographic names', () => {
    it.each(['label_country_1', 'place_country_major', 'label_city_capital', 'place_city_large'])(
        'selects one English name in %s even for non-Latin scripts',
        (id) => {
            const original = symbol(id, nameField('\n'));
            expect(evaluate(original, egypt)).toBe('Egypt\nمصر');
            const [layer] = englishMapLabels(style(original)).layers as SymbolLayerSpecification[];
            expect(evaluate(layer, egypt)).toBe('Egypt');
            expect(evaluate(layer, cairo, 6)).toBe('Cairo');
            expect(evaluate(layer, { ...cairo, name_en: 'Legacy', 'name:en': 'Cairo' })).toBe('Cairo');
        },
    );

    it.each([
        [{ name_en: 'Cairo', name: 'القاهرة' }, 'Cairo'],
        [{ 'name:en': '', name_en: 'Cairo', name: 'القاهرة' }, 'Cairo'],
        [{ name: 'القاهرة', 'name:latin': 'Al-Qāhirah', 'name:nonlatin': 'القاهرة' }, 'القاهرة'],
        [{ 'name:en': '', name_en: '', name: 'القاهرة' }, 'القاهرة'],
        [{ 'name:latin': 'Transliteration only' }, ''],
        [{}, ''],
    ] as const)('uses the first available name for %o', (properties, expected) => {
        const [layer] = englishMapLabels(style(symbol('highway-name-major', nameField(' ')))).layers as SymbolLayerSpecification[];
        expect(evaluate(layer, properties)).toBe(expected);
    });

    it('preserves filters, layout, sources and non-name text and does not mutate or relocalize a style', () => {
        const road = symbol('shield', ['to-string', ['get', 'ref']]);
        const address = symbol('address', ['concat', ['get', 'name'], ' ', ['get', 'housenumber']]);
        const icon = { ...symbol('icon', ''), layout: { 'icon-image': 'bus' } };
        const country = { ...symbol('country', ['get', 'name']), minzoom: 2, maxzoom: 9 };
        const input = style({ id: 'bg', type: 'background' }, road, address, icon, country, symbol('legacy', '{name}'));
        const result = englishMapLabels(input);
        expect(result.layers.slice(0, 4)).toEqual(input.layers.slice(0, 4));
        expect(evaluate(result.layers[1] as SymbolLayerSpecification, { name: 'Cairo', ref: 'A1' })).toBe('A1');
        expect(result.layers[4]).toMatchObject({ minzoom: 2, maxzoom: 9, layout: { 'text-size': 14 } });
        expect(evaluate(result.layers[4] as SymbolLayerSpecification, cairo)).toBe('Cairo');
        expect(evaluate(result.layers[5] as SymbolLayerSpecification, egypt)).toBe('Egypt');
        expect(country.layout?.['text-field']).toEqual(['get', 'name']);
        expect(result.sources).toBe(input.sources);
        expect(englishMapLabels(result)).toEqual(result);
    });
});
