import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DEFAULT_FIELD_LAYOUT, FIELD_CARDS, FIELD_LABELS } from '@/pages/LandingPages/lib/igsn-fields';

import { metadata, SampleCard } from './igsn-card-fixture';

describe('IGSN metadata placeholders', () => {
    it('keeps zeroes and skips empty measurements when a field is moved', () => {
        const igsn = metadata({
            depth_min: '0',
            sizes: [
                { id: 1, numeric_value: ' ', unit: 'm', type: 'length', label: 'Length' },
                { id: 2, numeric_value: '0.0000', unit: 'mm', type: 'diameter', label: 'Diameter' },
            ],
        });
        const { container } = render(<SampleCard card="general" fields={['minimum_depth', 'sizes']} igsn={igsn} />);
        expect([...container.querySelectorAll('dd')].map((node) => node.textContent)).toEqual(['0', 'Diameter: 0 mm']);
    });

    it.each(FIELD_CARDS)('shows N/A for every assigned empty field in %s, in order', (card) => {
        const igsn = metadata({
            user_code: ' ',
            sample_purpose: ' n/a ',
            parent: { igsn: ' ', doi: null, landing_page: { public_url: '/parent' } },
            methods: [{ scheme: 'Technique', value: ' ' }],
            description_groups: [{ entries: [{ scheme: 'Texture', value: ' ' }] }, { entries: [] }],
            material_descriptions: ['N/A'],
            sizes: [{ id: 1, numeric_value: null, unit: 'm', type: 'length', label: 'Length' }],
            repository_contacts: [{ type: 'current', label: ' ', has_email: false }],
        });
        const { container } = render(<SampleCard card={card} igsn={igsn} />);
        const fields = DEFAULT_FIELD_LAYOUT[card];
        if (!fields.length) {
            expect(container).toBeEmptyDOMElement();
            return;
        }

        expect([...container.querySelectorAll('dt')].map((node) => node.textContent)).toEqual(
            fields.map((field) => (field === 'classification' ? 'Material Classification' : FIELD_LABELS[field])),
        );
        expect([...container.querySelectorAll('dd')].map((node) => node.textContent)).toEqual(fields.map(() => 'N/A'));
        expect(container.querySelector('a, button')).toBeNull();
    });
});
