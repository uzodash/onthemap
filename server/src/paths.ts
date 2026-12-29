import type { FastifyInstance, FastifyRequest } from 'fastify';

type Place = [number, number];

/** Metres. Longer searches take the route finder long, and nobody taps that far apart. */
const MAX_APART = 50_000;
/** Metres. The route finder accepts places many kilometres from any path. */
const MAX_FROM_PATH = 300;

// Written out, because the route finder ignores the setting without a word if its colon is encoded.
// By default it makes long detours around every trail harder than T3, such as the Koncheto ridge.
const SETTINGS = 'profile=hiking-mountain&alternativeidx=0&format=geojson&profile:SAC_scale_limit=6';
const HARD = /\bsac_scale=(alpine|demanding_alpine|difficult_alpine)_hiking\b/;

const place = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };
const body = { type: 'object', additionalProperties: false, required: ['from', 'to'], properties: { from: place, to: place } };

const radians = (degrees: number) => (degrees * Math.PI) / 180;

function metres([lon1, lat1]: readonly number[], [lon2, lat2]: readonly number[]) {
  const h = Math.sin(radians(lat2 - lat1) / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(radians(lon2 - lon1) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface FoundPath {
  /** Longitude, latitude and mostly elevation. */
  line: number[][];
  /** Part of it is an alpine trail, T4 or harder. */
  hard: boolean;
}

interface Feature {
  geometry: { coordinates: number[][] };
  /** A table of the ways used, with the column names in the first row. */
  properties: { messages?: string[][] };
}

/** Asks a BRouter server. Resolves to undefined where there is no path to follow. */
export async function findPath(server: string, from: Place, to: Place): Promise<FoundPath | undefined> {
  const url = `${server}/brouter?lonlats=${from.join()}%7C${to.join()}&${SETTINGS}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    const problem = (await res.text()).trim().slice(0, 200);
    // It answers 400 both for places without paths and for areas without map data.
    if (res.status === 400) return undefined;
    throw new Error(`The route finder returned ${res.status}: ${problem}`);
  }
  const { geometry, properties } = ((await res.json()) as { features: Feature[] }).features[0];
  const line = geometry.coordinates;
  if (line.length < 2 || metres(from, line[0]) > MAX_FROM_PATH || metres(to, line.at(-1)!) > MAX_FROM_PATH) return undefined;
  const [names, ...rows] = properties.messages ?? [[]];
  const tags = names.indexOf('WayTags');
  return { line, hard: rows.some((row) => HARD.test(row[tags] ?? '')) };
}

/** Lets drawn routes follow paths. The answer has no line where the app should draw a straight piece. */
export function pathRoutes(app: FastifyInstance, server: string, signedIn: (request: FastifyRequest) => Promise<unknown>) {
  app.post<{ Body: { from: Place; to: Place } }>('/api/path', { schema: { body } }, async (request, reply) => {
    await signedIn(request);
    const { from, to } = request.body;
    if ([from, to].some(([lon, lat]) => Math.abs(lon) > 180 || Math.abs(lat) > 85)) {
      return reply.code(400).send({ message: 'That place is not on the map' });
    }
    if (metres(from, to) > MAX_APART) return { line: null };
    try {
      return (await findPath(server, from, to)) ?? { line: null };
    } catch (error) {
      request.log.error(error, 'the route finder failed');
      return reply.code(502).send({ message: 'The route finder is not working' });
    }
  });
}
