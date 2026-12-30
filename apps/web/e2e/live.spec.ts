import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fine } from './fine.ts';

// The real app against the real API, worker, Postgres and Redis. Every person has a browser of their own.

// Close them, or their phones keep listening in the next test.
test.afterEach(async ({ browser }) => {
  for (const context of browser.contexts()) await context.close();
});

const unique = () => Math.random().toString(36).slice(2, 9);
const PASSWORD = 'a long enough password';
const OPERATOR = { email: 'operator@example.com', password: 'only-for-this-machine' };

/** `problems` is what went wrong on the page, and everything it wanted but may not have. */
async function newPage(browser: Browser, size = { width: 420, height: 860 }): Promise<{ page: Page; problems: string[] }> {
  const context = await browser.newContext({ viewport: size, locale: 'en-GB', timezoneId: 'Europe/Amsterdam' });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  await context.exposeFunction('refused', (what: string) => void problems.push(what));
  await context.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { refused: (x: string) => void }).refused(`${e.violatedDirective} ${e.blockedURI}`)));
  // The land registry is not part of the test. Without an answer the app draws its own map.
  await context.route(/pdok\.nl/, (route) => route.abort());
  return { page, problems };
}

async function signUp(page: Page, name: string, path = '/'): Promise<string> {
  const email = `${name.toLowerCase().replaceAll(' ', '.')}.${unique()}@example.com`;
  await page.goto(path);
  await page.getByRole('button', { name: 'Sign up with email' }).click();
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  return email;
}

async function signIn(page: Page, who: { email: string; password: string }, path = '/'): Promise<void> {
  await page.goto(path);
  await page.getByRole('button', { name: 'I already have an account' }).click();
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password').fill(who.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

const suggestion = (page: Page) => page.locator('[role=listbox]').getByRole('option').first();

/** A new guest, all the way to their first list. */
async function guest(browser: Browser, name = 'Noor Test', birth = '1994-03-02', town = 'Amsterdam', prepare: (page: Page) => Promise<void> = async () => {}) {
  const { page, problems } = await newPage(browser);
  await prepare(page);
  const email = await signUp(page, name);
  const next = page.getByRole('button', { name: 'Continue' });
  await page.getByRole('combobox').fill(town);
  await suggestion(page).click();
  await next.click();
  await page.locator('input[type=date]').fill(birth);
  await next.click();
  await page.getByRole('button', { name: 'Steak' }).click();
  await next.click();
  if (new Date().getFullYear() - Number(birth.slice(0, 4)) > 21) await next.click();
  await page.getByRole('button', { name: 'Show me tables' }).click();
  await expect(page.locator('.card').first()).toBeVisible();
  return { page, problems, email };
}

/** Opens a venue for two, on the first day from `day` on that still has a table at the usual time. */
async function visit(page: Page, name: string, day: number): Promise<void> {
  await page.locator('.card', { hasText: name }).locator('.card-main').click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  for (let i = day; i < day + 5; i++) {
    await page.locator('.day-strip button').nth(i).click();
    await expect(page.locator('.plan-box:not([inert]) .floor-plan')).toBeVisible();
    if (await page.locator('.table[data-look="free"]').count()) return;
  }
  throw new Error(`${name} is full all week`);
}
const table = (page: Page, label: string) => page.locator(`.table[data-table="${label}"]`);

/** Takes the first free table and pays for it. */
async function book(page: Page): Promise<string> {
  const free = page.locator('.table[data-look="free"]').first();
  const label = (await free.getAttribute('data-table'))!;
  await free.click();
  await page.getByRole('button', { name: /^Hold it for|^Book it/ }).click();
  await page.getByRole('button', { name: /^Pay|^Confirm/ }).click();
  await expect(page.locator('.ticket-status')).toHaveText('Confirmed');
  return label;
}

test('a guest signs up, books, and is still signed in after a reload', async ({ browser }) => {
  const { page, problems } = await guest(browser);
  await visit(page, 'Rook & Rund', 6);
  const free = page.locator('.table[data-look="free"]').first();
  const label = (await free.getAttribute('data-table'))!;
  await free.click();
  await page.getByRole('button', { name: /^Hold it for/ }).click();
  await expect(page.getByText(`Table ${label} is held for you`)).toBeVisible();
  // Nobody should think that this is a real payment.
  await expect(page.getByText('Test version: no real money moves.')).toBeVisible();
  await page.getByRole('button', { name: /^Pay/ }).click();
  await expect(page.locator('.ticket-status')).toHaveText('Confirmed');
  const code = await page.locator('.ticket-code b').textContent();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Add to my calendar' }).click()]);
  expect(file.suggestedFilename()).toBe(`sento-${code}.ics`);
  expect(readFileSync(await file.path(), 'utf8')).toContain(`Your code is ${code}`);
  // A day later suits them better. The address of that screen works by itself, too.
  await page.getByRole('button', { name: 'Change time, table or people' }).click();
  await expect(page).toHaveURL(/\/booking\/eu_[^/]+\/change$/);
  await page.reload();
  const day = page.locator('.day-strip [aria-pressed="true"]');
  const before = await day.textContent();
  for (let i = 7; await page.getByRole('button', { name: 'Change to this' }).count() === 0; i++) {
    await page.locator('.day-strip button').nth(i).click();
    await expect(page.locator('.plan-box:not([inert]) .floor-plan')).toBeVisible();
    if (await page.locator('.table[data-look="free"]').count()) await page.locator('.table[data-look="free"]').first().click();
  }
  expect(await day.textContent()).not.toBe(before);
  await page.getByRole('button', { name: 'Change to this' }).click();
  await expect(page.locator('.messages')).toContainText('Your code is still the same.');
  await page.reload();
  await expect(page.locator('.ticket-code b')).toHaveText(code!);
  await page.getByRole('button', { name: 'You', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign up with email' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign up with email' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('anybody can read what we keep and what we agree on, without an account', async ({ browser }) => {
  const { page, problems } = await newPage(browser);
  await page.goto('/');
  // Next to the app, so that nothing somebody has typed gets lost.
  const [privacy] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: 'What we keep about you' }).click()]);
  await expect(privacy.getByRole('heading', { level: 1, name: 'What we keep about you' })).toBeVisible();
  await expect(privacy.getByText('It keeps you signed in, for up to 60 days.')).toBeVisible();
  // No Google button and no Stripe here, so the page does not name them.
  await expect(privacy.getByText(/Google knows|Stripe/)).toHaveCount(0);
  await expect(privacy).toHaveTitle('What we keep about you (Sento)');
  await fine(privacy, 'Privacy');
  await page.goto('/terms');
  await expect(page.getByRole('heading', { name: 'The deposit' })).toBeVisible();
  await fine(page, 'Terms');
  await page.goto('/accessibility');
  await expect(page.getByRole('heading', { name: 'What does not work well yet' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  await fine(page, 'Accessibility');
  await page.getByRole('link', { name: 'Sento' }).click();
  await expect(page.getByRole('button', { name: 'Sign up with email' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('the far north and the deep south have their own places, and the map has them all', async ({ browser }) => {
  const { page, problems } = await guest(browser, 'Femke Frisia', '1988-08-08', 'Leeuwarden');
  await expect(page.locator('.card-line').first()).toContainText('Leeuwarden');
  await page.getByLabel('Describe what you want').fill('steak in Maastricht');
  await page.getByLabel('Describe what you want').press('Enter');
  await expect(page.locator('.card-line').first()).toContainText('Maastricht');
  await page.getByRole('button', { name: 'Show on the map' }).click();
  for (let i = 0; i < 12; i++) await page.getByRole('button', { name: 'Zoom out' }).click({ force: true });
  await page.getByRole('button', { name: /^Remove filter: steak/ }).click();
  await expect.poll(async () => (await page.locator('.map-town').allTextContents()).reduce((n, x) => n + Number(x), 0)).toBeGreaterThan(65);
  expect(problems).toEqual([]);
});

test('a table taken by one guest changes colour on another guest’s phone, and on the venue’s tablet', async ({ browser }) => {
  const [a, b] = await Promise.all([guest(browser, 'Ada First'), guest(browser, 'Ben Second')]);
  const host = await newPage(browser, { width: 1000, height: 800 });
  await signIn(host.page, OPERATOR, '/venue-app');
  await host.page.locator('.host-venue select').selectOption({ label: 'Rook & Rund' });
  await expect(host.page.locator('.floor-plan')).toBeVisible();

  await Promise.all([visit(a.page, 'Rook & Rund', 4), visit(b.page, 'Rook & Rund', 4)]);
  const label = (await a.page.locator('.table[data-look="free"]').first().getAttribute('data-table'))!;
  await expect(table(b.page, label)).toHaveAttribute('data-look', 'free');
  await table(a.page, label).click();
  await a.page.getByRole('button', { name: /^Hold it for/ }).click();
  await expect(a.page.getByText(`Table ${label} is held for you`)).toBeVisible();
  // Ben has not touched anything.
  await expect(table(b.page, label)).toHaveAttribute('data-look', 'held', { timeout: 5000 });
  await a.page.getByRole('button', { name: /^Pay/ }).click();
  await expect(table(b.page, label)).toHaveAttribute('data-look', 'taken', { timeout: 5000 });
  await expect(host.page.locator('.messages')).toContainText('Ada First');
  expect([...a.problems, ...b.problems, ...host.problems]).toEqual([]);
});

test('the venue gives a guest another table, and their phone shows it while they look at it', async ({ browser }) => {
  const { page, problems } = await guest(browser, 'Ida Moved');
  const host = await newPage(browser, { width: 1000, height: 900 });
  await signIn(host.page, OPERATOR, '/venue-app');
  await host.page.locator('.host-venue select').selectOption({ label: 'Rook & Rund' });
  await visit(page, 'Rook & Rund', 5);
  const [date, label] = [await page.locator('.day-later input').inputValue(), await book(page)];
  await host.page.locator('.day-later input').fill(date);
  await host.page.locator('.tonight-top .segmented').getByRole('button', { name: 'Dinner' }).click();
  await host.page.locator('.arrivals button', { hasText: 'Ida Moved' }).click();
  await host.page.getByRole('button', { name: 'Move to another table' }).click();
  await expect(table(host.page, label)).toHaveAttribute('data-look', 'yours');
  const free = host.page.locator('.table[data-look="free"]').first();
  const next = (await free.getAttribute('data-table'))!;
  await free.click();
  await expect(host.page.locator('.messages')).toContainText(`Ida Moved now has table ${next}.`);
  await expect(page.locator('.ticket')).toContainText(next, { timeout: 5000 });
  await expect(page.getByText('Rook & Rund has given you another table.')).toBeVisible();

  // Now that table is free, and somebody rings.
  await table(host.page, label).click();
  await host.page.getByRole('button', { name: 'Booked by phone' }).click();
  const name = `Familie ${unique()}`;
  await host.page.getByLabel('Name').fill(name);
  await host.page.getByRole('button', { name: 'Write it down' }).click();
  await expect(host.page.locator('.arrivals li', { hasText: name })).toContainText(label);
  await host.page.locator('.host-booking', { hasText: name }).getByRole('button', { name: 'Change' }).click();
  await host.page.getByLabel('Phone number').fill('020 123 4567');
  await host.page.getByRole('button', { name: 'Save' }).click();
  await expect(host.page.getByRole('link', { name: '020 123 4567' })).toBeVisible();
  await host.page.locator('.host-booking', { hasText: name }).getByRole('button', { name: 'They are not coming' }).click();
  await expect(host.page.locator('.arrivals li', { hasText: name })).toHaveCount(0);
  expect([...problems, ...host.problems]).toEqual([]);
});

test('a saved place is still there the next time, and so is whether they want to hear from it', async ({ browser }) => {
  const { page, problems } = await guest(browser, 'Sara Saves');
  await page.getByRole('button', { name: 'Save Rook & Rund' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Only places I saved' }).click();
  await expect(page.locator('.card')).toHaveCount(1);
  await page.locator('.card-main').click();
  const news = page.getByRole('switch', { name: /^Tell me what is new here/ });
  await expect(news).toBeChecked();
  const [stored] = await Promise.all([page.waitForResponse((r) => r.url().includes('/saved/') && r.request().method() === 'PUT'), news.click()]);
  expect(stored.status()).toBe(204);
  await page.reload();
  await expect(news).not.toBeChecked();
  const [gone] = await Promise.all([page.waitForResponse((r) => r.url().includes('/saved/') && r.request().method() === 'DELETE'), page.getByRole('button', { name: 'Save Rook & Rund' }).click()]);
  expect(gone.status()).toBe(204);
  await expect(news).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('friends answer without an account, and the host’s phone shows it at once', async ({ browser }) => {
  const host = await guest(browser, 'Hanna Host');
  await visit(host.page, 'Rook & Rund', 5);
  await book(host.page);
  await host.page.getByRole('button', { name: 'Make the link' }).click();
  await expect(host.page.getByText('1 of 2 are coming')).toBeVisible();
  const link = (await host.page.getByRole('link', { name: 'See what they see' }).getAttribute('href'))!;
  const friend = await newPage(browser);
  // In a train, the first time does not come through. That is no reason to say that the booking is gone.
  await friend.page.context().route(/\/v1\/join\//, (route) => route.abort());
  await friend.page.goto(link);
  await expect(friend.page.getByRole('heading', { name: 'This did not load' })).toBeVisible({ timeout: 10_000 });
  await friend.page.context().unroute(/\/v1\/join\//);
  await friend.page.getByRole('button', { name: 'Try again' }).click();
  await expect(friend.page.getByRole('heading', { name: 'Hanna saved you a chair' })).toBeVisible();
  await friend.page.getByLabel('Your name').fill('Fien');
  await friend.page.locator('.seat[data-state="free"]').first().click();
  await friend.page.getByRole('button', { name: /^vegan$/i }).click();
  await friend.page.getByRole('button', { name: 'I am coming' }).click();
  await expect(friend.page.getByText('See you there, Fien.')).toBeVisible();
  await expect(host.page.getByText('2 of 2 are coming')).toBeVisible({ timeout: 5000 });
  await expect(host.page.locator('.invite')).not.toContainText(/vegan/i);
  // Coming back on the same phone changes the answer instead of adding a second one.
  await friend.page.reload();
  await friend.page.getByRole('button', { name: 'Change my answer' }).click();
  await friend.page.getByRole('button', { name: 'I cannot make it' }).click();
  await expect(host.page.getByText('1 of 2 are coming')).toBeVisible({ timeout: 5000 });
  expect([...host.problems, ...friend.problems]).toEqual([]);
});

test('somebody under eighteen never sees a bar', async ({ browser }) => {
  const year = new Date().getFullYear() - 17;
  const { page } = await guest(browser, 'Tim Teen', `${year}-01-02`);
  await page.getByRole('button', { name: 'Bars' }).click();
  await expect(page.locator('.gate')).toBeVisible();
  await expect(page.locator('.card', { hasText: 'Avondrood' })).toHaveCount(0);
  // Nor by typing the address.
  await page.goto('/venue/eu_avondrood');
  await expect(page.getByRole('button', { name: /^Hold it for|^Book it/ })).toHaveCount(0);
});

test('an owner opens a new bar, the operator lets it in, a colleague joins, and a guest books it', async ({ browser }) => {
  const name = `Bar ${unique()}`;
  const colleague = await newPage(browser, { width: 1000, height: 800 });
  const colleagueEmail = await signUp(colleague.page, 'Cas Colleague', '/venue-app');
  await expect(colleague.page.getByText('List your first place')).toBeVisible();

  const owner = await newPage(browser, { width: 1100, height: 860 });
  await signUp(owner.page, 'Olivia Owner', '/venue-app');
  await owner.page.locator('.scroller').getByRole('button', { name: 'New place' }).click();
  await owner.page.getByRole('button', { name: 'Bar', exact: true }).click();
  await owner.page.getByLabel('Name').fill(name);
  await owner.page.getByRole('combobox', { name: 'Where is your door?' }).fill('1015');
  await suggestion(owner.page).click();
  await owner.page.getByLabel('Street and number').fill('Prinsengracht 1');
  await owner.page.getByLabel('Postcode').fill('1015 A');
  await owner.page.getByLabel('Phone number').fill('020 123 4567');
  await expect(owner.page.getByText('A postcode looks like 1012 AB.')).toBeVisible();
  await owner.page.getByLabel('Postcode').fill('1015 AA');
  await owner.page.getByLabel('Chamber of Commerce number').fill('12345678');
  await owner.page.locator('.new-venue .chip').first().click();
  await owner.page.getByRole('button', { name: 'Continue' }).click();
  await owner.page.getByRole('button', { name: 'Open for bookings' }).click();
  await expect(owner.page.locator('.host-venue select')).toContainText(name);
  await expect(owner.page.getByText('We are checking this place.')).toBeVisible();

  // A picture, through the real upload.
  await owner.page.getByRole('button', { name: 'Settings' }).click();
  await expect(owner.page.locator('.own-page').getByRole('link')).toHaveAttribute('href', /^http:\/\/localhost:4000\/venue\/eu_/);
  const png = await owner.page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 2400, height: 1600 });
    const g = c.getContext('2d')!;
    g.fillStyle = '#a43'; g.fillRect(0, 0, 2400, 1600); g.fillStyle = '#fdf2d8'; g.fillRect(600, 300, 1200, 1000);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  await owner.page.getByLabel('Add photos').setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(owner.page.locator('.photo-edit img')).toHaveCount(1);

  await owner.page.getByLabel('Email of their account').fill(colleagueEmail);
  await owner.page.getByRole('button', { name: 'Add to the team' }).click();
  // Whose address it is, only a place that somebody has looked at gets to hear.
  await expect(owner.page.locator('.team')).toContainText(colleagueEmail);
  await expect(owner.page.locator('.team')).not.toContainText('Cas');
  // The colleague's tablet notices by itself, and shows a host only the evening.
  await expect(colleague.page.locator('.host-venue select')).toContainText(name, { timeout: 10_000 });
  await expect(colleague.page.locator('.host-tabs button')).toHaveCount(1);

  const { page } = await guest(browser);
  await page.getByRole('button', { name: 'Bars' }).click();
  await expect(page.locator('.card').first()).toBeVisible();
  await expect(page.locator('.card', { hasText: name })).toHaveCount(0);

  const boss = await newPage(browser, { width: 1000, height: 800 });
  await signIn(boss.page, OPERATOR, '/venue-app');
  await boss.page.getByRole('button', { name: 'To check' }).click();
  await boss.page.locator('.to-check', { hasText: name }).getByRole('button', { name: 'Approve' }).click();
  await expect(boss.page.locator('.to-check', { hasText: name })).toHaveCount(0);
  // The owner's tablet hears about it.
  await expect(owner.page.getByText('We are checking this place.')).toHaveCount(0, { timeout: 5000 });
  // How the whole site is doing is only for whoever runs it.
  await boss.page.getByRole('button', { name: 'Whole site' }).click();
  await expect(boss.page.getByRole('heading', { name: 'How Sento is doing' })).toBeVisible();
  await expect(boss.page.locator('.figures').first()).toContainText(/real places? open/);
  await fine(boss.page, 'The numbers of the site');
  await expect(owner.page.getByRole('button', { name: 'Whole site' })).toHaveCount(0);

  await page.reload();
  await page.getByRole('button', { name: 'Bars' }).click();
  await visit(page, name, 1);
  await expect.poll(() => page.locator('.photos img, .venue-photos img, .venue-screen img').first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100);
  await book(page);
  await expect(owner.page.locator('.messages')).toContainText('Noor Test');
  expect([...owner.problems, ...colleague.problems, ...boss.problems]).toEqual([]);
});

test('somebody says that a place is not real, and the operator takes it offline and lets it back in', async ({ browser }) => {
  const { page: visitor, problems } = await newPage(browser);
  await visitor.goto('/venue/eu_kaneelhuis');
  await visitor.getByRole('button', { name: 'Something wrong here?' }).click();
  const sheet = visitor.getByRole('dialog', { name: 'What is wrong here?' });
  await expect(sheet.getByRole('button', { name: 'Tell us' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'It does not exist, or it has closed' }).click();
  await sheet.getByLabel('What did you see?').fill('There is a bike shop at this address.');
  await sheet.getByLabel('Your email address, if you want an answer').fill('neighbour@example.com');
  await fine(visitor, 'Report a place');
  await sheet.getByRole('button', { name: 'Tell us' }).click();
  await expect(visitor.locator('.messages')).toContainText('you hear from us');

  const boss = await newPage(browser, { width: 1100, height: 860 });
  await signIn(boss.page, OPERATOR, '/venue-app');
  await boss.page.getByRole('button', { name: 'To check' }).click();
  const place = boss.page.locator('.to-check', { hasText: 'There is a bike shop at this address.' });
  await expect(place).toContainText('neighbour@example.com');
  await fine(boss.page, 'What people told us');
  await place.getByRole('button', { name: 'Take it offline' }).click();
  const sure = boss.page.getByRole('dialog');
  await expect(sure.getByRole('button', { name: 'Take it offline' })).toBeDisabled();
  await sure.getByLabel('Why').fill('It is a bike shop.');
  await sure.getByRole('button', { name: 'Take it offline' }).click();
  await expect(boss.page.getByText('Offline. Guests do not see it.')).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByText('This place is not here any more')).toBeVisible();
  await expect(visitor.getByText('Kaneelhuis')).toHaveCount(0);

  await boss.page.getByRole('button', { name: 'Show it again' }).click();
  await expect(boss.page.getByRole('heading', { name: 'Nothing to check' })).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByRole('button', { name: 'Something wrong here?' })).toBeVisible();
  expect([...problems, ...boss.problems]).toEqual([]);
});

test('somebody with a link looks around first, and finds their table again after signing up', async ({ browser }) => {
  const { page, problems } = await newPage(browser);
  await page.goto('/venue/eu_rookrund');
  await expect(page.getByRole('heading', { level: 1, name: 'Rook & Rund' })).toBeVisible();
  for (let i = 6; !await page.locator('.table[data-look="free"]').count(); i++) {
    await page.locator('.day-strip button').nth(i).click();
    await expect(page.locator('.plan-box:not([inert]) .floor-plan')).toBeVisible();
  }
  await fine(page, 'A place, without an account');
  const free = page.locator('.table[data-look="free"]').first();
  const label = (await free.getAttribute('data-table'))!;
  await free.click();
  const day = await page.locator('.day-strip [aria-pressed="true"]').textContent();
  await page.getByRole('button', { name: 'Sign up for this table' }).click();
  await page.getByRole('button', { name: 'Sign up with email' }).click();
  await page.getByLabel('Your name').fill('Vera Visitor');
  await page.getByLabel('Email').fill(`vera.${unique()}@example.com`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  const next = page.getByRole('button', { name: 'Continue' });
  await page.getByRole('combobox').fill('Amsterdam');
  await suggestion(page).click();
  await next.click();
  await page.locator('input[type=date]').fill('1994-03-02');
  await next.click();
  await page.getByRole('button', { name: 'Steak' }).click();
  await next.click();
  await next.click();
  await page.getByRole('button', { name: 'Show me tables' }).click();
  // Straight back to the same evening and the same table.
  await expect(page.locator('.pick-bar')).toContainText(`Table ${label}`);
  expect(await page.locator('.day-strip [aria-pressed="true"]').textContent()).toBe(day);
  await page.getByRole('button', { name: /^Hold it for/ }).click();
  await page.getByRole('button', { name: /^Pay/ }).click();
  await expect(page.locator('.ticket-status')).toHaveText('Confirmed');

  // A bar first has to know how old they are.
  const { page: stranger, problems: more } = await newPage(browser);
  await stranger.goto('/venue/eu_avondrood');
  await expect(stranger.getByText('Bars are for people of 18 and over.')).toBeVisible();
  await expect(stranger.getByText('Avondrood')).toHaveCount(0);
  await fine(stranger, 'A bar, without an account');
  // Nothing of ours lies behind a link that somebody opened, so Back leads to the other places.
  await stranger.goto('/venue/eu_rookrund');
  await stranger.getByRole('button', { name: 'Back' }).click();
  await expect(stranger.getByRole('heading', { name: 'Where are you?' })).toBeVisible();
  await expect(stranger).toHaveURL(/\/$/);
  expect([...problems, ...more]).toEqual([]);
});

test('somebody looks around without an account, and only signs up for a table', async ({ browser }) => {
  const { page, problems } = await newPage(browser);
  await page.goto('/');
  await page.getByRole('button', { name: 'Look around first' }).click();
  await expect(page.getByRole('button', { name: 'Show me tables' })).toBeDisabled();
  await fine(page, 'Where are you, without an account');
  await page.getByRole('combobox').fill('Maastricht');
  await suggestion(page).click();
  await page.getByRole('button', { name: 'Show me tables' }).click();
  await expect(page.locator('.card').first()).toContainText('Maastricht');
  await expect(page.getByRole('button', { name: /^Save/ })).toHaveCount(0); // nobody to keep it for
  await fine(page, 'The list, without an account');

  // Another starting point, kept through a reload.
  await page.getByRole('button', { name: 'Maastricht' }).first().click();
  await page.getByRole('dialog').getByRole('combobox').first().fill('Haarlem');
  await suggestion(page).click();
  await page.getByRole('button', { name: 'Start from here' }).click();
  await expect(page.locator('.place-button')).toHaveText('Haarlem');
  await page.reload();
  await expect(page.locator('.place-button')).toHaveText('Haarlem');

  // Bars say why they stay closed.
  await page.getByRole('button', { name: 'Bars' }).click();
  await expect(page.getByText('Bars are for people of 18 and over.')).toBeVisible();
  await expect(page.locator('.app')).toHaveCSS('background-color', 'rgb(42, 16, 48)'); // the light has gone down
  await fine(page, 'Bars, without an account');
  await page.getByRole('button', { name: 'Restaurants' }).click();

  // There and back again, to the same spot in the list.
  const card = page.locator('.card').nth(3);
  const name = (await card.locator('strong').textContent())!;
  await card.locator('.card-main').click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(card.locator('.card-main')).toBeInViewport();
  await expect(card.locator('.card-main')).toBeFocused();

  // For four on another day. That is still their plan once they have an account, and we do not ask again where they are.
  await page.locator('.when-button').click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('dialog').locator('.day-strip button').nth(5).click();
  await page.getByRole('button', { name: 'Find tables' }).click();
  const plan = await page.locator('.when-button').textContent();
  expect(plan).toContain('4 people');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Sign up with email' }).click();
  await page.getByLabel('Your name').fill('Lou Around');
  await page.getByLabel('Email').fill(`lou.${unique()}@example.com`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  const next = page.getByRole('button', { name: 'Continue' });
  await page.locator('input[type=date]').fill('1994-03-02');
  await next.click();
  await page.getByRole('button', { name: 'Steak' }).click();
  await next.click();
  await next.click();
  await page.getByRole('button', { name: 'Show me tables' }).click();
  await expect(page.locator('.place-button')).toHaveText('Haarlem');
  await expect(page.locator('.when-button')).toHaveText(plan!);
  await expect(page.getByRole('button', { name: /^Save/ }).first()).toBeVisible();
  await page.reload();
  await expect(page.locator('.place-button')).toHaveText('Haarlem'); // now it is in their account
  expect(problems).toEqual([]);
});

test('a table without a deposit first asks whether the address is right, once our mail reaches everybody', async ({ browser }) => {
  // The mail server is the only thing that is pretended here.
  const asked: { email?: string; again?: boolean }[] = [];
  const { page, problems, email } = await guest(browser, 'Vera Mail', '1994-03-02', 'Amsterdam', async (page) => {
    await page.route('**/v1/settings', async (route) => route.fulfill({ json: { ...await (await route.fetch()).json(), mail: true } }));
    await page.route('**/v1/me/email/code', (route) => (asked.push(route.request().postDataJSON()), route.fulfill({ json: { sent: true } })));
    await page.route('**/v1/me/email', async (route) => {
      if (route.request().postDataJSON().code !== '246810') return route.fulfill({ status: 409, json: { error: { code: 'wrong_digits', message: '', data: {} } } });
      const me = await (await route.fetch({ url: route.request().url().replace('/me/email', '/me'), method: 'GET' })).json();
      return route.fulfill({ json: { ...me, profile: { ...me.profile, emailConfirmed: true } } });
    });
  });
  await page.getByRole('button', { name: 'Bars' }).click();
  await visit(page, 'Nuchter', 3);
  await page.locator('.table[data-look="free"]').first().click();
  await page.getByRole('button', { name: /^Book it/ }).click();
  const [code, confirm] = [page.getByLabel('Code from the mail'), page.getByRole('button', { name: 'Confirm the table' })];
  await expect(code).toHaveAccessibleDescription(new RegExp(`We have sent six digits to ${email}`));
  await expect(confirm).toBeDisabled();
  await fine(page, 'A code from the mail');
  await code.fill('111111');
  await expect(page.locator('.messages')).toContainText('That is not the code.');
  await expect(code).toHaveValue('');
  await page.getByRole('button', { name: 'Use another address' }).click();
  await page.getByLabel('Your email address').fill('vera@example.com');
  await page.getByRole('button', { name: 'Send the code there' }).click();
  await expect(code).toHaveAccessibleDescription(/to vera@example\.com/);
  expect(asked).toEqual([{ email }, { email: 'vera@example.com' }]);
  await code.fill('246810');
  await expect(page.locator('.messages')).toContainText('Thank you. That is your address.');
  await confirm.click();
  await expect(page.locator('.ticket-status')).toHaveText('Confirmed');
  expect(problems).toEqual([]);
});

test('a link for a new password: its secret goes to the server only when it is used', async ({ browser }) => {
  const { page, problems } = await newPage(browser);
  const [asked, sent]: [string[], string[]] = [[], []];
  page.on('request', (r) => (asked.push(r.url()), sent.push(r.postData() ?? '')));
  const secret = 'not-one-that-we-ever-sent-to-anybody';
  await page.goto(`/reset#${secret}`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('This link has been used or has run out.');
  expect(sent.filter((x) => x.includes(secret))).toHaveLength(1);
  // A # is in what the browser says it asked for, and never in what it sends.
  expect(asked.map((x) => x.split('#')[0]!).filter((x) => x.includes(secret))).toEqual([]);
  expect(problems).toEqual([]);
});

test('an owner saves the deposits of a month as a file for the books', async ({ browser }) => {
  const { page, problems } = await newPage(browser, { width: 1000, height: 900 });
  await signIn(page, OPERATOR, '/venue-app');
  await page.locator('.host-venue select').selectOption({ label: 'Rook & Rund' });
  await page.getByRole('button', { name: 'Settings' }).click();
  const books = page.locator('section', { has: page.getByRole('heading', { name: 'For your books' }) });
  // On the first days of a month the sample evenings are all in the one before.
  if (new Date().getDate() < 3) await books.getByLabel('Month').selectOption({ index: 1 });
  await expect(books.getByRole('status')).toContainText(/for you, from \d+ bookings/);
  await fine(page, 'For the books');
  const [file] = await Promise.all([page.waitForEvent('download'), books.getByRole('button', { name: 'Save as a spreadsheet' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^Rook & Rund 20\d\d-\d\d\.csv$/);
  const [head, first] = readFileSync(await file.path(), 'utf8').split('\r\n');
  expect(head).toBe('\ufeffDay;Time;Booking;Table;People;What happened;Total bill;Deposit;Paid at the table;Our fee;For you;Paid out on');
  expect(first).toMatch(/^20\d\d-\d\d-\d\d;\d\d:\d\d;[A-Z0-9]{5};/);
  expect(problems).toEqual([]);
});

test('the evening goes on paper: only the list, with what the kitchen has to know', async ({ browser }) => {
  const { page, problems } = await newPage(browser, { width: 1100, height: 900 });
  // Whoever really prints gets a window of the browser, and nobody would be there to close it.
  await page.addInitScript(() => Object.assign(window, { print: () => { document.title = 'printing'; } }));
  await signIn(page, OPERATOR, '/venue-app');
  await page.locator('.host-venue select').selectOption({ label: 'Rook & Rund' });
  // Six days on, so that no other test is there.
  await page.locator('.day-strip button').nth(6).click();
  await expect(page.locator('.plan-box:not([inert]) .floor-plan')).toBeVisible();
  await page.locator('.segmented').getByRole('button', { name: 'Dinner' }).click();
  const free = page.locator('.table[data-look="free"]').first();
  const label = (await free.getAttribute('data-table'))!;
  await free.click();
  await page.getByRole('button', { name: 'Booked by phone' }).click();
  await page.getByLabel('Name').fill('Familie Vermeulen');
  await page.getByLabel('Phone number').fill('06 1234 5678');
  await page.getByLabel('Note').fill('Two high chairs');
  await page.getByRole('button', { name: 'Write it down' }).click();
  const rows = page.locator('.arrivals li');
  await expect(rows.filter({ hasText: 'Familie Vermeulen' })).toBeVisible();

  await page.getByRole('button', { name: 'Print', exact: true }).click();
  await expect(page).toHaveTitle('printing');
  const paper = page.locator('.paper');
  await expect(paper).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  await expect(paper).toBeVisible();
  await expect(page.locator('.app')).toBeHidden();
  await expect(paper.getByRole('heading', { level: 1 })).toHaveText('Rook & Rund');
  const listed = paper.locator('table').last().locator('tbody tr');
  await expect(listed).toHaveCount(await rows.count());
  const family = listed.filter({ hasText: 'Familie Vermeulen' });
  await expect(family).toContainText('Two high chairs');
  await expect(family.locator('td').nth(3)).toHaveText(label);
  // Whoever finds the paper has nobody's number.
  await expect(paper).not.toContainText('1234');
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(paper).toHaveCount(0);
  await page.getByRole('button', { name: 'They are not coming' }).click();
  await expect(rows.filter({ hasText: 'Familie Vermeulen' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('one screen that breaks leaves the rest standing, and we hear about it', async ({ browser }) => {
  const { page } = await guest(browser);
  const told = page.waitForRequest((r) => r.url().endsWith('/v1/problems'));
  // An answer that makes no sense, which our own server should never give.
  await page.route('**/v1/venues/eu_rookrund', (route) => route.fulfill({ json: { id: 'eu_rookrund' } }));
  await page.locator('.card', { hasText: 'Rook & Rund' }).locator('.card-main').click();
  await expect(page.getByRole('heading', { name: 'This screen broke' })).toBeVisible();
  const problem = (await told).postDataJSON() as { message: string; stack: string; path: string };
  expect(problem.path).toBe('/venue/eu_rookrund');
  expect(problem.message).toContain('TypeError');
  expect((await (await told).response())!.status()).toBe(204);
  await page.getByRole('button', { name: 'Bookings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bookings' })).toBeVisible();
  await expect(page).toHaveTitle('Bookings (Sento)');
});

test('losing the connection for a while loses nothing', async ({ browser }) => {
  const { page } = await guest(browser);
  await visit(page, 'Osteria Zevenbrug', 4);
  const label = (await page.locator('.table[data-look="free"]').first().getAttribute('data-table'))!;
  await table(page, label).click();
  await page.context().setOffline(true);
  await page.getByRole('button', { name: /^Hold it for/ }).click();
  await expect(page.locator('.messages')).toContainText('No connection', { timeout: 15_000 });
  await page.context().setOffline(false);
  await page.getByRole('button', { name: /^Hold it for/ }).click();
  await expect(page.getByText(`Table ${label} is held for you`)).toBeVisible();
});

test('streets and addresses come from the land registry, when it answers', async ({ browser }) => {
  const tiles: string[] = [];
  const asked: string[] = [];
  const { page, problems } = await guest(browser, 'Sterre Street', '1990-01-01', 'Utrecht', async (p) => {
    await p.context().unroute(/pdok\.nl/);
    await p.context().route('https://service.pdok.nl/**', (route) => {
      tiles.push(route.request().url());
      return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
    });
    // What the service says for these three questions, of the first one a part.
    await p.context().route('https://api.pdok.nl/**', (route) => {
      const url = new URL(route.request().url());
      const what = url.pathname.split('/').pop()!;
      asked.push(what);
      const docs = what === 'reverse' ? [{ weergavenaam: 'Vrijthof 15, 6211LD Maastricht', id: 'adr-f071c08b21d710b3f6b4cb5b7e704ecd' }]
        : url.searchParams.get('q') === 'dam' ? [
          { weergavenaam: 'Dam, Alblasserdam', id: 'weg-40a8f14fc13522705e6bf9154cac47cf', centroide_ll: 'POINT(4.66002005 51.86053124)' },
          { weergavenaam: 'Dam, Amsterdam', id: 'weg-ab6df5babb15e466f3699b5d2c22e110', centroide_ll: 'POINT(4.89304433 52.37297089)' },
          { weergavenaam: 'Dam, Middelburg', id: 'weg-5b7d790a6135518aa8e80c4b5f429a2d', centroide_ll: 'POINT(3.61912309 51.50076955)' },
        ] : [{ weergavenaam: 'Damrak 1, 1012LG Amsterdam', id: 'adr-8f4d573be765b4c80dd635ba73747903', centroide_ll: 'POINT(4.89803846 52.37714446)' }];
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ response: { numFound: docs.length, docs } }) });
    });
  });
  await page.locator('.place-button').click();
  await expect.poll(() => tiles.length).toBeGreaterThan(3);
  expect(tiles[0]).toMatch(/^https:\/\/service\.pdok\.nl\/brt\/achtergrondkaart\/wmts\/v2_0\/grijs\/EPSG:3857\/\d+\/\d+\/\d+\.png$/);
  const from = page.getByRole('combobox', { name: 'Where from?' });
  // They signed up in Utrecht, and that is a town we know.
  await page.waitForTimeout(400);
  expect(asked).toEqual([]);
  // The same street in three towns: the one that most people mean is the first.
  await from.fill('dam');
  await expect(page.getByRole('option', { name: /^Dam/ }).filter({ has: page.locator('b', { hasText: /^Dam$/ }) })).toHaveText([/Amsterdam/, /Middelburg|Alblasserdam/, /Middelburg|Alblasserdam/]);
  await from.fill('damrak 1');
  await page.getByRole('option', { name: 'Damrak 1' }).click();
  await page.getByRole('button', { name: 'Start from here' }).click();
  await expect(page.locator('.place-button')).toContainText('Amsterdam');
  // Where a guest lives is not looked up: we only ask what they type.
  expect(asked).not.toContain('reverse');

  // For a place that lists itself the address fills itself in, from what they typed or from a tap on their door.
  await page.goto('/venue-app');
  await page.locator('.scroller').getByRole('button', { name: 'New place' }).click();
  await page.getByRole('combobox', { name: 'Where is your door?' }).fill('damrak 1');
  await page.getByRole('option', { name: 'Damrak 1' }).click();
  await expect(page.getByLabel('Street and number')).toHaveValue('Damrak 1');
  await expect(page.getByLabel('Postcode')).toHaveValue('1012 LG');
  expect(asked).not.toContain('reverse');
  const me = page.locator('.map-me');
  const spot = async () => JSON.stringify(await me.boundingBox());
  await expect.poll(async () => await spot() === (await page.waitForTimeout(150), await spot()) && !(await me.getAttribute('data-far'))).toBe(true); // the map has landed
  await page.locator('.map').click({ position: { x: 60, y: 60 } });
  await expect(page.getByLabel('Street and number')).toHaveValue('Vrijthof 15');
  await expect(page.getByLabel('Postcode')).toHaveValue('6211 LD');
  expect(problems).toEqual([]);
});

/** Chrome gets its address from Google, which is not part of the test. Everything after that is real. */
const FAKE_CARRIER = `
  let mine = null;
  PushManager.prototype.getSubscription = async () => mine;
  PushManager.prototype.subscribe = async ({ applicationServerKey, userVisibleOnly }) => mine = {
    options: { applicationServerKey: applicationServerKey.buffer, userVisibleOnly },
    toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + applicationServerKey.length, keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } }),
    unsubscribe: async () => (mine = null, true),
  };`;

test('notifications: offered once there is a booking, shown by the phone, and gone after signing out', async ({ browser }) => {
  const { page, problems } = await guest(browser, 'Nina Notify', '1990-01-01', 'Amsterdam', async (p) => {
    await p.context().grantPermissions(['notifications']);
    await p.addInitScript(FAKE_CARRIER);
  });
  const told: object[] = [];
  page.on('request', (r) => r.url().endsWith('/v1/me/device') && told.push(r.postDataJSON() as object));
  await visit(page, 'Rook & Rund', 5);
  await book(page);
  const address = new URL(page.url()).pathname;
  await page.getByText('Shall we remind you on this device').waitFor();
  await page.getByRole('button', { name: 'Turn them on' }).click();
  await expect(page.locator('.messages')).toContainText('You will hear from us on this device');
  // 65 bytes: the server's own key, as the settings gave it.
  expect(told).toEqual([expect.objectContaining({ endpoint: 'https://fcm.googleapis.com/fcm/send/65', guest: true, venue: false })]);

  // What the server sends arrives in the part of the app that runs while it is closed.
  const [worker] = page.context().serviceWorkers();
  await page.getByRole('button', { name: 'Explore' }).click();
  await worker!.evaluate((path) => {
    const event = new Event('push') as Event & { data: object; waitUntil: (p: Promise<unknown>) => void };
    return new Promise((done) => {
      event.data = { json: () => ({ title: 'Today at 19:00: Rook & Rund', body: 'Table 7 for 2.', path, tag: 'one' }) };
      event.waitUntil = (p) => void p.then(done);
      self.dispatchEvent(event);
    });
  }, address);
  const shown = () => worker!.evaluate(async () => (await (self as unknown as { registration: ServiceWorkerRegistration }).registration.getNotifications()).map((n) => [n.title, n.body, n.tag]));
  expect(await shown()).toEqual([['Today at 19:00: Rook & Rund', 'Table 7 for 2.', 'one']]);
  // Pressing it brings back this window, on the page it is about.
  await worker!.evaluate(async () => {
    const [notification] = await (self as unknown as { registration: ServiceWorkerRegistration }).registration.getNotifications();
    self.dispatchEvent(Object.assign(new Event('notificationclick'), { notification, waitUntil: () => {} }));
  });
  await expect(page.locator('.ticket')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(address);
  expect(await shown()).toEqual([]);

  // Off and on again on their own page, and quiet for the next person.
  await page.getByRole('button', { name: 'You', exact: true }).click();
  const notify = page.getByRole('switch', { name: /Notifications on this device/ });
  await expect(notify).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign up with email' })).toBeVisible();
  expect(told.at(-1)).toMatchObject({ guest: false, venue: false });
  expect(problems).toEqual([]);
});

test('nine people book two tables that go together, and with six they keep one of them', async ({ browser }) => {
  const { page, problems } = await guest(browser, 'Gina Group');
  await visit(page, 'Rook & Rund', 6);
  await page.locator('.picker-party').getByRole('button', { name: 'More' }).click({ clickCount: 7 });
  // Whichever of the coming evenings still has both.
  for (let day = 6; !(await page.locator('.table[data-look="free"]').count()) && day < 13; day++) {
    await page.locator('.day-strip button').nth(day).click();
    await expect(page.locator('.plan-box:not([inert]) .floor-plan')).toBeVisible();
  }
  await page.locator('.table[data-look="free"]').first().click();
  await expect(page.locator('.pick-bar')).toContainText('Table 11+12');
  await page.getByRole('button', { name: /^Hold it for/ }).click();
  await page.getByRole('button', { name: /^Pay/ }).click();
  await expect(page.locator('.ticket-status')).toHaveText('Confirmed', { timeout: 10_000 });
  await expect(page.locator('.ticket')).toContainText('11+12');
  // Three of them cannot come. The same booking goes to one table.
  await page.getByRole('button', { name: 'Change time, table or people' }).click();
  await page.locator('.picker-party').getByRole('button', { name: 'Less' }).click({ clickCount: 3 });
  await page.locator('.table[data-table="12"]').click();
  await expect(page.locator('.pick-bar')).toContainText('Table 12');
  await page.getByRole('button', { name: 'Change to this' }).click();
  await expect(page.locator('.ticket')).not.toContainText('11+12');
  expect(problems).toEqual([]);
});

test('installs like any other app, and the tablet of a venue gets one of its own', async ({ browser }) => {
  // Everything that a phone looks at before it offers to install.
  const { page, problems } = await newPage(browser, { width: 1100, height: 800 });
  for (const name of ['manifest', 'venue']) {
    const answer = await page.request.get(`/${name}.webmanifest`);
    const app = await answer.json() as { start_url: string; icons: { src: string }[]; screenshots: { src: string }[] };
    expect(app.start_url).toBe(name === 'venue' ? '/venue-app' : '/');
    for (const { src } of [...app.icons, ...app.screenshots]) expect((await page.request.get(src)).headers()['content-type'], src).toContain('image/');
  }
  await signIn(page, OPERATOR, '/venue-app');
  await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href', '/venue.webmanifest');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('switch', { name: /Notifications on this device/ })).toBeVisible();
  await expect(page.locator('.install')).toHaveCount(0);
  // The browser says that it can, somebody presses our button, and the browser asks once more.
  await page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: () => Promise.resolve({ outcome: 'accepted' }) });
    dispatchEvent(event);
    if (!event.defaultPrevented) throw new Error('The browser would show its own bar as well');
  });
  await page.locator('.install').getByRole('button', { name: 'Install' }).click();
  await expect(page.locator('.messages')).toContainText('Sento is on this device now');
  await expect(page.locator('.install')).toHaveCount(0);

  // An iPhone has no button for it, only its share menu.
  const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await signIn(phone, OPERATOR, '/venue-app');
  await phone.getByRole('button', { name: 'Settings' }).click();
  await expect(phone.locator('.install')).toContainText('Press Share, then Add to Home Screen.');
  await fine(phone, 'Settings on an iPhone');
  expect(problems).toEqual([]);
});

/** Just enough of Stripe to check that our side talks to it in the right order. */
const FAKE_STRIPE = `
  window.stripeCalls = [];
  window.Stripe = (key) => ({
    elements: (o) => ({
      create: (kind, how) => ({ mount: (at) => { at.innerHTML = '<label>Card <input id="pretend-card"></label>'; window.stripeCalls.push(['elements', key, o.amount, o.currency, o.paymentMethodConfiguration, how.paymentMethodOrder[0], how.defaultValues.billingDetails.name]); }, destroy() {}, on() {} }),
      submit: async () => (document.getElementById('pretend-card').value ? {} : { error: { type: 'validation_error' } }),
    }),
    createConfirmationToken: async (o) => (window.stripeCalls.push(['token', o.params.return_url]), { confirmationToken: { id: document.getElementById('pretend-card').value } }),
    handleNextAction: async (o) => (window.stripeCalls.push(['approve', o.clientSecret]), await window.bank?.(), {}),
  });`;

test('paying by card: an empty form, a refused card, then one the bank wants to check', async ({ browser, request }) => {
  const { page, problems } = await guest(browser, 'Carla Card', '1991-01-01', 'Amsterdam', async (p) => {
    await p.route('**/v1/settings', async (route) => {
      const response = await route.fetch();
      return route.fulfill({ response, json: { ...await response.json(), stripe: 'pk_test_from_the_test', waysToPay: 'pmc_from_the_test' } });
    });
  });
  await page.route('https://js.stripe.com/endive/stripe.js', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_STRIPE }));
  await visit(page, 'Rook & Rund', 3);
  await page.locator('.table[data-look="free"]').first().click();
  await page.getByRole('button', { name: /^Hold it for/ }).click();
  const [card, pay] = [page.getByLabel('Card'), page.getByRole('button', { name: /^Pay/ })];
  await expect(card).toBeVisible();
  await pay.click();
  await expect(page.locator('.ticket-status')).toHaveCount(0);
  await card.fill('declined');
  await pay.click();
  await expect(page.locator('.messages')).toContainText('The payment was refused');
  // Back from a bank that said no: the table is still theirs, and they can choose another way to pay.
  const booking = page.url().replace(/^.*\//, '');
  await page.goto(`/booking/${booking}?redirect_status=failed`);
  await expect(page.getByRole('alert')).toContainText('Your bank did not finish the payment, and nothing was taken.');
  await expect(card).toBeVisible();
  // The bank approves, and tells the server through the webhook.
  await page.exposeFunction('bank', async () => {
    await request.post('/v1/webhooks/payments', { data: { type: 'paid', reservationId: booking, ref: `pi_${booking}`, amount: 3000 } });
  });
  await card.fill('needs_guest');
  await pay.click();
  await expect(page.locator('.ticket-status')).toHaveText('Confirmed', { timeout: 10_000 });
  const calls = await page.evaluate(() => (window as unknown as { stripeCalls: unknown[][] }).stripeCalls);
  expect(calls[0]).toEqual(['elements', 'pk_test_from_the_test', 3000, 'eur', 'pmc_from_the_test', 'ideal', 'Carla Card']);
  expect(calls.filter(([what]) => what === 'approve')).toEqual([['approve', 'fake_secret']]);
  expect(problems).toEqual([]);
  // And the policy is really there: something it does not allow is stopped.
  expect(await page.evaluate(() => fetch('https://elsewhere.example/').then(() => 'sent', () => 'stopped'))).toBe('stopped');
  await expect.poll(() => problems).toEqual(['connect-src https://elsewhere.example/']);
});

/** Until the script beside the page has put the app away, which it does a few seconds after somebody signed in. */
const appIsKept = (page: Page) => expect.poll(() => page.evaluate(async () => {
  const names = (await (await caches.open('app')).keys()).map((r) => new URL(r.url).pathname);
  return names.includes('/') && names.length > 10 && !names.includes('/assets/old.js');
}), { timeout: 20_000 }).toBe(true);
const keptHere = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('sento.kept.')).map((k) => k.slice(11).split('.')[0]!).sort());

test('without internet the booking still opens for the door, and everything goes on when it is back', async ({ browser }) => {
  const { page, problems } = await guest(browser, 'Noor Tunnel');
  await visit(page, 'Rook & Rund', 1);
  await book(page);
  const code = await page.locator('.ticket-code b').innerText();
  await page.evaluate(async () => (await caches.open('app')).put('/assets/old.js', new Response('')));
  await page.reload();
  await appIsKept(page);
  const lost = page.locator('.lost');
  await expect(lost).toBeEmpty();

  await page.context().setOffline(true);
  await page.reload();
  await expect(page.locator('.ticket-code b')).toHaveText(code);
  await expect(lost).toContainText(/^No connection\. Last updated \d\d:\d\d\./);
  await fine(page, 'A booking without internet');
  await page.getByRole('button', { name: 'I cannot make it' }).click();
  await page.locator('.sheet').getByRole('button', { name: /^Cancel|^Pass/ }).click();
  await expect(page.locator('.messages')).toContainText('No connection. Check your internet and try again.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Explore' }).click();
  await expect(page.getByText('This did not load')).toBeVisible({ timeout: 10_000 });
  await lost.getByRole('button', { name: 'Your bookings' }).click();
  await expect(page.locator('.booking-row')).toContainText('Rook & Rund');

  await page.context().setOffline(false);
  await expect(lost).toBeEmpty({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Explore' }).click();
  await expect(page.locator('.card').first()).toBeVisible();
  expect(await keptHere(page)).toEqual(['markets', 'reservations', 'session', 'settings']);
  await page.getByRole('button', { name: 'You', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'I already have an account' })).toBeVisible();
  expect(await keptHere(page)).toEqual(['markets', 'settings']);
  expect(problems).toEqual([]);
});

test('what did not load is never called nothing', async ({ browser }) => {
  const { page, problems } = await guest(browser, 'Tessa Tunnel', undefined, undefined, async (p) => void await p.context().route(/\/v1\/reservations$/, (route) => route.abort()));
  const failed = page.getByRole('heading', { name: 'This did not load' });
  await page.getByRole('button', { name: 'Bookings' }).click();
  await expect(failed).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('No table waiting for you')).toHaveCount(0);
  await page.context().unroute(/\/v1\/reservations$/);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No table waiting for you')).toBeVisible();

  await page.getByRole('button', { name: 'Explore' }).click();
  await visit(page, 'Rook & Rund', 1);
  await page.context().setOffline(true);
  await page.locator('.day-strip button').nth(8).click();
  // Until then it is still the plan of the other day, and nobody can press it.
  await expect(page.locator('.plan-box')).toHaveAttribute('inert', '');
  await expect(failed).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Too late for that day')).toHaveCount(0);
  await page.context().setOffline(false);
  await expect(page.locator('.plan-box:not([inert]) .floor-plan')).toBeVisible({ timeout: 15_000 });
  expect(problems).toEqual([]);
});

test('the wifi of a restaurant fails in the evening: the tablet still says who is coming', async ({ browser }) => {
  const { page, problems } = await newPage(browser, { width: 1100, height: 820 });
  await signIn(page, OPERATOR, '/venue-app');
  await page.locator('.host-venue select').selectOption({ label: 'Rook & Rund' });
  const list = page.locator('main');
  await expect(list.locator('.table').first()).toBeVisible();
  const before = await list.locator('.table[data-look="taken"]').count();
  await appIsKept(page);
  await page.context().setOffline(true);
  // While it is on the screen: the live connection breaks, and the strip appears by itself.
  await expect(page.locator('.lost')).toContainText('No connection.', { timeout: 20_000 });
  await expect(list.locator('.table').first()).toBeVisible();
  // And when somebody restarts the tablet.
  await page.reload();
  await expect(list.locator('.table').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.lost')).toContainText('No connection.');
  expect(await list.locator('.table[data-look="taken"]').count()).toBe(before);
  await fine(page, 'The evening without internet');
  // Another day is not on this tablet. It says that, and not that nobody comes.
  const failed = list.getByRole('heading', { name: 'This did not load' });
  await list.locator('.day-strip button').nth(4).click();
  await expect(list.locator('.tonight-body')).toHaveAttribute('inert', '');
  await expect(failed).toBeVisible({ timeout: 10_000 });
  await expect(list).not.toContainText('Nobody yet');
  await page.getByRole('button', { name: 'Insights' }).click();
  await expect(failed).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Floor', exact: true }).click();
  await expect(list.locator('.tonight-body:not([inert]) .table').first()).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.locator('.lost')).toBeEmpty({ timeout: 15_000 });
  await expect(list.locator('.table').first()).toBeVisible();
  expect(problems).toEqual([]);
});
