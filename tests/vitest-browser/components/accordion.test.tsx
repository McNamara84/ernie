import { describe } from 'vitest';

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';

import { expect, page, render, test } from '../helpers/test';

describe('Accordion', () => {
    // Focus and Playwright clicks scroll a control into view. If the section can scroll itself while it
    // opens, its content moves up and then slides back with every frame. A click is then pressed on the
    // button, released below it, and lost.
    test('keeps the content in place when a button is scrolled into view while the section opens', async () => {
        await render(
            <Accordion type="single" collapsible>
                {/* A slower animation leaves time to scroll before the section is fully open. */}
                <style>{'[data-slot="accordion-content"] { animation-duration: 1s !important; }'}</style>
                <AccordionItem value="section">
                    <AccordionTrigger>Section</AccordionTrigger>
                    <AccordionContent>
                        <div style={{ height: 300 }}>Text above the button</div>
                        <button type="button">Add entry</button>
                    </AccordionContent>
                </AccordionItem>
            </Accordion>,
        );
        await page.getByRole('button', { name: 'Section' }).click();
        const button = page.getByText('Add entry').element();
        const content = button.closest<HTMLElement>('[data-slot="accordion-content"]')!;
        const distance = () => button.getBoundingClientRect().top - content.getBoundingClientRect().top;

        button.scrollIntoView({ block: 'nearest' });

        expect(content.clientHeight).toBeLessThan(content.scrollHeight);
        expect(content.scrollTop).toBe(0);
        expect(distance()).toBe(300);
        await Promise.all(content.getAnimations().map((animation) => animation.finished));
        expect(distance()).toBe(300);
        await expect.element(page.getByRole('button', { name: 'Add entry' })).toBeVisible();
    });
});
