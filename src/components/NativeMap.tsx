import { Ionicons } from '@expo/vector-icons'
import Mapbox, {
  Camera,
  FillExtrusionLayer,
  LineLayer,
  MapView,
  PointAnnotation,
  ShapeSource,
  StyleURL,
  type CameraStop,
} from '@rnmapbox/maps'
import type { Feature, LineString } from 'geojson'
import type { ComponentProps } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { useAppTheme } from '../theme'
import { markerLook } from './mapMarkerStyle'
import { AppText, Spinner } from './ui'
import type { MapCanvasProps, MapCoordinate, MapMarker } from './MapCanvas.types'

/** Mapbox positions are `[longitude, latitude]`, the opposite of this API. */
type Position = [number, number]
type IconName = ComponentProps<typeof Ionicons>['name']

const DEFAULT_CENTER: Position = [3.3792, 6.5244]
const FOLLOW_ZOOM = 16.5
const MIN_ZOOM = 10.5
const MAX_ZOOM = 19
const FOLLOW_PITCH = 45
const FIT_PADDING = 56
/**
 * Single-pin maps sit at neighbourhood zoom, which is what a normal map shows:
 * the pin plus the streets, shops and landmarks around it.
 */
const CENTER_ZOOM = 15
const MOVE_DURATION_MS = 900

// Pin artwork is rasterised once per fix, so its box must be fixed: a 44pt pin
// row plus a 20pt label row. The anchor puts the pin centre (not the label) on
// the real coordinate.
const PIN_BOX_WIDTH = 148
const PIN_BOX_HEIGHT = 64
const PIN_ANCHOR_Y = 22 / PIN_BOX_HEIGHT

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN?.trim() ?? ''
/**
 * Optional custom style from Mapbox Studio, so the map can carry MediMove
 * colours without touching code. Defaults to Mapbox Streets, whose `composite`
 * source supplies the building heights used by the 3D layer.
 */
const MAPBOX_STYLE = process.env.EXPO_PUBLIC_MAPBOX_STYLE_URL?.trim() || StyleURL.Street

// The token is public by design; access is restricted by URL in the Mapbox
// dashboard, not by hiding it. Without one the map cannot render at all.
if (MAPBOX_TOKEN) {
  Mapbox.setAccessToken(MAPBOX_TOKEN)
}

function toPosition(point: MapCoordinate): Position {
  return [point.longitude, point.latitude]
}

function isValid(point: MapCoordinate): boolean {
  return Number.isFinite(point.latitude) && Number.isFinite(point.longitude)
}

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))
}

function MarkerPin({ marker, size }: { marker: MapMarker; size: number }) {
  const t = useAppTheme()
  const look = markerLook(marker.kind, t.colors)
  return (
    <View style={styles.annotation} pointerEvents="none">
      <View style={styles.pinRow}>
        <View
          style={[
            styles.pin,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: look.background,
              borderColor: t.colors.surface,
            },
          ]}
        >
          <Ionicons name={look.icon} size={size * 0.5} color={look.foreground} />
        </View>
      </View>
      <View
        style={[
          styles.pinLabel,
          { backgroundColor: t.colors.bgElevated, borderColor: t.colors.border, borderRadius: t.radius.sm },
        ]}
      >
        <AppText variant="micro" numberOfLines={1}>
          {marker.label ?? look.name}
        </AppText>
      </View>
    </View>
  )
}

function Trail({ points, color, casing }: { points: Position[]; color: string; casing: string }) {
  const shape = useMemo<Feature<LineString>>(
    () => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: points },
    }),
    [points],
  )

  if (points.length < 2) return null

  return (
    <ShapeSource id="trip-trail" shape={shape}>
      {/* A light casing keeps the line readable over both pale and dark tiles. */}
      <LineLayer
        id="trip-trail-casing"
        style={{ lineColor: casing, lineOpacity: 0.85, lineWidth: 8, lineCap: 'round', lineJoin: 'round' }}
      />
      <LineLayer
        id="trip-trail-line"
        style={{ lineColor: color, lineWidth: 4, lineCap: 'round', lineJoin: 'round' }}
      />
    </ShapeSource>
  )
}

function MapControl({
  icon,
  label,
  text,
  active = false,
  onPress,
}: {
  icon: IconName
  label: string
  /** Optional visible word, for controls that need to be obvious. */
  text?: string
  active?: boolean
  onPress: () => void
}) {
  const t = useAppTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={active ? { selected: true } : undefined}
      hitSlop={6}
      style={[
        styles.control,
        text ? styles.controlWithText : null,
        {
          backgroundColor: active ? t.colors.primarySoft : t.colors.bgElevated,
          borderColor: active ? t.colors.primary : t.colors.border,
        },
      ]}
    >
      <Ionicons name={icon} size={20} color={active ? t.colors.primary : t.colors.text} />
      {text ? (
        <AppText variant="label" color={active ? 'primary' : 'text'}>
          {text}
        </AppText>
      ) : null}
    </Pressable>
  )
}

/**
 * Native live map.
 *
 * Mapbox renders both platforms. The camera follows only while the backend says
 * the ambulance fix is live; stale points never move it. The full-screen host
 * (`MapPanel`) reuses this same component with no fixed height and zoom buttons.
 *
 * Web keeps the schematic preview in MapCanvas.tsx.
 */
export function NativeMap({
  markers,
  route = [],
  height,
  style,
  caption,
  focus,
  onPick,
  onExpand,
  zoomControls = false,
  bottomInset = 0,
  defaultTilted = false,
  accessibilityLabel,
}: MapCanvasProps) {
  const t = useAppTheme()
  const cameraRef = useRef<Camera | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const readyRef = useRef(false)
  const [following, setFollowing] = useState(true)
  const [zoom, setZoom] = useState(() => (focus?.live ? FOLLOW_ZOOM : CENTER_ZOOM))
  // Flat by default: a pitched map hides the streets and landmarks around the
  // pin, which is exactly what people use these maps to see.
  const [tilted, setTilted] = useState(defaultTilted)
  const [moved, setMoved] = useState(false)
  const lastFitKey = useRef('')
  // Gestures and programmatic camera moves share one event stream; this window
  // keeps our own animation from being mistaken for a user pan.
  const programmaticUntil = useRef(0)

  const trail = useMemo<Position[]>(() => route.filter(isValid).map(toPosition), [route])

  const fitPoints = useMemo<Position[]>(
    () => [...markers.filter(isValid).map(toPosition), ...trail],
    [markers, trail],
  )

  const initialCenter = useMemo<Position>(() => fitPoints[0] ?? DEFAULT_CENTER, [fitPoints])

  const moveCamera = useCallback((stop: CameraStop) => {
    programmaticUntil.current = Date.now() + (stop.animationDuration ?? MOVE_DURATION_MS) + 250
    cameraRef.current?.setCamera(stop)
  }, [])

  const isFollowingLive = Boolean(following && focus?.live)
  const focusLive = Boolean(focus?.live)
  const focusLat = focus?.latitude
  const focusLng = focus?.longitude
  const focusHeading = focus?.headingDeg

  // Follow the ambulance only while the fix is live and the user has not
  // dragged the map away.
  useEffect(() => {
    if (!ready || !following || !focusLive) return
    if (focusLat == null || focusLng == null) return
    if (!Number.isFinite(focusLat) || !Number.isFinite(focusLng)) return
    moveCamera({
      centerCoordinate: [focusLng, focusLat],
      zoomLevel: zoom,
      pitch: tilted ? FOLLOW_PITCH : 0,
      heading: tilted ? (focusHeading ?? 0) : 0,
      animationDuration: MOVE_DURATION_MS,
      animationMode: 'easeTo',
    })
  }, [ready, following, focusLive, focusLat, focusLng, focusHeading, zoom, tilted, moveCamera])

  // Frame every real point. Used on first load and by the recenter button.
  const fitAll = useCallback(
    (animated = true) => {
      if (fitPoints.length === 0) return

      if (fitPoints.length === 1) {
        moveCamera({
          centerCoordinate: fitPoints[0],
          zoomLevel: CENTER_ZOOM,
          pitch: tilted ? FOLLOW_PITCH : 0,
          heading: 0,
          animationDuration: animated ? 500 : 0,
        })
        return
      }

      const lngs = fitPoints.map((point) => point[0])
      const lats = fitPoints.map((point) => point[1])
      const northEast: Position = [Math.max(...lngs), Math.max(...lats)]
      const southWest: Position = [Math.min(...lngs), Math.min(...lats)]
      programmaticUntil.current = Date.now() + (animated ? 1200 : 0)
      cameraRef.current?.fitBounds(northEast, southWest, FIT_PADDING, animated ? 600 : 0)
    },
    [fitPoints, moveCamera, tilted],
  )

  // Without a live fix, frame the whole trip once. The key uses marker ids, not
  // coordinates, so a polling update does not yank the map back while the user
  // is exploring.
  useEffect(() => {
    if (!ready || focus?.live) return
    const key = `${markers.map((marker) => marker.id).sort().join('|')}:${trail.length}:stale`
    if (key === lastFitKey.current) return
    lastFitKey.current = key
    fitAll()
  }, [ready, focus?.live, markers, trail.length, fitAll])

  const showRecenter = ready && (focus?.live ? !following || moved : moved)
  const liveCaption = caption?.startsWith('LIVE') ?? false
  // Green only for a live fix; amber for a known stale fix; neutral when the
  // map is just showing a chosen place.
  const captionDotColor = liveCaption
    ? t.colors.success
    : focus
      ? t.colors.warning
      : t.colors.textFaint

  const recenter = () => {
    setMoved(false)
    if (focus?.live) {
      setFollowing(true)
      return
    }
    fitAll()
  }

  const changeZoom = (delta: number) => {
    const next = clampZoom(zoom + delta)
    setZoom(next)
    // While following a live fix the camera effect above applies the new zoom.
    if (!isFollowingLive) moveCamera({ zoomLevel: next, animationDuration: 250 })
  }

  const toggleTilt = () => {
    const next = !tilted
    setTilted(next)
    if (!isFollowingLive) moveCamera({ pitch: next ? FOLLOW_PITCH : 0, animationDuration: 300 })
  }

  if (!MAPBOX_TOKEN) {
    return (
      <View
        style={[
          styles.canvas,
          styles.notice,
          height != null ? { height } : styles.fill,
          { backgroundColor: t.colors.surfaceAlt, borderRadius: t.radius.lg, borderColor: t.colors.border },
          style,
        ]}
        accessibilityLabel={accessibilityLabel}
      >
        <Ionicons name="map-outline" size={24} color={t.colors.textMuted} />
        <AppText variant="body" color="textMuted">
          Map is not set up in this build.
        </AppText>
      </View>
    )
  }

  return (
    <View
      style={[
        styles.canvas,
        height != null ? { height, borderRadius: t.radius.lg } : styles.fill,
        { backgroundColor: t.colors.surfaceAlt, borderColor: t.colors.border },
        style,
      ]}
      accessibilityLabel={accessibilityLabel}
    >
      <MapView
        style={StyleSheet.absoluteFill}
        styleURL={MAPBOX_STYLE}
        logoEnabled
        logoPosition={{ bottom: 6, left: 8 }}
        attributionEnabled
        attributionPosition={{ bottom: 6, right: 8 }}
        compassEnabled
        compassPosition={{ bottom: 44 + bottomInset, right: 66 }}
        scaleBarEnabled={false}
        pitchEnabled
        rotateEnabled
        scrollEnabled
        zoomEnabled
        onDidFinishLoadingMap={() => {
          readyRef.current = true
          programmaticUntil.current = Date.now() + 1500
          setReady(true)
          setFailed(false)
        }}
        onMapLoadingError={() => {
          if (!readyRef.current) setFailed(true)
        }}
        onRegionIsChanging={() => {
          if (!ready || Date.now() < programmaticUntil.current) return
          setMoved(true)
          setFollowing(false)
        }}
        onMapIdle={(state) => {
          const next = state?.properties?.zoom
          if (typeof next !== 'number' || !Number.isFinite(next)) return
          setZoom((current) => (Math.abs(current - next) < 0.05 ? current : next))
        }}
        onPress={(feature) => {
          if (!onPick) return
          const coordinates = feature?.geometry?.coordinates
          if (!coordinates) return
          onPick({ longitude: coordinates[0], latitude: coordinates[1] })
        }}
      >
        <Camera
          ref={cameraRef}
          defaultSettings={{
            centerCoordinate: initialCenter,
            zoomLevel: CENTER_ZOOM,
            pitch: tilted ? FOLLOW_PITCH : 0,
          }}
        />

        {tilted ? (
          <FillExtrusionLayer
            id="mm-3d-buildings"
            sourceID="composite"
            sourceLayerID="building"
            minZoomLevel={14}
            maxZoomLevel={22}
            filter={['==', 'extrude', 'true']}
            style={{
              fillExtrusionColor: t.colors.borderStrong,
              fillExtrusionOpacity: 0.45,
              fillExtrusionHeight: ['interpolate', ['linear'], ['zoom'], 14, 0, 16, ['get', 'height']],
            }}
          />
        ) : null}

        <Trail points={trail} color={t.colors.primary} casing={t.colors.surface} />

        {markers.filter(isValid).map((marker) => (
          <PointAnnotation
            key={marker.id}
            id={`marker-${marker.id}`}
            coordinate={toPosition(marker)}
            anchor={{ x: 0.5, y: PIN_ANCHOR_Y }}
          >
            <MarkerPin marker={marker} size={marker.kind === 'ambulance' ? 42 : 40} />
          </PointAnnotation>
        ))}
      </MapView>

      {!ready || failed ? (
        <View
          pointerEvents="none"
          style={[styles.loading, { backgroundColor: t.colors.surfaceAlt }]}
        >
          {failed ? (
            <>
              <Ionicons name="cloud-offline-outline" size={24} color={t.colors.textMuted} />
              <AppText variant="body" color="textMuted" center>
                Map did not load. Check your connection.
              </AppText>
            </>
          ) : (
            <>
              <Spinner />
              <AppText variant="body" color="textMuted">
                Loading map…
              </AppText>
            </>
          )}
        </View>
      ) : null}

      <View style={[styles.controls, { bottom: 40 + bottomInset }]} pointerEvents="box-none">
        {onExpand ? (
          <MapControl icon="expand" label="Make the map bigger" text="Bigger" onPress={onExpand} />
        ) : null}
        <MapControl
          icon="cube"
          label={tilted ? 'Show a flat map' : 'Show the map in 3D'}
          active={tilted}
          onPress={toggleTilt}
        />
        {zoomControls ? (
          <>
            <MapControl icon="add" label="Zoom in" onPress={() => changeZoom(1)} />
            <MapControl icon="remove" label="Zoom out" onPress={() => changeZoom(-1)} />
          </>
        ) : null}
        {showRecenter ? (
          <MapControl
            icon="locate"
            label={focus?.live ? 'Show the ambulance again' : 'Show the whole map again'}
            onPress={recenter}
          />
        ) : null}
      </View>

      {caption ? (
        <View
          style={[
            styles.caption,
            { bottom: 40 + bottomInset, backgroundColor: t.colors.bgElevated, borderRadius: t.radius.pill },
          ]}
        >
          <View
            style={[
              styles.captionDot,
              { backgroundColor: captionDotColor },
            ]}
          />
          <AppText variant="micro" color="textMuted" numberOfLines={1}>
            {caption}
          </AppText>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  canvas: { width: '100%', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  fill: { flex: 1 },
  notice: { alignItems: 'center', justifyContent: 'center', gap: 6 },
  loading: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 24,
  },
  annotation: { width: PIN_BOX_WIDTH, height: PIN_BOX_HEIGHT, alignItems: 'center' },
  pinRow: { height: 44, justifyContent: 'center' },
  pin: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    shadowColor: '#101828',
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  pinLabel: {
    marginTop: 1,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: PIN_BOX_WIDTH,
  },
  controls: {
    position: 'absolute',
    right: 10,
    bottom: 40,
    gap: 8,
    alignItems: 'center',
  },
  control: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    borderWidth: 1,
    shadowColor: '#101828',
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  controlWithText: {
    flexDirection: 'row',
    gap: 6,
    width: 'auto',
    paddingHorizontal: 14,
  },
  caption: {
    position: 'absolute',
    left: 10,
    bottom: 40,
    maxWidth: '62%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  captionDot: { width: 6, height: 6, borderRadius: 3 },
})
