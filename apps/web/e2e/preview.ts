import { expect, type Locator, type Page } from '@playwright/test';

// The preview: the whole product on one page, without a server. Each test starts
// signed in as the same guest, on a fixed evening, so the sample bookings never change.

export const EVENING = new Date('2027-01-08T15:10:00+01:00'); // a Friday
export const GUEST = {
  name: 'Sam Rivers', email: 'sam@example.com', birthDate: '1998-04-12', tastes: ['steak', 'kebab'], drinks: ['negroni'], moods: ['live_music'],
  diets: [] as string[], drinksAlcohol: true, marketId: 'nl', home: { lat: 52.3683, lng: 4.8903 }, homeLabel: 'Jordaan, Amsterdam', onboarded: true,
};

/** Only what the page itself says went wrong. A photo or a font from elsewhere is not in here. */
export function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  return problems;
}

/** The guest app, full size. */
export async function open(page: Page, profile: Partial<typeof GUEST> = {}): Promise<{ guest: Locator; problems: string[] }> {
  const problems = watch(page);
  await page.clock.install({ time: EVENING });
  await page.addInitScript((p) => {
    if (!localStorage.getItem('sento.preview.v2')) localStorage.setItem('sento.preview.v2', JSON.stringify({ signedIn: true, profile: p }));
  }, { ...GUEST, ...profile });
  await page.goto('/');
  const guest = page.locator('.app.guest');
  await expect(guest.locator('.card').first()).toBeVisible();
  return { guest, problems };
}

/** A guest's phone and a venue's tablet side by side, sharing one world. */
export async function tour(page: Page, profile?: Partial<typeof GUEST>): Promise<{ guest: Locator; venue: Locator; problems: string[] }> {
  const { guest, problems } = await open(page, profile);
  await guest.getByRole('button', { name: 'You', exact: true }).click();
  await guest.getByRole('link', { name: 'See how an evening works' }).click();
  await expect(page.locator('.stage')).toBeVisible();
  return { guest: page.locator('.phone'), venue: page.locator('.tablet'), problems };
}

export const visit = async (guest: Locator, name: string) => {
  await guest.locator('.card', { hasText: name }).locator('.card-main').click();
  await expect(guest.getByRole('heading', { level: 1, name })).toBeVisible();
  // The venue side follows to the same place and the same meal.
  await expect(guest.page().locator('.tablet .segmented [aria-pressed="true"]').first()).toHaveText('Dinner');
};
export const table = (side: Locator, label: string) => side.locator(`.table[data-table="${label}"]`);

/** A table nobody has all evening: free for the guest now, and empty in the venue's view. */
export async function emptyTable(guest: Locator): Promise<string> {
  const venue = guest.page().locator('.tablet');
  for (const t of await guest.locator('.table[data-look="free"]').all()) {
    const label = (await t.getAttribute('data-table'))!;
    if ((await table(venue, label).getAttribute('data-look')) === 'free') return label;
  }
  throw new Error('Every table has somebody');
}

/** Books a table that suits, and returns its number. */
export async function book(guest: Locator, name: string): Promise<string> {
  await visit(guest, name);
  const label = await emptyTable(guest);
  await table(guest, label).click();
  await guest.getByRole('button', { name: /^Hold it for|^Book it/ }).click();
  await guest.getByRole('button', { name: /^Pay|^Confirm/ }).click();
  await expect(guest.locator('.ticket-status')).toHaveText('Confirmed', { timeout: 10_000 });
  return label;
}
export const ask = async (guest: Locator, wish: string) => {
  await guest.getByLabel('Describe what you want').fill(wish);
  await guest.getByLabel('Describe what you want').press('Enter');
};
/** Every place in the list, in order, with its town. */
export const towns = async (guest: Locator) => (await guest.locator('.card-line').allTextContents()).map((x) => x.replace(/Sample$/, '').split(', ').at(-1)!.trim());
