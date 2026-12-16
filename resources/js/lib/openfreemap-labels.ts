import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';

// MapLibre converts a missing value to '' with to-string. Coalesce alone
// would stop at an empty translation and hide a valid local name.
const englishName: ExpressionSpecification = [
    'let',
    'english',
    ['to-string', ['get', 'name:en']],
    'legacy',
    ['to-string', ['get', 'name_en']],
    ['case', ['!=', ['var', 'english'], ''], ['var', 'english'], ['!=', ['var', 'legacy'], ''], ['var', 'legacy'], ['to-string', ['get', 'name']]],
];

const nameKeys = new Set(['name', 'name_en', 'name:en', 'name:latin', 'name:nonlatin']);

// Restrict replacement to name-only fields. A shield, address or formatted
// label can reference a name alongside other information that must survive.
function isNameField(field: unknown): boolean {
    if (typeof field === 'string') return field === '{name}';
    if (!Array.isArray(field)) return false;
    const [operator, ...args] = field;
    if (operator === 'get' || operator === 'has') return args.length === 1 && nameKeys.has(args[0]);
    return (
        ['case', 'concat', 'coalesce'].includes(operator) &&
        args.some(Array.isArray) &&
        args.every((arg) => (typeof arg === 'string' ? arg.trim() === '' : isNameField(arg)))
    );
}

export function englishMapLabels(style: StyleSpecification): StyleSpecification {
    return {
        ...style,
        layers: style.layers.map((layer) => {
            if (layer.type !== 'symbol' || !isNameField(layer.layout?.['text-field'])) return layer;
            // Replace the entire bilingual branch, including name:latin and name:nonlatin.
            return { ...layer, layout: { ...layer.layout, 'text-field': englishName } };
        }),
    };
}
