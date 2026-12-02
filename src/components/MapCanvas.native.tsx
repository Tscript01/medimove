import { NativeMap } from './NativeMap'
import type { MapCanvasProps } from './MapCanvas.types'

/** Native builds render real Mapbox tiles on Android and iOS. */
export function MapCanvas(props: MapCanvasProps) {
  return <NativeMap {...props} />
}

export type { MapCanvasProps, MapCoordinate, MapFocus, MapMarker } from './MapCanvas.types'
