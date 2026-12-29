// Prepares an offline area for the watch, with a route if you have one:
//   node watch/make-map.mjs <area folder> <output folder> [route.gpx]
// Or only the style, for the app to combine with the maps it downloads:
//   node watch/make-map.mjs --template <output folder>
// The style comes from the web app, so both show the same map.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { createServer } from 'vite';

const [, , area, out, gpx] = process.argv;
const template = area === '--template';
if (!out) throw new Error('Usage: node watch/make-map.mjs <area folder> <output folder> [route.gpx]');

// Where the watch app keeps the fonts and icons.
globalThis.document = { baseURI: 'asset://' };
const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error' });
try {
  const { addOverlays, addRoutes, loadBaseStyle } = await vite.ssrLoadModule('/src/style.ts');
  const { findBase } = await vite.ssrLoadModule('/src/catalog.ts');
  const { boundsOf, readGpx } = await vite.ssrLoadModule('/src/gpx.ts');

  // The app replaces this route with the one it was sent.
  const route = template ? { name: '', lines: [[[0, 0], [1, 1]]], waypoints: [], distance: 0 } : gpx && readGpx(new DOMParser().parseFromString(await readFile(gpx, 'utf8'), 'application/xml'), 'Route');
  const layers = [
    { sourceId: 'marked-trails', opacity: 1, visible: true },
    { sourceId: 'hillshade', opacity: 0.35, visible: true },
  ];
  let style = addOverlays(await loadBaseStyle(findBase('trail')), layers);
  if (route) style = addRoutes(style, [{ ...route, id: 'watch', visible: true, addedAt: 0 }]);

  // The web app reads tiles through its own addresses, the watch straight from the files.
  for (const source of Object.values(style.sources)) {
    const part = source.type === 'raster-dem' ? 'terrain' : /^pack:\/\/(\w+)\//.exec(source.tiles?.[0] ?? '')?.[1];
    if (!part) continue;
    delete source.tiles;
    source.url = `pmtiles://file://{folder}/${part}.pmtiles`;
  }
  style.metadata = { view: route ? boundsOf(route) : JSON.parse(await readFile(join(area, 'pack.json'), 'utf8')).bbox };

  // Android looks assets up by name, without a leading slash.
  for (const key of ['glyphs', 'sprite']) style[key] = style[key].replace(/^asset:\/+/, 'asset://');
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'style.json'), JSON.stringify(style));
  for (const part of template ? [] : ['base', 'terrain', 'trails']) await copyFile(join(area, `${part}.pmtiles`), join(out, `${part}.pmtiles`));
  console.log(`${style.layers.length} layers, start area ${style.metadata.view}`);
} finally {
  await vite.close();
}
