# onthemap

Build your own map from free sources: pick a base map, add layers, save variants, and use them on the trail.

This is an early prototype. Maps are saved on the device. With a [server](server/README.md) you can also sign in, sync maps between devices and share them. Offline maps come ready-made for two regions, Rila and Pirin, and Zermatt. With a server, people can also choose their own area on the map.

## Run it

```sh
npm install
npm run dev      # development server
npm test         # unit tests
npm run build    # type-check and build to dist/
```

## Routes

Import GPX files on the start page or under Layers on a map. Tracks, planned routes and waypoints are drawn on every map, with the distance and, if the file has elevation, the climb. You can also draw a route by tapping the map. If the server has a route finder and you are signed in, the line follows the paths between your taps. Routes are stored in the browser's IndexedDB on the device. They work offline, and sync between devices when you are signed in to a server. Which routes are shown is up to each device. Sharing a map doesn't share your routes.

The Android app can also record where you go, with the screen off too. A small Android service writes the points to a file, so they survive if Android closes the app. Browsers can't do this. Any route can be exported as GPX. GPX files can also be opened or shared straight into the app from a file manager or email.

## Offline areas

An offline area is a "pack": three [PMTiles](https://docs.protomaps.com/pmtiles/) files with the base map, elevation (zoom 0 to 13) and marked trails. The app copies a pack to device storage and reads every tile from there. Contour lines are drawn on the device from the elevation data.

To build a pack, install the [pmtiles CLI](https://github.com/protomaps/go-pmtiles/releases) (or point `PMTILES` at it), then:

```sh
(cd server && npm ci)    # the builder lives there
npm run pack zermatt     # writes public/packs/zermatt/, which git ignores
```

To add a region, create `packs/<region>.json` with its bounding box and build it. Keep regions small: the builder downloads from free public services.

In a normal browser, the page itself still needs a connection to load. The Android app has no such limit.

## Android app

Needs JDK 21 and the Android SDK (platform 37).

```sh
npm run pack zermatt     # bundled in the APK unless VITE_SERVER_URL is set
npm run android          # build the web app and copy it into android/
cd android && ./gradlew assembleDebug
```

The APK ends up in `android/app/build/outputs/apk/debug/`.

There is also a prototype for Wear OS watches in [watch/](watch/README.md).

## How it works

A saved map is a small recipe (base map, ordered layers, start position), not map data. `src/style.ts` turns a recipe into a MapLibre style.

Admins can add base maps and layers on the admin page. To build one into the app, add an entry to `src/catalog.ts` with its attribution. Check the provider's terms first, and only set `offline` if they permit downloading areas and the packs include the data.

## Map sources

Online: OpenFreeMap, OpenTopoMap, BGMountains (non-commercial use only), EOX Sentinel-2 cloudless (2016), Waymarked Trails, Terrain Tiles on AWS, and Nominatim for search. These are shared free services with usage limits, so please don't bulk-download from them.

Offline packs: [Protomaps](https://protomaps.com) builds and hiking routes from the Overpass API, both © OpenStreetMap contributors (ODbL), plus Terrain Tiles on AWS. Map fonts are Noto Sans (OFL), and map icons come from Protomaps.

## Licence

[AGPL-3.0-or-later](LICENSE). If you run a modified version as a service, you must offer its source to your users.
