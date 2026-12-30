import { expect, test, type Locator, type Page } from '@playwright/test';
import { ask, book, emptyTable, EVENING, GUEST, open, table, tour, towns, visit, watch } from './preview.ts';
import { fine } from './fine.ts';

test.describe('a guest', () => {
  test('comes for the first time: where from, how old, what they like, and then places that match', async ({ page }) => {
    const problems = watch(page);
    await page.clock.install({ time: EVENING });
    await page.goto('/');
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    const next = page.getByRole('button', { name: 'Continue' });
    await expect(next).toBeDisabled();
    // A postcode is as good as a town.
    const box = page.getByRole('combobox');
    await box.fill('6211');
    await expect(page.getByRole('option').first()).toContainText('Maastricht');
    await box.fill('groni');
    await page.getByRole('option').first().click();
    await expect(page.getByText('Groningen is your starting point.')).toBeVisible();
    await next.click();
    await page.getByLabel('Date of birth').fill('2015-01-01');
    await expect(page.getByRole('alert')).toContainText('You need to be 16');
    await expect(next).toBeDisabled();
    await page.getByLabel('Date of birth').fill('1998-04-12');
    await next.click();
    await page.getByRole('button', { name: 'Seafood' }).click();
    await next.click();
    await expect(page.getByRole('heading', { name: 'And in your glass?' })).toBeVisible();
    await next.click();
    await page.getByRole('button', { name: 'Show me tables' }).click();
    await expect(page.locator('.place-button')).toHaveText('Groningen');
    await expect(page.locator('.card').first()).toBeVisible();
    expect((await towns(page.locator('.app')))[0]).toBe('Groningen');
    expect(problems).toEqual([]);
  });

  test('follows a link to both apps next to each other, and is in with one tap', async ({ page }) => {
    const problems = watch(page);
    await page.clock.install({ time: EVENING });
    await page.goto('/#/tour');
    const [guest, venue] = [page.locator('.phone'), page.locator('.tablet')];
    await expect(venue.locator('.floor-plan')).toBeVisible();
    await guest.getByRole('button', { name: 'Look around first' }).click();
    await expect(guest.locator('.place-button')).toHaveText('Jordaan, Amsterdam');
    await book(guest, 'Rook & Rund');
    await expect(venue.locator('.arrivals')).toContainText('Sam Rivers');
    // Out of the tour they are still the same guest.
    await page.getByRole('link', { name: 'Back to the app' }).click();
    await expect(page.locator('.app.guest')).toContainText('Rook & Rund');
    await expect(page.locator('.stage')).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('finds something in every corner of the country', async ({ page }) => {
    const { guest } = await open(page);
    for (const [town, more] of [['Leeuwarden', 'Leeuwarden'], ['Middelburg', 'Middelburg'], ['Maastricht', 'Maastricht'], ['Den Helder', '']] as const) {
      await ask(guest, `dinner in ${town}`);
      await expect(guest.locator('.tags')).toContainText(town);
      await expect(guest.locator('.card').first()).toBeVisible();
      if (more) expect((await towns(guest))[0]).toBe(more);
    }
  });

  test('says it in a sentence', async ({ page }) => {
    const { guest } = await open(page);
    await ask(guest, 'seafood for 4 tomorrow at 8 with a terrace');
    await expect(guest.locator('.when-button')).toContainText('Tomorrow, 20:00');
    await expect(guest.locator('.when-button')).toContainText('4 people');
    await expect(guest.locator('.tags')).toContainText('terrace');
    const fewer = await guest.locator('.card').count();
    await guest.getByRole('button', { name: 'Remove filter: terrace' }).click();
    await expect.poll(() => guest.locator('.card').count()).toBeGreaterThan(fewer);
    await ask(guest, 'sushi in Utrecht under 40');
    await expect(guest.locator('.tags')).toContainText('Utrecht');
    await expect(guest.locator('.tags')).toContainText('Under €40');
    await ask(guest, 'Rook & Rund');
    await expect(guest.locator('.card-head strong').first()).toHaveText('Rook & Rund');
  });

  test('sorts by price and by rating, both ways', async ({ page }) => {
    const { guest } = await open(page);
    const read = async (of: string, what: RegExp) => (await guest.locator(of).allTextContents()).map((x) => Number(what.exec(x)![1]));
    const prices = () => read('.card-facts', /€(\d+)/);
    const stars = () => read('.card .rating b', /([\d.]+)/);
    for (const [option, values, up] of [['price_asc', prices, 1], ['price_desc', prices, -1], ['rating_asc', stars, 1], ['rating_desc', stars, -1]] as const) {
      await guest.getByLabel('Sort by').selectOption(option);
      await expect.poll(async () => {
        const v = await values();
        return v.length > 11 && v.every((x, i) => i === 0 || (x - v[i - 1]!) * up >= 0);
      }).toBe(true);
    }
    await guest.getByLabel('Sort by').selectOption('near');
    await expect.poll(async () => (await towns(guest))[0]).toBe('Amsterdam');
  });

  test('meets somebody in the middle', async ({ page }) => {
    const { guest } = await open(page);
    await guest.locator('.place-button').click();
    await guest.getByLabel('Where a friend sets off from').fill('Rotterdam');
    await guest.locator('[role=listbox]').getByRole('option').first().click();
    await guest.getByRole('button', { name: 'Start from here' }).click();
    await expect(guest.locator('.place-button')).toHaveText('Between you and Rotterdam');
    // Every card says how far it is for both of them.
    await expect(guest.locator('.card .ways').first()).toContainText('Rotterdam');
    await expect.poll(async () => (await towns(guest)).slice(0, 6).every((t) => !['Groningen', 'Maastricht', 'Enschede'].includes(t))).toBe(true);
  });

  test('sees the whole country on the map, and nothing beyond it', async ({ page }) => {
    const { guest } = await open(page);
    await guest.getByRole('button', { name: 'Show on the map' }).click();
    await expect(guest.locator('.map-pin').first()).toBeVisible();
    for (let i = 0; i < 12; i++) await guest.getByRole('button', { name: 'Zoom out' }).click({ force: true });
    // Far out, the pins of a town become one number.
    await expect(guest.locator('.map-pin')).toHaveCount(0);
    const counts = async () => (await guest.locator('.map-town').evaluateAll((all) => all.map((e) => e.getAttribute('aria-label')!))).map((x) => /^(.*), (\d+) places?$/.exec(x)!);
    await expect.poll(async () => (await counts()).map(([, town]) => town)).toEqual(expect.arrayContaining(['Amsterdam', 'Groningen', 'Maastricht', 'Middelburg', 'Enschede']));
    expect((await counts()).reduce((n, [, , places]) => n + Number(places), 0)).toBeGreaterThan(65);
    // Dragging as far as it goes never leaves the country behind.
    const box = (await guest.getByRole('application', { name: 'Map of the Netherlands' }).boundingBox())!;
    for (let i = 0; i < 4; i++) {
      await page.mouse.move(box.x + 40, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width - 60, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
    }
    await expect(guest.locator('.map-town').first()).toBeVisible();
    // A number flies to its town. One that stands for several towns comes apart first.
    const groningen = guest.getByRole('button', { name: /^Groningen, / });
    await expect(async () => {
      if (await groningen.isVisible()) await groningen.click();
      await expect(guest.locator('.map-pin').first()).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 10_000 });
    await expect(guest.locator('.place-button')).toHaveText('Around Groningen');
    await guest.getByRole('button', { name: 'Show as a list' }).click();
    expect(await towns(guest)).toContain('Groningen');
  });

  test('saves a place, finds it from the other end of the country, and lets it go again', async ({ page }) => {
    const { guest, problems } = await open(page);
    await expect(guest.getByRole('button', { name: 'Only places I saved' })).toHaveCount(0);
    await guest.getByRole('button', { name: 'Save Rook & Rund' }).click();
    await expect(guest.getByRole('button', { name: 'Save Rook & Rund' })).toHaveAttribute('aria-pressed', 'true');
    await ask(guest, 'Groningen');
    await expect(guest.locator('.card', { hasText: 'Rook & Rund' })).toHaveCount(0);
    await guest.getByRole('button', { name: 'Only places I saved' }).click();
    await expect(guest.getByRole('heading', { name: 'Saved by you' })).toBeVisible();
    await expect(guest.locator('.card')).toHaveCount(1);
    await guest.locator('.card-main').click();
    await expect(guest.getByRole('switch', { name: /^Tell me what is new here/ })).toBeChecked();
    // It is kept, also when the page closes.
    await page.reload();
    await guest.getByRole('button', { name: 'Only places I saved' }).click();
    await expect(guest.locator('.card')).toHaveCount(1);
    await guest.getByRole('button', { name: 'Save Rook & Rund' }).click();
    await expect(guest.getByText('Nothing saved here')).toBeVisible();
    await guest.getByRole('button', { name: 'Show all places' }).click();
    await expect(guest.locator('.card').nth(3)).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Only places I saved' })).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('sees bars only when old enough, and always the ones without alcohol', async ({ page }) => {
    const { guest } = await open(page, { birthDate: '2010-06-01' }); // sixteen
    await guest.getByRole('button', { name: 'Bars' }).click();
    await expect(guest.locator('.gate')).toContainText('below the drinking age in the Netherlands');
    await expect(guest.locator('.card', { hasText: 'Avondrood' })).toHaveCount(0);
    // The same evening for a grown-up.
    await page.addInitScript((p) => localStorage.setItem('sento.preview.v2', JSON.stringify({ signedIn: true, profile: p })), GUEST);
    await page.reload();
    await guest.getByRole('button', { name: 'Bars' }).click();
    await expect(guest.locator('.card', { hasText: 'Avondrood' })).toBeVisible();
    await expect(guest.locator('.gate')).toHaveCount(0);
  });

  test('looks late in the evening: a bar for tonight, a restaurant for tomorrow', async ({ page }) => {
    const { guest } = await open(page);
    const when = guest.locator('.when-button');
    const go = (to: string) => guest.getByRole('button', { name: to, exact: true }).click();
    await expect(when).toContainText('Today, 19:30');
    await go('Bars');
    await expect(when).toContainText('Today, 21:00');
    await go('Restaurants');
    await page.clock.setSystemTime(new Date('2027-01-08T20:10:00+01:00'));
    await page.clock.runFor(61_000);
    await expect(when).toContainText('Tomorrow, 19:30');
    await go('Bars');
    await expect(when).toContainText('Today, 21:30');
    // A time of their own stays, for both.
    await ask(guest, 'cocktails tonight at 22:00');
    await expect(when).toContainText('Today, 22:00');
    await go('Restaurants');
    await expect(when).toContainText('Today, 22:00');
  });

  test('books, invites the table, and a friend picks a chair', async ({ page }) => {
    const { guest, problems } = await open(page);
    await guest.getByRole('button', { name: 'Surprise me' }).click();
    await expect(guest.locator('.floor-plan')).toBeVisible();
    await guest.locator('.table[data-look="free"]').first().click();
    await guest.getByRole('button', { name: /^Hold it for|^Book it/ }).click();
    await guest.getByRole('button', { name: /^Pay|^Confirm/ }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Confirmed', { timeout: 10_000 });
    await guest.getByRole('button', { name: 'Make the link' }).click();
    await expect(guest.getByText('1 of 2 are coming')).toBeVisible();
    await guest.getByRole('link', { name: 'See what they see' }).click();
    await expect(page.getByRole('heading', { name: 'Sam saved you a chair' })).toBeVisible();
    await page.getByLabel('Your name').fill('Noor');
    const free = page.locator('.seat[data-state="free"]').first();
    await free.click();
    await page.getByRole('button', { name: /^vegan$/i }).click();
    await page.getByRole('button', { name: 'I am coming' }).click();
    await expect(page.getByText('See you there, Noor.')).toBeVisible();
    await expect(page.getByText('2 of 2 are coming')).toBeVisible();
    await page.getByRole('link', { name: 'Book a table of your own' }).click();
    await page.getByRole('button', { name: 'Bookings' }).click();
    await page.locator('.booking-row').first().click();
    await expect(page.locator('.people')).toContainText('Noor');
    // What Noor does not eat is between her and the kitchen.
    await expect(page.locator('.invite')).not.toContainText(/vegan/i);
    expect(problems).toEqual([]);
  });

  test('books without a deposit, but cannot be at two tables at once', async ({ page }) => {
    const { guest, problems } = await open(page);
    await guest.getByRole('button', { name: 'Bars' }).click();
    const take = async () => {
      await guest.locator('.card', { hasText: 'Nuchter' }).locator('.card-main').click();
      await guest.locator('.table[data-look="free"]').first().click();
      await guest.getByRole('button', { name: /^Book it/ }).click();
    };
    await take();
    await guest.getByRole('button', { name: /^Confirm/ }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Confirmed');
    await guest.getByRole('button', { name: 'Explore' }).click();
    await take();
    await expect(guest.locator('.messages')).toContainText('You have a table at that time already.');
    await guest.getByRole('button', { name: 'Bookings' }).click();
    await expect(guest.locator('.booking-row')).toHaveCount(1);
    expect(problems).toEqual([]);
  });

  test('comes back later and finds everything where it was', async ({ page }) => {
    const { guest } = await tour(page);
    await book(guest, 'Rook & Rund');
    await page.reload();
    await page.getByRole('button', { name: 'Bookings' }).click();
    await expect(page.locator('.booking-row')).toContainText('Rook & Rund');
    await expect(page.locator('.booking-row em')).toHaveText('Confirmed');
  });
});

test.describe('both sides', () => {
  test('a whole evening: book, arrive, sit, and the deposit comes off the bill', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    const label = await book(guest, 'Rook & Rund');
    await expect(table(venue, label)).toHaveAttribute('data-look', 'taken');
    await page.getByRole('button', { name: /^Skip to arrival/ }).click();
    await guest.getByRole('button', { name: 'I am here' }).click();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'due');
    await table(venue, label).click();
    await expect(venue.locator('.host-booking', { hasText: 'Sam Rivers' })).toContainText('First time here');
    const code = (await guest.locator('.ticket-code b').textContent())!;
    await venue.getByLabel('Guest’s code').fill(code.toLowerCase());
    await venue.getByRole('button', { name: 'Check in' }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Enjoy');
    await venue.getByLabel('Total bill').fill('100');
    await expect(venue.locator('.bill-split')).toContainText('€70');
    await venue.getByRole('button', { name: 'Close the bill' }).click();
    await expect(guest.locator('.receipt')).toContainText('€100');
    await expect(guest.locator('.receipt .sum')).toContainText('€70');
    await expect(table(venue, label)).toHaveAttribute('data-look', 'free');
    // What is left is easy to split.
    await expect(guest.locator('.dutch-sum')).toHaveText('€35 each');
    await guest.locator('.dutch').getByRole('button', { name: 'More' }).click();
    await expect(guest.locator('.dutch-sum')).toContainText('€23.33');
    await guest.getByRole('button', { name: '5 stars' }).click();
    await expect(guest.getByText('Your stars count')).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('sets off: the venue sees on the plan in how many minutes they are there', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    const label = await book(guest, 'Rook & Rund');
    const way = guest.getByRole('button', { name: 'I am on my way' });
    // It is ten past three, and the table is for half past seven.
    await expect(way).toHaveCount(0);
    await page.clock.setSystemTime(new Date('2027-01-08T18:20:00+01:00'));
    await page.clock.runFor(16_000);
    await way.click();
    const sheet = guest.getByRole('dialog');
    // From where they live to the Pijp, by bike.
    await expect(sheet.locator('output')).toHaveText('10 min');
    await expect(sheet).toContainText('That is at about 18:30.');
    await expect(sheet).toContainText('That is early. Your table is yours from 19:30.');
    await fine(page, 'On my way', '.phone');
    const more = sheet.getByRole('button', { name: 'More' });
    for (let i = 0; i < 18; i++) await more.click();
    await expect(sheet).toContainText('That is at about 20:00.They keep your table until 19:45. We ask them to make that 20:00.');
    await more.click();
    await expect(sheet).toContainText('They keep your table until 20:00. Better ring them.');
    for (let i = 0; i < 7; i++) await sheet.getByRole('button', { name: 'Less' }).click();
    await sheet.getByRole('button', { name: 'Tell them' }).click();
    await expect(guest.locator('.good-note').first()).toContainText('Rook & Rund knows that you will be there at about 19:30.');
    await expect(venue.locator('.floor-plan')).toContainText('in 70 min');
    await expect(venue.locator('.arrivals button', { hasText: 'Sam Rivers' })).toContainText('19:30');
    await table(venue, label).click();
    await expect(venue.locator('.table-panel')).toContainText('On the way, here at about 19:30');
    // A bridge is open.
    await guest.getByRole('button', { name: 'Change it' }).click();
    await expect(sheet.locator('output')).toHaveText('70 min');
    for (let i = 0; i < 5; i++) await more.click();
    await expect(sheet.locator('output')).toHaveText('95 min');
    await sheet.getByRole('button', { name: 'Tell them' }).click();
    await expect(venue.locator('.table-panel')).toContainText('On the way, here at about 19:55');
    await expect(venue.locator('.table-panel')).toContainText('Running 15 minutes late');
    expect(problems).toEqual([]);
  });

  test('somebody stays longer than planned: the next guests wait until that table is free', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    const label = await emptyTable(guest);
    await page.clock.setSystemTime(new Date('2027-01-08T18:20:00+01:00'));
    await page.clock.runFor(16_000);
    await table(venue, label).click();
    await venue.getByRole('button', { name: 'Seat a walk-in' }).click();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'seated');
    await guest.locator('.time-strip button', { hasText: '20:30' }).click();
    await table(guest, label).click();
    await guest.getByRole('button', { name: /^Hold it for/ }).click();
    await guest.getByRole('button', { name: /^Pay/ }).click();
    await page.getByRole('button', { name: /^Skip to arrival/ }).click();
    await guest.getByRole('button', { name: 'I am here' }).click();
    const panel = venue.locator('.table-panel');
    const theirs = panel.locator('.host-booking', { hasText: 'Sam Rivers' });
    await expect(theirs).toContainText('Somebody still sits here. Wait until they have left, or give these guests another table.');
    await expect(theirs.getByRole('button', { name: 'Seat them' })).toHaveCount(0);
    await expect(theirs.getByRole('button', { name: 'Move to another table' })).toBeVisible();
    // Their code does not get them in either.
    await venue.getByLabel('Guest’s code').fill((await guest.locator('.ticket-code b').textContent())!);
    await venue.getByRole('button', { name: 'Check in' }).click();
    await expect(venue.locator('.messages')).toContainText(`Somebody still sits at table ${label}.`);
    await panel.getByRole('button', { name: 'They have left' }).click();
    await theirs.getByRole('button', { name: 'Seat them' }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Enjoy');
    expect(problems).toEqual([]);
  });

  test('guests from lunch who are still there at dinner keep their table on the plan', async ({ page }) => {
    const { venue, problems } = await tour(page);
    const at = async (time: string) => {
      await page.clock.setSystemTime(new Date(`2027-01-09T${time}:00+01:00`));
      await page.clock.runFor(16_000);
    };
    await at('14:00');
    await expect(venue.getByRole('button', { name: 'Lunch', pressed: true })).toBeVisible();
    const label = await emptyTable(venue);
    await table(venue, label).click();
    await venue.getByRole('button', { name: 'Seat a walk-in' }).click();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'seated');
    await at('17:40');
    await expect(venue.getByRole('button', { name: 'Dinner', pressed: true })).toBeVisible();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'seated');
    await expect(venue.getByRole('button', { name: 'Seat a walk-in' })).toHaveCount(0);
    await venue.getByRole('button', { name: 'They have left' }).click();
    await expect(table(venue, label)).not.toHaveAttribute('data-look', 'seated');
    expect(problems).toEqual([]);
  });

  test('a booking goes to another table tonight, and the venue sees it at once', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    const label = await book(guest, 'Rook & Rund');
    const code = (await guest.locator('.ticket-code b').textContent())!;
    await guest.getByRole('button', { name: 'Change time, table or people' }).click();
    // Their own table is free for them, and it is too late to go to another day.
    await expect(guest.getByRole('button', { name: 'What you have now' })).toBeDisabled();
    await expect(table(guest, label)).toHaveAttribute('data-look', 'yours');
    await expect(guest.getByText('you can only move within the same day')).toBeVisible();
    await expect(guest.locator('.day-strip')).toHaveCount(0);
    const other = (await guest.locator('.table[data-look="free"]').first().getAttribute('data-table'))!;
    await table(guest, other).click();
    await expect(guest.locator('.deposit-line')).toHaveText('Your deposit of €30 comes along. It is too late to cancel for free at this time.');
    await guest.getByRole('button', { name: 'Change to this' }).click();
    await expect(guest.locator('.messages')).toContainText('Your code is still the same.');
    await expect(venue.locator('.messages')).toContainText(`Sam Rivers moved: Today, 19:30, table ${other}, for 2`);
    await expect(guest.locator('.ticket-code b')).toHaveText(code);
    await expect(guest.locator('.ticket')).toContainText(`Table${other}`);
    await expect(table(venue, label)).toHaveAttribute('data-look', 'free');
    await expect(table(venue, other)).toHaveAttribute('data-look', 'taken');
    expect(problems).toEqual([]);
  });

  test('a booking next week moves to another day, and a table for many is another booking', async ({ page }) => {
    const { guest } = await tour(page);
    await visit(guest, 'Rook & Rund');
    /** The first day from `day` on with a table, and that table. */
    const pick = async (day: number) => {
      for (let i = day; i < 14; i++) {
        await guest.locator('.day-strip button').nth(i).click();
        await expect(guest.locator('.plan-box:not([inert]) .floor-plan')).toBeVisible();
        const free = guest.locator('.table[data-look="free"]');
        if (await free.count()) return free.first().click();
      }
      throw new Error('Everything is full');
    };
    await pick(5);
    await guest.getByRole('button', { name: /^Hold it for/ }).click();
    await guest.getByRole('button', { name: /^Pay/ }).click();
    await guest.getByRole('button', { name: 'Change time, table or people' }).click();
    for (let i = 0; i < 3; i++) await guest.locator('.picker-party').getByRole('button', { name: 'More' }).click();
    await pick(5);
    await expect(guest.locator('.deposit-line')).toContainText('For this the deposit is €75. Make a new booking for it');
    await expect(guest.getByRole('button', { name: 'Change to this' })).toBeDisabled();
    for (let i = 0; i < 4; i++) await guest.locator('.picker-party').getByRole('button', { name: 'Less' }).click();
    await pick(7);
    await expect(guest.locator('.deposit-line')).toContainText('You get €15 back. Cancel free of charge until');
    const day = (await guest.locator('.day-strip [aria-pressed="true"] b').textContent())!;
    await guest.getByRole('button', { name: 'Change to this' }).click();
    await expect(guest.locator('.ticket')).toContainText(`${day} Jan`);
    await expect(guest.locator('.ticket-deposit')).toContainText('€15 paid');
  });

  test('the venue takes a table out of the app and puts it back', async ({ page }) => {
    const { guest, venue } = await tour(page);
    await visit(guest, 'Rook & Rund');
    const label = await emptyTable(guest);
    await table(venue, label).click();
    await venue.getByRole('button', { name: 'Take it out of the app' }).click();
    await expect(table(guest, label)).toHaveAttribute('data-look', 'taken');
    await venue.getByRole('button', { name: 'Put it back in the app' }).click();
    await expect(table(guest, label)).toHaveAttribute('data-look', 'free');
  });

  test('the venue calls a booking off, and the guest gets everything back', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    const label = await book(guest, 'Rook & Rund');
    await table(venue, label).click();
    await venue.getByRole('button', { name: 'We cannot have them' }).click();
    const sheet = venue.getByRole('dialog');
    await expect(sheet).toContainText('they get their €30 back');
    await sheet.getByRole('button', { name: 'Keep it' }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Confirmed');
    await venue.getByRole('button', { name: 'We cannot have them' }).click();
    await venue.getByRole('button', { name: 'Call it off' }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Cancelled');
    await expect(guest.locator('.ticket-deposit')).toContainText('on its way back');
    await expect(guest.getByText('Rook & Rund cannot have you after all.')).toBeVisible();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'closed');
    await venue.getByRole('button', { name: 'Put it back in the app' }).click();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'free');
    expect(problems).toEqual([]);
  });

  test('somebody rings: written down with name and number, changed when they ring again, and seated', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    const label = await emptyTable(guest);
    await table(venue, label).click();
    await venue.getByRole('button', { name: 'Booked by phone' }).click();
    const sheet = venue.getByRole('dialog', { name: 'A booking by phone' });
    await sheet.getByRole('button', { name: '19:00' }).click();
    await sheet.getByRole('button', { name: 'More' }).click();
    await sheet.getByLabel('Name').fill('Familie de Groot');
    await sheet.getByLabel('Phone number').fill('06 1234 5678');
    await sheet.getByLabel('Note').fill('High chair');
    await sheet.getByRole('button', { name: 'Write it down' }).click();
    await expect(venue.locator('.messages')).toContainText(`Written down: table ${label} at 19:00.`);
    const card = venue.locator('.host-booking');
    await expect(card).toContainText('Familie de Groot');
    await expect(card.getByRole('link', { name: '06 1234 5678' })).toHaveAttribute('href', 'tel:0612345678');
    await expect(venue.locator('.arrivals li', { hasText: 'Familie de Groot' })).toContainText('19:00');
    // The guest app shows a table that is taken, and nothing about who has it.
    await expect(table(guest, label)).toHaveAttribute('data-look', 'taken');
    await expect(guest).not.toContainText('Groot');

    await card.getByRole('button', { name: 'Change' }).click();
    await expect(sheet.getByLabel('Name')).toHaveValue('Familie de Groot');
    await expect(sheet.getByRole('button', { name: '19:00' })).toHaveAttribute('aria-pressed', 'true');
    await sheet.getByRole('button', { name: '21:30' }).click();
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(card).toContainText('21:30');
    // In the meantime somebody else can sit there: written down for half past five, and gone again.
    await venue.getByRole('button', { name: 'Booked by phone' }).click();
    await sheet.getByRole('button', { name: '17:30' }).click();
    await sheet.getByRole('button', { name: 'Write it down' }).click();
    await expect(card).toHaveCount(2);
    await card.first().getByRole('button', { name: 'They are not coming' }).click();
    await expect(card).toHaveCount(1);
    await card.getByRole('button', { name: 'Seat them' }).click();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'seated');
    await card.getByRole('button', { name: 'They have left' }).click();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'free');
    expect(problems).toEqual([]);
  });

  test('the venue needs that table: the guest gets another one, hears of it, and may still say no for free', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    const label = await book(guest, 'Rook & Rund');
    await table(venue, label).click();
    await venue.getByRole('button', { name: 'Move to another table' }).click();
    const note = venue.getByRole('group', { name: 'Tap a free table for Sam Rivers.' });
    await expect(note).toBeFocused();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'yours');
    // Second thoughts bring them back to where they were.
    await note.getByRole('button', { name: 'Cancel' }).click();
    await expect(venue.getByRole('button', { name: 'Move to another table' })).toBeFocused();
    await venue.getByRole('button', { name: 'Move to another table' }).click();
    const taken = venue.locator('.table[data-look="taken"]').first();
    const other = await taken.getAttribute('data-table');
    await taken.click();
    await expect(venue.locator('.messages')).toContainText(`Table ${other} is not free at that time.`);
    const free = venue.locator('.table[data-look="free"]').first();
    const next = (await free.getAttribute('data-table'))!;
    await free.click();
    await expect(venue.locator('.messages')).toContainText(`Sam Rivers now has table ${next}.`);
    await expect(venue.locator('.host-booking', { hasText: 'Sam Rivers' })).toBeVisible();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'free');
    await expect(guest.locator('.ticket')).toContainText(next);
    await expect(guest.getByText('Rook & Rund has given you another table.')).toBeVisible();
    // Tonight is too late to cancel for free, but not for a table that they did not choose.
    await guest.getByRole('button', { name: 'I cannot make it' }).click();
    await expect(guest.getByRole('dialog')).toContainText('You get the full');
    await guest.getByRole('button', { name: 'Cancel booking' }).click();
    await expect(guest.locator('.ticket-deposit')).toContainText('on its way back');
    expect(problems).toEqual([]);
  });

  test('cancelling late passes the table on, and a walk-in earns the deposit back', async ({ page }) => {
    const { guest, venue } = await tour(page);
    const label = await book(guest, 'Rook & Rund');
    await guest.getByRole('button', { name: 'I cannot make it' }).click();
    await expect(guest.getByRole('dialog')).toContainText('too late to cancel for free');
    await guest.getByRole('button', { name: 'Pass it on' }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Passed on');
    await expect(table(venue, label)).toHaveAttribute('data-look', 'free');
    await table(venue, label).click();
    await venue.getByRole('button', { name: 'Booked by phone' }).click();
    await venue.getByRole('button', { name: 'Write it down' }).click();
    await expect(guest.locator('.ticket-deposit')).toContainText('on its way back');
  });

  test('cancelling in time gives everything back', async ({ page }) => {
    const { guest } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await guest.locator('.day-strip button').nth(4).click();
    await expect(guest.locator('.plan-box:not([inert]) .floor-plan')).toBeVisible();
    await guest.locator('.table[data-look="free"]').first().click();
    await guest.getByRole('button', { name: /^Hold it for/ }).click();
    await guest.getByRole('button', { name: /^Pay/ }).click();
    await guest.getByRole('button', { name: 'I cannot make it' }).click();
    await expect(guest.getByRole('dialog')).toContainText('You get the full');
    await guest.getByRole('button', { name: 'Cancel booking' }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Cancelled');
  });

  test('a hold that runs out frees the table', async ({ page }) => {
    const { guest, venue } = await tour(page);
    await visit(guest, 'Rook & Rund');
    const label = await emptyTable(guest);
    await table(guest, label).click();
    await guest.getByRole('button', { name: /^Hold it for/ }).click();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'held');
    await page.clock.runFor('07:05');
    await expect(guest.getByRole('heading', { name: 'The hold ran out' })).toBeVisible();
    await expect(table(venue, label)).toHaveAttribute('data-look', 'free');
  });

  test('the venue publishes an offer and raises the deposit; guests see both at once', async ({ page }) => {
    const { guest, venue } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await venue.getByRole('button', { name: 'Offers' }).click();
    await venue.getByRole('button', { name: 'New offer or event' }).click();
    await venue.getByLabel('Title').fill('Late table, free dessert');
    await venue.getByLabel('What guests should know').fill('Sit down after nine and dessert is on us.');
    await venue.getByRole('button', { name: 'Publish' }).click();
    await expect(guest.locator('.venue-screen').getByText('Late table, free dessert')).toBeVisible();
    await venue.getByRole('button', { name: 'Settings' }).click();
    await venue.getByLabel('Amount').fill('25');
    await venue.getByRole('button', { name: 'Save changes' }).click();
    await guest.locator('.table[data-look="free"]').first().click();
    await expect(guest.getByRole('button', { name: 'Hold it for €50' })).toBeVisible();
  });

  test('the kitchen does not get everybody at once, and wants to know in time', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    const strip = guest.locator('.time-strip button');
    const at = (time: string) => strip.filter({ hasText: time });
    const rush = venue.locator('.rush li');
    const coming = async (time: string) => Number(/, (\d+) /.exec((await rush.filter({ hasText: time }).locator('.sr').textContent())!)![1]);
    const [before, there] = [await coming('19:30'), await coming('20:30')];
    expect(there).toBeGreaterThan(4);

    const rules = async (work: () => Promise<void>) => {
      await venue.getByRole('button', { name: 'Settings', exact: true }).click();
      await work();
      await venue.getByRole('button', { name: 'Save changes' }).click();
      await expect(venue.locator('.messages')).toContainText('Saved');
      await venue.getByRole('button', { name: 'Floor', exact: true }).click();
    };
    const turn = async (name: string, to: string, way: 'Less' | 'More') => {
      const group = venue.getByRole('group', { name });
      for (let i = 0; i < 40 && (await group.locator('output').innerText()) !== to; i++) await group.getByRole('button', { name: way }).click();
      await expect(group.locator('output')).toHaveText(to);
    };
    await rules(async () => {
      await venue.getByText('Not everybody at once').click();
      await turn('Guests within half an hour', '6', 'Less');
    });
    await expect(venue.locator('.rush')).toContainText('at most 6');

    // Tables enough, but not at half past eight.
    await expect(at('20:30')).toContainText('Full');
    await at('20:30').click();
    await expect(guest.locator('.notice-box')).toContainText('The kitchen has its hands full at 20:30');
    await expect(guest.locator('.table[data-look="free"]')).toHaveCount(0);
    await at('19:30').click();
    const label = await emptyTable(guest);
    await table(guest, label).click();
    await guest.getByRole('button', { name: /^Hold it for/ }).click();
    await guest.getByRole('button', { name: /^Pay/ }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Confirmed', { timeout: 10_000 });
    await expect.poll(() => coming('19:30')).toBe(before + 2);

    // Whoever rings is up to the venue. It only hears how busy it will be.
    await venue.locator('.table[data-look="free"]').first().click();
    await venue.getByRole('button', { name: 'Booked by phone' }).click();
    const call = venue.getByRole('dialog');
    await call.getByRole('button', { name: '20:30' }).click();
    await expect(call.getByText(`${there} guests come in at 20:30 already, and you chose 6 at most.`)).toBeVisible();
    const party = Number(await call.getByRole('group', { name: 'People' }).locator('output').innerText());
    await venue.getByRole('button', { name: 'Write it down' }).click();
    await expect.poll(() => coming('20:30')).toBe(there + party);

    // It is ten past three.
    await rules(() => turn('Last booking in the app', '4 hours before', 'More'));
    await guest.getByRole('button', { name: 'Explore', exact: true }).click();
    await visit(guest, 'Rook & Rund');
    await expect(strip.first()).toContainText('19:30');
    await rules(() => turn('Last booking in the app', '12 hours before', 'More'));
    await expect(guest.locator('.picker .empty')).toContainText('Too late for that day');
    expect(problems).toEqual([]);
  });

  test('the venue has something on every Thursday: guests read when, and go to the tables of that evening', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await venue.getByRole('button', { name: 'Offers' }).click();
    await venue.getByRole('button', { name: 'New offer or event' }).click();
    await venue.getByRole('button', { name: 'Event' }).click();
    await venue.getByLabel('Title').fill('Strings by the grill');
    await venue.getByLabel('What guests should know').fill('Two violins, from eight.');
    const days = venue.getByRole('group', { name: 'Only on these days' });
    await expect(days).toHaveCount(0); // one day needs no days of the week
    await venue.getByLabel('Until').fill('2027-01-11');
    await days.getByRole('button', { name: 'Thursday' }).click();
    await expect(venue.getByRole('alert')).toHaveText('Between these two dates there is no such day.');
    await expect(venue.getByRole('button', { name: 'Publish' })).toBeDisabled();
    await venue.getByLabel('Until').fill('2027-03-31');
    await expect(venue.getByText('Guests read: “Every Thursday, until Wed 31 Mar”.')).toBeVisible();
    await venue.getByRole('button', { name: 'Lunch' }).click(); // no: only with dinner
    await venue.getByRole('button', { name: 'Publish' }).click();
    await expect(venue.locator('.offer-list')).toContainText('Every Thursday, until Wed 31 Mar, Dinner');

    const strings = guest.locator('.offer.wide', { hasText: 'Strings by the grill' });
    await expect(strings).toContainText('Every Thursday, until Wed 31 Mar');
    await strings.getByRole('button', { name: 'Choose a table: Strings by the grill' }).click();
    await expect(guest.getByRole('heading', { name: 'Choose your table' })).toBeFocused();
    await expect(guest.locator('.day-strip [aria-pressed="true"]')).toHaveText('Thu 14');
    await expect(guest.locator('.picker .segmented [aria-pressed="true"]')).toHaveText('Dinner');

    // Tonight is a Friday, so tonight's list does not mention it.
    await guest.getByRole('button', { name: 'Back' }).click();
    await expect(guest.locator('.card', { hasText: 'Rook & Rund' })).toContainText('Carving night');
    expect(problems).toEqual([]);
  });

  test('whoever saved a place hears about a new offer there, and can say that this is enough', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await guest.getByRole('button', { name: 'Save Rook & Rund' }).click();
    const publish = async (title: string) => {
      await venue.getByRole('button', { name: 'New offer or event' }).click();
      await venue.getByLabel('Title').fill(title);
      await venue.getByLabel('What guests should know').fill('Sit down after nine and dessert is on us.');
      await venue.getByRole('button', { name: 'Publish' }).click();
    };
    await venue.getByRole('button', { name: 'Offers' }).click();
    await publish('Late table, free dessert');
    await expect(guest.locator('.messages')).toContainText('New at Rook & Rund: Late table, free dessert');
    await guest.getByRole('button', { name: 'Bookings' }).click();
    await guest.getByRole('button', { name: 'New at Rook & Rund: Late table, free dessert' }).click();
    await expect(guest.getByRole('heading', { level: 1, name: 'Rook & Rund' })).toBeVisible();
    await guest.getByRole('switch', { name: /^Tell me what is new here/ }).click();
    await publish('Oysters by the dozen');
    await expect(guest.locator('.venue-screen').getByText('Oysters by the dozen')).toBeVisible();
    await expect(guest.locator('.messages')).not.toContainText('Oysters');
    expect(problems).toEqual([]);
  });

  test('the venue closes for two days: guests see why, and it decides about those who had booked', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await venue.getByRole('button', { name: 'Settings' }).click();
    // Something half typed elsewhere on this screen survives all of this.
    await venue.getByLabel('Amount', { exact: true }).fill('25');
    await venue.getByRole('button', { name: 'Close on other days' }).click();
    await venue.getByLabel('First day').fill('2027-01-09');
    await venue.getByLabel('Last day').fill('2027-01-10');
    await venue.getByLabel('What guests read, if you like').fill('Staff party');
    await venue.getByRole('button', { name: 'Close on these days' }).click();
    await venue.getByRole('dialog', { name: /guests have booked already/ }).getByRole('button', { name: 'Let them come' }).click();
    await expect(venue.getByRole('listitem').filter({ hasText: 'Staff party' })).toContainText('Tomorrow to Sun 10 Jan');
    await expect(venue.getByLabel('Amount', { exact: true })).toHaveValue('25');

    await guest.getByRole('button', { name: 'Tomorrow' }).click();
    await expect(guest.getByRole('heading', { name: 'Closed that day' })).toBeVisible();
    await expect(guest.locator('.picker')).toContainText('Staff party');
    await expect(guest.locator('.venue-block', { hasText: 'Opening hours' })).toContainText('Closed: Tomorrow to Sun 10 Jan. Staff party');

    await venue.getByRole('button', { name: 'Floor', exact: true }).click();
    await venue.getByRole('button', { name: 'Tomorrow' }).click();
    const banner = venue.locator('.closed-day');
    await expect(banner).toContainText('Closed: Tomorrow to Sun 10 Jan. Staff party');
    await banner.getByRole('button', { name: /^Call off all/ }).click();
    await venue.getByRole('dialog').getByRole('button', { name: /^Call off all/ }).click();
    await expect(venue.locator('.floor-plan')).toHaveCount(0);
    await banner.getByRole('button', { name: 'Open again' }).click();
    await expect(venue.locator('.floor-plan')).toBeVisible();
    await expect(guest.getByRole('heading', { name: 'Closed that day' })).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('a birthday next month: any day up to three months ahead', async ({ page }) => {
    const { guest, venue } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await guest.getByLabel('Another day').fill('2027-02-20');
    await expect(guest.locator('.day-strip [aria-pressed="true"]')).toHaveText('Feb 20');
    await expect(guest.locator('.plan-box:not([inert]) .floor-plan')).toBeVisible();
    await guest.locator('.table[data-look="free"]').first().click();
    await guest.getByRole('button', { name: /^Hold it for/ }).click();
    await guest.getByRole('button', { name: /^Pay/ }).click();
    await expect(guest.locator('.ticket')).toContainText('Sat 20 Feb');
    // The floor went to the same day, and shows who is coming.
    await expect(venue.locator('.day-strip [aria-pressed="true"]')).toHaveText('Feb 20');
    await expect(venue.locator('.arrivals')).toContainText('Sam Rivers');
    // Too far for the calendar, so it stays where it was.
    await expect(guest.getByLabel('Another day')).toHaveCount(0);
  });

  test('a burst pipe: closing this one evening from the floor, and a weekly day off', async ({ page }) => {
    const { guest, venue } = await tour(page);
    await visit(guest, 'Rook & Rund');
    const label = await emptyTable(guest);
    await table(venue, label).click();
    await venue.getByRole('button', { name: 'Booked by phone' }).click();
    await venue.getByLabel('Phone number').fill('06 1234 5678');
    await venue.getByRole('button', { name: 'Write it down' }).click();
    await venue.getByRole('button', { name: 'Close on this day' }).click();
    await venue.getByRole('dialog', { name: 'Close on this day?' }).getByRole('button', { name: 'Close on this day' }).click();
    await expect(venue.locator('.closed-day')).toContainText('Closed: Today.');
    // The guests in the app can be told with one press. This one cannot, so the number stays at hand.
    await expect(venue.locator('.closed-day')).toContainText('1 guest booked by phone. We cannot tell them, so give them a ring.');
    await venue.getByRole('button', { name: /^Call off/ }).click();
    await venue.getByRole('dialog').getByRole('button', { name: /^Call off/ }).click();
    await expect(venue.getByRole('link', { name: '06 1234 5678' })).toBeVisible();
    await venue.getByRole('button', { name: 'They are not coming' }).click();
    await expect(venue.locator('.floor-plan')).toHaveCount(0);
    await expect(venue.locator('.closed-day')).not.toContainText('by phone');
    await expect(guest.getByRole('heading', { name: 'Closed that day' })).toBeVisible();
    await venue.getByRole('button', { name: 'Settings' }).click();
    for (const meal of await venue.getByRole('group', { name: 'Days of the week' }).all()) await meal.getByRole('button', { name: 'Monday' }).click();
    await venue.getByRole('button', { name: 'Save changes' }).click();
    await expect(guest.locator('.venue-block', { hasText: 'Opening hours' })).toContainText('Tue to Sun, last table');
    await guest.locator('.day-strip button', { hasText: '11' }).click();
    await expect(guest.getByRole('heading', { name: 'Closed that day' })).toBeVisible();
  });

  test('one evening goes differently: one sitting, and guests see the time and the reason', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await venue.getByRole('button', { name: 'Settings' }).click();
    await venue.getByRole('button', { name: 'Choose a day' }).click();
    const form = venue.locator('.offer-form');
    await form.getByLabel('Day', { exact: true }).fill('2027-01-10');
    await form.getByLabel('What guests read, if you like').fill('Three courses, one sitting');
    for (const meal of ['Lunch', 'Dinner']) await form.getByRole('switch', { name: meal }).click();
    await expect(form.getByText('No meal at all? Then close on that day')).toBeVisible();
    await expect(form.getByRole('button', { name: 'Save this day' })).toBeDisabled();
    await form.getByRole('switch', { name: 'Dinner' }).click();
    await form.getByLabel('Last table').fill('17:00');
    await expect(form.getByRole('alert')).toContainText('The last table comes after you open');
    await form.getByLabel('Opens').fill('17:00');
    await form.getByRole('button', { name: 'Save this day' }).click();
    await expect(venue.locator('.messages')).toContainText('Saved.');
    await expect(venue.getByRole('listitem').filter({ hasText: 'Three courses, one sitting' })).toContainText('Dinner 17:00 to 23:30, last table 17:00');
    await expect(guest.locator('.venue-block', { hasText: 'Opening hours' })).toContainText('Sun 10 Jan: Dinner 17:00 to 23:30, last table 17:00. Three courses, one sitting');
    await guest.locator('.day-strip button').nth(2).click();
    await expect(guest.getByText('Other hours on this day. Three courses, one sitting')).toBeVisible();
    await expect(guest.locator('.time-strip button')).toHaveCount(1);
    await venue.getByRole('button', { name: 'Usual hours on Sun 10 Jan' }).click();
    await expect.poll(() => guest.locator('.time-strip button').count()).toBeGreaterThan(3);
    expect(problems).toEqual([]);
  });

  test('drawing the room: move, undo, refuse an overlap, publish', async ({ page }) => {
    const { guest, venue } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await venue.getByRole('button', { name: 'Plan' }).click();
    const four = venue.locator('.movable.table').nth(3);
    const at = (l: Locator) => l.evaluate((e) => e.getAttribute('transform'));
    const before = await at(four);
    const box = (await four.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 40, { steps: 6 });
    await page.mouse.up();
    const after = await at(four);
    expect(after).not.toBe(before);
    await venue.getByRole('button', { name: 'Undo' }).click();
    expect(await at(four)).toBe(before);
    await venue.getByRole('button', { name: 'Redo' }).click();
    expect(await at(four)).toBe(after);
    // Push it into its neighbour with the keyboard.
    await four.focus();
    for (let i = 0; i < 9; i++) await page.keyboard.press('Shift+ArrowRight');
    await expect(venue.locator('.issues')).toContainText('touches');
    await expect(venue.getByRole('button', { name: 'Publish plan' })).toBeDisabled();
    for (let i = 0; i < 9; i++) await page.keyboard.press('Control+z');
    await venue.getByRole('button', { name: 'Publish plan' }).click();
    await expect(guest.locator('.table[data-table="4"]')).toHaveAttribute('transform', after!);
  });

  test('a table with bookings cannot be deleted', async ({ page }) => {
    const { guest, venue } = await tour(page);
    const label = await book(guest, 'Rook & Rund');
    await venue.getByRole('button', { name: 'Plan' }).click();
    await venue.locator('.movable.table', { has: page.locator(`text="${label}"`) }).first().focus();
    await venue.getByRole('button', { name: 'Remove' }).click();
    await venue.getByRole('button', { name: 'Publish plan' }).click();
    await expect(venue.locator('.messages')).toContainText(`already booked at ${label}`);
  });

  test('listing a new bar puts it in the guest app; counter service is turned away', async ({ page }) => {
    const { guest, venue } = await tour(page);
    await venue.getByRole('button', { name: 'New place' }).click();
    await venue.getByRole('button', { name: 'Bar', exact: true }).click();
    await venue.getByLabel('Name').fill('Testbar Noord');
    const next = venue.getByRole('button', { name: 'Continue' });
    await venue.getByRole('combobox', { name: 'Where is your door?' }).fill('1012');
    await venue.locator('[role=listbox]').getByRole('option').first().click();
    await expect(venue.getByText(/^Your door is in .*Amsterdam/)).toBeVisible();
    await venue.getByLabel('Street and number').fill('Damrak 1');
    await venue.getByLabel('Postcode').fill('1012lg');
    await venue.getByLabel('Phone number').fill('020 1234');
    await venue.getByLabel('Website, if you have one').fill('testbar.example');
    await expect(venue.getByText('A Dutch number has ten digits.')).toBeVisible();
    await venue.getByLabel('Chamber of Commerce number').fill('1234567');
    await expect(next).toBeDisabled();
    await venue.getByLabel('Chamber of Commerce number').fill('12345678');
    await venue.getByRole('button', { name: 'bitter cocktails' }).click();
    await expect(next).toBeDisabled();
    await venue.getByLabel('Phone number').fill('020 123 4567');
    await expect(next).toBeEnabled();
    await venue.getByRole('switch', { name: 'Guests order at a counter' }).click();
    await expect(venue.getByRole('alert')).toContainText('only list places with table service');
    await expect(next).toBeDisabled();
    await venue.getByRole('switch', { name: 'Guests order at a counter' }).click();
    await next.click();
    await venue.getByRole('button', { name: 'Open for bookings' }).click();
    await expect(venue.locator('.host-venue select')).toContainText('Testbar Noord');
    await guest.getByRole('button', { name: 'Bars' }).click();
    await guest.locator('.card', { hasText: 'Testbar Noord' }).locator('.card-main').click();

    // Guests read where it is, and ring it with one press. An invented place has no address.
    const reach = guest.locator('.venue-block', { hasText: 'Address and phone' });
    await expect(reach).toContainText('Damrak 1, 1012 LG Amsterdam');
    await expect(reach.getByRole('link', { name: '020 123 4567' })).toHaveAttribute('href', 'tel:+31201234567');
    await expect(reach.getByRole('link', { name: 'testbar.example' })).toHaveAttribute('href', 'https://testbar.example/');
    await expect(reach.getByRole('link', { name: 'Directions' })).toHaveAttribute('href', /destination=Damrak%201%2C%201012%20LG%20Amsterdam$/);
    await expect(reach).toContainText('Chamber of Commerce number 12345678');
    await guest.locator('.table[data-look="free"]').first().click();
    await guest.getByRole('button', { name: /^Hold it for/ }).click();
    await guest.getByRole('button', { name: /^Pay €/ }).click();
    await expect(guest.locator('.ticket')).toContainText('Damrak 1, 1012 LG Amsterdam');
    await expect(guest.getByRole('link', { name: 'Call Testbar Noord' })).toHaveAttribute('href', 'tel:+31201234567');

    // They have another number now.
    await venue.getByRole('button', { name: 'Settings' }).click();
    await venue.getByLabel('Phone number').fill('06 12345678');
    await venue.getByRole('button', { name: 'Save changes' }).click();
    await guest.getByRole('button', { name: 'Explore' }).click();
    await guest.locator('.card', { hasText: 'Testbar Noord' }).locator('.card-main').click();
    await expect(reach.getByRole('link', { name: '06 12345678' })).toHaveAttribute('href', 'tel:+31612345678');
    await guest.getByRole('button', { name: 'Back' }).click();
    await guest.getByRole('button', { name: 'Restaurants' }).click();
    await guest.locator('.card', { hasText: 'Rook & Rund' }).locator('.card-main').click();
    await expect(guest.getByRole('heading', { name: 'Opening hours' })).toBeVisible();
    await expect(guest.getByRole('heading', { name: 'Address and phone' })).toHaveCount(0);
  });

  test('an owner pastes a whole menu, looks it over, and guests read it', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await venue.getByRole('button', { name: 'Menu', exact: true }).click();
    await venue.getByRole('button', { name: 'Paste your menu' }).click();
    const sheet = venue.getByRole('dialog', { name: 'Paste your menu' });
    await sheet.getByLabel('The text of your menu').fill('We are open every day');
    await expect(sheet.getByText('We see no prices in this.')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Put it in the menu' })).toBeDisabled();
    await sheet.getByLabel('The text of your menu').fill('Nagerechten\nTarte tatin € 9,50\nvanille-ijs, karamel\nSorbet (vg) 7,-\n\nBier van het vat\nPils 3,60');
    await expect(sheet.getByText('3 dishes and drinks: Nagerechten and Bier van het vat.')).toBeVisible();
    await expect(sheet.locator('.notice-box')).toContainText('Pils 5%');
    await fine(page, 'A pasted menu', '.tablet');
    await sheet.getByRole('button', { name: 'Put it in the menu' }).click();
    // Nothing is online until they have saved it.
    await expect(guest.locator('.menu')).not.toContainText('Tarte tatin');
    await venue.getByRole('button', { name: 'Save menu' }).click();
    const dish = guest.locator('.menu li', { hasText: 'Tarte tatin' });
    await expect(dish).toContainText('vanille-ijs, karamel');
    await expect(dish).toContainText('€9.50');
    await expect(guest.locator('.menu li', { hasText: 'Sorbet' })).toContainText('vegan');
    await expect(guest.locator('.menu li', { hasText: 'Pils' })).toContainText('5%');
    expect(problems).toEqual([]);
  });

  /** Goes to the first day on which this party can have the table with this number. */
  const dayWith = async (guest: Locator, label: string, page: Page) => {
    for (let i = 0; i < 14; i++) {
      await guest.locator('.day-strip button').nth(i).click();
      await page.waitForTimeout(150);
      if ((await guest.locator('.table').count()) && (await table(guest, label).getAttribute('data-look')) === 'free') return;
    }
    throw new Error(`Table ${label} is taken for two weeks`);
  };

  test('daylight falls through the windows at lunch, and not on a winter evening', async ({ page }) => {
    const { guest } = await open(page);
    await guest.locator('.card', { hasText: 'Rook & Rund' }).locator('.card-main').click();
    const light = guest.locator('.floor-plan :is(.sunbeam, .daylight)');
    await expect(guest.locator('.floor-plan .fx-pane').first()).toBeVisible();
    await expect(light).toHaveCount(0);
    await guest.locator('.day-strip button').nth(3).click();
    await guest.getByRole('button', { name: 'Lunch', exact: true }).click();
    await expect(light.first()).toBeVisible();
  });

  test('looks from the chair before choosing, and the owner sees the same while drawing the room', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    /** The colours of the drawing, coarsely: one that stays empty has one. */
    const colours = (c: Locator) => c.evaluate((x: HTMLCanvasElement) => {
      const { data } = x.getContext('2d')!.getImageData(0, 0, x.width, x.height);
      const all = new Set<number>();
      for (let i = 0; i < data.length; i += 4 * 97) all.add((data[i]! >> 4) * 256 + (data[i + 1]! >> 4) * 16 + (data[i + 2]! >> 4));
      return all.size;
    });
    const picture = (c: Locator) => c.evaluate((x: HTMLCanvasElement) => x.toDataURL());
    await table(guest, '1').click();
    await guest.getByRole('button', { name: 'Look from your chair' }).click();
    const view = page.getByRole('dialog', { name: 'From your chair' });
    const canvas = view.getByRole('img', { name: 'The room, seen from table 1' });
    const words = view.locator('.around');
    await expect(words).toHaveText('Ahead: the bar and the door. On your left: a window. On your right: the kitchen.');
    await expect.poll(() => colours(canvas)).toBeGreaterThan(60);
    await fine(page, 'The view from a chair', '.phone');
    for (let i = 0; i < 5; i++) await view.getByRole('button', { name: 'Look to the right' }).click();
    // Nearly all the way round: the window is on the other side now, and the bar is behind them.
    await expect(words).toHaveText('On your left: the kitchen. On your right: a window. Behind you: the bar and the door.');
    // Dragging turns their head too.
    const before = await picture(canvas);
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.7, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3, box.y + 40, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => picture(canvas)).not.toBe(before);
    await view.getByRole('button', { name: 'Chair 1 of 2: try the next one' }).click();
    await expect(view.getByRole('button', { name: 'Chair 2 of 2: try the next one' })).toBeVisible();
    await view.getByRole('button', { name: 'Close' }).click();
    await expect(guest.locator('.pick-bar')).toContainText('Table 1');

    await venue.getByRole('button', { name: 'Plan' }).click();
    await venue.locator('.movable.table').first().focus();
    await venue.getByRole('button', { name: 'Look from this table' }).click();
    const owner = page.getByRole('dialog', { name: 'What guests see from here' });
    await expect.poll(() => colours(owner.locator('canvas'))).toBeGreaterThan(60);
    await fine(page, 'The view for an owner', '.tablet');
    await page.keyboard.press('Escape');
    await expect(owner).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('nine people: two tables that go together are one booking, for them and for the venue', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await guest.locator('.picker-party').getByRole('button', { name: 'More' }).click({ clickCount: 7 });
    await dayWith(guest, '11', page);
    await expect(table(guest, '1')).toHaveAttribute('data-look', 'too_small');
    const bar = guest.locator('.pick-bar');
    await table(guest, '12').click();
    await expect(bar).toContainText('Table 11+12');
    await expect(bar).toContainText('seats 10');
    for (const label of ['11', '12']) await expect(table(guest, label)).toHaveAttribute('data-look', 'yours');
    await expect(table(guest, '11')).toHaveAccessibleName('Tables 11+12 together, seats 10, your choice');
    await fine(page, 'Two tables for one group', '.phone');
    // There is no other group with this table, so the next press lets go of it.
    await table(guest, '11').click();
    await expect(bar).toHaveCount(0);
    await table(guest, '11').click();
    await bar.getByRole('button', { name: 'Hold it for €135' }).click();
    await guest.getByRole('button', { name: /^Pay/ }).click();
    await expect(guest.locator('.ticket-status')).toHaveText('Confirmed', { timeout: 10_000 });
    await expect(guest.locator('.ticket')).toContainText('11+12');
    for (const label of ['11', '12']) {
      await expect(table(venue, label)).toHaveAttribute('data-look', 'taken');
      await table(venue, label).click();
      await expect(venue.locator('.host-booking', { hasText: 'Sam Rivers' })).toContainText('9 people');
    }
    await expect(venue.locator('.band')).toHaveCount(1);
    // One of them cannot come, and eight have a choice.
    await guest.getByRole('button', { name: 'Change time, table or people' }).click();
    await expect(table(guest, '11')).toHaveAttribute('data-look', 'yours');
    await expect(table(guest, '12')).toHaveAttribute('data-look', 'yours');
    expect(problems).toEqual([]);
  });

  test('the owner puts two tables together, guests can have them, and the phone rings for the same', async ({ page }) => {
    const { guest, venue, problems } = await tour(page);
    await visit(guest, 'Rook & Rund');
    await venue.getByRole('button', { name: 'Plan' }).click();
    await venue.locator('.movable.table').nth(6).click();
    await venue.getByRole('group', { name: 'Goes together with' }).getByRole('button', { name: '8', exact: true }).click();
    await venue.getByRole('button', { name: 'Put 7+8 together' }).click();
    const both = venue.getByRole('group', { name: 'Table 7+8' });
    await expect(both.locator('output')).toHaveText(['8', '7']);
    await fine(page, 'Tables that go together, in the editor', '.tablet');
    await both.getByRole('group', { name: 'Seats' }).getByRole('button', { name: 'More' }).click({ clickCount: 3 });
    await venue.getByRole('button', { name: 'Publish plan' }).click();
    // Eleven people: before, nobody here could have them.
    await guest.locator('.picker-party').getByRole('button', { name: 'More' }).click({ clickCount: 9 });
    await dayWith(guest, '7', page);
    await table(guest, '7').click();
    await expect(guest.locator('.pick-bar')).toContainText('Table 7+8');
    await venue.getByRole('button', { name: 'Floor' }).click();
    await table(venue, '8').click();
    await venue.getByRole('button', { name: 'Booked by phone' }).click();
    const sheet = venue.getByRole('dialog', { name: 'A booking by phone' });
    await sheet.getByRole('button', { name: 'Table 7+8, seats 11' }).click();
    await sheet.getByLabel('Name').fill('Rowing club');
    await sheet.getByRole('button', { name: 'Write it down' }).click();
    await expect(venue.locator('.arrivals li', { hasText: 'Rowing club' })).toContainText('7+8');
    await expect(venue.locator('.host-booking', { hasText: 'Rowing club' })).toContainText('Table 7+8');
    // Nobody takes apart what somebody has booked.
    await venue.getByRole('button', { name: 'Plan' }).click();
    await venue.locator('.movable.table').nth(7).click();
    await venue.getByRole('button', { name: 'Take them apart' }).click();
    await venue.getByRole('button', { name: 'Publish plan' }).click();
    await expect(venue.locator('.messages')).toContainText('already booked at 7+8');
    expect(problems).toEqual([]);
  });

  test('no table for eight: join the list, and get the one that opens', async ({ page }) => {
    const { guest, venue } = await tour(page);
    await guest.locator('.card', { hasText: 'Het Stille Uur' }).locator('.card-main').click();
    // One table here seats eight. Find an evening when it is still empty.
    const days = guest.locator('.day-strip button');
    for (let i = 1; i < 14; i++) {
      await days.nth(i).click();
      await page.waitForTimeout(150);
      if ((await guest.locator('.table').count()) && (await table(venue, '8').getAttribute('data-look')) === 'free') break;
    }
    await table(venue, '8').click();
    await venue.getByRole('button', { name: 'Booked by phone' }).click();
    await venue.getByRole('button', { name: 'Write it down' }).click();
    await guest.locator('.picker-party').getByRole('button', { name: 'More' }).click({ clickCount: 6 });
    await expect(guest.locator('.picker-party output')).toHaveText('8');
    await guest.getByRole('button', { name: 'Tell me if one opens' }).click();
    await expect(venue.getByText('1 guest is waiting for a table.')).toBeVisible();
    await venue.getByRole('button', { name: 'They are not coming' }).click();
    await expect(guest.locator('.messages')).toContainText('A table opened at Het Stille Uur');
    await guest.getByRole('button', { name: 'Bookings' }).click();
    await expect(guest.locator('.booking-row em')).toHaveText('Waiting for payment');
  });
});

for (const width of [360, 720, 1440]) {
  test(`nothing is wider than a ${width}px screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    const tooWide = () => page.evaluate(() => [...document.querySelectorAll('.scroller, .app, .stage')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className));
    const { guest } = await open(page);
    expect(await tooWide()).toEqual([]);
    await guest.locator('.card-main').first().click();
    await expect(guest.locator('.floor-plan')).toBeVisible();
    expect(await tooWide()).toEqual([]);
    await page.goto('/');
    await guest.getByRole('button', { name: 'You', exact: true }).click();
    expect(await tooWide()).toEqual([]);
    await guest.getByRole('link', { name: 'See how an evening works' }).click();
    await page.waitForTimeout(300);
    expect(await tooWide()).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
