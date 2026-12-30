// Makes the pictures and the moving demo of the README, from the preview itself. Only needed when the screens change:
//   npm run build:demo && node apps/web/scripts/make-pictures.mjs            (or with a few names: "bars evening")
// Needs ffmpeg, and a Chrome or Chromium: npx playwright install chromium, or CHROME_PATH=/usr/bin/google-chrome
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, preview } from 'vite';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const out = here('../../../docs/pictures');
const work = mkdtempSync(join(tmpdir(), 'sento-pictures-'));
mkdirSync(out, { recursive: true });
const names = process.argv.slice(2);
const wanted = (name) => !names.length || names.includes(name);

const PORT = 4178;
const site = await preview({ root: here('..'), mode: 'demo', build: { outDir: 'dist-demo' }, preview: { port: PORT, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});

// ── The app ──────────────────────────────────────────────────────────────────

const SAM = {
  name: 'Sam Rivers', email: 'sam@example.com', birthDate: '1998-04-12', tastes: ['steak', 'seafood'], drinks: ['negroni'], moods: ['live_music'],
  diets: [], drinksAlcohol: true, marketId: 'nl', home: { lat: 52.3683, lng: 4.8903 }, homeLabel: 'Jordaan, Amsterdam', onboarded: true,
};
const PHONE = { width: 390, height: 800 };
const TABLET = { width: 1180, height: 820 };
/** No scroll bars and no blinking cursor: on a phone there are none either. */
const CALM = '::-webkit-scrollbar { display: none } * { scrollbar-width: none !important; caret-color: transparent !important }';

/** The preview at a certain time on Friday 8 January 2027. The sample guests of that evening are always the same. */
async function app({ time = '15:10', size = PHONE, hash = '', still = true, scale = 2 } = {}) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: scale, locale: 'en-GB', timezoneId: 'Europe/Amsterdam', reducedMotion: still ? 'reduce' : 'no-preference' });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(`2027-01-08T${time}:00+01:00`) });
  await page.addInitScript((profile) => localStorage.getItem('sento.preview.v2') ?? localStorage.setItem('sento.preview.v2', JSON.stringify({ signedIn: true, profile })), SAM);
  await page.goto(`http://localhost:${PORT}/${hash}`);
  await page.addStyleTag({ content: CALM });
  return page;
}
const button = (at, name) => at.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) });
const rest = (at, ms = 450) => (at.page?.() ?? at).waitForTimeout(ms);
/** Puts something at the top of the screen that it is on, with a little room above it. */
const top = (at, room) => at.evaluate((e, room) => {
  let box = e.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - room;
}, room);
const shot = async (page) => {
  await rest(page);
  return `data:image/png;base64,${(await page.screenshot()).toString('base64')}`;
};
const visit = async (page, name) => {
  await page.locator('.card', { hasText: name }).locator('.card-main').first().click();
  await page.locator('.floor-plan').waitFor();
  await rest(page);
};
const hold = (at) => button(at, /^Hold it for|^Book it/).click();
const pay = async (at) => {
  await button(at, /^Pay|^Confirm/).click();
  await at.locator('.ticket-status', { hasText: 'Confirmed' }).waitFor();
};

// ── The page that a picture is laid out on ───────────────────────────────────

const font = (file) => `url(data:font/woff2;base64,${readFileSync(here(`../../../node_modules/@fontsource-variable/${file}`)).toString('base64')})`;
const PAGE = `
  @font-face { font-family: Gabarito; font-weight: 400 900; src: ${font('gabarito/files/gabarito-latin-wght-normal.woff2')} }
  @font-face { font-family: Hanken; font-weight: 100 900; src: ${font('hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2')} }
  * { box-sizing: border-box } body { margin: 0; width: max-content } img { display: block; width: 100% }
  .board { display: grid; gap: 36px; padding: 44px 44px 36px; width: 1200px; background: var(--ground); color: var(--ink); --ink: #2a1030; --action: #c8193c }
  figure { margin: 0; display: grid; gap: 20px; align-content: start }
  .device { overflow: hidden; background: #1c0a20; box-shadow: 0 14px 34px #1c0a2047 }
  .phone { border: 9px solid #1c0a20; border-radius: 46px } .phone img { border-radius: 36px }
  .tablet { border: 12px solid #1c0a20; border-radius: 34px } .tablet img { border-radius: 21px }
  figcaption { font: 700 23px/1.25 Gabarito; letter-spacing: -.005em; text-wrap: balance; text-align: center; padding: 0 10px }`;
const LOOK = { day: ['#ffb04f', '#2a1030'], night: ['#4b1f57', '#fff1e2'], room: ['#eadcf0', '#2a1030'] };

/** Few colours, flat shapes: with a palette of its own a picture is a third of the size, and looks the same. */
function save(name, picture) {
  const raw = join(work, `${name}.png`);
  writeFileSync(raw, picture);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-vf', 'split[a][b];[a]palettegen=max_colors=256:reserve_transparent=0[p];[b][p]paletteuse=dither=none', join(out, `${name}.png`)]);
  console.log(`${name}.png`);
}
async function lay(name, html, style = '') {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1.5 });
  await page.setContent(`<style>${PAGE}${style}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  await rest(page, 200);
  save(name, await page.locator('body > *').last().screenshot());
  await page.close();
}
/** Screens next to each other, each with a line under it. */
async function board(name, look, device, pictures) {
  const [ground, ink] = LOOK[look];
  await lay(name, `<div class="board" style="--ground:${ground};--ink:${ink};grid-template-columns:repeat(${pictures.length},1fr)">${pictures
    .map(([picture, line]) => `<figure><div class="device ${device}"><img src="${picture}"></div><figcaption>${line}</figcaption></figure>`).join('')}</div>`);
}

// ── The pictures ─────────────────────────────────────────────────────────────

const PICTURES = {
  async banner() {
    const vite = await createServer({ root: here('..'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
    const { Candle, Dish, Glass } = await vite.ssrLoadModule('/src/art/Tabletop.tsx');
    const { Wordmark } = await vite.ssrLoadModule('/src/ui/Logo.tsx');
    const cloth = renderToStaticMarkup(h('svg', { viewBox: '0 0 1600 460', width: 1600, height: 460 }, [
      h(Dish, { kind: 'steak', x: 905, y: 76, r: 150, turn: 18 }), h(Dish, { kind: 'sushi', x: 1455, y: 372, r: 176, turn: -12 }), h(Dish, { kind: 'pasta', x: 1130, y: 350, r: 150, turn: 0 }),
      h(Dish, { kind: 'rijsttafel', x: 1330, y: 62, r: 158, turn: 10 }), h(Glass, { kind: 'mojito', x: 772, y: 262, r: 52, turn: 12 }), h(Glass, { kind: 'wine', x: 1118, y: 132, r: 50, turn: 0 }),
      h(Glass, { kind: 'zero', x: 916, y: 382, r: 52, turn: 24 }), h(Candle, { x: 1560, y: 150, r: 30 }),
    ].map((e, key) => h('g', { key }, e))));
    const mark = renderToStaticMarkup(h(Wordmark, { size: 92 }));
    await vite.close();
    await lay('banner', `<div class="banner">${cloth}<div>${mark}<b>Sit where you want.</b></div></div>`, `
      .banner { position: relative; width: 1600px; height: 460px; overflow: hidden; background: #ffb04f; color: #2a1030; --ink: #2a1030; --action: #c8193c }
      .banner > svg { position: absolute; inset: 0 } .banner > div { position: absolute; left: 84px; top: 0; height: 100%; display: grid; align-content: center; justify-items: start; gap: 30px }
      .banner b { font: 800 60px/1.05 Gabarito; letter-spacing: -.012em } .wordmark { display: inline-flex; align-items: center; gap: .05em; font: 800 92px/1 Gabarito; letter-spacing: -.045em } .wordmark svg { margin-top: .12em }`);
  },

  /** The button that leads to the demo. Round, on whatever colour the page has. */
  async demo() {
    const page = await browser.newPage({ deviceScaleFactor: 3 });
    await page.setContent(`<style>${PAGE} body { background: none } a { display: inline-flex; align-items: center; gap: 14px; height: 58px; padding: 0 30px 0 26px; border-radius: 29px; background: #c8193c; color: #fff; font: 700 23px/1 Gabarito }</style>
      <a><svg width="18" height="20" viewBox="0 0 18 20"><path d="M2 2.6v14.8a1.4 1.4 0 0 0 2.1 1.2l12.3-7.4a1.4 1.4 0 0 0 0-2.4L4.1 1.4A1.4 1.4 0 0 0 2 2.6Z" fill="#fff"/></svg>Open the live demo</a>`);
    await page.evaluate(() => document.fonts.ready);
    await page.locator('a').screenshot({ path: join(out, 'demo.png'), omitBackground: true });
    await page.close();
    console.log('demo.png');
  },

  async guests() {
    const page = await app();
    await page.locator('.card').first().waitFor();
    const list = await shot(page);
    await visit(page, 'Rook & Rund');
    await page.locator('.table[data-look=free]').nth(4).click();
    await rest(page);
    await top(page.locator('.time-strip'), 84);
    const room = await shot(page);
    await button(page, 'Look from your chair').click();
    await rest(page, 900);
    await board('guests', 'day', 'phone', [[list, 'What is near, and fits you'], [room, 'The room, and which tables are free'], [await shot(page), 'What you see from that chair']]);
  },

  async deposit() {
    const page = await app();
    await page.locator('.card').first().waitFor();
    await visit(page, 'Rook & Rund');
    await page.locator('.table[data-look=free]').nth(4).click();
    await hold(page);
    await button(page, /^Pay/).waitFor();
    const costs = await shot(page);
    await pay(page);
    const ticket = await shot(page);
    // The end of the evening, from the page where the venue's side can be played as well.
    const both = await app({ size: { width: 1240, height: 860 } });
    await both.goto(`http://localhost:${PORT}/#/tour`);
    await both.reload();
    const [guest, venue] = [both.locator('.phone'), both.locator('.tablet')];
    await visit(guest, 'Rook & Rund');
    await guest.locator('.table[data-look=free]').nth(4).click();
    await hold(guest);
    await pay(guest);
    const code = await guest.locator('.ticket-code b').textContent();
    await button(both, /^Skip to arrival/).click();
    await venue.getByLabel('Guest’s code').fill(code);
    await button(venue, 'Check in').click();
    await venue.getByLabel('Total bill').fill('120');
    await button(venue, 'Close the bill').click();
    await guest.locator('.receipt').waitFor();
    await both.getByRole('link', { name: 'Back to the app' }).click();
    await both.setViewportSize(PHONE);
    await both.locator('.tabs button').nth(1).click();
    await both.locator('.booking-row').first().click();
    await both.locator('.receipt').waitFor();
    await both.addStyleTag({ content: CALM });
    await board('deposit', 'day', 'phone', [[costs, 'What you pay now, and what is left'], [ticket, 'Your ticket for the door'], [await shot(both), 'Off the bill, and the rest is easy to split']]);
  },

  async together() {
    const middle = await app();
    await middle.locator('.place-button').click();
    await middle.getByLabel('Where a friend sets off from').fill('Rotterdam');
    await middle.locator('[role=listbox]').getByRole('option').first().click();
    await button(middle, 'Start from here').click();
    await rest(middle, 700);
    await top(middle.locator('.card').first(), 84);
    const between = await shot(middle);
    const page = await app({ time: '18:20' });
    await visit(page, 'Rook & Rund');
    await page.locator('.table[data-look=free]').first().click();
    await hold(page);
    await pay(page);
    await button(page, 'I am on my way').click();
    for (let i = 0; i < 10; i++) await button(page.getByRole('dialog'), 'More').click();
    const way = await shot(page);
    await button(page.getByRole('dialog'), 'Close').click();
    await button(page, 'Make the link').click();
    await page.getByRole('link', { name: 'See what they see' }).click();
    await page.getByLabel('Your name').fill('Noor');
    await page.locator('.seat[data-state=free]').first().click();
    await board('together', 'day', 'phone', [[between, 'Halfway between you and a friend'], [await shot(page), 'Friends pick their own chair'], [way, 'The venue knows when you are there']]);
  },

  async bars() {
    const page = await app({ time: '20:10' });
    await button(page, 'Bars').click();
    await page.locator('.card').first().waitFor();
    const list = await shot(page);
    await page.locator('.card-main').first().click();
    await page.locator('.floor-plan').waitFor();
    const bar = await shot(page);
    await page.locator('.table[data-look=free]').first().click();
    await rest(page);
    await top(page.locator('.time-strip'), 84);
    await board('bars', 'night', 'phone', [[list, 'Bars by mood, and what you drink'], [bar, 'The door policy, and what is on'], [await shot(page), 'A stool, a booth, or near the stage']]);
  },

  async floor() {
    const page = await app({ time: '18:20', size: TABLET, hash: '#/venue-app' });
    await page.locator('.floor-plan').waitFor();
    await page.locator('.arrivals button').nth(5).click();
    await board('floor', 'room', 'tablet', [[await shot(page), 'The evening on a tablet: who sits, who is coming, and who is on the way']]);
  },

  async plan() {
    const page = await app({ time: '18:20', size: TABLET, hash: '#/venue-app' });
    await button(page, 'Plan').click();
    await page.locator('.movable.table').nth(6).focus();
    await board('plan', 'room', 'tablet', [[await shot(page), 'Draw your own room. Guests see the same plan']]);
  },

  async venue() {
    const page = await app({ time: '18:20', size: { width: 820, height: 1000 }, hash: '#/venue-app' });
    const open = async (tab) => (await button(page, tab).click(), shot(page));
    await board('venue', 'room', 'tablet', [[await open('Settings'), 'Your own deposit and rules'], [await open('Insights'), 'Who came, and which tables they love']]);
  },

  /** One evening on the page with both apps next to each other, from the first look to the bill. */
  async evening() {
    const size = { width: 1280, height: 800 };
    const page = await app({ size, still: false, hash: '#/tour', scale: 1.25 });
    const [guest, venue] = [page.locator('.phone'), page.locator('.tablet')];
    await guest.locator('.card').first().waitFor();
    await page.addStyleTag({ content: `
      .tap { position: fixed; z-index: 99999; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%; background: #c8193c; opacity: 0; pointer-events: none; animation: tap .62s ease-out forwards }
      @keyframes tap { 0% { opacity: 0; transform: scale(1.5) } 25%, 55% { opacity: .5; transform: scale(.72) } 100% { opacity: 0; transform: scale(1.7) } }` });
    /** Shows where, taps, and waits as long as somebody needs to read what comes. */
    const tap = async (at, wait) => {
      await at.scrollIntoViewIfNeeded();
      const b = await at.boundingBox();
      await page.evaluate(([x, y]) => {
        const dot = Object.assign(document.createElement('i'), { className: 'tap' });
        Object.assign(dot.style, { left: `${x}px`, top: `${y}px` });
        document.body.append(dot);
      }, [b.x + b.width / 2, b.y + b.height / 2]);
      await rest(page, 260);
      await at.click({ force: true });
      await rest(page, wait);
    };
    await rest(page, 900);

    const frames = [];
    const chrome = await page.context().newCDPSession(page);
    chrome.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      frames.push({ at: metadata.timestamp, data });
      void chrome.send('Page.screencastFrameAck', { sessionId });
    });
    await chrome.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });

    await rest(page, 1200);
    await tap(guest.locator('.card', { hasText: 'Rook & Rund' }).locator('.card-main'), 1300);
    // A table that nobody has all evening, so that the venue's plan shows it as free too.
    let label = '';
    for (const t of await guest.locator('.table[data-look=free]').all()) {
      label = await t.getAttribute('data-table');
      if ((await venue.locator(`.table[data-table="${label}"]`).getAttribute('data-look')) === 'free') break;
    }
    const theirs = venue.locator(`.table[data-table="${label}"]`);
    await guest.locator('.floor-plan').scrollIntoViewIfNeeded();
    await rest(page, 500);
    await tap(guest.locator(`.table[data-table="${label}"]`), 1300);
    await tap(button(guest, 'Look from your chair'), 1500);
    const view = page.getByRole('dialog', { name: 'From your chair' });
    await tap(button(view, 'Look to the right'), 900);
    await tap(button(view, 'Look to the right'), 1100);
    await tap(button(view, 'Close'), 600);
    await tap(button(guest, /^Hold it for/), 2400);
    await tap(button(guest, /^Pay/), 300);
    await guest.locator('.ticket-status', { hasText: 'Confirmed' }).waitFor();
    await rest(page, 2300);
    await tap(button(page, /^Skip to arrival/), 1200);
    await tap(button(guest, 'I am here'), 1500);
    await tap(theirs, 1000);
    await tap(button(venue, 'Seat them'), 1500);
    await tap(venue.getByLabel('Total bill'), 200);
    for (const digit of '120') {
      await page.keyboard.type(digit);
      await rest(page, 170);
    }
    await rest(page, 1300);
    await tap(button(venue, 'Close the bill'), 1000);
    await guest.locator('.receipt').scrollIntoViewIfNeeded();
    await rest(page, 3200);
    await chrome.send('Page.stopScreencast');

    // Each frame stays for as long as it was on the screen.
    const list = frames.flatMap(({ at, data }, i) => {
      const file = join(work, `${String(i).padStart(4, '0')}.png`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      return [`file '${file}'`, `duration ${((frames[i + 1]?.at ?? at + 1.5) - at).toFixed(4)}`];
    });
    writeFileSync(join(work, 'frames.txt'), `${list.join('\n')}\n${list.at(-2)}\n`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(work, 'frames.txt'), '-vf',
      `fps=12,scale=${size.width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=220[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, '-loop', '0', join(out, 'evening.gif')]);
    console.log(`evening.gif, ${frames.length} frames`);
  },
};

for (const [name, make] of Object.entries(PICTURES)) if (wanted(name)) await make();
await browser.close();
await site.close();
rmSync(work, { recursive: true });
process.exit(0);
