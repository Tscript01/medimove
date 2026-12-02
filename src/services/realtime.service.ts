import { io, type Socket } from 'socket.io-client'
import { getAccessToken } from './tokenStorage'

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL || 'https://interbackend.onrender.com/api'

/** Socket.IO is mounted on the API origin, outside the `/api` Express router. */
function realtimeUrl(): string {
  const configured = process.env.EXPO_PUBLIC_REALTIME_URL?.trim()
  if (configured) return configured.replace(/\/$/, '')
  return API_BASE_URL.replace(/\/api\/?$/, '').replace(/\/$/, '')
}

export interface BookingTrackingUpdate {
  bookingId: string
  subject: 'AMBULANCE' | 'REQUESTER'
  recordedAt: string
}

/**
 * Foreground subscription for live tracking. The server re-checks booking access
 * before joining the room. Every update is only a hint to re-fetch the REST
 * tracking view, which owns `isLive`, staleness and ETA.
 */
export function subscribeToBookingTracking(
  bookingId: string,
  onUpdate: (update: BookingTrackingUpdate) => void,
): () => void {
  const socket: Socket = io(realtimeUrl(), {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    reconnection: true,
    timeout: 10_000,
    auth: async (callback) => {
      try {
        const token = await getAccessToken()
        callback({ token })
      } catch {
        callback({})
      }
    },
  })

  socket.on('connect', () => {
    socket.timeout(5_000).emit(
      'booking:subscribe',
      { bookingId },
      (error: Error | null, response?: { ok: boolean; code?: string }) => {
        // REST polling stays active, so a rejected room join is not fatal.
        if (error || !response?.ok) return
      },
    )
  })

  socket.on('booking:tracking-updated', (update: BookingTrackingUpdate) => {
    if (update?.bookingId === bookingId) onUpdate(update)
  })

  return () => {
    socket.emit('booking:unsubscribe', { bookingId })
    socket.disconnect()
  }
}
