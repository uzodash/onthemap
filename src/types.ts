export interface MapView {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
}

export interface MapLayer {
  sourceId: string;
  /** 0 to 1. For hillshade this is the shading strength. */
  opacity: number;
  visible: boolean;
}

/** A saved map: a recipe that points at catalog sources, never map data itself. */
export interface MapRecipe {
  id: string;
  name: string;
  baseId: string;
  /** Top layer first, as shown in the UI. */
  layers: MapLayer[];
  view: MapView;
  /** The map this one was saved as a variant of. */
  parentId?: string;
  createdAt: number;
  updatedAt: number;
}
