import { chromium } from 'playwright';
const at = 'https://sento-nl.up.railway.app/pay-check';
const browser = await chromium.launch();
const keep = async (page, name) => {
  const picture = (await page.screenshot({ type: 'jpeg', quality: 55 })).toString('base64');
  for (let i = 0; i * 4000 < picture.length; i++) console.log(`PICTURE ${name} ${i} ${picture.slice(i * 4000, i * 4000 + 4000)}`);
};
for (const [name, query, viewport] of [['phone', '', { width: 390, height: 700 }], ['night', '?night', { width: 390, height: 700 }], ['wide', '', { width: 1000, height: 640 }]]) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1.5 });
  const said = [];
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && said.push(`${m.type()}: ${m.text().slice(0, 160)}`));
  page.on('pageerror', (e) => said.push(`thrown: ${e.message.slice(0, 300)}`));
  await page.goto(at + query);
  await page.waitForTimeout(9000);
  await keep(page, name);
  const form = page.frameLocator('iframe[title="Secure payment input frame"]').first();
  console.log(name, 'form says', (await form.locator('body').innerText().catch((e) => String(e))).replace(/\s+/g, ' ').slice(0, 400));
  const pay = async () => {
    await page.getByRole('button', { name: /^Pay/ }).click();
    await page.waitForTimeout(5000);
    return page.locator('.checkout-pay .fine').textContent();
  };
  console.log(name, 'pay at once →', await pay());
  if (name === 'phone') {
    await form.getByText('iDEAL', { exact: false }).first().click({ timeout: 5000 }).catch((e) => console.log('cannot choose', String(e).slice(0, 200)));
    await page.waitForTimeout(1500);
    await keep(page, 'ideal');
    console.log(name, 'pay with iDEAL →', await pay());
  }
  console.log(name, JSON.stringify(said));
  await page.close();
}
await browser.close();
