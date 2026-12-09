// Genera los iconos PNG de la PWA a partir de SVG, usando Playwright (Chromium).
// Uso: node tools/generate-icons.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const out = join(root, 'icons');
mkdirSync(out, { recursive: true });

// Monograma: "M" de trazo fino en marfil, anillo dorado champagne, fondo chocolate.
const svgAnyFixed = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><radialGradient id="g" cx="30%" cy="20%" r="90%"><stop offset="0" stop-color="#3E3229"/><stop offset="1" stop-color="#241C17"/></radialGradient></defs>
  <rect x="16" y="16" width="480" height="480" rx="128" fill="url(#g)"/>
  <circle cx="256" cy="256" r="150" fill="none" stroke="#C5A46D" stroke-width="7" opacity=".92"/>
  <path d="M176 326V190l80 82 80-82v136" fill="none" stroke="#F5EFE6" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="256" cy="106" r="7" fill="#C5A46D"/>
</svg>`;

// Maskable: fondo a sangre y contenido dentro de la zona segura (círculo del 80 %).
const svgMaskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><radialGradient id="g" cx="30%" cy="20%" r="95%"><stop offset="0" stop-color="#3E3229"/><stop offset="1" stop-color="#241C17"/></radialGradient></defs>
  <rect width="512" height="512" fill="url(#g)"/>
  <g transform="translate(256 256) scale(.78) translate(-256 -256)">
    <circle cx="256" cy="256" r="150" fill="none" stroke="#C5A46D" stroke-width="8" opacity=".92"/>
    <path d="M176 326V190l80 82 80-82v136" fill="none" stroke="#F5EFE6" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="256" cy="106" r="8" fill="#C5A46D"/>
  </g>
</svg>`;

// Monocromo (iconos temáticos de Android): solo la silueta, sin fondo.
const svgMono = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <g transform="translate(256 256) scale(.78) translate(-256 -256)">
    <circle cx="256" cy="256" r="150" fill="none" stroke="#fff" stroke-width="12"/>
    <path d="M176 326V190l80 82 80-82v136" fill="none" stroke="#fff" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;

// Iconos de los accesos directos del icono de la app.
const sc = (path) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <circle cx="48" cy="48" r="48" fill="#EDE3D6"/>
  <g transform="translate(24 24) scale(2)" fill="none" stroke="#302720" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${path}</g>
</svg>`;
const shortcuts = {
  'shortcut-new': '<path d="M12 5v14M5 12h14"/>',
  'shortcut-private': '<path d="M3.5 9.5c0-1.5 1.5-2.5 3-2.5h11c1.5 0 3 1 3 2.5 0 4-2.3 6.5-5 6.5-1.6 0-2.4-1.5-3.5-1.5S10.1 16 8.5 16c-2.7 0-5-2.5-5-6.5z"/><circle cx="8.5" cy="10.8" r="1.2"/><circle cx="15.5" cy="10.8" r="1.2"/>',
  'shortcut-bookmarks': '<path d="M12 4l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.4l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z"/>',
  'shortcut-downloads': '<path d="M12 4.5v10.5"/><path d="M7.5 11l4.5 4.5 4.5-4.5"/><path d="M5 19.5h14"/>'
};

const browser = await chromium.launch();
const page = await browser.newPage();

async function render(svg, size, file) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  const buf = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  writeFileSync(join(out, file), buf);
}

for (const s of [48, 72, 96, 128, 144, 152, 192, 256, 384, 512]) await render(svgAnyFixed, s, `icon-${s}.png`);
await render(svgMaskable, 192, 'maskable-192.png');
await render(svgMaskable, 512, 'maskable-512.png');
await render(svgMono, 512, 'monochrome-512.png');
await render(svgMaskable, 180, 'apple-touch-icon.png');
for (const [name, path] of Object.entries(shortcuts)) await render(sc(path), 96, `${name}.png`);
writeFileSync(join(out, 'favicon.svg'), svgAnyFixed);

await browser.close();
console.log('Iconos generados en', out);
