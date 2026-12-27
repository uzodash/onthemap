import {
  GeolocateControl, Map as MapLibreMap, NavigationControl, ScaleControl, setWorkerUrl,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useRef, useState } from 'react';
import { findBase, findOverlay } from './catalog';
import { blankWithOverlays, composeStyle } from './style';
import { isCovered, listPacks } from './packs';
import { registerProtocols } from './protocols';
import type { MapLayer, MapView } from './types';

setWorkerUrl(new URL(workerUrl, document.baseURI).href);
registerProtocols();

interface Props {
  baseId: string;
  layers: MapLayer[];
  initialView: MapView;
  /** Adds GPS location and a scale bar. */
  fieldControls?: boolean;
  /** Must be stable. May return a cleanup function. */
  onMap?: (map: MapLibreMap) => void | (() => void);
}

export function readView(map: MapLibreMap): MapView {
  const { lng, lat } = map.getCenter();
  return { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
}

export function MapCanvas({ baseId, layers, initialView, fieldControls = false, onMap }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap>();
  const [problem, setProblem] = useState<string>();
  const startView = useRef(initialView);

  useEffect(() => {
    let instance: MapLibreMap;
    try {
      instance = new MapLibreMap({ container: container.current!, ...startView.current, maxZoom: 19 });
    } catch (error) {
      console.error(error);
      setProblem('This browser could not start the map. It needs WebGL 2.');
      return;
    }
    instance.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
    if (fieldControls) {
      instance.addControl(
        new GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }),
        'top-right',
      );
      instance.addControl(new ScaleControl(), 'bottom-left');
    }
    instance.on('error', (event) => {
      console.warn('Map error', event.error);
      const sourceId = (event as { sourceId?: string }).sourceId;
      const overlay = sourceId?.startsWith('overlay-') ? findOverlay(sourceId.slice('overlay-'.length)) : undefined;
      const usesElevation = sourceId?.startsWith('base-') || overlay?.kind === 'hillshade';
      const report = () =>
        setProblem(navigator.onLine
          ? `${overlay?.name ?? 'Some map data'} could not be loaded.`
          : 'You are offline. Only areas you downloaded can be shown.');
      if (!usesElevation) return report();
      // Inside a downloaded area, only tiles beyond its edge can be missing. That needs no warning.
      const { lng, lat } = instance.getCenter().wrap();
      void isCovered(lng, lat).then((covered) => !covered && report());
    });
    const cleanup = onMap?.(instance);
    setMap(instance);
    return () => {
      cleanup?.();
      instance.remove();
      setMap(undefined);
    };
  }, [fieldControls, onMap]);

  useEffect(() => {
    if (!map) return;
    let stale = false;
    setProblem(undefined);
    const needsPack = findBase(baseId)?.kind === 'pack' ||
      layers.some((l) => l.visible && findOverlay(l.sourceId)?.kind === 'pack-trails');
    if (needsPack) {
      void listPacks().then((packs) => {
        if (!stale && packs.length === 0) setProblem('This map needs a downloaded area. Get one under Offline areas on the start page.');
      });
    }
    composeStyle(baseId, layers)
      .then((style) => !stale && map.setStyle(style))
      .catch((error) => {
        if (stale) return;
        console.warn(error);
        map.setStyle(blankWithOverlays(layers));
        setProblem(`${findBase(baseId)?.name ?? 'The base map'} could not be loaded. Check your connection.`);
      });
    return () => {
      stale = true;
    };
  }, [map, baseId, layers]);

  return (
    <div className="map">
      <div ref={container} className="map-canvas" />
      {problem && (
        <div className="map-problem" role="status">
          <span>{problem}</span>
          <button onClick={() => setProblem(undefined)}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
