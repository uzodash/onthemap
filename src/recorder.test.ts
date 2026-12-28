import { DOMParser } from '@xmldom/xmldom';
import { expect, it } from 'vitest';
import { readGpx, writeGpx } from './gpx';
import { appendTrack, toRoute } from './recorder';

const EMPTY = { lines: [], times: [] };

it('puts a recording together from pieces read at different times', () => {
  const first = appendTrack(EMPTY, '-\n42.1,23.5,1000.5,100\n42.2,23.5,,110\n');
  const all = appendTrack(first, '42.3,23.5,1010.0,120\n-\n42.4,23.5,1020.0,500\n');
  expect(all.lines).toEqual([[[23.5, 42.1, 1000.5], [23.5, 42.2], [23.5, 42.3, 1010]], [[23.5, 42.4, 1020]]]);
  expect(all.times).toEqual([[100, 110, 120], [500]]);
  // React compares these, so earlier results must not change.
  expect(first.lines[0]).toHaveLength(2);
});

it('saves only pieces with a distance, and keeps their own times', () => {
  const route = toRoute(appendTrack(EMPTY, '-\n1,1,,5\n-\n42,23,,10\n42.01,23,,20\n'), 'Walk')!;
  expect(route).toMatchObject({ name: 'Walk', times: [[10, 20]], distance: 1112 });
  expect(route).not.toHaveProperty('ascent');
  expect(toRoute(appendTrack(EMPTY, '-\n1,1,,5\n'), 'x')).toBeUndefined();
});

it('keeps GPS noise out of the climb', () => {
  const walk = (height: (i: number) => number, points = 400) =>
    toRoute(appendTrack(EMPTY, '-\n' + Array.from({ length: points }, (_, i) => `${42 + i / 1e4},23,${height(i)},${i}\n`).join('')), 'x')!.ascent!;
  const noise = (i: number) => ((i * 7919) % 17) - 8;
  expect(walk((i) => 1000 + noise(i))).toBeLessThan(10);
  // A short, steep piece keeps most of its 80 m.
  expect(walk((i) => 1000 + i * 8, 11)).toBeGreaterThan(60);
  expect(Math.abs(walk((i) => 1000 + i + noise(i)) - 399)).toBeLessThan(15);
});

it('exports a file that can be imported again', () => {
  const route = { ...toRoute(appendTrack(EMPTY, '-\n42,23,1000,86400\n42.01,23,1100,86460\n'), 'Рила & <Пирин>')!, waypoints: [{ name: 'Хижа "А"', at: [23, 42] as [number, number] }] };
  const text = writeGpx(route);
  expect(text).toContain('<time>1970-01-02T00:01:00.000Z</time>');
  const { times: _times, ascent: _ascent, ...rest } = route;
  expect(readGpx(new DOMParser().parseFromString(text, 'text/xml') as unknown as Document, 'x')).toMatchObject(rest);
});
