import { expect, test, type Page } from '@playwright/test';
import { fine } from './fine.ts';
import { emptyTable, EVENING, GUEST, open, table, tour, visit } from './preview.ts';

// For people who cannot see the screen, or cannot use a mouse. The program finds perhaps half of what can be
// wrong: names, roles, contrast, headings. The rest of this file is about where the keyboard is, and about small screens.

test.use({ contextOptions: { reducedMotion: 'reduce' } });

test('every screen of a new guest has names, headings and enough contrast', async ({ page }) => {
  await page.clock.install({ time: EVENING });
  await page.goto('/');
  await fine(page, 'Welcome');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await fine(page, 'Where from');
  await page.getByRole('combobox').fill('groni');
  await expect(page.getByRole('option').first()).toBeVisible();
  await fine(page, 'Where from, with suggestions');
  await page.getByRole('option').first().click();
  const next = page.getByRole('button', { name: 'Continue' });
  await next.click();
  // Whoever cannot see it hears that there is a new question.
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await page.getByLabel('Date of birth').fill('2015-01-01');
  await expect(page.getByLabel('Date of birth')).toHaveAccessibleDescription(/You need to be 16/);
  await fine(page, 'How old, too young');
  await page.getByLabel('Date of birth').fill('1998-04-12');
  await next.click();
  await page.getByRole('button', { name: 'Seafood' }).click();
  await fine(page, 'Tastes');
  await next.click();
  await fine(page, 'Drinks');
  await next.click();
  await fine(page, 'Diets');
});

test('every screen of a guest has names, headings and enough contrast', async ({ page }) => {
  const { guest } = await open(page);
  await fine(page, 'Explore');
  await guest.locator('.place-button').click();
  await fine(page, 'Another starting point');
  await page.keyboard.press('Escape');
  await guest.locator('.when-button').click();
  await fine(page, 'When');
  await page.keyboard.press('Escape');
  await guest.getByRole('button', { name: 'Filters' }).click();
  await fine(page, 'Filters');
  await page.keyboard.press('Escape');
  await guest.getByRole('button', { name: 'Show on the map' }).click();
  await expect(guest.locator('.map-pin').first()).toBeVisible();
  await fine(page, 'Map');
  await guest.getByRole('button', { name: 'Show as a list' }).click();
  await guest.getByRole('button', { name: 'Bars' }).click();
  await guest.locator('.card', { hasText: 'Avondrood' }).locator('.card-main').click();
  await expect(guest.locator('.floor-plan')).toBeVisible();
  await guest.getByRole('button', { name: 'Save Avondrood' }).click();
  await fine(page, 'A bar, in the dark');
  await guest.getByRole('button', { name: 'Back' }).click();
  await guest.getByRole('button', { name: 'Only places I saved' }).click();
  await expect(guest.locator('.card')).toHaveCount(1);
  await fine(page, 'Saved places');
});

test('every step of a booking has names, headings and enough contrast', async ({ page }) => {
  const { guest, venue } = await tour(page);
  await visit(guest, 'Rook & Rund');
  await table(guest, await emptyTable(guest)).click();
  await fine(page, 'A table', '.phone');
  await guest.getByRole('button', { name: /^Hold it for/ }).click();
  await expect(guest.getByRole('timer')).toBeVisible();
  await fine(page, 'Checkout', '.phone');
  await guest.getByRole('button', { name: /^Pay/ }).click();
  await expect(guest.locator('.ticket-status')).toHaveText('Confirmed', { timeout: 10_000 });
  await guest.getByRole('button', { name: 'Make the link' }).click();
  await fine(page, 'Booking', '.phone');
  await guest.getByRole('button', { name: 'Change time, table or people' }).click();
  await expect(guest.locator('.floor-plan')).toBeVisible();
  await fine(page, 'Change a booking', '.phone');
  await guest.getByRole('button', { name: 'Back' }).click();
  await guest.getByRole('button', { name: 'I cannot make it' }).click();
  await fine(page, 'Cancel', '.phone');
  await page.keyboard.press('Escape');
  await guest.getByRole('button', { name: 'Bookings' }).click();
  await fine(page, 'Bookings', '.phone');
  await guest.getByRole('button', { name: 'You', exact: true }).click();
  await fine(page, 'You', '.phone');
  await venue.locator('.table[data-look="taken"], .table[data-look="due"]').first().click();
  await fine(page, 'The floor', '.tablet');
});

test('every screen of a venue has names, headings and enough contrast', async ({ page }) => {
  const { guest, venue } = await tour(page);
  await visit(guest, 'Rook & Rund');
  await fine(page, 'The floor', '.tablet');
  await table(venue, await emptyTable(guest)).click();
  await venue.getByRole('button', { name: 'Booked by phone' }).click();
  await fine(page, 'A booking by phone', '.tablet');
  await venue.getByLabel('Phone number').fill('06 1234 5678');
  await venue.getByRole('button', { name: 'Write it down' }).click();
  await fine(page, 'What the venue wrote down', '.tablet');
  await venue.getByRole('button', { name: 'Move to another table' }).click();
  await fine(page, 'Choosing another table', '.tablet');
  await venue.getByRole('group', { name: /^Tap a free table/ }).getByRole('button', { name: 'Cancel' }).click();
  for (const tab of ['Plan', 'Menu', 'Offers', 'Settings', 'Insights']) {
    await venue.getByRole('button', { name: tab, exact: true }).click();
    await expect(venue.locator('main > *').first()).toBeVisible();
    await expect(venue.locator('main .loading')).toHaveCount(0);
    await fine(page, tab, '.tablet');
  }
  await venue.getByRole('button', { name: 'Menu', exact: true }).click();
  await venue.getByRole('button', { name: /^More about/ }).first().click();
  await fine(page, 'A dish', '.tablet');
  await venue.getByRole('button', { name: 'New place' }).click();
  await fine(page, 'New place', '.tablet');
});

test('a table can be booked without a mouse, and the keyboard is never lost', async ({ page }) => {
  const { guest } = await open(page);
  const card = guest.locator('.card', { hasText: 'Rook & Rund' }).locator('.card-main');
  await card.focus();
  await page.keyboard.press('Enter');
  await expect(guest.getByRole('heading', { level: 1, name: 'Rook & Rund' })).toBeFocused();
  const chosen = table(guest, (await guest.locator('.table[data-look="free"]').first().getAttribute('data-table'))!);
  await chosen.focus();
  await page.keyboard.press('Enter');
  await expect(chosen).toHaveAttribute('aria-pressed', 'true');
  await guest.getByRole('button', { name: /^Hold it for/ }).focus();
  await page.keyboard.press('Enter');
  await expect(guest.getByRole('heading', { level: 1, name: 'Rook & Rund' })).toBeFocused();
  await guest.getByRole('button', { name: /^Pay/ }).focus();
  await page.keyboard.press('Enter');
  await expect(guest.locator('.ticket-status')).toHaveText('Confirmed', { timeout: 10_000 });
  await expect(guest.locator('.ticket h1')).toBeFocused();
});

test('back in the list, the keyboard is on the place that was open', async ({ page }) => {
  const { guest } = await open(page);
  const card = guest.locator('.card').nth(3).locator('.card-main');
  await card.focus();
  await page.keyboard.press('Enter');
  await expect(guest.getByRole('heading', { level: 1 }).last()).toBeFocused();
  await guest.getByRole('button', { name: 'Back' }).click();
  await expect(card).toBeFocused();
});

test('nothing sticks out on the narrowest phone, which is also a laptop at four times the size', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { guest } = await open(page, { diets: ['vegetarian'] });
  const fits = async (screen: string) => {
    const out = await page.evaluate(() => [...document.querySelectorAll('.app *')].filter((e) => {
      const r = e.getBoundingClientRect();
      // What is meant to be swiped sideways may.
      return r.width > 0 && getComputedStyle(e).visibility !== 'hidden' && (r.right > innerWidth + 1 || r.left < -1) && !e.closest('svg, .day-strip, .time-strip, .offers, .map, .sr, .cloth, .photos');
    }).map((e) => `${e.tagName}.${e.className}`));
    expect([screen, ...out]).toEqual([screen]);
  };
  await fits('Explore');
  await guest.locator('.when-button').click();
  await fits('When');
  await page.keyboard.press('Escape');
  await visitAlone(page);
  await fits('A place');
  await guest.locator('.table[data-look="free"]').first().click();
  await fits('A table');
  await guest.getByRole('button', { name: /^Hold it for/ }).click();
  await expect(guest.getByRole('timer')).toBeVisible();
  await fits('Checkout');
  await guest.getByRole('button', { name: /^Pay/ }).click();
  await expect(guest.locator('.ticket-status')).toHaveText('Confirmed', { timeout: 10_000 });
  await fits('Booking');
  await guest.getByRole('button', { name: 'Change time, table or people' }).click();
  await expect(guest.locator('.floor-plan')).toBeVisible();
  await fits('Change a booking');
  await guest.getByRole('button', { name: 'You', exact: true }).click();
  await fits('You');
});

const visitAlone = async (page: Page) => {
  await page.locator('.card', { hasText: 'Rook & Rund' }).locator('.card-main').click();
  await expect(page.locator('.floor-plan')).toBeVisible();
};
