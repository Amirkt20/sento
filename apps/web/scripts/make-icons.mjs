// Draws the PNG icons and the pictures for the install window of a phone. Only needed when the logo or the screens change:
//   npm run build:demo && node apps/web/scripts/make-icons.mjs
// Needs a Chrome or Chromium: npx playwright install chromium, or CHROME_PATH=/usr/bin/google-chrome
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const folder = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url));
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});

/** `full`: up to the edge, because the phone cuts out its own shape. Android cuts off more, so there the mark is smaller. */
async function icon(svg, name, size, { full = false, mark = 0.72 } = {}) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const drawing = readFileSync(folder(svg), 'utf8').replace('<svg ', `<svg width="${size}" height="${size}" `).replace('scale(.72)', `scale(${mark})`);
  await page.setContent(`<style>body{margin:0}svg{display:block}</style>${full ? drawing.replace(' rx="15"', '') : drawing}`);
  await page.screenshot({ path: folder(name), omitBackground: !full });
  await page.close();
}
for (const [svg, end] of [['icon.svg', ''], ['icon-venue.svg', '-venue']]) {
  await icon(svg, `icon${end}-192.png`, 192);
  await icon(svg, `icon${end}-512.png`, 512);
  await icon(svg, `icon${end}-maskable.png`, 512, { full: true, mark: 0.58 });
  await icon(svg, `apple-touch-icon${end}.png`, 180, { full: true });
}

// Safari, search engines and chats still ask for this one. It is a PNG with a few bytes in front that say how large it is.
await icon('icon.svg', 'favicon.png', 48, { mark: 0.8 });
const drawing = readFileSync(folder('favicon.png'));
const head = Buffer.alloc(22);
head.writeUInt16LE(1, 2); // a picture
head.writeUInt16LE(1, 4); // one of them
head.writeUInt8(48, 6);
head.writeUInt8(48, 7);
head.writeUInt16LE(1, 10);
head.writeUInt16LE(32, 12);
head.writeUInt32LE(drawing.length, 14);
head.writeUInt32LE(head.length, 18);
writeFileSync(folder('favicon.ico'), Buffer.concat([head, drawing]));
rmSync(folder('favicon.png'));

// What a phone or tablet shows before somebody installs the app: the preview, on an evening that never changes.
mkdirSync(folder('screens'), { recursive: true });
const site = await preview({ root: fileURLToPath(new URL('..', import.meta.url)), mode: 'demo', build: { outDir: 'dist-demo' }, preview: { port: 4179, strictPort: true }, logLevel: 'error' });
const me = {
  name: 'Sam Rivers', email: 'sam@example.com', birthDate: '1998-04-12', tastes: ['steak', 'pasta'], drinks: ['negroni'], moods: ['live_music'],
  diets: [], drinksAlcohol: true, marketId: 'nl', home: { lat: 52.3683, lng: 4.8903 }, homeLabel: 'Jordaan, Amsterdam', onboarded: true,
};
async function open(viewport, deviceScaleFactor, time) {
  const context = await browser.newContext({ viewport, deviceScaleFactor, locale: 'en-GB', timezoneId: 'Europe/Amsterdam' });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(`2027-01-08T${time}:00+01:00`) });
  await page.addInitScript((profile) => localStorage.setItem('sento.preview.v2', JSON.stringify({ signedIn: true, profile })), me);
  await page.goto('http://localhost:4179/');
  await page.locator('.card').nth(2).waitFor();
  return page;
}
const shoot = async (page, name) => {
  await page.waitForTimeout(900);
  await page.screenshot({ path: folder(`screens/${name}.jpg`), type: 'jpeg', quality: 82 });
};
const phone = await open({ width: 390, height: 844 }, 2, '15:10');
await shoot(phone, 'list');
await phone.locator('.card-main').first().click();
await phone.locator('.table[data-look="free"]').first().click();
await shoot(phone, 'room');
await phone.locator('.pick-bar .button').click();
await phone.getByRole('button', { name: /^(Pay|Book)/ }).click();
await phone.locator('.ticket').first().waitFor();
await shoot(phone, 'booking');
const tablet = await open({ width: 1280, height: 800 }, 1.25, '19:40');
await tablet.evaluate(() => document.body.appendChild(Object.assign(document.createElement('a'), { href: '#/venue-app' })).click());
await tablet.locator('.table').first().waitFor();
await shoot(tablet, 'floor');
await tablet.getByRole('button', { name: 'Plan', exact: true }).click();
await tablet.locator('.table').first().click();
await shoot(tablet, 'plan');
await site.close();
await browser.close();
