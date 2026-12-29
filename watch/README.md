# onthemap for Wear OS

A prototype. It shows one offline area, one route if you like, and your position on a watch with Wear OS 3 or newer (Samsung Galaxy Watch 4 and later). The map is copied over from a computer. It has no contour lines, sync or recording yet.

Turn the bezel or crown to zoom, drag to move the map, and tap the round button to follow your position. Press the side button to leave the app. When the watch dims, the app shows only the time and switches GPS and compass off.

Wear OS has no web view, so this is a native app, separate from the one in `android/`. It draws the same map style with [MapLibre Native](https://maplibre.org/maplibre-native/android/).

## Build

You need the Android SDK and JDK 21. From the main folder:

```
npm ci
android/gradlew -p watch assembleDebug
node watch/make-map.mjs public/packs/rila-pirin watch-map route.gpx
```

The last command combines a prepared offline area with a GPX route. Leave the route out to start with the whole area.

## Install

On the watch, turn on developer options and wireless debugging, then pair it with `adb pair` and connect with `adb connect`.

```
adb install -r watch/app/build/outputs/apk/debug/app-debug.apk
adb shell mkdir -p /sdcard/Android/data/io.github.uzodash.onthemap/files/map
adb push watch-map/. /sdcard/Android/data/io.github.uzodash.onthemap/files/map/
```

In the emulator, start it with `-gpu host`. With software graphics, names and the position marker are not drawn.
