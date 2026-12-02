import { Ionicons } from '@expo/vector-icons'
import type { ComponentProps } from 'react'
import type { ThemeColors } from '../theme'
import type { MapMarkerKind } from './MapCanvas.types'

type IconName = ComponentProps<typeof Ionicons>['name']

export interface MarkerLook {
  /** Plain-language name, used by the full-screen map legend. */
  name: string
  icon: IconName
  /** Fill colour of the round pin. */
  background: string
  /** Icon colour drawn on the pin. */
  foreground: string
}

/**
 * One place that decides what each pin means, so the native map, the web
 * preview and the legend never drift apart.
 */
export function markerLook(kind: MapMarkerKind, colors: ThemeColors): MarkerLook {
  switch (kind) {
    case 'ambulance':
      return {
        name: 'Ambulance',
        icon: 'medical',
        background: colors.emergency,
        foreground: colors.onEmergency,
      }
    case 'hospital':
      return {
        name: 'Hospital',
        icon: 'business',
        background: colors.info,
        foreground: colors.onPrimary,
      }
    case 'requester':
      return {
        name: 'You',
        icon: 'walk',
        background: colors.secondary,
        foreground: colors.onSecondary,
      }
    default:
      return {
        name: 'Pickup',
        icon: 'person',
        background: colors.primary,
        foreground: colors.onPrimary,
      }
  }
}
