import { metadata, SampleCard } from '@tests/vitest/pages/LandingPages/components/igsn-card-fixture';

import { expect, page, render, test } from '../helpers/test';

const current = { type: 'current', label: 'BGR Core Repository Spandau', has_email: true } as const;
const original = { type: 'original', label: 'Playwright', has_email: true } as const;
const contacts = metadata({ current_archive: current.label, repository_contacts: [current, original], sample_access: 'Private' });

function fieldBounds(label: string) {
    const term = page.getByText(label, { exact: true }).element();
    return { term: term.getBoundingClientRect(), value: term.nextElementSibling!.getBoundingClientRect() };
}

function expectButtonFits(type: 'current' | 'original') {
    const button = page.getByRole('button', { name: `Contact ${type} repository`, exact: true }).element();
    const box = button.getBoundingClientRect();
    const field = button.closest('dd')!.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(field.left - 1);
    expect(box.right).toBeLessThanOrEqual(field.right + 1);
    expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth + 1);
    expect(button.scrollHeight).toBeLessThanOrEqual(button.clientHeight + 1);
    expect(button.textContent).toBe('');
    expect(button.querySelector('svg')).toBeVisible();
}

test('keeps both envelope buttons in the value column of a narrow desktop card', async () => {
    await render(
        <div style={{ width: 304 }}>
            <SampleCard card="repositories" igsn={contacts} />
        </div>,
    );

    for (const label of ['Current Repository Contact', 'Original Repository Contact', 'Sample Access']) {
        const { term, value } = fieldBounds(label);
        expect(value.left).toBeGreaterThan(term.right);
    }
    const name = document.createRange();
    name.selectNodeContents(page.getByText(original.label, { exact: true }).element());
    expect(name.getClientRects()).toHaveLength(1);
    expectButtonFits('current');
    expectButtonFits('original');
});

test('keeps a contact without an email beside its label in a narrow card', async () => {
    await render(
        <div style={{ width: 304 }}>
            <SampleCard card="repositories" igsn={metadata({ repository_contacts: [{ ...current, has_email: false }] })} />
        </div>,
    );

    const { term, value } = fieldBounds('Current Repository Contact');
    expect(value.left).toBeGreaterThan(term.right);
    await expect.element(page.getByRole('button')).not.toBeInTheDocument();
});

test('reserves room for the action beside a long method label in a wide card', async () => {
    const igsn = { ...contacts, methods: [{ scheme: 'Imported method description '.repeat(5), value: 'Coring' }] };
    await render(
        <div style={{ width: 576 }}>
            <SampleCard card="general" fields={['method_entries', 'current_repository_contact']} igsn={igsn} />
        </div>,
    );

    const { term, value } = fieldBounds('Current Repository Contact');
    expect(value.left).toBeGreaterThan(term.right);
    expectButtonFits('current');
});

test('fits moved contacts on both sides of description groups with large text and unbroken names', async () => {
    const igsn = metadata({
        methods: [{ scheme: 'LongFieldName'.repeat(8), value: 'Coring' }],
        description_groups: [{ entries: [{ scheme: 'Rock', value: 'Granite' }] }],
        repository_contacts: [{ ...current, label: 'LongRepositoryName'.repeat(8) }, original],
    });
    document.documentElement.classList.add('font-large');
    try {
        await render(
            <div style={{ width: 240 }}>
                <SampleCard
                    card="general"
                    fields={['method_entries', 'current_repository_contact', 'description_groups', 'original_repository_contact']}
                    igsn={igsn}
                />
            </div>,
        );

        const card = page.getByRole('region', { name: 'General' }).element();
        expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
        expectButtonFits('current');
        expectButtonFits('original');
    } finally {
        document.documentElement.classList.remove('font-large');
    }
});

test('shows which repository each envelope contacts on hover', async () => {
    await render(<SampleCard card="repositories" igsn={contacts} />);
    for (const type of ['current', 'original']) {
        const label = `Contact ${type} repository`;
        await page.getByRole('button', { name: label, exact: true }).hover();
        await expect.element(page.getByRole('tooltip')).toHaveTextContent(label);
        // Move past the gap where Radix keeps the tooltip open on the way to its content.
        await page.getByText('Sample Access', { exact: true }).hover();
        await page.getByRole('heading', { name: 'Repositories' }).hover();
        await expect.element(page.getByRole('tooltip')).not.toBeInTheDocument();
    }
});

test('identifies each envelope on focus and opens the intended contact form with Enter', async ({ user }) => {
    await render(<SampleCard card="repositories" igsn={contacts} />);
    for (const contact of [current, original]) {
        const label = `Contact ${contact.type} repository`;
        const button = page.getByRole('button', { name: label, exact: true });
        button.element().focus();
        await expect.element(page.getByRole('tooltip')).toHaveTextContent(label);
        await user.keyboard('{Escape}');
        await expect.element(page.getByRole('tooltip')).not.toBeInTheDocument();
        await expect.element(button).toHaveFocus();
        await user.keyboard('{Enter}');
        const dialog = page.getByRole('dialog', { name: 'Contact Request' });
        await expect.element(dialog.getByText(contact.label, { exact: true })).toBeVisible();
        await user.keyboard('{Escape}');
        await expect.element(dialog).not.toBeInTheDocument();
    }
});
