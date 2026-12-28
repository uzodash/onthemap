import type { Box } from './coverage';

/** Longitude, latitude and, if the file has it, elevation in metres. */
export type RoutePoint = [number, number] | [number, number, number];

export interface RouteData {
  name: string;
  /** Separate pieces, for example when a recording was paused. */
  lines: RoutePoint[][];
  waypoints: { name: string; at: [number, number] }[];
  /** Metres. */
  distance: number;
  /** Metres climbed. Missing if the file has no elevation. */
  ascent?: number;
  /** For tracks recorded here: seconds since 1970 for each point in `lines`. */
  times?: number[][];
}

const childrenOf = (parent: Element, name: string) =>
  Array.from(parent.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).localName === name);

const textOf = (parent: Element | undefined, name: string) =>
  (parent && childrenOf(parent, name)[0]?.textContent?.trim()) || undefined;

const round = (value: number, digits: number) => Number(value.toFixed(digits));

function readPoint(element: Element): RoutePoint | undefined {
  const lat = parseFloat(element.getAttribute('lat') ?? '');
  const lon = parseFloat(element.getAttribute('lon') ?? '');
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return undefined;
  const ele = parseFloat(textOf(element, 'ele') ?? '');
  return Number.isFinite(ele) ? [round(lon, 6), round(lat, 6), round(ele, 1)] : [round(lon, 6), round(lat, 6)];
}

const readLine = (parent: Element, name: string) =>
  childrenOf(parent, name).map(readPoint).filter((p) => p !== undefined);

const radians = (degrees: number) => (degrees * Math.PI) / 180;

export function distanceBetween(a: RoutePoint, b: RoutePoint): number {
  const h = Math.sin(radians(b[1] - a[1]) / 2) ** 2 +
    Math.cos(radians(a[1])) * Math.cos(radians(b[1])) * Math.sin(radians(b[0] - a[0]) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** GPS heights jitter by a few metres, which would add up to a climb that isn't there. */
const JITTER = 5;

export const lengthOf = (lines: RoutePoint[][]) =>
  lines.reduce((sum, l) => sum + l.slice(1).reduce((d, p, i) => d + distanceBetween(l[i], p), 0), 0);

export function climb(line: RoutePoint[]): number | undefined {
  const heights = line.map((p) => p[2]).filter((e) => e !== undefined);
  if (heights.length < 2) return undefined;
  let low = heights[0];
  let high = heights[0];
  let total = 0;
  for (const height of heights) {
    if (height > high) high = height;
    else if (high - height >= JITTER) {
      if (high - low >= JITTER) total += high - low;
      low = high = height;
    }
    if (height < low) low = high = height;
  }
  return total + (high - low >= JITTER ? high - low : 0);
}

/** Reads a parsed GPX file. Throws an error that can be shown to the user. */
export function readGpx(doc: Document, fallbackName: string): RouteData {
  const root = doc.documentElement;
  if (root?.localName !== 'gpx') throw new Error('it is not a GPX file');
  const tracks = childrenOf(root, 'trk');
  const planned = childrenOf(root, 'rte');
  const usable = (lines: RoutePoint[][]) => lines.filter((l) => l.length > 1);
  let from = tracks;
  let lines = usable(tracks.flatMap((t) => childrenOf(t, 'trkseg')).map((s) => readLine(s, 'trkpt')));
  // Some apps export the same line as both. The track is the detailed one.
  if (lines.length === 0) {
    from = planned;
    lines = usable(planned.map((r) => readLine(r, 'rtept')));
  }
  const waypoints = childrenOf(root, 'wpt').flatMap((w) => {
    const point = readPoint(w);
    return point ? [{ name: (textOf(w, 'name') ?? '').slice(0, 200), at: [point[0], point[1]] as [number, number] }] : [];
  });
  if (lines.length === 0 && waypoints.length === 0) throw new Error('it has no route in it');

  const climbs = lines.map(climb).filter((c) => c !== undefined);
  const name = (from.length === 1 ? textOf(from[0], 'name') : undefined) ??
    textOf(childrenOf(root, 'metadata')[0], 'name') ?? textOf(root, 'name') ?? textOf(from[0], 'name') ?? fallbackName;
  return {
    name: name.slice(0, 200),
    lines,
    waypoints,
    distance: Math.round(lengthOf(lines)),
    ...(climbs.length > 0 && { ascent: Math.round(climbs.reduce((a, b) => a + b, 0)) }),
  };
}

const escape = (text: string) =>
  // Control characters are not allowed in XML at all.
  text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function writeGpx({ name, lines, waypoints, times }: RouteData): string {
  const point = (tag: string, [lon, lat]: readonly number[], inner: string) => `<${tag} lat="${lat}" lon="${lon}">${inner}</${tag}>`;
  const pieces = lines.map((line, i) => `<trkseg>\n${line.map((p, j) => {
    const time = times?.[i]?.[j];
    return point('trkpt', p, (p[2] === undefined ? '' : `<ele>${p[2]}</ele>`) +
      (time === undefined ? '' : `<time>${new Date(time * 1000).toISOString()}</time>`));
  }).join('\n')}\n</trkseg>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="onthemap" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${escape(name)}</name></metadata>
${waypoints.map((w) => point('wpt', w.at, `<name>${escape(w.name)}</name>`) + '\n').join('')}${
  lines.length > 0 ? `<trk><name>${escape(name)}</name>\n${pieces.join('')}</trk>\n` : ''}</gpx>
`;
}

export function boundsOf({ lines, waypoints }: Pick<RouteData, 'lines' | 'waypoints'>): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of [...lines.flat(), ...waypoints.map((w) => w.at)]) {
    box[0] = Math.min(box[0], lon);
    box[1] = Math.min(box[1], lat);
    box[2] = Math.max(box[2], lon);
    box[3] = Math.max(box[3], lat);
  }
  return box;
}

/** Older Bulgarian programs, for example, write windows-1251 instead of UTF-8. */
export function decodeXml(data: ArrayBuffer): string {
  const start = new TextDecoder('latin1').decode(data.slice(0, 200));
  const declared = /^\s*<\?xml[^>]*encoding=["']([\w-]+)["']/.exec(start)?.[1];
  try {
    return new TextDecoder(declared).decode(data);
  } catch {
    return new TextDecoder().decode(data);
  }
}
