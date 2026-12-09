// Genera las capturas del manifest (instalación enriquecida en Android).
// Requiere el servidor en marcha: npm start  →  node tools/screenshots.mjs
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'screenshots');
mkdirSync(out, { recursive: true });
const BASE = process.env.BASE || 'http://localhost:8080/';

const browser = await chromium.launch();
async function shot(theme, file, setup) {
  const ctx = await browser.newContext({ viewport: { width: 540, height: 1080 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme });
  const page = await ctx.newPage();
  ctx.on('page', (p) => p.close().catch(() => {})); // ventanas externas abiertas por la app
  await page.goto(BASE);
  await page.waitForTimeout(800);
  if (setup) await setup(page);
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(out, file) });
  await ctx.close();
}

await shot('light', 'inicio.png');
await shot('light', 'pestanas.png', async (page) => {
  await page.evaluate(() => {
    const { Tabs } = window.moka;
    ['https://es.wikipedia.org/wiki/Caf%C3%A9', 'https://www.google.com/search?q=recetas+de+caf%C3%A9', 'https://github.com', 'https://news.google.com'].forEach((url) => Tabs.create({ url }));
  });
  await page.waitForTimeout(300);
  await page.click('#btnTabs');
});
await shot('dark', 'oscuro.png');
await browser.close();
console.log('Capturas en', out);
