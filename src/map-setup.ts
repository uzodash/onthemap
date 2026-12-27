// Must be imported before any map is created.
import { setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { registerProtocols } from './protocols';

setWorkerUrl(new URL(workerUrl, document.baseURI).href);
registerProtocols();
