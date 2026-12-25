# onthemap

Build your own map from free sources: pick a base map, add layers, save variants, and use them on the trail.

This is an early prototype. Maps are saved in the browser; there are no accounts and no offline maps yet.

## Run it

```sh
npm install
npm run dev      # development server
npm test         # unit tests
npm run build    # type-check and build to dist/
```

## How it works

A saved map is a small recipe (base map, ordered layers, start position), not map data. `src/style.ts` turns a recipe into a MapLibre style.

To add a base map or layer, add an entry to `src/catalog.ts` with its attribution. Check the provider's terms first, and only set `offlineAllowed` if they permit downloading areas.

## Map sources

OpenFreeMap, OpenTopoMap, EOX Sentinel-2 cloudless (2016), Waymarked Trails, Terrain Tiles on AWS, and Nominatim for search. These are shared free services with usage limits, so please don't bulk-download from them.
