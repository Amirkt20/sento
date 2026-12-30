import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** WCAG 2.2 AA, and what the people who make the checker advise on top of it. */
export async function fine(page: Page, screen: string, only?: string): Promise<void> {
  let look = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']);
  // On the tour two apps share one page, so there are two of what there should be one of.
  if (only) look = look.include(only).disableRules(['landmark-no-duplicate-main', 'landmark-main-is-top-level']);
  const { violations } = await look.analyze();
  expect(violations.map((v) => `${screen}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`)).toEqual([]);
}
