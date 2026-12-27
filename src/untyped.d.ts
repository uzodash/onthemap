declare module 'vt-pbf' {
  const vtpbf: {
    (tile: { layers: Record<string, object> }): Uint8Array;
    fromGeojsonVt(layers: Record<string, object>, options?: { version?: number }): Uint8Array;
  };
  export default vtpbf;
}
