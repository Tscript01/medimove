import { Ionicons } from '@expo/vector-icons'
import { useMemo, useState } from 'react'
import { Modal, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAppTheme } from '../theme'
import { MapCanvas } from './MapCanvas'
import { markerLook } from './mapMarkerStyle'
import { AppText } from './ui'
import type { MapCanvasProps, MapMarkerKind } from './MapCanvas.types'

export interface MapPanelProps extends MapCanvasProps {
  /** Heading for the full-screen map, e.g. the trip status. */
  title?: string
}

/**
 * A map that can be made bigger.
 *
 * The small map stays where the screen put it. "Bigger" opens a full-screen
 * map with the same live data, plus zoom buttons and a legend, and "Smaller"
 * returns to the page. Nothing is invented for the large view: it renders the
 * exact same markers, trail, caption and follow state.
 */
export function MapPanel({ title, ...props }: MapPanelProps) {
  const t = useAppTheme()
  const insets = useSafeAreaInsets()
  const [expanded, setExpanded] = useState(false)

  const legend = useMemo(() => {
    const seen = new Set<MapMarkerKind>()
    const kinds: MapMarkerKind[] = []
    for (const marker of props.markers) {
      if (seen.has(marker.kind)) continue
      seen.add(marker.kind)
      kinds.push(marker.kind)
    }
    return kinds
  }, [props.markers])

  return (
    <>
      <MapCanvas {...props} onExpand={() => setExpanded(true)} />

      <Modal
        visible={expanded}
        animationType="fade"
        onRequestClose={() => setExpanded(false)}
        statusBarTranslucent
      >
        <View
          style={[styles.full, { backgroundColor: t.colors.bg }]}
          accessibilityViewIsModal
          accessibilityLabel="Full screen map"
        >
          {expanded ? (
            <MapCanvas
              {...props}
              height={undefined}
              onExpand={undefined}
              zoomControls
              bottomInset={insets.bottom}
              style={styles.fullMap}
            />
          ) : null}

          <View style={[styles.topBar, { top: insets.top + 8 }]} pointerEvents="box-none">
            <View
              style={[
                styles.titleCard,
                { backgroundColor: t.colors.bgElevated, borderColor: t.colors.border, borderRadius: t.radius.lg },
              ]}
            >
              <AppText variant="micro" color="textMuted">
                Bigger map
              </AppText>
              <AppText variant="bodyStrong" numberOfLines={1}>
                {title ?? 'Your trip'}
              </AppText>
              {legend.length > 0 ? (
                <View style={styles.legend}>
                  {legend.map((kind) => {
                    const look = markerLook(kind, t.colors)
                    return (
                      <View key={kind} style={styles.legendItem}>
                        <View style={[styles.legendDot, { backgroundColor: look.background }]} />
                        <AppText variant="micro" color="textMuted">
                          {look.name}
                        </AppText>
                      </View>
                    )
                  })}
                </View>
              ) : null}
            </View>

            <Pressable
              onPress={() => setExpanded(false)}
              accessibilityRole="button"
              accessibilityLabel="Make the map smaller"
              hitSlop={6}
              style={[
                styles.shrink,
                { backgroundColor: t.colors.bgElevated, borderColor: t.colors.border, borderRadius: t.radius.pill },
              ]}
            >
              <Ionicons name="contract" size={18} color={t.colors.primary} />
              <AppText variant="label" color="primary">
                Smaller
              </AppText>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  full: { flex: 1 },
  fullMap: { flex: 1, borderRadius: 0, borderWidth: 0 },
  topBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  titleCard: {
    flex: 1,
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  shrink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
})
