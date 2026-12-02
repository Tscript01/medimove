import type { StyleProp, ViewStyle } from 'react-native'

export interface MapCoordinate {
  latitude: number
  longitude: number
}

export type MapMarkerKind = 'user' | 'requester' | 'ambulance' | 'hospital'

export interface MapMarker extends MapCoordinate {
  id: string
  kind: MapMarkerKind
  label?: string
}

/** A backend-verified moving target that the native map should follow. */
export interface MapFocus extends MapCoordinate {
  /** Degrees clockwise from north. Null keeps the camera north-up. */
  headingDeg?: number | null
  /** Must only be true when the backend says the fix is live. */
  live?: boolean
}

export interface MapCanvasProps {
  markers: MapMarker[]
  /** Ordered GPS trail; drawn as a polyline. */
  route?: MapCoordinate[]
  /** Fixed height. Omit to fill the parent, as the full-screen view does. */
  height?: number
  /** Extra canvas styling, e.g. removing the border in the full-screen view. */
  style?: StyleProp<ViewStyle>
  /** Small overlay caption, e.g. "Last updated 12s ago". */
  caption?: string
  /** Called with the tapped coordinate so a pin can be moved. */
  onPick?: (coordinate: MapCoordinate) => void
  /** Enables the Uber-style follow camera when `live` is true. */
  focus?: MapFocus | null
  /**
   * Start the camera tilted in 3D. Defaults to flat, which keeps street names
   * and nearby landmarks readable. The on-map 3D button still toggles it.
   */
  defaultTilted?: boolean
  /**
   * Shows a "Bigger map" control. The host is responsible for opening the
   * larger view, because only it knows what to put in the header.
   */
  onExpand?: () => void
  /** Shows + and - zoom buttons. Useful on the larger, full-screen map. */
  zoomControls?: boolean
  /**
   * Extra space under the floating controls, e.g. the home-indicator inset in
   * the full-screen view.
   */
  bottomInset?: number
  accessibilityLabel?: string
}
