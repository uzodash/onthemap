import { DOMParser } from '@xmldom/xmldom';
import { expect, it } from 'vitest';
import { boundsOf, decodeXml, readGpx } from './gpx';

const read = (body: string, attributes = 'xmlns="http://www.topografix.com/GPX/1/1"') =>
  readGpx(new DOMParser().parseFromString(`<gpx ${attributes}>${body}</gpx>`, 'text/xml') as unknown as Document, 'file name');
const pt = (tag: string, lat: number, lon: number, ele?: number) =>
  `<${tag} lat="${lat}" lon="${lon}">${ele === undefined ? '' : `<ele>${ele}</ele>`}</${tag}>`;

it('reads a recorded track with a pause and waypoints', () => {
  const route = read(`<metadata><name>File</name></metadata>
    <wpt lat="42.18" lon="23.58"><name>Хижа Мусала</name></wpt>
    <trk><name>Musala</name>
      <trkseg>${pt('trkpt', 42, 23, 1000)}${pt('trkpt', 42.01, 23, 1100)}</trkseg>
      <trkseg>${pt('trkpt', 42.02, 23, 1500)}${pt('trkpt', 42.03, 23, 1550)}</trkseg>
    </trk>`);
  expect(route.name).toBe('Musala');
  expect(route.lines).toEqual([[[23, 42, 1000], [23, 42.01, 1100]], [[23, 42.02, 1500], [23, 42.03, 1550]]]);
  expect(route.waypoints).toEqual([{ name: 'Хижа Мусала', at: [23.58, 42.18] }]);
  // 0.01 degrees of latitude is 1112 m. The gap between the pieces doesn't count.
  expect(route.distance).toBe(2224);
  expect(route.ascent).toBe(150);
  expect(boundsOf(route)).toEqual([23, 42, 23.58, 42.18]);
});

it('reads a planned route, without elevation or a name', () => {
  const route = read(`<rte>${pt('rtept', 42, 23)}${pt('rtept', 42.01, 23)}</rte>`, '');
  expect(route).toMatchObject({ name: 'file name', distance: 1112 });
  expect(route.ascent).toBeUndefined();
});

it('uses the track when a file has the same line twice', () => {
  const route = read(`<rte><name>Plan</name>${pt('rtept', 1, 1)}${pt('rtept', 2, 2)}</rte>
    <trk><name>Detail</name><trkseg>${pt('trkpt', 1, 1)}${pt('trkpt', 1.5, 1.4)}${pt('trkpt', 2, 2)}</trkseg></trk>`);
  expect(route.name).toBe('Detail');
  expect(route.lines).toHaveLength(1);
});

it('does not count GPS jitter as climbing, but keeps every real climb', () => {
  const ascent = (heights: number[]) =>
    read(`<trk><trkseg>${heights.map((h, i) => pt('trkpt', 42 + i / 1000, 23, h)).join('')}</trkseg></trk>`).ascent;
  expect(ascent([100, 103, 100, 103, 100, 103])).toBe(0);
  expect(ascent([100, 150, 147, 200, 100, 180])).toBe(180);
  expect(ascent([500, 300, 100])).toBe(0);
});

it('skips points without a valid position', () => {
  const route = read(`<trk><trkseg><trkpt lat="" lon="5"/><trkpt/>${pt('trkpt', 95, 1)}${pt('trkpt', 1, 1)}${pt('trkpt', 2, 2)}</trkseg></trk>`);
  expect(route.lines).toEqual([[[1, 1], [2, 2]]]);
});

it('explains files it cannot use', () => {
  expect(() => read('')).toThrow('no route');
  expect(() => readGpx(new DOMParser().parseFromString('<kml/>', 'text/xml') as unknown as Document, 'x')).toThrow('not a GPX');
});

it('follows the encoding a file declares', () => {
  const bytes = (text: string, extra: number[]) => new Uint8Array([...new TextEncoder().encode(text), ...extra]).buffer;
  expect(decodeXml(bytes('<?xml version="1.0" encoding="windows-1251"?>', [0xd0, 0xe8, 0xeb, 0xe0]))).toContain('Рила');
  expect(decodeXml(bytes('<?xml version="1.0" encoding="made-up"?>Рила', []))).toContain('Рила');
});
