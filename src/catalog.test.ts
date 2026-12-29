import { expect, it } from 'vitest';
import { BASE_MAPS, fromDetails, mergeCatalog, type SourceDetails } from './catalog';

const tiles = (patch: Partial<SourceDetails> = {}): SourceDetails => ({
  type: 'raster', name: 'Mine', description: '', swatch: '#112233', credit: 'Me', creditUrl: '',
  tiles: ['https://example.org/{z}/{x}/{y}.png'], maxzoom: 16, ...patch,
});

it('changes, adds and hides sources without touching the rest', () => {
  const { bases, overlays } = mergeCatalog({
    sources: [
      { id: 'topo', role: 'base', source: tiles({ name: 'Our topo' }) },
      { id: 'added-1', role: 'overlay', source: tiles() },
    ],
    disabled: ['satellite', 'hillshade'],
  });
  expect(bases.map((b) => b.name)).toEqual(['Trail map', 'Streets', 'Our topo', 'BGMountains', 'Relief']);
  expect(overlays.at(-1)?.id).toBe('added-1');
  expect(overlays.some((o) => o.id === 'hillshade')).toBe(false);
  expect(mergeCatalog({ sources: [], disabled: [] }).bases).toEqual(BASE_MAPS);
});

it('shows what an admin typed as a credit as text, never as markup', () => {
  const evil = fromDetails('x', tiles({ credit: '<img src=x onerror=alert(1)>', creditUrl: 'https://a.example/"onclick="alert(1)' }));
  expect(evil.kind === 'raster' && evil.attribution).not.toMatch(/<img|"onclick/);
  const script = fromDetails('x', tiles({ creditUrl: 'javascript:alert(1)' }));
  expect(script.kind === 'raster' && script.attribution).toBe('Me');
});
