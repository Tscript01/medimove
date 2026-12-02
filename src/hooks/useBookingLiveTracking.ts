import { useEffect } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { subscribeToBookingTracking } from '../services/realtime.service'

/**
 * Keeps a tracking socket open only while this screen is foregrounded. REST
 * polling remains authoritative; on resume the caller should also re-fetch.
 */
export function useBookingLiveTracking(
  bookingId: string | null,
  onUpdate: () => void,
): void {
  useEffect(() => {
    if (!bookingId) return

    let unsubscribe: (() => void) | null = null
    let disposed = false

    const connect = () => {
      if (disposed || unsubscribe || AppState.currentState !== 'active') return
      unsubscribe = subscribeToBookingTracking(bookingId, () => onUpdate())
    }

    const disconnect = () => {
      unsubscribe?.()
      unsubscribe = null
    }

    const onAppStateChange = (state: AppStateStatus) => {
      if (state === 'active') {
        onUpdate()
        connect()
      } else {
        disconnect()
      }
    }

    const subscription = AppState.addEventListener('change', onAppStateChange)
    connect()

    return () => {
      disposed = true
      subscription.remove()
      disconnect()
    }
  }, [bookingId, onUpdate])
}
