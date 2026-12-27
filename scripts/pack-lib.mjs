const lonToX = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const latToY = (lat, z) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** z);
};

export function tilesInBox([west, south, east, north], minzoom, maxzoom) {
  const tiles = [];
  for (let z = minzoom; z <= maxzoom; z++) {
    for (let x = lonToX(west, z); x <= lonToX(east, z); x++) {
      for (let y = latToY(north, z); y <= latToY(south, z); y++) tiles.push({ z, x, y });
    }
  }
  return tiles;
}

/** From most to least important, so a shared path takes the look of its main route. */
const NETWORKS = ['iwn', 'nwn', 'rwn', 'lwn'];
const rank = (network) => (NETWORKS.includes(network) ? NETWORKS.indexOf(network) : NETWORKS.length);

/** Turns Overpass route relations into one line per path, naming every route that uses it. */
export function routesToGeoJson({ elements }) {
  const ways = new Map();
  const routes = elements.filter((e) => e.type === 'relation')
    .sort((a, b) => rank(a.tags?.network) - rank(b.tags?.network));
  for (const { tags = {}, members = [] } of routes) {
    for (const member of members) {
      if (member.type !== 'way' || !member.geometry) continue;
      let way = ways.get(member.ref);
      if (!way) ways.set(member.ref, (way = { names: new Set(), network: tags.network ?? 'lwn', geometry: member.geometry }));
      const name = tags.name ?? tags.ref;
      if (name) way.names.add(name);
    }
  }

  const features = [];
  for (const { names, network, geometry } of ways.values()) {
    // Overpass writes null for points outside the box, so a path can be cut into pieces.
    const lines = [[]];
    for (const point of geometry) {
      if (point) lines.at(-1).push([point.lon, point.lat]);
      else if (lines.at(-1).length) lines.push([]);
    }
    const coordinates = lines.filter((l) => l.length > 1);
    if (coordinates.length === 0) continue;
    const properties = { network };
    if (names.size) properties.name = [...names].join(' / ');
    features.push({ type: 'Feature', properties, geometry: { type: 'MultiLineString', coordinates } });
  }
  return { type: 'FeatureCollection', features };
}
